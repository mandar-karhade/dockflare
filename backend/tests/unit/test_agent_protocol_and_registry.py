"""Unit and WebSocket integration tests for agent protocol, sanitization, auth, and Hub registry."""

from __future__ import annotations

import asyncio
import base64
import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import app.api.deps as deps
from app.agent.protocol import (
    AgentCommandResult,
    AgentHello,
    AgentInventory,
    is_allowed_cloudflared_image,
    is_valid_host_id,
    is_valid_sidecar_name,
    sanitize_container_attrs,
)
from app.config import Settings
from app.core import labels as lbl
from app.core.errors import AgentCommandError, AgentUnavailableError
from app.main import create_app
from app.services.agent_registry import AgentRegistry, ConnectedAgent, authenticate_agent_token


def _make_app(
    *,
    agent_token: str = "",
    agent_tokens: str = "",
) -> Any:
    settings = Settings(
        _env_file=None,
        TM_BASIC_AUTH_USER="admin",
        TM_BASIC_AUTH_PASSWORD="secret",
        TM_AGENT_TOKEN=agent_token,
        TM_AGENT_TOKENS=agent_tokens,
    )
    return create_app(settings)


def test_sanitize_container_attrs_strips_env_secrets_and_extracts_tunnel_uuid() -> None:
    token_payload = base64.b64encode(json.dumps({"t": "uuid-sidecar-1"}).encode()).decode()
    app_attrs = {
        "Id": "abcdef1234567890fedcba",
        "Name": "/anywebalert-stage-web-1",
        "State": {"Status": "running"},
        "Config": {
            "Image": "ghcr.io/example/anywebalert:latest",
            "Env": ["DATABASE_URL=postgres://user:supersecret@db/prod", "API_KEY=sk-live-999"],
            "Cmd": ["--secret-flag", "topsecret"],
            "Labels": {
                lbl.COMPOSE_PROJECT: "anywebalert-stage",
                lbl.COMPOSE_SERVICE: "web",
                "custom.secret": "should-not-leak",
            },
            "ExposedPorts": {"5560/tcp": {}},
        },
        "NetworkSettings": {
            "Networks": {"anywebalert-stage_default": {}},
            "Ports": {"5560/tcp": None},
        },
    }
    cf_attrs = {
        "Id": "111122223333444455556666",
        "Name": "/cftunnel-anywebalert-stage-web",
        "State": {"Status": "running"},
        "Config": {
            "Image": "cloudflare/cloudflared:2026.8.3",
            "Env": [f"TUNNEL_TOKEN={token_payload}"],
            "Labels": {
                lbl.MANAGED: "true",
                lbl.TARGET_PROJECT: "anywebalert-stage",
                lbl.TARGET_SERVICE: "web",
            },
        },
        "NetworkSettings": {"Networks": {"anywebalert-stage_default": {}}},
    }

    sanitized_app = sanitize_container_attrs(app_attrs)
    serialized_app = json.dumps(sanitized_app.model_dump())
    assert "supersecret" not in serialized_app
    assert "sk-live-999" not in serialized_app
    assert "topsecret" not in serialized_app
    assert "should-not-leak" not in serialized_app
    assert sanitized_app.project == "anywebalert-stage"
    assert sanitized_app.service == "web"
    assert sanitized_app.ports == [5560]
    assert sanitized_app.is_cloudflared is False
    assert sanitized_app.tunnel_uuid is None

    sanitized_cf = sanitize_container_attrs(cf_attrs)
    serialized_cf = json.dumps(sanitized_cf.model_dump())
    assert token_payload not in serialized_cf
    assert sanitized_cf.is_cloudflared is True
    assert sanitized_cf.managed_by_tm is True
    assert sanitized_cf.tunnel_uuid == "uuid-sidecar-1"
    assert sanitized_cf.target_project == "anywebalert-stage"


def test_protocol_validators_reject_unsafe_inputs() -> None:
    assert is_valid_host_id("161H")
    assert is_valid_host_id("mac-studio.local")
    assert not is_valid_host_id("")
    assert not is_valid_host_id("161H::spoof")
    assert not is_valid_host_id("161H--spoof")
    assert not is_valid_host_id("../etc")
    assert not is_valid_host_id("host with spaces")

    assert is_allowed_cloudflared_image("cloudflare/cloudflared:2026.8.3")
    assert is_allowed_cloudflared_image("docker.io/cloudflare/cloudflared:latest")
    assert is_allowed_cloudflared_image("cloudflare/cloudflared@sha256:" + ("a" * 64))
    assert not is_allowed_cloudflared_image("alpine:latest")
    assert not is_allowed_cloudflared_image("evil.registry/cloudflare/cloudflared:latest")

    assert is_valid_sidecar_name("cftunnel-medtech-web")
    assert not is_valid_sidecar_name("postgres-db")
    assert not is_valid_sidecar_name("cftunnel-")


