"""Multi-host sidecar execution routing between Hub local Docker and connected Agents."""

from __future__ import annotations

from dataclasses import dataclass

import structlog

from app.api import deps
from app.clients.docker.helpers import get_networks, resolve_compose_networks
from app.core import labels as lbl
from app.core.errors import AgentUnavailableError, DockerError
from app.services.sidecar_discovery import build_sidecar_labels

logger = structlog.get_logger()


@dataclass(frozen=True)
class SidecarSpawnResult:
    """Normalized result of spawning a cloudflared sidecar locally or on an Agent."""

    sidecar_container_id: str
    sidecar_name: str
    networks: list[str]
    host_id: str


@dataclass(frozen=True)
class SidecarRemoveResult:
    """Normalized result of removing sidecar(s) for a tunnel locally or on an Agent."""

    removed_ids: list[str]
    host_id: str | None
    is_remote: bool
    project: str | None = None
    service: str | None = None
    networks: list[str] = ()  # type: ignore[assignment]


def resolve_remote_target_host(
    requested_host_id: str | None,
    *,
    local_host_id: str,
) -> str | None:
    """Validate target host_id before creating Cloudflare resources.

    Returns:
    - None when execution should run on the Hub's local Docker daemon.
    - The validated connected agent host_id when targeting a remote agent.

    Raises:
    - AgentUnavailableError (503) if the requested remote agent is not connected.
    - DockerError (502) if targeting local Docker when local Docker is disabled.
    """
    target = (requested_host_id or "").strip()
    if not target or target == local_host_id:
        if not deps.get_settings().docker_host.strip():
            raise DockerError(
                "Local Docker is disabled on this Hub; select a connected agent host."
            )
        return None

    registry = deps.get_agent_registry()
    if registry.get_agent(target) is None:
        raise AgentUnavailableError(f"Agent '{target}' is not connected")
    return target


async def spawn_sidecar(
    *,
    target_agent_host_id: str | None,
    local_host_id: str,
    name: str,
    image: str,
    token: str,
    tunnel_id: str,
    tunnel_name: str,
    project: str,
    service: str,
    compose_project: str | None = None,
    compose_service: str | None = None,
    networks: list[str] | None = None,
) -> SidecarSpawnResult:
    """Spawn a cloudflared sidecar either locally or via a connected remote Agent."""
    if target_agent_host_id is not None:
        registry = deps.get_agent_registry()
        settings = deps.get_settings()
        data = await registry.send_command(
            target_agent_host_id,
            "spawn_cloudflared",
            {
                "name": name,
                "image": image,
                "token": token,
                "tunnel_id": tunnel_id,
                "tunnel_name": tunnel_name,
                "project": project,
                "service": service,
                "networks": list(networks or []),
                "compose_project": compose_project,
                "compose_service": compose_service,
            },
            timeout_seconds=settings.agent_command_timeout,
        )
        return SidecarSpawnResult(
            sidecar_container_id=str(data.get("sidecar_container_id", "")),
            sidecar_name=str(data.get("sidecar_name", name)),
            networks=[str(n) for n in data.get("networks", [])],
            host_id=target_agent_host_id,
        )

    docker = deps.get_docker_client()
    resolved_networks = [n for n in (networks or []) if n and n != "bridge"]
    if not resolved_networks:
        resolved_networks = await resolve_compose_networks(
            docker,
            compose_project,
            compose_service,
        )

    sidecar_labels = build_sidecar_labels(
        tunnel_id=tunnel_id,
        tunnel_name=tunnel_name,
        project=project,
        service=service,
    )
    sidecar = await docker.spawn_cloudflared(
        name=name,
        image=image,
        token=token,
        networks=resolved_networks,
        labels=sidecar_labels,
    )
    return SidecarSpawnResult(
        sidecar_container_id=str(sidecar["Id"])[:12],
        sidecar_name=name,
        networks=resolved_networks,
        host_id=local_host_id,
    )


async def remove_sidecars_for_tunnel(
    tunnel_id: str,
    *,
    local_host_id: str,
    best_effort: bool = False,
) -> SidecarRemoveResult:
    """Find and stop/remove sidecar(s) for tunnel_id on whichever host owns them."""
    registry = deps.get_agent_registry()
    owner_agent = registry.find_agent_for_tunnel(tunnel_id)
    if owner_agent is not None:
        settings = deps.get_settings()
        try:
            data = await registry.send_command(
                owner_agent.host_id,
                "remove_sidecar",
                {"tunnel_id": tunnel_id},
                timeout_seconds=settings.agent_command_timeout,
            )
            return SidecarRemoveResult(
                removed_ids=[str(cid) for cid in data.get("removed_ids", [])],
                host_id=owner_agent.host_id,
                is_remote=True,
                project=data.get("project"),
                service=data.get("service"),
                networks=[str(n) for n in data.get("networks", [])],
            )
        except Exception as exc:
            if not best_effort:
                raise
            logger.warning(
                "host_executor.remote_sidecar_cleanup_failed",
                host_id=owner_agent.host_id,
                tunnel_id=tunnel_id,
                error=str(exc),
            )
            return SidecarRemoveResult(
                removed_ids=[],
                host_id=owner_agent.host_id,
                is_remote=True,
                networks=[],
            )

    if not deps.get_settings().docker_host.strip():
        return SidecarRemoveResult(
            removed_ids=[],
            host_id=None,
            is_remote=False,
            networks=[],
        )

    docker = deps.get_docker_client()
    sidecars = await docker.find_by_label(lbl.TUNNEL_CF_ID, tunnel_id)
    removed_ids: list[str] = []
    old_project: str | None = None
    old_service: str | None = None
    old_networks: list[str] = []

    for s in sidecars:
        sl = s.get("Config", {}).get("Labels", {})
        old_project = sl.get(lbl.TARGET_PROJECT) or sl.get(lbl.COMPOSE_PROJECT)
        old_service = sl.get(lbl.TARGET_SERVICE) or sl.get(lbl.COMPOSE_SERVICE)
        old_networks = [n for n in get_networks(s) if n != "bridge"]
        cid = str(s["Id"])
        try:
            await docker.stop_container(cid)
            await docker.remove_container(cid, force=True)
            removed_ids.append(cid[:12])
        except Exception as exc:
            if not best_effort:
                raise
            logger.warning(
                "tunnels.sidecar_cleanup_failed",
                container_id=cid,
                error=str(exc),
            )

    return SidecarRemoveResult(
        removed_ids=removed_ids,
        host_id=local_host_id if sidecars else None,
        is_remote=False,
        project=old_project,
        service=old_service,
        networks=old_networks,
    )
