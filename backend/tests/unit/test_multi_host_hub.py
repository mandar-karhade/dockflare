"""Tests for multi-host dashboard merging and Agent-routed tunnel CRUD operations."""

from __future__ import annotations

from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient

import app.api.deps as deps
import app.api.v1.dashboard as dashboard_api
import app.api.v1.tunnels as tunnels_api
from app.agent.protocol import sanitize_container_attrs
from app.clients.cloudflare.fake import FakeCloudflareClient
from app.clients.docker.fake import FakeDockerClient
from app.config import Settings
from app.core import labels as lbl
from app.main import create_app
from app.services.agent_registry import AgentRegistry, ConnectedAgent
from app.services.cf_tunnel_cache import CloudflareTunnelCache


class _ConnectedFakeCF(FakeCloudflareClient):
    def __init__(self) -> None:
        super().__init__()
        self._conns: dict[str, list[dict[str, Any]]] = {}

    def add_connection(self, tunnel_id: str, origin_ip: str, arch: str) -> None:
        self._conns.setdefault(tunnel_id, []).append(
            {"arch": arch, "conns": [{"origin_ip": origin_ip, "colo_name": "DFW"}]}
        )

    async def get_tunnel_connections(self, account_id: str, tunnel_id: str) -> list[dict[str, Any]]:
        return self._conns.get(tunnel_id, [])


class _DummyWS:
    async def send_json(self, data: dict[str, Any]) -> None:
        pass

    async def close(self, code: int = 1000, reason: str = "") -> None:
        pass


def _make_settings(tmp_path: Path, *, docker_host: str = "tcp://socket-proxy:2375") -> Settings:
    return Settings(
        _env_file=None,
        TM_BASIC_AUTH_USER="admin",
        TM_BASIC_AUTH_PASSWORD="secret",
        TM_AGENT_TOKEN="fleet-secret",
        docker_host=docker_host,
        db_path=str(tmp_path / "tm.db"),
    )


