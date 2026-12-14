"""Deployment identity, safe DNS ownership and interrupted-run recovery."""

from __future__ import annotations

import json
from unittest.mock import AsyncMock

import pytest

from app.clients.cloudflare.client import CloudflareClient
from app.deploy_https import provision
from app.server_inventory import hostname_for_ip


@pytest.fixture
def cf():
    client = AsyncMock(spec=CloudflareClient)
    client.get.return_value = {"result": [{"id": "zone", "account": {"id": "account"}}]}
    client.list_tunnels.return_value = []
    client.list_dns_records.return_value = []
    client.create_tunnel.side_effect = lambda account, name: {"id": "tunnel", "name": name}
    client.get_tunnel_config.return_value = {
        "config": {"ingress": [{"service": "http_status:404"}]}
    }
    client.get_tunnel_token.return_value = "secret-token"
    return client


def test_hostname_uses_explicit_inventory_and_padding():
    assert hostname_for_ip("152.53.135.70") == "070r-dockflare.abbrv8.com"
    assert hostname_for_ip("192.168.0.161") == "161h-dockflare.abbrv8.com"
    with pytest.raises(ValueError, match="No inventory entry"):
        hostname_for_ip("192.168.0.191")


@pytest.mark.asyncio
async def test_redeploy_reuses_identity_and_private_token(tmp_path, cf):
    hostname = await provision("152.53.135.70", tmp_path, cf)
    cf.get_tunnel.return_value = {"name": hostname.split(".")[0]}
    cf.list_dns_records.return_value = [
        {"type": "CNAME", "content": "tunnel.cfargotunnel.com", "proxied": True}
    ]
    assert await provision("152.53.135.70", tmp_path, cf) == hostname
    cf.create_tunnel.assert_awaited_once()
    cf.create_dns_record.assert_awaited_once()
    token = tmp_path / ".https-tunnel.env"
    assert token.read_text() == "TUNNEL_TOKEN=secret-token\n"
    assert token.stat().st_mode & 0o777 == 0o600
    assert "secret-token" not in (tmp_path / "deployment-https.json").read_text()
    cf.delete_tunnel.assert_not_awaited()
    cf.delete_dns_record.assert_not_awaited()


@pytest.mark.asyncio
async def test_hostname_collision_stops_without_creating_tunnel(tmp_path, cf):
    cf.list_dns_records.return_value = [{"type": "A", "content": "other"}]
    with pytest.raises(RuntimeError, match="Refusing to overwrite"):
        await provision("152.53.135.70", tmp_path, cf)
    cf.create_tunnel.assert_not_awaited()


@pytest.mark.asyncio
async def test_dns_conflict_never_overwrites_another_service(tmp_path, cf):
    hostname = await provision("152.53.135.70", tmp_path, cf)
    cf.get_tunnel.return_value = {"name": hostname.split(".")[0]}
    cf.list_dns_records.return_value = [{"type": "A", "content": "another-server"}]
    with pytest.raises(RuntimeError, match="Refusing to overwrite"):
        await provision("152.53.135.70", tmp_path, cf)
    cf.update_dns_record.assert_not_awaited()


@pytest.mark.asyncio
async def test_interrupted_dns_setup_resumes_same_tunnel(tmp_path, cf):
    cf.create_dns_record.side_effect = RuntimeError("interrupted")
    with pytest.raises(RuntimeError, match="interrupted"):
        await provision("152.53.135.70", tmp_path, cf)
    state = json.loads((tmp_path / "deployment-https.json").read_text())
    cf.get_tunnel.return_value = {"name": state["hostname"].split(".")[0]}
    cf.create_dns_record.side_effect = None
    assert await provision("152.53.135.70", tmp_path, cf) == state["hostname"]
    cf.create_tunnel.assert_awaited_once()


