"""Tests for FastAPI domain error handlers, zone resolution, and sidecar discovery."""

from __future__ import annotations

import base64
import json
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient

import app.api.v1.zones as zones_api
from app.config import Settings
from app.core import labels as lbl
from app.core.errors import (
    AgentCommandError,
    AgentUnavailableError,
    CFAPIError,
    ConflictError,
    DockerError,
    NotFoundError,
    TMError,
)
from app.main import create_app
from app.services.dns_sync import resolve_zone_id
from app.services.sidecar_discovery import discover_local_sidecars


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("exc", "expected_status", "expected_snippet"),
    [
        (NotFoundError("tunnel", "tun-1"), 404, "tunnel tun-1 not found"),
        (ConflictError("already exists"), 409, "already exists"),
        (CFAPIError(1013, "duplicate tunnel name"), 502, "duplicate tunnel name"),
        (DockerError("daemon unavailable"), 502, "daemon unavailable"),
        (
            AgentUnavailableError("Agent '161H' is not connected"),
            503,
            "Agent '161H' is not connected",
        ),
        (AgentCommandError("Sidecar spawn failed"), 502, "Sidecar spawn failed"),
        (TMError("internal domain issue"), 500, "internal domain issue"),
    ],
)
async def test_tm_error_handlers_map_to_http_status(
    monkeypatch: pytest.MonkeyPatch,
    exc: TMError,
    expected_status: int,
    expected_snippet: str,
) -> None:
    cf = AsyncMock()
    cf.list_accounts.side_effect = exc
    monkeypatch.setattr(zones_api, "get_cf_client", lambda: cf)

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
        resp = await client.get("/api/v1/zones")

    assert resp.status_code == expected_status
    assert expected_snippet in resp.json()["detail"]


@pytest.mark.asyncio
async def test_list_zones_returns_502_when_no_cf_accounts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cf = AsyncMock()
    cf.list_accounts.return_value = []
    monkeypatch.setattr(zones_api, "get_cf_client", lambda: cf)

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
        resp = await client.get("/api/v1/zones")

    assert resp.status_code == 502
    assert "No Cloudflare accounts" in resp.json()["detail"]


def test_resolve_zone_id_handles_nested_and_wildcard_hostnames() -> None:
    zones = {"example.com": "z1", "sub.example.com": "z2"}
    assert resolve_zone_id("app.example.com", zones) == "z1"
    assert resolve_zone_id("api.sub.example.com", zones) == "z2"
    assert resolve_zone_id("*.example.com", zones) == "z1"
    assert resolve_zone_id("other.org", zones) is None


def test_discover_local_sidecars_from_label_cmd_and_env() -> None:
    token_cmd = base64.b64encode(json.dumps({"t": "uuid-cmd"}).encode()).decode()
    token_env = base64.b64encode(json.dumps({"t": "uuid-env"}).encode()).decode()
    containers = [
        {
            "Name": "/cftunnel-label",
            "State": {"Status": "running"},
            "Config": {
                "Image": "cloudflare/cloudflared:2026.8.3",
                "Labels": {lbl.TUNNEL_CF_ID: "uuid-label", lbl.TARGET_PROJECT: "proj-a"},
            },
            "NetworkSettings": {"Networks": {"proj-a_default": {}}},
        },
        {
            "Name": "/cftunnel-cmd",
            "State": {"Status": "running"},
            "Config": {
                "Image": "cloudflare/cloudflared:2026.8.3",
                "Cmd": ["tunnel", "run", "--token", token_cmd],
                "Labels": {lbl.COMPOSE_PROJECT: "proj-b"},
            },
            "NetworkSettings": {"Networks": {"bridge": {}, "proj-b_net": {}}},
        },
        {
            "Name": "/cftunnel-env",
            "State": {"Status": "exited"},
            "Config": {
                "Image": "cloudflare/cloudflared:2026.8.3",
                "Env": [f"TUNNEL_TOKEN={token_env}"],
                "Labels": {lbl.COMPOSE_PROJECT: "proj-c"},
            },
            "NetworkSettings": {"Networks": {"bridge": {}}},
        },
        {
            "Name": "/nginx-app",
            "State": {"Status": "running"},
            "Config": {"Image": "nginx:alpine", "Labels": {}},
            "NetworkSettings": {"Networks": {"bridge": {}}},
        },
    ]

    found = discover_local_sidecars(containers)

    assert set(found.keys()) == {"uuid-label", "uuid-cmd", "uuid-env"}
    assert found["uuid-label"]["project"] == "proj-a"
    assert found["uuid-cmd"]["networks"] == ["proj-b_net"]
    assert found["uuid-env"]["status"] == "exited"
