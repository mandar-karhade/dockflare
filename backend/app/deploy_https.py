"""Provision the persistent HTTPS endpoint used by deploy.sh."""

from __future__ import annotations

import asyncio
import fcntl
import ipaddress
import json
import os
import sys
from contextlib import redirect_stdout
from pathlib import Path

from app.api.deps import load_cf_token
from app.clients.cloudflare.client import CloudflareClient
from app.config import Settings
from app.server_inventory import DOMAIN, hostname_for_ip
from app.utils.strings import is_valid_hostname


def save_private(path: Path, content: str) -> None:
    temporary = path.with_name(path.name + ".tmp")
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as file:
        file.write(content)
    temporary.chmod(0o600)
    temporary.replace(path)


async def _resolve_zone_for_hostname(hostname: str, client: CloudflareClient) -> tuple[str, str]:
    if hostname == DOMAIN or hostname.endswith(f".{DOMAIN}"):
        zones = (await client.get("/zones", params={"name": DOMAIN}))["result"]
        if len(zones) != 1:
            raise RuntimeError(f"Exactly one accessible {DOMAIN} zone is required")
        zone = zones[0]
        return str(zone["account"]["id"]), str(zone["id"])

    parts = hostname.split(".")
    for idx in range(1, len(parts) - 1):
        candidate = ".".join(parts[idx:])
        zones = (await client.get("/zones", params={"name": candidate}))["result"]
        if len(zones) == 1:
            zone = zones[0]
            return str(zone["account"]["id"]), str(zone["id"])
    raise RuntimeError(f"No accessible Cloudflare zone found for {hostname}")


async def provision(
    ip: str,
    directory: Path,
    client: CloudflareClient,
    *,
    public_hostname: str | None = None,
) -> str:
    ip = str(ipaddress.IPv4Address(ip))
    override = (public_hostname or "").strip().rstrip(".").lower()
    if override:
        if not is_valid_hostname(override):
            raise ValueError(f"Invalid DOCKFLARE_PUBLIC_HOSTNAME: {public_hostname!r}")
        hostname = override
    else:
        hostname = hostname_for_ip(ip)
    account_id, zone_id = await _resolve_zone_for_hostname(hostname, client)
    state_path = directory / "deployment-https.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else None
    if state and state["ip"] == ip:
        tunnel_id = state["tunnel_id"]
        tunnel = await client.get_tunnel(account_id, tunnel_id)
        expected_name = state.get("tunnel_name", state["hostname"].split(".")[0])
        if tunnel["name"] != expected_name:
            raise RuntimeError("Saved tunnel does not belong to this deployment")
        response = await client.get_tunnel_config(account_id, tunnel_id)
        config = response["config"]
        if not isinstance(config.get("ingress"), list):
            raise RuntimeError("Cannot preserve the existing tunnel configuration")
    else:
        tunnels = await client.list_tunnels(account_id)
        if any(t["name"] == hostname.split(".")[0] for t in tunnels):
            raise RuntimeError(
                f"Tunnel name already exists for {hostname}; recover its deployment state."
            )
        if await client.list_dns_records(zone_id, name=hostname):
            raise RuntimeError(f"Refusing to overwrite another service at {hostname}")
        tunnel = await client.create_tunnel(account_id, hostname.split(".")[0])
        tunnel_id = tunnel["id"]
        config = {"ingress": [{"service": "http_status:404"}]}
        # Save identity before DNS so interrupted provisioning resumes the same tunnel.
        save_private(
            state_path,
            json.dumps(
                {
                    "ip": ip,
                    "hostname": hostname,
                    "tunnel_id": tunnel_id,
                    "tunnel_name": tunnel["name"],
                }
            )
            + "\n",
        )

    target = f"{tunnel_id}.cfargotunnel.com"
    records = await client.list_dns_records(zone_id, name=hostname)
    if any(r["type"] != "CNAME" or r["content"] != target for r in records):
        raise RuntimeError(f"Refusing to overwrite another service at {hostname}")
    ingress = list(config["ingress"])
    matching = [rule for rule in ingress if rule.get("hostname") == hostname]
    if matching and any(
        rule.get("service") != "http://frontend:80" or rule.get("path") for rule in matching
    ):
        raise RuntimeError(f"An incompatible tunnel route already exists for {hostname}")
    if not matching:
        ingress.insert(0, {"hostname": hostname, "service": "http://frontend:80"})
    await client.update_tunnel_config(account_id, tunnel_id, {**config, "ingress": ingress})
    if not records:
        await client.create_dns_record(
            zone_id,
            record_type="CNAME",
            name=hostname,
            content=target,
            proxied=True,
            comment="Dockflare deployment HTTPS",
        )
    else:
        for record in records:
            if not record["proxied"]:
                await client.update_dns_record(zone_id, record["id"], proxied=True)
    token = await client.get_tunnel_token(account_id, tunnel_id)
    if not token or "\n" in token or "\r" in token:
        raise RuntimeError("Invalid tunnel token")
    save_private(directory / ".https-tunnel.env", f"TUNNEL_TOKEN={token}\n")
    save_private(
        state_path,
        json.dumps(
            {"ip": ip, "hostname": hostname, "tunnel_id": tunnel_id, "tunnel_name": tunnel["name"]}
        )
        + "\n",
    )
    return hostname


async def main(
    ip: str,
    directory: Path,
    *,
    public_hostname: str | None = None,
) -> str:
    override = (public_hostname or "").strip()
    if not override:
        hostname_for_ip(ip)
    token = load_cf_token()
    if not token:
        raise RuntimeError("CF_TOKEN is required to provision HTTPS")
    client = CloudflareClient(token)
    try:
        return await provision(ip, directory, client, public_hostname=override or None)
    finally:
        await client.close()


if __name__ == "__main__":
    settings = Settings()
    override_host = settings.public_hostname.strip()
    if not override_host:
        hostname_for_ip(sys.argv[1])
    directory = Path(settings.db_path).parent
    with (directory / "deployment-https.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        # Retry logs must not contaminate the hostname consumed by deploy.sh.
        with redirect_stdout(sys.stderr):
            hostname = asyncio.run(
                main(sys.argv[1], directory, public_hostname=override_host or None)
            )
        print(hostname)