@pytest.mark.asyncio
async def test_changed_ip_gets_new_identity_without_cleanup(tmp_path, cf):
    first = await provision("152.53.135.70", tmp_path, cf)
    second = await provision("192.168.0.161", tmp_path, cf)
    assert first != second
    assert second == "161h-dockflare.abbrv8.com"
    assert cf.create_tunnel.await_count == 2
    cf.delete_tunnel.assert_not_awaited()
    cf.delete_dns_record.assert_not_awaited()


@pytest.mark.asyncio
async def test_unknown_ip_makes_no_cloudflare_calls(tmp_path, cf):
    with pytest.raises(ValueError, match="No inventory entry"):
        await provision("192.168.0.191", tmp_path, cf)
    assert cf.mock_calls == []


@pytest.mark.asyncio
async def test_migration_reuses_tunnel_and_retains_old_routes(tmp_path, cf):
    old = "dockflare-192-abcd-161.abbrv8.com"
    state_path = tmp_path / "deployment-https.json"
    state_path.write_text(
        json.dumps({"ip": "192.168.0.161", "hostname": old, "tunnel_id": "tunnel"})
    )
    cf.get_tunnel.return_value = {"name": old.split(".")[0]}
    config = {
        "warp-routing": {"enabled": True},
        "ingress": [
            {"hostname": old, "service": "http://frontend:80"},
            {"service": "http_status:404"},
        ],
    }
    cf.get_tunnel_config.return_value = {"config": config}
    assert await provision("192.168.0.161", tmp_path, cf) == "161h-dockflare.abbrv8.com"
    updated = cf.update_tunnel_config.await_args.args[2]
    assert updated["ingress"][1:] == config["ingress"]
    assert updated["warp-routing"] == {"enabled": True}
    assert json.loads(state_path.read_text())["tunnel_name"] == old.split(".")[0]
    cf.get_tunnel_config.return_value = {"config": updated}
    await provision("192.168.0.161", tmp_path, cf)
    assert cf.update_tunnel_config.await_args.args[2] == updated
    cf.create_tunnel.assert_not_awaited()


@pytest.mark.asyncio
async def test_public_hostname_override_provisions_generic_hub_hostname(tmp_path, cf):
    old = "171h-dockflare.abbrv8.com"
    state_path = tmp_path / "deployment-https.json"
    state_path.write_text(
        json.dumps(
            {
                "ip": "192.168.0.171",
                "hostname": old,
                "tunnel_id": "tunnel",
                "tunnel_name": "171h-dockflare",
            }
        )
    )
    cf.get_tunnel.return_value = {"name": "171h-dockflare"}
    cf.get_tunnel_config.return_value = {
        "config": {
            "ingress": [
                {"hostname": old, "service": "http://frontend:80"},
                {"service": "http_status:404"},
            ]
        }
    }

    hostname = await provision(
        "192.168.0.171", tmp_path, cf, public_hostname="dockflare.abbrv8.com"
    )
    assert hostname == "dockflare.abbrv8.com"
    cf.create_tunnel.assert_not_awaited()
    updated = cf.update_tunnel_config.await_args.args[2]
    assert updated["ingress"][0] == {
        "hostname": "dockflare.abbrv8.com",
        "service": "http://frontend:80",
    }
    cf.create_dns_record.assert_awaited_once_with(
        "zone",
        record_type="CNAME",
        name="dockflare.abbrv8.com",
        content="tunnel.cfargotunnel.com",
        proxied=True,
        comment="Dockflare deployment HTTPS",
    )
    assert json.loads(state_path.read_text())["hostname"] == "dockflare.abbrv8.com"


@pytest.mark.asyncio
async def test_invalid_public_hostname_override_rejected_before_cf_calls(tmp_path, cf):
    with pytest.raises(ValueError, match="Invalid DOCKFLARE_PUBLIC_HOSTNAME"):
        await provision("192.168.0.171", tmp_path, cf, public_hostname="not a hostname!")
    assert cf.mock_calls == []