@pytest.mark.asyncio
async def test_dashboard_merges_local_and_connected_agent_projects_without_collisions(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    cf = _ConnectedFakeCF()
    cf.seed_account("acc-1", "Test Account")
    awa_tun = await cf.create_tunnel("acc-1", "anywebalert-stage")
    cf.add_connection(awa_tun["id"], "98.40.139.139", "linux_amd64")
    await cf.update_tunnel_config(
        "acc-1",
        awa_tun["id"],
        {
            "ingress": [
                {"hostname": "dev-app.anywebalert.com", "service": "http://web:5560"},
                {"service": "http_status:404"},
            ]
        },
    )

    fallback_tun = await cf.create_tunnel("acc-1", "053r-dockflare")
    cf.add_connection(fallback_tun["id"], "62.83.124.53", "linux_amd64")

    # Local Hub has a project named "dockflare"
    local_docker = FakeDockerClient()
    local_docker.seed_container(
        id="local-df-111111111111",
        name="dockflare-frontend-1",
        image="dockflare-frontend:latest",
        labels={lbl.COMPOSE_PROJECT: "dockflare", lbl.COMPOSE_SERVICE: "frontend"},
        exposed_ports=[80],
        networks=["dockflare_internal"],
    )

    # Remote connected Agent 161H (sharing home IP 98.40.139.139!) has:
    # - "anywebalert-stage" with BOTH exposed web AND unexposed db + its cloudflared sidecar
    # - "dockflare" (same project name as Hub — must NOT collide!)
    # - "internal-only" (unexposed project with NO tunnel!)
    registry = AgentRegistry()
    agent_161 = ConnectedAgent(
        host_id="161H",
        arch="amd64",
        public_ip="98.40.139.139",
        hostname="home-161",
        agent_version="0.1.0",
        websocket=_DummyWS(),  # type: ignore[arg-type]
        containers=[
            sanitize_container_attrs(
                {
                    "Id": "awa-web-111111111111",
                    "Name": "/anywebalert-stage-web-1",
                    "State": {"Status": "running"},
                    "Config": {
                        "Image": "anywebalert-web:latest",
                        "Labels": {
                            lbl.COMPOSE_PROJECT: "anywebalert-stage",
                            lbl.COMPOSE_SERVICE: "web",
                        },
                        "ExposedPorts": {"5560/tcp": {}},
                    },
                    "NetworkSettings": {"Networks": {"anywebalert-stage_default": {}}},
                }
            ),
            sanitize_container_attrs(
                {
                    "Id": "awa-db-2222222222222",
                    "Name": "/anywebalert-stage-db-1",
                    "State": {"Status": "running"},
                    "Config": {
                        "Image": "postgres:16-alpine",
                        "Labels": {
                            lbl.COMPOSE_PROJECT: "anywebalert-stage",
                            lbl.COMPOSE_SERVICE: "db",
                        },
                        "ExposedPorts": {"5432/tcp": {}},
                    },
                    "NetworkSettings": {"Networks": {"anywebalert-stage_default": {}}},
                }
            ),
            sanitize_container_attrs(
                {
                    "Id": "awa-cf-3333333333333",
                    "Name": "/cftunnel-anywebalert-stage",
                    "State": {"Status": "running"},
                    "Config": {
                        "Image": "cloudflare/cloudflared:2026.8.3",
                        "Labels": {
                            lbl.TUNNEL_CF_ID: awa_tun["id"],
                            lbl.TARGET_PROJECT: "anywebalert-stage",
                            lbl.MANAGED: "true",
                        },
                    },
                    "NetworkSettings": {"Networks": {"anywebalert-stage_default": {}}},
                }
            ),
            sanitize_container_attrs(
                {
                    "Id": "rem-df-4444444444444",
                    "Name": "/dockflare-agent-1",
                    "State": {"Status": "running"},
                    "Config": {
                        "Image": "dockflare-agent:latest",
                        "Labels": {
                            lbl.COMPOSE_PROJECT: "dockflare",
                            lbl.COMPOSE_SERVICE: "agent",
                        },
                    },
                    "NetworkSettings": {"Networks": {"dockflare_internal": {}}},
                }
            ),
            sanitize_container_attrs(
                {
                    "Id": "rem-int-555555555555",
                    "Name": "/internal-only-redis-1",
                    "State": {"Status": "running"},
                    "Config": {
                        "Image": "redis:7-alpine",
                        "Labels": {
                            lbl.COMPOSE_PROJECT: "internal-only",
                            lbl.COMPOSE_SERVICE: "redis",
                        },
                        "ExposedPorts": {"6379/tcp": {}},
                    },
                    "NetworkSettings": {"Networks": {"internal-only_default": {}}},
                }
            ),
        ],
    )
    await registry.register(agent_161)

    settings = _make_settings(tmp_path)
    monkeypatch.setattr(dashboard_api, "get_cf_client", lambda: cf)
    monkeypatch.setattr(dashboard_api, "get_docker_client", lambda: local_docker)
    monkeypatch.setattr(dashboard_api, "get_cf_tunnel_cache", lambda: CloudflareTunnelCache())
    monkeypatch.setattr(dashboard_api, "get_settings", lambda: settings)
    monkeypatch.setattr(dashboard_api, "get_agent_registry", lambda: registry)
    monkeypatch.setattr(dashboard_api, "get_local_arch", lambda: "linux_arm64")
    monkeypatch.setattr(dashboard_api, "_resolve_local_host_id", lambda *_args: "mac")

    async def fake_ip(*, force: bool = False) -> str:
        return "98.40.139.139"

    monkeypatch.setattr(dashboard_api, "get_local_public_ip", fake_ip)
    monkeypatch.setattr(dashboard_api, "load_inventory_map", lambda: {})

    app = create_app(settings)
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        auth=("admin", "secret"),
    ) as client:
        resp = await client.get("/api/v1/dashboard")

    assert resp.status_code == 200
    data = resp.json()

    assert data["agent_auth_enabled"] is True
    assert data["has_local_docker"] is True
    assert len(data["agents"]) == 1
    assert data["agents"][0]["host_id"] == "161H"

    # Both Hub "dockflare" AND Agent 161H "dockflare" coexist without collision
    by_key = {(p["machine_key"], p["project"]): p for p in data["projects"]}
    assert ("98.40.139.139::mac", "dockflare") in by_key
    assert ("98.40.139.139::161H", "dockflare") in by_key
    assert ("98.40.139.139::161H", "internal-only") in by_key

    # anywebalert-stage on 161H has BOTH web (matched route!) AND unexposed db!
    awa = by_key[("98.40.139.139::161H", "anywebalert-stage")]
    assert awa["agent_connected"] is True
    assert awa["is_local_host"] is False
    assert awa["tunnel"]["tunnel_id"] == awa_tun["id"]
    svc_map = {c["service"]: c for c in awa["containers"] if not c["is_cloudflared"]}
    assert set(svc_map.keys()) == {"web", "db"}
    assert svc_map["web"]["hostname"] == "dev-app.anywebalert.com"
    assert svc_map["db"]["hostname"] is None

    # Non-agent tunnel on 62.83.124.53 still works via Cloudflare-only fallback
    tunnels_by_name = {t["name"]: t for t in data["tunnels"]}
    assert tunnels_by_name["anywebalert-stage"]["machine_key"] == "98.40.139.139::161H"
    assert tunnels_by_name["anywebalert-stage"]["agent_connected"] is True
    assert tunnels_by_name["053r-dockflare"]["machine_key"] == "62.83.124.53::053R"
    assert tunnels_by_name["053r-dockflare"]["agent_connected"] is False


