"""Exercise the HTTP handlers with a simulated Cloudflare account and Docker host."""

import json
from unittest.mock import AsyncMock, Mock

import pytest
from httpx import ASGITransport, AsyncClient

from app.api import deps
from app.api.v1 import tunnels
from app.config import Settings
from app.main import create_app


@pytest.fixture
def config():
    return {
        "warp-routing": {"enabled": True},
        "originRequest": {"connectTimeout": 12},
        "ingress": [
            {
                "hostname": "a.example.com",
                "service": "http://web",
                "originRequest": {"http2Origin": True},
            },
            {"path": "/internal", "service": "http_status:403"},
            {"hostname": "b.example.com", "service": "http://web"},
            {"service": "http_status:410"},
        ],
    }


@pytest.fixture
async def api(monkeypatch, tmp_path, config):
    cf = AsyncMock()
    cf.list_accounts.return_value = [{"id": "account"}]
    cf.list_zones.return_value = [{"id": "zone", "name": "example.com"}]
    cf.get_tunnel_config.return_value = {"config": config}
    cf.get_tunnel.return_value = {"name": "app"}
    cf.create_tunnel.return_value = {"id": "new"}
    cf.list_dns_records.return_value = []
    docker = AsyncMock()
    docker.find_by_label.return_value = []
    docker.spawn_cloudflared.return_value = {"Id": "container"}
    settings = Settings(
        _env_file=None,
        TM_BASIC_AUTH_USER="admin",
        TM_BASIC_AUTH_PASSWORD="secret",
        db_path=str(tmp_path / "db"),
    )
    cache = Mock(refresh_tunnel=AsyncMock())
    monkeypatch.setattr(tunnels, "get_cf_client", lambda: cf)
    monkeypatch.setattr(tunnels, "get_settings", lambda: settings)
    monkeypatch.setattr(tunnels, "get_cf_tunnel_cache", lambda: cache)
    monkeypatch.setattr(deps, "get_docker_client", lambda: docker)
    async with AsyncClient(
        transport=ASGITransport(app=create_app(settings), raise_app_exceptions=False),
        base_url="http://test",
        auth=("admin", "secret"),
    ) as client:
        yield client, cf, docker


BASE = "/api/v1/tunnels/old"
ORIGINAL = {"hostname": "a.example.com", "service": "http://web"}
RENAMED = {**ORIGINAL, "hostname": "c.example.com", "path": "/new"}


@pytest.mark.asyncio
async def test_inline_rename_preserves_order_siblings_and_settings(api, config):
    client, cf, _ = api
    response = await client.put(
        BASE + "/ingress", json={"original": ORIGINAL, "replacement": RENAMED}
    )
    assert response.status_code == 200
    saved = cf.update_tunnel_config.await_args.args[2]
    assert saved == {
        **config,
        "ingress": [{**config["ingress"][0], **RENAMED}, *config["ingress"][1:]],
    }


@pytest.mark.asyncio
async def test_stale_edit_or_conflicting_dns_does_not_write(api):
    client, cf, _ = api
    stale = {**ORIGINAL, "service": "old"}
    assert (
        await client.put(BASE + "/ingress", json={"original": stale, "replacement": None})
    ).status_code == 409
    cf.list_dns_records.return_value = [{"type": "A", "content": "192.0.2.1"}]
    assert (
        await client.put(BASE + "/ingress", json={"original": ORIGINAL, "replacement": RENAMED})
    ).status_code == 409
    cf.update_tunnel_config.assert_not_awaited()
    cf.update_dns_record.assert_not_awaited()