def test_authenticate_agent_token_enforces_pinned_and_shared_rules() -> None:
    # Disabled (fail-closed)
    assert not authenticate_agent_token(
        "anything", "161H", shared_token="", per_host_tokens={}
    ).authorized

    # Per-host pinned token matches its host and rejects spoofing
    pinned_ok = authenticate_agent_token(
        "secret-161", "161H", shared_token="", per_host_tokens={"161H": "secret-161"}
    )
    assert pinned_ok.authorized is True
    assert pinned_ok.pinned_host_id == "161H"

    pinned_no_header = authenticate_agent_token(
        "secret-161", None, shared_token="", per_host_tokens={"161H": "secret-161"}
    )
    assert pinned_no_header.authorized is True
    assert pinned_no_header.pinned_host_id == "161H"

    spoofed = authenticate_agent_token(
        "secret-161", "070R", shared_token="", per_host_tokens={"161H": "secret-161"}
    )
    assert spoofed.authorized is False

    # Shared token works with valid host_id or deferred hello host_id, rejects invalid host_id
    shared_ok = authenticate_agent_token(
        "fleet-secret", "070R", shared_token="fleet-secret", per_host_tokens={}
    )
    assert shared_ok.authorized is True
    assert shared_ok.pinned_host_id is None
    assert shared_ok.requested_host_id == "070R"

    shared_deferred = authenticate_agent_token(
        "fleet-secret", None, shared_token="fleet-secret", per_host_tokens={}
    )
    assert shared_deferred.authorized is True
    assert shared_deferred.requested_host_id is None

    shared_bad_host = authenticate_agent_token(
        "fleet-secret", "bad::host", shared_token="fleet-secret", per_host_tokens={}
    )
    assert shared_bad_host.authorized is False


def test_ws_agent_rejects_when_disabled_or_unauthorized(monkeypatch: pytest.MonkeyPatch) -> None:
    registry = AgentRegistry()
    monkeypatch.setattr(deps, "_agent_registry", registry)

    # Disabled agent auth -> fail-closed
    with TestClient(_make_app()) as client:
        with (
            pytest.raises(WebSocketDisconnect),
            client.websocket_connect("/ws/agent", headers={"Authorization": "Bearer any-token"}),
        ):
            pass
        res = client.get("/api/v1/agents", auth=("admin", "secret"))
        assert res.status_code == 200
        assert res.json() == {"enabled": False, "agents": [], "total": 0}

    # Wrong token -> rejected
    with TestClient(_make_app(agent_token="fleet-secret")) as client:
        with (
            pytest.raises(WebSocketDisconnect),
            client.websocket_connect("/ws/agent", headers={"Authorization": "Bearer wrong-token"}),
        ):
            pass
        # Missing Basic Auth on /api/v1/agents -> 401
        assert client.get("/api/v1/agents").status_code == 401


def test_ws_agent_rejects_pinned_host_spoofing_in_hello(monkeypatch: pytest.MonkeyPatch) -> None:
    registry = AgentRegistry()
    monkeypatch.setattr(deps, "_agent_registry", registry)

    app = _make_app(agent_tokens="161H=secret-161,070R=secret-070")
    with (
        TestClient(app) as client,
        client.websocket_connect("/ws/agent", headers={"Authorization": "Bearer secret-161"}) as ws,
    ):
        ws.send_json(
            AgentHello(host_id="070R", arch="linux_amd64", public_ip="152.53.135.70").model_dump()
        )
        with pytest.raises(WebSocketDisconnect) as exc_info:
            ws.receive_json()
        assert exc_info.value.code == 1008

    assert registry.list_agents() == []