@pytest.mark.asyncio
async def test_dashboard_hub_only_mode_skips_local_docker(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    cf = FakeCloudflareClient()
    registry = AgentRegistry()
    settings = _make_settings(tmp_path, docker_host="")

    def _boom() -> Any:
        raise AssertionError("Local Docker should not be called in Hub-only mode")

    monkeypatch.setattr(dashboard_api, "get_cf_client", lambda: cf)
    monkeypatch.setattr(dashboard_api, "get_docker_client", _boom)
    monkeypatch.setattr(dashboard_api, "get_cf_tunnel_cache", lambda: CloudflareTunnelCache())
    monkeypatch.setattr(dashboard_api, "get_settings", lambda: settings)
    monkeypatch.setattr(dashboard_api, "get_agent_registry", lambda: registry)

    async def fake_ip(*, force: bool = False) -> str:
        return "152.53.135.70"

    monkeypatch.setattr(dashboard_api, "get_local_public_ip", fake_ip)
    monkeypatch.setattr(dashboard_api, "load_inventory_map", lambda: {})

    app = create_app(settings)
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        auth=("admin", "secret"),
    ) as client:
        resp = await client.get("/api/v1/dashboard")

    assert resp.status_code == 200
    assert resp.json()["has_local_docker"] is False
    assert resp.json()["projects"] == []


