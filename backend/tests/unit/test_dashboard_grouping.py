"""Tests for dashboard IP + machine grouping metadata."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient

import app.api.v1.dashboard as dashboard_api
from app.clients.cloudflare.fake import FakeCloudflareClient
from app.clients.docker.fake import FakeDockerClient
from app.config import Settings
from app.core import labels as lbl
from app.main import create_app
from app.services.cf_tunnel_cache import CloudflareTunnelCache


class ConnectedFakeCF(FakeCloudflareClient):
    def __init__(self) -> None:
        super().__init__()
        self._conns: dict[str, list[dict[str, Any]]] = {}

    def set_connections(self, tunnel_id: str, connectors: list[dict[str, Any]]) -> None:
        self._conns[tunnel_id] = connectors

    async def get_tunnel_connections(self, account_id: str, tunnel_id: str) -> list[dict[str, Any]]:
        return self._conns.get(tunnel_id, [])


@pytest.mark.asyncio
async def test_dashboard_groups_home_ip_machines_and_inventory_hosts(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    cf = ConnectedFakeCF()
    cf.seed_account("acc-1", "Main")
    local_tun = await cf.create_tunnel("acc-1", "local-app")
    lan_tun = await cf.create_tunnel("acc-1", "181h-dockflare")
    remote_tun = await cf.create_tunnel("acc-1", "soprolink")
    remote_inferred_df = await cf.create_tunnel("acc-1", "053r-dockflare")
    remote_inferred_app = await cf.create_tunnel("acc-1", "anywebalert")
    await cf.create_tunnel("acc-1", "stale-app")

    cf.set_connections(
        local_tun["id"],
        [{"arch": "linux_amd64", "conns": [{"origin_ip": "98.40.139.139", "colo_name": "ORD"}]}],
    )
    cf.set_connections(
        lan_tun["id"],
        [{"arch": "linux_amd64", "conns": [{"origin_ip": "98.40.139.139", "colo_name": "ORD"}]}],
    )
    cf.set_connections(
        remote_tun["id"],
        [{"arch": "linux_amd64", "conns": [{"origin_ip": "152.53.135.70", "colo_name": "FRA"}]}],
    )
    cf.set_connections(
        remote_inferred_df["id"],
        [{"arch": "linux_amd64", "conns": [{"origin_ip": "62.83.124.53", "colo_name": "FRA"}]}],
    )
    cf.set_connections(
        remote_inferred_app["id"],
        [{"arch": "linux_amd64", "conns": [{"origin_ip": "62.83.124.53", "colo_name": "FRA"}]}],
    )

    docker = FakeDockerClient()
    docker.seed_container(
        id="web-container-id-1234",
        name="demo-web-1",
        image="nginx:alpine",
        labels={lbl.COMPOSE_PROJECT: "demo", lbl.COMPOSE_SERVICE: "web"},
        networks=["demo_default"],
        exposed_ports=[8080],
    )
    docker.seed_container(
        id="sidecar-id-1234",
        name="cftunnel-demo-web",
        image="cloudflare/cloudflared:2026.8.3",
        labels={
            lbl.TUNNEL_CF_ID: local_tun["id"],
            lbl.TARGET_PROJECT: "demo",
            lbl.MANAGED: "true",
        },
        networks=["demo_default"],
    )

    # Simulate deployment on 171H behind shared home public IP 98.40.139.139
    (tmp_path / "deployment-https.json").write_text(json.dumps({"ip": "192.168.0.171"}))
    settings = Settings(
        _env_file=None,
        TM_BASIC_AUTH_USER="admin",
        TM_BASIC_AUTH_PASSWORD="secret",
        db_path=str(tmp_path / "tm.db"),
    )

    monkeypatch.setattr(dashboard_api, "get_cf_client", lambda: cf)
    monkeypatch.setattr(dashboard_api, "get_docker_client", lambda: docker)
    monkeypatch.setattr(dashboard_api, "get_cf_tunnel_cache", lambda: CloudflareTunnelCache())
    monkeypatch.setattr(dashboard_api, "get_settings", lambda: settings)
    monkeypatch.setattr(dashboard_api, "get_local_arch", lambda: "linux_amd64")

    async def fake_ip(*, force: bool = False) -> str:
        return "98.40.139.139"

    monkeypatch.setattr(dashboard_api, "get_local_public_ip", fake_ip)
    monkeypatch.setattr(
        dashboard_api,
        "load_inventory_map",
        lambda: {"192.168.0.171": "171H", "152.53.135.70": "070R"},
    )

    app = create_app(settings)
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        auth=("admin", "secret"),
    ) as client:
        resp = await client.get("/api/v1/dashboard")

    assert resp.status_code == 200
    body = resp.json()
    assert body["local_host_id"] == "171H"
    assert body["local_arch"] == "amd64"
    assert body["local_machine_key"] == "98.40.139.139::171H"

    tunnels_by_name = {t["name"]: t for t in body["tunnels"]}
    assert tunnels_by_name["local-app"]["machine_key"] == "98.40.139.139::171H"
    assert tunnels_by_name["local-app"]["has_local_sidecar"] is True
    assert tunnels_by_name["181h-dockflare"]["machine_key"] == "98.40.139.139::181H"
    assert tunnels_by_name["181h-dockflare"]["host_label"] == "181H"
    assert tunnels_by_name["181h-dockflare"]["has_local_sidecar"] is False
    assert tunnels_by_name["soprolink"]["machine_key"] == "152.53.135.70::070R"
    assert tunnels_by_name["soprolink"]["host_label"] == "070R"
    assert tunnels_by_name["053r-dockflare"]["machine_key"] == "62.83.124.53::053R"
    assert tunnels_by_name["anywebalert"]["machine_key"] == "62.83.124.53::053R"
    assert tunnels_by_name["stale-app"]["machine_key"] == "offline"
    assert body["projects"][0]["tunnel"]["machine_key"] == "98.40.139.139::171H"
