"""Strict allowlisted Docker RPC executor for the outbound Dockflare host agent."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Protocol

import structlog
from pydantic import ValidationError

from app.agent.protocol import (
    AgentCommandResult,
    AgentInventory,
    HubCommand,
    RemoveSidecarPayload,
    SpawnCloudflaredPayload,
    is_allowed_cloudflared_image,
    is_valid_sidecar_name,
    sanitize_container_attrs,
)
from app.clients.docker.helpers import get_networks, is_managed, resolve_compose_networks
from app.core import labels as lbl
from app.services.sidecar_discovery import build_sidecar_labels, extract_tunnel_uuid

logger = structlog.get_logger()


class DockerExecutorClient(Protocol):
    """Minimal Docker client interface required by the host agent."""

    async def list_containers(
        self, *, all: bool = True, filters: dict[str, Any] | None = None
    ) -> list[dict[str, Any]]: ...

    async def find_by_compose(
        self, project: str, service: str | None = None
    ) -> list[dict[str, Any]]: ...

    async def find_by_label(self, label: str, value: str) -> list[dict[str, Any]]: ...

    async def spawn_cloudflared(
        self,
        *,
        name: str,
        image: str,
        token: str,
        networks: list[str],
        labels: dict[str, str],
        mem_limit: str = "128m",
    ) -> dict[str, Any]: ...

    async def stop_container(self, container_id: str, stop_timeout: int = 10) -> None: ...

    async def remove_container(self, container_id: str, force: bool = False) -> None: ...


class AgentCommandExecutor:
    """Executes only strictly validated, sidecar-scoped commands from the Hub."""

    def __init__(self, docker: DockerExecutorClient) -> None:
        self._docker = docker

    async def collect_inventory(self) -> AgentInventory:
        """Fetch local Docker containers and strip all sensitive env/cmd metadata."""
        raw_containers = await self._docker.list_containers(all=True)
        sanitized = [sanitize_container_attrs(attrs) for attrs in raw_containers]
        return AgentInventory(
            containers=sanitized,
            collected_at=datetime.now(UTC).isoformat(),
        )

    async def execute(self, command: HubCommand) -> AgentCommandResult:
        """Validate and dispatch a single Hub RPC command."""
        try:
            if command.action == "sync_inventory":
                inv = await self.collect_inventory()
                return AgentCommandResult(
                    request_id=command.request_id,
                    ok=True,
                    data={
                        "collected_at": inv.collected_at,
                        "container_count": len(inv.containers),
                    },
                )
            if command.action == "spawn_cloudflared":
                data = await self._handle_spawn(command.payload)
                return AgentCommandResult(request_id=command.request_id, ok=True, data=data)
            if command.action == "remove_sidecar":
                data = await self._handle_remove(command.payload)
                return AgentCommandResult(request_id=command.request_id, ok=True, data=data)
            return AgentCommandResult(
                request_id=command.request_id,
                ok=False,
                error=f"Unsupported command action: {command.action}",
            )
        except ValidationError as exc:
            return AgentCommandResult(
                request_id=command.request_id,
                ok=False,
                error=f"Invalid command payload: {exc.errors()[0]['msg']}",
            )
        except ValueError as exc:
            return AgentCommandResult(
                request_id=command.request_id,
                ok=False,
                error=str(exc),
            )
        except Exception as exc:
            logger.warning(
                "agent.command_execution_failed",
                action=command.action,
                request_id=command.request_id,
                error=str(exc),
            )
            return AgentCommandResult(
                request_id=command.request_id,
                ok=False,
                error=str(exc),
            )

    async def _handle_spawn(self, raw_payload: dict[str, Any]) -> dict[str, Any]:
        payload = SpawnCloudflaredPayload.model_validate(raw_payload)
        if not is_valid_sidecar_name(payload.name):
            raise ValueError(f"Disallowed sidecar container name: {payload.name!r}")
        if not is_allowed_cloudflared_image(payload.image):
            raise ValueError(f"Disallowed cloudflared image: {payload.image!r}")
        if not payload.token.strip():
            raise ValueError("Tunnel token must not be empty")
        if not payload.tunnel_id.strip() or not payload.tunnel_name.strip():
            raise ValueError("tunnel_id and tunnel_name are required")

        for raw_net in payload.networks:
            net_name = raw_net.strip()
            if not net_name:
                continue
            lowered = net_name.lower()
            if lowered in ("host", "none") or lowered.startswith("container:"):
                raise ValueError(f"Disallowed Docker network mode: {net_name!r}")

        networks = [n.strip() for n in payload.networks if n.strip() and n.strip() != "bridge"]
        if not networks:
            networks = await resolve_compose_networks(
                self._docker,
                payload.compose_project,
                payload.compose_service,
            )

        labels = build_sidecar_labels(
            tunnel_id=payload.tunnel_id,
            tunnel_name=payload.tunnel_name,
            project=payload.project,
            service=payload.service,
        )

        sidecar = await self._docker.spawn_cloudflared(
            name=payload.name,
            image=payload.image,
            token=payload.token,
            networks=networks,
            labels=labels,
        )
        return {
            "sidecar_container_id": str(sidecar.get("Id", ""))[:12],
            "sidecar_name": payload.name,
            "networks": networks,
        }

    async def _handle_remove(self, raw_payload: dict[str, Any]) -> dict[str, Any]:
        payload = RemoveSidecarPayload.model_validate(raw_payload)
        tunnel_id = payload.tunnel_id.strip()
        if not tunnel_id:
            raise ValueError("tunnel_id is required")

        candidates = await self._docker.find_by_label(lbl.TUNNEL_CF_ID, tunnel_id)
        seen_ids: set[str] = {str(c.get("Id", "")) for c in candidates}

        # Also inspect all containers for cloudflared sidecars matching this tunnel UUID
        all_containers = await self._docker.list_containers(all=True)
        for attrs in all_containers:
            cid = str(attrs.get("Id", ""))
            if cid in seen_ids:
                continue
            img = str((attrs.get("Config") or {}).get("Image", ""))
            if "cloudflared" in img.lower() and extract_tunnel_uuid(attrs) == tunnel_id:
                candidates.append(attrs)
                seen_ids.add(cid)

        removed_ids: list[str] = []
        last_project: str | None = None
        last_service: str | None = None
        last_networks: list[str] = []

        for attrs in candidates:
            img = str((attrs.get("Config") or {}).get("Image", ""))
            # Strict safety guard: NEVER stop or remove non-cloudflared application containers.
            if "cloudflared" not in img.lower():
                logger.warning(
                    "agent.refused_non_cloudflared_removal",
                    container_id=str(attrs.get("Id", ""))[:12],
                    image=img,
                )
                continue
            if not is_managed(attrs) and extract_tunnel_uuid(attrs) != tunnel_id:
                continue

            cid = str(attrs["Id"])
            clabels = (attrs.get("Config") or {}).get("Labels") or {}
            last_project = clabels.get(lbl.TARGET_PROJECT) or clabels.get(lbl.COMPOSE_PROJECT)
            last_service = clabels.get(lbl.TARGET_SERVICE) or clabels.get(lbl.COMPOSE_SERVICE)
            last_networks = [n for n in get_networks(attrs) if n != "bridge"]

            await self._docker.stop_container(cid)
            await self._docker.remove_container(cid, force=True)
            removed_ids.append(cid[:12])

        return {
            "removed_ids": removed_ids,
            "project": last_project,
            "service": last_service,
            "networks": last_networks,
        }
