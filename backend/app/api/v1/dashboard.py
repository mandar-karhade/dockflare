"""Unified dashboard endpoint — project-centric view merging Docker + CF data."""

from __future__ import annotations

import asyncio
import json as json_mod
import socket
from pathlib import Path
from typing import Any

import structlog
from fastapi import APIRouter

from app.api.deps import get_cf_client, get_cf_tunnel_cache, get_docker_client, get_settings
from app.clients.docker.helpers import (
    get_compose_identity,
    get_container_name,
    get_exposed_ports,
    get_networks,
)
from app.server_inventory import infer_synonym_from_name, load_inventory_map
from app.services.host_info import get_local_arch, get_local_public_ip
from app.services.sidecar_discovery import discover_local_sidecars, parse_connectors

logger = structlog.get_logger()

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


def _resolve_local_host_id(inventory: dict[str, str], local_public_ip: str | None) -> str:
    """Resolve a stable identifier for this host (inventory synonym or local hostname)."""
    state_path = Path(get_settings().db_path).parent / "deployment-https.json"
    if state_path.exists():
        try:
            state = json_mod.loads(state_path.read_text())
            deploy_ip = state.get("ip") if isinstance(state, dict) else None
            if isinstance(deploy_ip, str) and deploy_ip in inventory:
                return inventory[deploy_ip]
        except (OSError, ValueError) as exc:
            logger.debug("dashboard.deploy_state_read_failed", error=str(exc))

    if local_public_ip and local_public_ip in inventory:
        return inventory[local_public_ip]

    hostname = socket.gethostname().split(".")[0].strip()
    return hostname or "local"


async def _get_account_id() -> str:
    client = get_cf_client()
    return await get_cf_tunnel_cache().get_default_account_id(client) or ""


@router.post("/refresh")
async def refresh_dashboard() -> dict[str, Any]:
    """Force-refresh all Cloudflare tunnel data used by the dashboard."""
    client = get_cf_client()
    account_id = await _get_account_id()
    if not account_id:
        return {"status": "skipped", "reason": "no_account", "tunnels": 0}

    items, _ = await asyncio.gather(
        get_cf_tunnel_cache().refresh_all(client, account_id),
        get_local_public_ip(force=True),
    )
    return {"status": "refreshed", "tunnels": len(items)}


