"""Unit and protocol-loop tests for the standalone Dockflare outbound host agent."""

from __future__ import annotations

import asyncio
import base64
import contextlib
import json
from collections.abc import AsyncIterator
from typing import Any

import pytest

import app.agent.runner as agent_runner_mod
from app.agent.config import AgentSettings
from app.agent.executor import AgentCommandExecutor
from app.agent.protocol import HubCommand
from app.agent.runner import DockflareAgent
from app.core import labels as lbl


class FakeDocker:
    """In-memory mock of DockerClient for testing AgentCommandExecutor and DockflareAgent."""

    def __init__(self, containers: list[dict[str, Any]] | None = None) -> None:
        self.containers: list[dict[str, Any]] = list(containers or [])
        self.spawned: list[dict[str, Any]] = []
        self.stopped: list[str] = []
        self.removed: list[str] = []

    async def list_containers(
        self, *, all: bool = True, filters: dict[str, Any] | None = None
    ) -> list[dict[str, Any]]:
        return list(self.containers)

    async def find_by_compose(
        self, project: str, service: str | None = None
    ) -> list[dict[str, Any]]:
        matches = []
        for c in self.containers:
            clabels = (c.get("Config") or {}).get("Labels") or {}
            if clabels.get(lbl.COMPOSE_PROJECT) != project:
                continue
            if service and clabels.get(lbl.COMPOSE_SERVICE) != service:
                continue
            matches.append(c)
        return matches

    async def find_by_label(self, label: str, value: str) -> list[dict[str, Any]]:
        matches = []
        for c in self.containers:
            clabels = (c.get("Config") or {}).get("Labels") or {}
            if clabels.get(label) == value:
                matches.append(c)
        return matches

    async def spawn_cloudflared(
        self,
        *,
        name: str,
        image: str,
        token: str,
        networks: list[str],
        labels: dict[str, str],
        mem_limit: str = "128m",
    ) -> dict[str, Any]:
        entry = {
            "Id": "deadbeef1234567890abcdef",
            "Name": f"/{name}",
            "State": {"Status": "running"},
            "Config": {
                "Image": image,
                "Env": [f"TUNNEL_TOKEN={token}"],
                "Labels": {**labels, lbl.MANAGED: "true"},
            },
            "NetworkSettings": {"Networks": {net: {} for net in networks}},
        }
        self.spawned.append(entry)
        self.containers.append(entry)
        return entry

    async def stop_container(self, container_id: str, stop_timeout: int = 10) -> None:
        self.stopped.append(container_id)

    async def remove_container(self, container_id: str, force: bool = False) -> None:
        self.removed.append(container_id)
        self.containers = [c for c in self.containers if c.get("Id") != container_id]


def test_agent_settings_websocket_url_normalization() -> None:
    assert (
        AgentSettings(DOCKFLARE_HUB_URL="https://dockflare.abbrv8.com").websocket_url()
        == "wss://dockflare.abbrv8.com/ws/agent"
    )
    assert (
        AgentSettings(DOCKFLARE_HUB_URL="http://127.0.0.1:8089/").websocket_url()
        == "ws://127.0.0.1:8089/ws/agent"
    )
    assert (
        AgentSettings(DOCKFLARE_HUB_URL="wss://hub.example.com/ws/agent").websocket_url()
        == "wss://hub.example.com/ws/agent"
    )
    assert (
        AgentSettings(DOCKFLARE_HUB_URL="dockflare.abbrv8.com").websocket_url()
        == "wss://dockflare.abbrv8.com/ws/agent"
    )
    # Refuse plaintext ws:// for non-loopback Hub URLs unless explicitly opted in
    with pytest.raises(ValueError, match="plaintext ws://"):
        AgentSettings(DOCKFLARE_HUB_URL="http://dockflare.abbrv8.com").websocket_url()
    with pytest.raises(ValueError, match="plaintext ws://"):
        AgentSettings(DOCKFLARE_HUB_URL="ws://192.168.0.171:8088").websocket_url()
    assert (
        AgentSettings(
            DOCKFLARE_HUB_URL="http://192.168.0.171:8088",
            DOCKFLARE_ALLOW_INSECURE_WS=True,
        ).websocket_url()
        == "ws://192.168.0.171:8088/ws/agent"
    )
    with pytest.raises(ValueError, match="DOCKFLARE_HUB_URL"):
        AgentSettings(DOCKFLARE_HUB_URL="").websocket_url()