@pytest.mark.asyncio
async def test_legacy_bulk_put_preserves_unmanaged_options(api, config):
    client, cf, _ = api
    rules = [{**ORIGINAL, "service": "https://web"}, config["ingress"][2]]
    assert (await client.put(BASE + "/ingress", json=rules)).status_code == 200
    saved = cf.update_tunnel_config.await_args.args[2]
    assert saved == {
        **config,
        "ingress": [{**config["ingress"][0], **rules[0]}, *config["ingress"][1:]],
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("operation", ["route", "tunnel"])
async def test_cleanup_deletes_only_exact_owned_cname(api, operation):
    client, cf, _ = api
    records = [
        {"id": "mine", "type": "CNAME", "content": "OLD.CFARGOTUNNEL.COM."},
        {"id": "moved", "type": "CNAME", "content": "new.cfargotunnel.com"},
        {"id": "lookalike", "type": "CNAME", "content": "old.cfargotunnel.com.example.org"},
        {"id": "text", "type": "TXT", "content": "old.cfargotunnel.com"},
    ]
    cf.list_dns_records.side_effect = lambda zone, name: (
        records if name == ORIGINAL["hostname"] else []
    )
    if operation == "route":
        response = await client.put(
            BASE + "/ingress", json={"original": ORIGINAL, "replacement": None}
        )
    else:
        response = await client.delete(BASE)
    assert response.status_code == 200
    cf.delete_dns_record.assert_awaited_once_with("zone", "mine")


@pytest.mark.asyncio
@pytest.mark.parametrize("snapshot", [None, {}, {"config": {}}, {"config": {"ingress": [None]}}])
async def test_unreadable_snapshot_stops_edit_and_recreation(api, snapshot):
    client, cf, docker = api
    if snapshot is None:
        cf.get_tunnel_config.side_effect = RuntimeError("Cloudflare unavailable")
    else:
        cf.get_tunnel_config.return_value = snapshot
    assert (await client.put(BASE + "/ingress", json=[])).status_code == 502
    assert (await client.post(BASE + "/recreate")).status_code == 502
    cf.update_tunnel_config.assert_not_awaited()
    cf.delete_tunnel.assert_not_awaited()
    cf.create_tunnel.assert_not_awaited()
    docker.stop_container.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("fail_replacement", [True, False])
async def test_recreation_keeps_private_full_snapshot(api, config, tmp_path, fail_replacement):
    client, cf, _ = api
    if fail_replacement:
        cf.create_tunnel.side_effect = RuntimeError("simulated outage")
    response = await client.post(BASE + "/recreate")
    cf.delete_tunnel.assert_awaited_once_with("account", "old")
    [backup] = tmp_path.glob("tunnel-recovery-*.json")
    assert backup.stat().st_mode & 0o777 == 0o600
    assert json.loads(backup.read_text()) == {"tunnel_id": "old", "name": "app", "config": config}
    if fail_replacement:
        assert response.status_code == 500
    else:
        assert response.status_code == 200
        cf.update_tunnel_config.assert_awaited_once_with("account", "new", config)


@pytest.mark.asyncio
async def test_backup_write_failure_aborts_before_stopping_connector(api, monkeypatch):
    client, cf, docker = api

    def disk_full(*args):
        raise OSError("disk full")

    monkeypatch.setattr(tunnels, "_save_recovery_file", disk_full)
    assert (await client.post(BASE + "/recreate")).status_code == 500
    cf.delete_tunnel.assert_not_awaited()
    docker.stop_container.assert_not_awaited()


@pytest.mark.asyncio
async def test_bulk_delete_keeps_path_only_rule_position_and_rejects_lossy_rename(api, config):
    client, cf, _ = api
    response = await client.put(BASE + "/ingress", json=[RENAMED, config["ingress"][2]])
    assert response.status_code == 409
    cf.update_tunnel_config.assert_not_awaited()
    response = await client.put(BASE + "/ingress", json=[config["ingress"][2]])
    assert response.status_code == 200
    assert cf.update_tunnel_config.await_args.args[2]["ingress"] == config["ingress"][1:]


@pytest.mark.asyncio
async def test_import_rejects_conflicting_dns_before_creating_tunnel(api):
    client, cf, _ = api
    cf.list_dns_records.return_value = [{"id": "ext", "type": "A", "content": "192.0.2.1"}]

    response = await client.post(
        "/api/v1/tunnels/import",
        json={
            "tunnel_name": "imported-app",
            "ingress": [{"hostname": "taken.example.com", "service": "http://web:8080"}],
        },
    )

    assert response.status_code == 409
    cf.create_tunnel.assert_not_awaited()
    cf.update_dns_record.assert_not_awaited()


@pytest.mark.asyncio
async def test_import_creates_tunnel_and_dns_when_hostnames_are_clear(api):
    client, cf, _ = api
    cf.list_dns_records.return_value = []

    response = await client.post(
        "/api/v1/tunnels/import",
        json={
            "tunnel_name": "imported-app",
            "ingress": [{"hostname": "fresh.example.com", "service": "http://web:8080"}],
        },
    )

    assert response.status_code == 200
    cf.create_tunnel.assert_awaited_once_with("account", "imported-app")
    cf.create_dns_record.assert_awaited_once()
