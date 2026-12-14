"""Unified dashboard endpoint — multi-host project-centric view merging Docker, Agents & CF."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any

import structlog
from fastapi import APIRouter

from app.agent.protocol import SanitizedContainer, sanitize_container_attrs
from app.api.deps import (
    get_agent_registry,
    get_cf_client,
    get_cf_tunnel_cache,
    get_docker_client,
    get_settings,
)
from app.server_inventory import infer_synonym_from_name, load_inventory_map
from app.services.host_info import get_local_arch, get_local_public_ip, resolve_local_host_id
from app.services.sidecar_discovery import parse_connectors

logger = structlog.get_logger()

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@dataclass(frozen=True)
class _HostContext:
    host_id: str
    origin_ip: str | None
    arch: str | None
    machine_key: str
    is_local_host: bool
    agent_connected: bool


def _resolve_local_host_id(inventory: dict[str, str], local_public_ip: str | None) -> str:
    return resolve_local_host_id(get_settings().db_path, inventory, local_public_ip)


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


def _collect_sidecars(
    host: _HostContext,
    containers: list[SanitizedContainer],
    target: dict[str, tuple[_HostContext, dict[str, Any]]],
) -> None:
    for c in containers:
        if not c.is_cloudflared or not c.tunnel_uuid:
            continue
        sidecar_info = {
            "name": c.name,
            "project": c.target_project or c.project,
            "networks": [n for n in c.networks if n != "bridge"] or c.networks,
            "status": c.status,
            "host_id": host.host_id,
        }
        target[c.tunnel_uuid] = (host, sidecar_info)


def _ingest_host_containers(
    host: _HostContext,
    containers: list[SanitizedContainer],
    projects: dict[tuple[str, str], dict[str, Any]],
    standalone_containers: list[dict[str, Any]],
) -> None:
    for c in containers:
        container_entry: dict[str, Any] = {
            "container_id": c.container_id,
            "name": c.name,
            "service": c.service,
            "image": c.image,
            "status": c.status,
            "ports": c.ports,
            "networks": c.networks,
            "is_cloudflared": c.is_cloudflared,
            "hostname": None,
            "target_service_url": None,
            "tunnel_name": None,
            "tunnel_id": None,
            "host_id": host.host_id,
            "machine_key": host.machine_key,
            "origin_ip": host.origin_ip,
            "arch": host.arch,
            "is_local_host": host.is_local_host,
            "agent_connected": host.agent_connected,
        }

        if not c.project:
            standalone_containers.append(container_entry)
            continue

        proj_key = (host.machine_key, c.project)
        if proj_key not in projects:
            projects[proj_key] = {
                "project": c.project,
                "host_id": host.host_id,
                "machine_key": host.machine_key,
                "origin_ip": host.origin_ip,
                "arch": host.arch,
                "is_local_host": host.is_local_host,
                "agent_connected": host.agent_connected,
                "networks": [],
                "containers": [],
                "tunnel": None,
            }

        for n in c.networks:
            if n != "bridge" and n not in projects[proj_key]["networks"]:
                projects[proj_key]["networks"].append(n)

        projects[proj_key]["containers"].append(container_entry)


@router.get("")
async def get_dashboard() -> dict[str, Any]:
    """Return a unified multi-host view of containers, agents, tunnels, and routes."""
    client = get_cf_client()
    cache = get_cf_tunnel_cache()
    settings = get_settings()
    registry = get_agent_registry()
    has_local_docker = bool(settings.docker_host.strip())

    async def _get_cached_tunnels() -> list[Any]:
        account_id = await _get_account_id()
        return await cache.get_all(client, account_id) if account_id else []

    async def _get_local_containers() -> list[dict[str, Any]]:
        if not has_local_docker:
            return []
        docker = get_docker_client()
        return await docker.list_containers()

    local_public_ip, cached_tunnels, raw_local_containers = await asyncio.gather(
        get_local_public_ip(),
        _get_cached_tunnels(),
        _get_local_containers(),
    )
    local_arch = get_local_arch()
    local_arch_short = local_arch.replace("linux_", "")
    inventory = load_inventory_map()
    local_host_id = _resolve_local_host_id(inventory, local_public_ip)
    local_machine_key = f"{local_public_ip or 'local'}::{local_host_id}"

    # Pre-scan Cloudflare connector origin_ips so an agent with public_ip=None can inherit its IP
    cf_origin_ip_by_tunnel: dict[str, str] = {}
    for cached in cached_tunnels:
        _, origin_ip, _ = parse_connectors(cached.connections)
        if origin_ip:
            cf_origin_ip_by_tunnel[cached.tunnel["id"]] = origin_ip

    # Build normalized host contexts (Hub local Docker + all connected Agents)
    host_sources: list[tuple[_HostContext, list[SanitizedContainer]]] = []
    seen_host_ids: set[str] = set()

    if has_local_docker:
        local_ctx = _HostContext(
            host_id=local_host_id,
            origin_ip=local_public_ip,
            arch=local_arch_short,
            machine_key=local_machine_key,
            is_local_host=True,
            agent_connected=False,
        )
        local_sanitized = [sanitize_container_attrs(attrs) for attrs in raw_local_containers]
        host_sources.append((local_ctx, local_sanitized))
        seen_host_ids.add(local_host_id)

    connected_agents_payload: list[dict[str, Any]] = []
    for agent in registry.list_agents():
        agent_ip = agent.public_ip
        if not agent_ip:
            for c in agent.containers:
                if c.is_cloudflared and c.tunnel_uuid and c.tunnel_uuid in cf_origin_ip_by_tunnel:
                    agent_ip = cf_origin_ip_by_tunnel[c.tunnel_uuid]
                    break
        agent_machine_key = f"{agent_ip or 'agent'}::{agent.host_id}"
        summary = agent.summary()
        summary["public_ip"] = agent_ip
        summary["machine_key"] = agent_machine_key
        connected_agents_payload.append(summary)

        # Skip agent containers if its host_id already matches the Hub's local Docker host.
        if agent.host_id in seen_host_ids:
            continue
        agent_ctx = _HostContext(
            host_id=agent.host_id,
            origin_ip=agent_ip,
            arch=agent.arch,
            machine_key=agent_machine_key,
            is_local_host=False,
            agent_connected=True,
        )
        host_sources.append((agent_ctx, agent.containers))
        seen_host_ids.add(agent.host_id)

    sidecar_by_tunnel: dict[str, tuple[_HostContext, dict[str, Any]]] = {}
    for host_ctx, containers in host_sources:
        _collect_sidecars(host_ctx, containers, sidecar_by_tunnel)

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

    tunnel_map: dict[str, dict[str, Any]] = {}
    tunnel_owner_ctx: dict[str, _HostContext] = {}
    machines: dict[str, int] = {}

    for cached in cached_tunnels:
        t = cached.tunnel
        tid = t["id"]
        conns, origin_ip, connector_arch = parse_connectors(cached.connections)

        ingress_rules = cached.config.get("config", {}).get("ingress", [])

        sidecar_entry = sidecar_by_tunnel.get(tid)
        owner_ctx = sidecar_entry[0] if sidecar_entry else None
        sidecar = sidecar_entry[1] if sidecar_entry else None

        ip_matches = origin_ip and local_public_ip and origin_ip == local_public_ip
        arch_matches = connector_arch and connector_arch == local_arch
        has_local_sidecar = bool(owner_ctx and owner_ctx.is_local_host)
        is_local = has_local_sidecar or (
            owner_ctx is None and bool(ip_matches) and bool(arch_matches)
        )
        arch_short = (
            connector_arch.replace("linux_", "")
            if connector_arch
            else (owner_ctx.arch if owner_ctx else None)
        )

        effective_ip = origin_ip or (owner_ctx.origin_ip if owner_ctx else None)
        if effective_ip and arch_short:
            machine_id = f"{effective_ip} ({arch_short})"
        elif effective_ip:
            machine_id = effective_ip
        else:
            machine_id = "unknown"
        machines[machine_id] = machines.get(machine_id, 0) + 1

        if owner_ctx is not None:
            host_label: str | None = owner_ctx.host_id
            machine_key = owner_ctx.machine_key
            tunnel_owner_ctx[tid] = owner_ctx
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

        routes = []
        for r in ingress_rules:
            if "hostname" not in r:
                continue
            routes.append(
                {
                    "hostname": r["hostname"],
                    "service": r.get("service", ""),
                    "path": r.get("path"),
                }
            )

        tunnel_map[tid] = {
            "tunnel_id": tid,
            "name": t["name"],
            "status": "connected" if conns else "disconnected",
            "connections": len(conns),
            "is_local": is_local,
            "has_local_sidecar": has_local_sidecar,
            "agent_connected": bool(owner_ctx and owner_ctx.agent_connected),
            "host_id": owner_ctx.host_id if owner_ctx else None,
            "machine": machine_id,
            "machine_key": machine_key,
            "host_label": host_label,
            "origin_ip": effective_ip,
            "arch": arch_short,
            "routes": routes,
            "sidecar": sidecar,
        }

    # Build unified multi-host project-centric view from all host containers
    projects: dict[tuple[str, str], dict[str, Any]] = {}
    standalone_containers: list[dict[str, Any]] = []
    for host_ctx, containers in host_sources:
        _ingest_host_containers(host_ctx, containers, projects, standalone_containers)

    # Match tunnels to containers by service name within the owning host's project
    for tid, tinfo in tunnel_map.items():
        sidecar = tinfo.get("sidecar")
        owner_ctx = tunnel_owner_ctx.get(tid)
        sidecar_project = sidecar["project"] if sidecar else None
        if not sidecar_project or owner_ctx is None:
            continue

        proj_key = (owner_ctx.machine_key, sidecar_project)
        if proj_key not in projects:
            continue

        for route in tinfo["routes"]:
            svc_url = route["service"]
            svc_name = svc_url.replace("http://", "").replace("https://", "").split(":")[0]
            for c in projects[proj_key]["containers"]:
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

        projects[proj_key]["tunnel"] = {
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
        "agents": connected_agents_payload,
        "agent_auth_enabled": settings.agent_auth_enabled(),
        "has_local_docker": has_local_docker,
        "machines": machines,
        "local_ip": local_public_ip,
        "local_arch": local_arch_short,
        "local_host_id": local_host_id,
        "local_machine_key": local_machine_key,
        "total_tunnels": len(tunnel_map),
        "total_projects": len(projects),
    }