@pytest.mark.asyncio
async def test_executor_spawn_validates_image_and_name_and_resolves_networks() -> None:
    docker = FakeDocker(
        containers=[
            {
                "Id": "app111111111111",
                "Name": "/anywebalert-stage-web-1",
                "State": {"Status": "running"},
                "Config": {
                    "Image": "anywebalert:latest",
                    "Labels": {
                        lbl.COMPOSE_PROJECT: "anywebalert-stage",
                        lbl.COMPOSE_SERVICE: "web",
                    },
                },
                "NetworkSettings": {"Networks": {"anywebalert-stage_default": {}}},
            }
        ]
    )
    executor = AgentCommandExecutor(docker)

    # Disallowed arbitrary image -> rejected
    bad_img = await executor.execute(
        HubCommand(
            request_id="req-bad-img",
            action="spawn_cloudflared",
            payload={
                "name": "cftunnel-anywebalert-web",
                "image": "alpine:latest",
                "token": "tok-1",
                "tunnel_id": "tun-1",
                "tunnel_name": "anywebalert-stage",
                "project": "anywebalert-stage",
                "service": "web",
            },
        )
    )
    assert bad_img.ok is False
    assert "Disallowed cloudflared image" in (bad_img.error or "")
    assert docker.spawned == []

    # Disallowed container name -> rejected
    bad_name = await executor.execute(
        HubCommand(
            request_id="req-bad-name",
            action="spawn_cloudflared",
            payload={
                "name": "postgres-main",
                "image": "cloudflare/cloudflared:2026.8.3",
                "token": "tok-1",
                "tunnel_id": "tun-1",
                "tunnel_name": "anywebalert-stage",
                "project": "anywebalert-stage",
                "service": "web",
            },
        )
    )
    assert bad_name.ok is False
    assert "Disallowed sidecar container name" in (bad_name.error or "")
    assert docker.spawned == []

    # Disallowed host / container:* network modes -> rejected
    for bad_net in ("host", "none", "container:postgres"):
        bad_net_res = await executor.execute(
            HubCommand(
                request_id=f"req-bad-net-{bad_net}",
                action="spawn_cloudflared",
                payload={
                    "name": "cftunnel-anywebalert-web",
                    "image": "cloudflare/cloudflared:2026.8.3",
                    "token": "tok-1",
                    "tunnel_id": "tun-1",
                    "tunnel_name": "anywebalert-stage",
                    "project": "anywebalert-stage",
                    "service": "web",
                    "networks": [bad_net],
                },
            )
        )
        assert bad_net_res.ok is False
        assert "Disallowed Docker network mode" in (bad_net_res.error or "")
    assert docker.spawned == []

    # Valid spawn resolves Compose network and attaches labels
    ok_res = await executor.execute(
        HubCommand(
            request_id="req-ok",
            action="spawn_cloudflared",
            payload={
                "name": "cftunnel-anywebalert-web",
                "image": "cloudflare/cloudflared:2026.8.3",
                "token": "tok-1",
                "tunnel_id": "tun-1",
                "tunnel_name": "anywebalert-stage",
                "project": "anywebalert-stage",
                "service": "web",
                "compose_project": "anywebalert-stage",
            },
        )
    )
    assert ok_res.ok is True
    assert ok_res.data["sidecar_container_id"] == "deadbeef1234"
    assert ok_res.data["networks"] == ["anywebalert-stage_default"]
    assert len(docker.spawned) == 1


@pytest.mark.asyncio
async def test_executor_remove_sidecar_refuses_non_cloudflared_containers() -> None:
    token_val = base64.b64encode(json.dumps({"t": "tun-1"}).encode()).decode()
    docker = FakeDocker(
        containers=[
            {
                "Id": "db-container-id-1234",
                "Name": "/postgres-prod",
                "State": {"Status": "running"},
                "Config": {
                    "Image": "postgres:16-alpine",
                    # Even if someone tampered with the label on a DB container, refuse removal!
                    "Labels": {lbl.TUNNEL_CF_ID: "tun-1", lbl.MANAGED: "true"},
                },
                "NetworkSettings": {"Networks": {"prod_default": {}}},
            },
            {
                "Id": "cf-sidecar-id-987654",
                "Name": "/cftunnel-prod-web",
                "State": {"Status": "running"},
                "Config": {
                    "Image": "cloudflare/cloudflared:2026.8.3",
                    "Env": [f"TUNNEL_TOKEN={token_val}"],
                    "Labels": {
                        lbl.TUNNEL_CF_ID: "tun-1",
                        lbl.MANAGED: "true",
                        lbl.TARGET_PROJECT: "prod",
                        lbl.TARGET_SERVICE: "web",
                    },
                },
                "NetworkSettings": {"Networks": {"prod_default": {}}},
            },
        ]
    )
    executor = AgentCommandExecutor(docker)

    res = await executor.execute(
        HubCommand(
            request_id="req-rm",
            action="remove_sidecar",
            payload={"tunnel_id": "tun-1"},
        )
    )

    assert res.ok is True
    assert res.data["removed_ids"] == ["cf-sidecar-i"]
    assert res.data["project"] == "prod"
    assert res.data["service"] == "web"
    assert res.data["networks"] == ["prod_default"]
    assert docker.stopped == ["cf-sidecar-id-987654"]
    assert docker.removed == ["cf-sidecar-id-987654"]
    # Postgres container MUST remain untouched
    assert [c["Id"] for c in docker.containers] == ["db-container-id-1234"]


