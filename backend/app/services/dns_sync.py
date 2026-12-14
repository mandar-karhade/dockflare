"""Shared Cloudflare zone resolution and tunnel-owned DNS cleanup helpers."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from app.clients.cloudflare.models import owns_tunnel_cname


def build_zone_map(zones: list[dict[str, Any]]) -> dict[str, str]:
    """Build a hostname-suffix -> zone_id lookup dictionary."""
    return {z["name"]: z["id"] for z in zones}


def resolve_zone_id(hostname: str, zone_map: dict[str, str]) -> str | None:
    """Resolve the matching Cloudflare zone ID for a hostname (supports wildcards)."""
    parts = hostname.lstrip("*.").split(".")
    for i in range(len(parts) - 1):
        candidate = ".".join(parts[i:])
        if candidate in zone_map:
            return zone_map[candidate]
    return None


async def delete_owned_tunnel_dns(
    client: Any,
    zone_map: dict[str, str],
    tunnel_id: str,
    hostnames: Iterable[str],
) -> list[dict[str, str]]:
    """Delete only DNS CNAME records that point exclusively to tunnel_id."""
    results: list[dict[str, str]] = []
    for hostname in hostnames:
        zone_id = resolve_zone_id(hostname, zone_map)
        if not zone_id:
            continue
        existing = await client.list_dns_records(zone_id, name=hostname)
        for rec in existing:
            if owns_tunnel_cname(rec, tunnel_id):
                await client.delete_dns_record(zone_id, rec["id"])
                results.append({"hostname": hostname, "status": "deleted"})
    return results