def test_ws_agent_lifecycle_inventory_heartbeat_and_agents_endpoint(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    registry = AgentRegistry()
    monkeypatch.setattr(deps, "_agent_registry", registry)

    app = _make_app(agent_tokens="161H=secret-161")
    container = sanitize_container_attrs(
        {
            "Id": "aaaabbbbccccddddeeee",
            "Name": "/anywebalert-stage-api-1",
            "State": {"Status": "running"},
            "Config": {
                "Image": "anywebalert:latest",
                "Labels": {
                    lbl.COMPOSE_PROJECT: "anywebalert-stage",
                    lbl.COMPOSE_SERVICE: "api",
                },
                "ExposedPorts": {"5561/tcp": {}},
            },
            "NetworkSettings": {"Networks": {"anywebalert-stage_default": {}}},
        }
    )

    with TestClient(app) as client:
        with client.websocket_connect(
            "/ws/agent",
            headers={
                "Authorization": "Bearer secret-161",
                "X-Dockflare-Host-Id": "161H",
            },
        ) as ws:
            ws.send_json(
                AgentHello(
                    host_id="161H",
                    arch="linux_amd64",
                    public_ip="98.40.139.139",
                    hostname="home-161",
                ).model_dump()
            )
            ws.send_json(
                AgentInventory(
                    containers=[container],
                    collected_at="2026-12-13T18:30:00+00:00",
                ).model_dump()
            )
            ws.send_json({"type": "heartbeat", "ts": "2026-12-13T18:30:01+00:00"})
            ack = ws.receive_json()
            assert ack["type"] == "heartbeat_ack"

            resp = client.get("/api/v1/agents", auth=("admin", "secret"))
            assert resp.status_code == 200
            body = resp.json()
            assert body["enabled"] is True
            assert body["total"] == 1
            assert body["agents"][0]["host_id"] == "161H"
            assert body["agents"][0]["arch"] == "amd64"
            assert body["agents"][0]["public_ip"] == "98.40.139.139"
            assert body["agents"][0]["container_count"] == 1
            assert body["agents"][0]["project_count"] == 1

        # After disconnect, agent is cleanly removed
        resp_after = client.get("/api/v1/agents", auth=("admin", "secret"))
        assert resp_after.json()["total"] == 0


@pytest.mark.asyncio
async def test_agent_registry_rpc_roundtrip_reconnect_safety_and_errors() -> None:
    registry = AgentRegistry()

    class FakeWebSocket:
        def __init__(self) -> None:
            self.sent: list[dict[str, Any]] = []
            self.closed = False

        async def send_json(self, data: dict[str, Any]) -> None:
            self.sent.append(data)

        async def close(self, code: int = 1000, reason: str = "") -> None:
            self.closed = True

    ws1 = FakeWebSocket()
    agent1 = ConnectedAgent(
        host_id="161H",
        arch="amd64",
        public_ip="98.40.139.139",
        hostname="home-161",
        agent_version="0.1.0",
        websocket=ws1,  # type: ignore[arg-type]
    )
    await registry.register(agent1)

    # Successful RPC round-trip
    rpc_task = asyncio.create_task(
        registry.send_command("161H", "sync_inventory", {}, timeout_seconds=2.0)
    )
    await asyncio.sleep(0)
    assert len(ws1.sent) == 1
    req_id = ws1.sent[0]["request_id"]
    registry.resolve_command(AgentCommandResult(request_id=req_id, ok=True, data={"synced": True}))
    assert await rpc_task == {"synced": True}

    # Agent returns error -> raises AgentCommandError
    err_task = asyncio.create_task(
        registry.send_command("161H", "remove_sidecar", {"tunnel_id": "t1"}, timeout_seconds=2.0)
    )
    await asyncio.sleep(0)
    req_id2 = ws1.sent[1]["request_id"]
    registry.resolve_command(
        AgentCommandResult(request_id=req_id2, ok=False, error="Refused non-managed container")
    )
    with pytest.raises(AgentCommandError, match="Refused non-managed container"):
        await err_task

    # Reconnect replaces ws1 and stale ws1 unregister does NOT drop agent2
    ws2 = FakeWebSocket()
    agent2 = ConnectedAgent(
        host_id="161H",
        arch="amd64",
        public_ip="98.40.139.139",
        hostname="home-161",
        agent_version="0.1.0",
        websocket=ws2,  # type: ignore[arg-type]
    )
    await registry.register(agent2)
    assert ws1.closed is True
    registry.unregister("161H", ws1)  # type: ignore[arg-type]
    assert registry.get_agent("161H") is agent2

    # Missing agent raises AgentUnavailableError
    with pytest.raises(AgentUnavailableError, match="070R"):
        await registry.send_command("070R", "sync_inventory", {}, timeout_seconds=1.0)