@pytest.mark.asyncio
async def test_dockflare_agent_run_once_sends_hello_inventory_and_handles_rpc(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def _fake_ip() -> str:
        return "98.40.139.139"

    monkeypatch.setattr(agent_runner_mod, "get_local_public_ip", _fake_ip)
    monkeypatch.setattr(agent_runner_mod, "get_local_arch", lambda: "linux_amd64")

    docker = FakeDocker(
        containers=[
            {
                "Id": "app111111111111",
                "Name": "/anywebalert-stage-web-1",
                "State": {"Status": "running"},
                "Config": {
                    "Image": "anywebalert:latest",
                    "Env": ["SECRET=do-not-transmit"],
                    "Labels": {
                        lbl.COMPOSE_PROJECT: "anywebalert-stage",
                        lbl.COMPOSE_SERVICE: "web",
                    },
                    "ExposedPorts": {"5560/tcp": {}},
                },
                "NetworkSettings": {"Networks": {"anywebalert-stage_default": {}}},
            }
        ]
    )

    sent_frames: list[dict[str, Any]] = []
    inbox: asyncio.Queue[str] = asyncio.Queue()
    stop_event = asyncio.Event()

    class FakeWS:
        async def send(self, message: str) -> None:
            parsed = json.loads(message)
            sent_frames.append(parsed)
            # Once initial hello + inventory arrive, push a spawn_cloudflared command
            if len(sent_frames) == 2:
                await inbox.put(
                    HubCommand(
                        request_id="rpc-spawn-1",
                        action="spawn_cloudflared",
                        payload={
                            "name": "cftunnel-anywebalert-stage-web",
                            "image": "cloudflare/cloudflared:2026.8.3",
                            "token": base64.b64encode(
                                json.dumps({"t": "tun-99"}).encode()
                            ).decode(),
                            "tunnel_id": "tun-99",
                            "tunnel_name": "anywebalert-stage",
                            "project": "anywebalert-stage",
                            "service": "web",
                            "compose_project": "anywebalert-stage",
                        },
                    ).model_dump_json()
                )
            # Stop right after the post-RPC updated inventory is pushed
            if len(sent_frames) == 4:
                stop_event.set()

        async def recv(self) -> str:
            return await inbox.get()

    captured_headers: dict[str, str] = {}

    @contextlib.asynccontextmanager
    async def fake_connect(url: str, **kwargs: Any) -> AsyncIterator[FakeWS]:
        captured_headers.update(kwargs.get("additional_headers", {}))
        assert url == "wss://hub.example.com/ws/agent"
        yield FakeWS()

    settings = AgentSettings(
        DOCKFLARE_HUB_URL="https://hub.example.com",
        DOCKFLARE_AGENT_TOKEN="secret-161",
        DOCKFLARE_HOST_ID="161H",
        DOCKFLARE_HEARTBEAT_INTERVAL=60.0,
        DOCKFLARE_SYNC_INTERVAL=60.0,
    )
    agent = DockflareAgent(
        settings=settings,
        docker=docker,
        connect_fn=fake_connect,
        enable_docker_events=False,
    )

    await agent.run_once(stop_event=stop_event)

    assert captured_headers == {
        "Authorization": "Bearer secret-161",
        "X-Dockflare-Host-Id": "161H",
    }
    assert [f["type"] for f in sent_frames] == [
        "hello",
        "inventory",
        "command_result",
        "inventory",
    ]
    assert sent_frames[0]["host_id"] == "161H"
    assert sent_frames[0]["public_ip"] == "98.40.139.139"
    # Secret must never be present in transmitted inventory
    assert "do-not-transmit" not in json.dumps(sent_frames)
    assert len(sent_frames[1]["containers"]) == 1
    assert sent_frames[2]["ok"] is True
    assert sent_frames[2]["request_id"] == "rpc-spawn-1"
    # Second inventory now includes the newly spawned sidecar with extracted tunnel_uuid!
    assert len(sent_frames[3]["containers"]) == 2
    assert any(c["tunnel_uuid"] == "tun-99" for c in sent_frames[3]["containers"])