@pytest.mark.asyncio
async def test_tunnel_crud_routes_sidecar_commands_to_target_agent(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    cf = FakeCloudflareClient()
    cf.seed_account("acc-1", "Test Account")
    local_docker = FakeDockerClient()
    registry = AgentRegistry()
    settings = _make_settings(tmp_path)

    agent_161 = ConnectedAgent(
        host_id="161H",
        arch="amd64",
        public_ip="98.40.139.139",
        hostname="home-161",
        agent_version="0.1.0",
        websocket=_DummyWS(),  # type: ignore[arg-type]
    )
    await registry.register(agent_161)

    rpc_calls: list[tuple[str, str, dict[str, Any]]] = []

    async def fake_send_command(
        host_id: str,
        action: str,
        payload: dict[str, Any] | None = None,
        *,
        timeout_seconds: float = 30.0,
    ) -> dict[str, Any]:
        rpc_calls.append((host_id, action, dict(payload or {})))
        if action == "spawn_cloudflared":
            return {
                "sidecar_container_id": "rem-sc-12345",
                "sidecar_name": (payload or {}).get("name", "cftunnel-remote"),
                "networks": (payload or {}).get("networks") or ["anywebalert-stage_default"],
            }
        if action == "remove_sidecar":
            return {
                "removed_ids": ["rem-sc-12345"],
                "project": "anywebalert-stage",
                "service": "web",
                "networks": ["anywebalert-stage_default"],
            }
        return {}

    monkeypatch.setattr(registry, "send_command", fake_send_command)
    monkeypatch.setattr(deps, "get_docker_client", lambda: local_docker)
    monkeypatch.setattr(deps, "get_agent_registry", lambda: registry)
    monkeypatch.setattr(deps, "get_settings", lambda: settings)
    monkeypatch.setattr(tunnels_api, "get_cf_client", lambda: cf)
    monkeypatch.setattr(tunnels_api, "get_cf_tunnel_cache", lambda: CloudflareTunnelCache())
    monkeypatch.setattr(tunnels_api, "get_settings", lambda: settings)
    monkeypatch.setattr(tunnels_api, "_current_local_host_id", AsyncMock(return_value="mac"))

    app = create_app(settings)
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        auth=("admin", "secret"),
    ) as client:
        # 1. Offline agent returns 503 BEFORE creating any CF tunnel
        offline_resp = await client.post(
            "/api/v1/tunnels",
            json={
                "name": "should-fail",
                "primary_compose_project": "demo",
                "host_id": "offline-999",
            },
        )
        assert offline_resp.status_code == 503
        assert await cf.list_tunnels("acc-1") == []

        # 2. Connected agent spawns sidecar on 161H (never touches local Docker)
        create_resp = await client.post(
            "/api/v1/tunnels",
            json={
                "name": "anywebalert-stage",
                "primary_compose_project": "anywebalert-stage",
                "host_id": "161H",
            },
        )
        assert create_resp.status_code == 200
        created = create_resp.json()
        assert created["host_id"] == "161H"
        assert created["sidecar_container_id"] == "rem-sc-12345"
        assert await local_docker.list_containers() == []
        assert rpc_calls[-1][0] == "161H"
        assert rpc_calls[-1][1] == "spawn_cloudflared"

        # Simulate agent inventory reporting the newly spawned sidecar
        tun_id = created["tunnel_id"]
        agent_161.containers = [
            sanitize_container_attrs(
                {
                    "Id": "rem-sc-1234567890",
                    "Name": "/cftunnel-anywebalert-stage",
                    "State": {"Status": "running"},
                    "Config": {
                        "Image": "cloudflare/cloudflared:2026.8.3",
                        "Labels": {lbl.TUNNEL_CF_ID: tun_id, lbl.MANAGED: "true"},
                    },
                    "NetworkSettings": {"Networks": {"anywebalert-stage_default": {}}},
                }
            )
        ]

        # 3. Recreate automatically removes on 161H and respawns on 161H with preserved networks
        recreate_resp = await client.post(f"/api/v1/tunnels/{tun_id}/recreate")
        assert recreate_resp.status_code == 200
        recreated = recreate_resp.json()
        assert recreated["host_id"] == "161H"
        assert [c[1] for c in rpc_calls[-2:]] == ["remove_sidecar", "spawn_cloudflared"]
        assert rpc_calls[-1][2]["networks"] == ["anywebalert-stage_default"]

        # Update inventory to point to new tunnel_id and delete
        new_tid = recreated["new_tunnel_id"]
        agent_161.containers[0].tunnel_uuid = new_tid
        del_resp = await client.delete(f"/api/v1/tunnels/{new_tid}")
        assert del_resp.status_code == 200
        assert rpc_calls[-1] == ("161H", "remove_sidecar", {"tunnel_id": new_tid})
