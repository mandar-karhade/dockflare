"""Tests verifying shared tunnel caching across endpoints and client shutdown."""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient

import app.api.deps as deps
import app.api.v1.containers as containers_api
import app.api.v1.tunnels as tunnels_api
from app.clients.cloudflare.fake import FakeCloudflareClient
from app.clients.docker.fake import FakeDockerClient
from app.config import Settings
from app.main import create_app
from app.services.cf_tunnel_cache import CloudflareTunnelCache


class CountingCFClient(FakeCloudflareClient):
    def __init__(self) -> None:
        super().__init__()
        self.config_calls = 0
        self.connection_calls = 0
        self.list_tunnels_calls = 0

    async def list_tunnels(self, account_id: str) -> list[dict[str, object]]:
        self.list_tunnels_calls += 1
        return await super().list_tunnels(account_id)

    async def get_tunnel_config(self, account_id: str, tunnel_id: str) -> dict[str, object]:
        self.config_calls += 1
        return await super().get_tunnel_config(account_id, tunnel_id)

    async def get_tunnel_connections(
        self, account_id: str, tunnel_id: str
    ) -> list[dict[str, object]]:
        self.connection_calls += 1
        return await super().get_tunnel_connections(account_id, tunnel_id)


@pytest.mark.asyncio
async def test_containers_and_tunnels_endpoints_reuse_shared_cf_cache(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cf = CountingCFClient()
    cf.seed_account("acc-1", "Main")
    tunnel = await cf.create_tunnel("acc-1", "demo")
    await cf.update_tunnel_config(
        "acc-1",
        tunnel["id"],
        {
            "ingress": [
                {"hostname": "app.example.com", "service": "http://web:8080"},
                {"service": "http_status:404"},
            ]
        },
    )

    docker = FakeDockerClient()
    docker.seed_container(
        id="abcdef1234567890",
        name="demo-web-1",
        image="nginx:alpine",
        labels={
            "com.docker.compose.project": "demo",
            "com.docker.compose.service": "web",
        },
        networks=["demo_default"],
        exposed_ports=[8080],
    )

    cache = CloudflareTunnelCache()
    monkeypatch.setattr(containers_api, "get_cf_client", lambda: cf)
    monkeypatch.setattr(containers_api, "get_cf_tunnel_cache", lambda: cache)
    monkeypatch.setattr(containers_api, "get_docker_client", lambda: docker)
    monkeypatch.setattr(tunnels_api, "get_cf_client", lambda: cf)
    monkeypatch.setattr(tunnels_api, "get_cf_tunnel_cache", lambda: cache)
    monkeypatch.setattr(deps, "get_docker_client", lambda: docker)

    async def fake_ip(*, force: bool = False) -> str:
        return "203.0.113.42"

    monkeypatch.setattr(tunnels_api, "get_local_public_ip", fake_ip)

    settings = Settings(
        _env_file=None,
        TM_BASIC_AUTH_USER="admin",
        TM_BASIC_AUTH_PASSWORD="secret",
    )
    app = create_app(settings)
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        auth=("admin", "secret"),
    ) as client:
        first_tunnels = await client.get("/api/v1/tunnels")
        first_containers = await client.get("/api/v1/containers")
        second_containers = await client.get("/api/v1/containers")

    assert first_tunnels.status_code == 200
    assert first_tunnels.json()["total"] == 1
    assert first_containers.status_code == 200
    assert second_containers.status_code == 200
    web_entry = first_containers.json()["projects"]["demo"][0]
    assert web_entry["assigned_routes"] == ["app.example.com"]

    # Cache populated once by /tunnels and reused by both /containers calls.
    assert cf.list_tunnels_calls == 1
    assert cf.config_calls == 1
    assert cf.connection_calls == 1


@pytest.mark.asyncio
async def test_lifespan_closes_initialized_clients(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_cf = AsyncMock()
    fake_docker = AsyncMock()
    monkeypatch.setattr(deps, "_cf_client", fake_cf)
    monkeypatch.setattr(deps, "_docker_client", fake_docker)

    settings = Settings(
        _env_file=None,
        TM_BASIC_AUTH_USER="admin",
        TM_BASIC_AUTH_PASSWORD="secret",
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        fake_cf.close.assert_not_awaited()
        fake_docker.close.assert_not_awaited()

    fake_cf.close.assert_awaited_once()
    fake_docker.close.assert_awaited_once()
    assert deps._cf_client is None
    assert deps._docker_client is None