@router.get("")
async def get_dashboard() -> dict[str, Any]:
    """Return a unified project-centric view of containers, tunnels, and routes."""
    client = get_cf_client()
    docker = get_docker_client()
    cache = get_cf_tunnel_cache()

    async def _get_cached_tunnels() -> list[Any]:
        account_id = await _get_account_id()
        return await cache.get_all(client, account_id) if account_id else []

    local_public_ip, cached_tunnels, all_containers = await asyncio.gather(
        get_local_public_ip(),
        _get_cached_tunnels(),
        docker.list_containers(),
    )
    local_arch = get_local_arch()
    local_arch_short = local_arch.replace("linux_", "")
    inventory = load_inventory_map()
    local_host_id = _resolve_local_host_id(inventory, local_public_ip)
    local_machine_key = f"{local_public_ip or 'local'}::{local_host_id}"

    local_sidecar_for_tunnel = discover_local_sidecars(all_containers)

    # Build tunnel info with connections + ingress
    # First pass: collect remote (R) synonyms inferred from tunnel names on dedicated remote IPs
    # so sibling tunnels on the same remote VPS stay grouped under one host label.
    remote_ip_labels: dict[str, str] = dict(inventory)
    for cached in cached_tunnels:
        synonym = infer_synonym_from_name(cached.tunnel["name"])
        if not synonym or not synonym.endswith("R"):
            continue
        for connector in cached.connections:
            conns_list = connector.get("conns") or []
            if not conns_list:
                continue
            origin_ip = conns_list[0].get("origin_ip")
            if (
                origin_ip
                and origin_ip != local_public_ip
                and origin_ip not in remote_ip_labels
                and origin_ip.split(".")[-1].zfill(3) == synonym[:3]
            ):
                remote_ip_labels[origin_ip] = synonym
                break

    tunnel_map: dict[str, dict[str, Any]] = {}  # tunnel_id -> full info
    machines: dict[str, int] = {}

    for cached in cached_tunnels:
        t = cached.tunnel
        tid = t["id"]
        conns, origin_ip, connector_arch = parse_connectors(cached.connections)

        ingress_rules = cached.config.get("config", {}).get("ingress", [])

        sidecar = local_sidecar_for_tunnel.get(tid)
        ip_matches = origin_ip and local_public_ip and origin_ip == local_public_ip
        arch_matches = connector_arch and connector_arch == local_arch
        is_local = sidecar is not None or (bool(ip_matches) and bool(arch_matches))
        arch_short = connector_arch.replace("linux_", "") if connector_arch else None

        if origin_ip and arch_short:
            machine_id = f"{origin_ip} ({arch_short})"
        elif origin_ip:
            machine_id = origin_ip
        else:
            machine_id = "unknown"
        machines[machine_id] = machines.get(machine_id, 0) + 1

        if sidecar is not None:
            host_label: str | None = local_host_id
            machine_key = local_machine_key
        elif origin_ip and origin_ip in remote_ip_labels:
            host_label = remote_ip_labels[origin_ip]
            machine_key = f"{origin_ip}::{host_label}"
        else:
            host_label = infer_synonym_from_name(t["name"])
            if origin_ip and host_label:
                machine_key = f"{origin_ip}::{host_label}"
            elif origin_ip and arch_short:
                machine_key = f"{origin_ip}::{arch_short}"
            elif origin_ip:
                machine_key = origin_ip
            else:
                machine_key = "offline"

        # Parse ingress to hostname->service mapping
        routes = []
        for r in ingress_rules:
            if "hostname" not in r:
                continue
            svc_url = r.get("service", "")
            routes.append(
                {
                    "hostname": r["hostname"],
                    "service": svc_url,
                    "path": r.get("path"),
                }
            )

        tunnel_map[tid] = {
            "tunnel_id": tid,
            "name": t["name"],
            "status": "connected" if conns else "disconnected",
            "connections": len(conns),
            "is_local": is_local,
            "has_local_sidecar": sidecar is not None,
            "machine": machine_id,
            "machine_key": machine_key,
            "host_label": host_label,
            "origin_ip": origin_ip,
            "arch": arch_short,
            "routes": routes,
            "sidecar": sidecar,
        }

    # Build project-centric view from containers
    projects: dict[str, dict[str, Any]] = {}
    standalone_containers: list[dict[str, Any]] = []

    for attrs in all_containers:
        project, service = get_compose_identity(attrs)
        name = get_container_name(attrs)
        img = attrs.get("Config", {}).get("Image", "")
        is_cf = "cloudflared" in img.lower()
        ports = get_exposed_ports(attrs)
        nets = get_networks(attrs)
        status = attrs["State"]["Status"]

        container_entry: dict[str, Any] = {
            "container_id": attrs["Id"][:12],
            "name": name,
            "service": service,
            "image": img,
            "status": status,
            "ports": ports,
            "networks": nets,
            "is_cloudflared": is_cf,
            "hostname": None,
            "target_service_url": None,
            "tunnel_name": None,
            "tunnel_id": None,
        }

        if not project:
            standalone_containers.append(container_entry)
            continue

        if project not in projects:
            projects[project] = {
                "project": project,
                "networks": [],
                "containers": [],
                "tunnel": None,
            }

        # Collect unique networks at project level
        for n in nets:
            if n != "bridge" and n not in projects[project]["networks"]:
                projects[project]["networks"].append(n)

        projects[project]["containers"].append(container_entry)

    # Now match tunnels to containers by service name within the same project
    # A tunnel's sidecar tells us which project it belongs to
    for tid, tinfo in tunnel_map.items():
        sidecar = tinfo.get("sidecar")
        sidecar_project = sidecar["project"] if sidecar else None

        for route in tinfo["routes"]:
            svc_url = route["service"]
            svc_name = svc_url.replace("http://", "").replace("https://", "").split(":")[0]

            # Try to match to a container in the sidecar's project
            if sidecar_project and sidecar_project in projects:
                for c in projects[sidecar_project]["containers"]:
                    if (
                        c["service"] == svc_name
                        or c["name"].endswith(f"-{svc_name}-1")
                        or c["name"].endswith(f"_{svc_name}_1")
                    ):
                        c["hostname"] = route["hostname"]
                        c["target_service_url"] = svc_url
                        c["tunnel_name"] = tinfo["name"]
                        c["tunnel_id"] = tid
                        break

        # Attach tunnel info to its project
        if sidecar_project and sidecar_project in projects:
            projects[sidecar_project]["tunnel"] = {
                "tunnel_id": tid,
                "name": tinfo["name"],
                "status": tinfo["status"],
                "connections": tinfo["connections"],
                "machine": tinfo["machine"],
                "machine_key": tinfo["machine_key"],
                "host_label": tinfo["host_label"],
                "origin_ip": tinfo["origin_ip"],
                "arch": tinfo["arch"],
                "route_count": len(tinfo["routes"]),
            }

    return {
        "projects": list(projects.values()),
        "standalone": standalone_containers,
        "tunnels": list(tunnel_map.values()),
        "machines": machines,
        "local_ip": local_public_ip,
        "local_arch": local_arch_short,
        "local_host_id": local_host_id,
        "local_machine_key": local_machine_key,
        "total_tunnels": len(tunnel_map),
        "total_projects": len(projects),
    }
