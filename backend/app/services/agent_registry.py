"""Hub-side registry for connected Dockflare outbound host agents."""

from __future__ import annotations

import asyncio
import secrets
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import structlog
from fastapi import WebSocket

from app.agent.protocol import (
    AgentCommandResult,
    CommandAction,
    HubCommand,
    SanitizedContainer,
    is_valid_host_id,
)
from app.core.errors import AgentCommandError, AgentUnavailableError

logger = structlog.get_logger()


@dataclass(frozen=True)
class AgentAuthResult:
    """Result of validating an agent WebSocket handshake token."""

    authorized: bool
    pinned_host_id: str | None = None
    requested_host_id: str | None = None


def authenticate_agent_token(
    token: str,
    requested_host_id: str | None,
    *,
    shared_token: str,
    per_host_tokens: dict[str, str],
) -> AgentAuthResult:
    """Validate an agent Bearer token using constant-time comparison.

    - If token matches a per-host pinned secret, requested_host_id must be empty or match
      that exact host_id; returns authorized=True with pinned_host_id set.
    - Else if shared_token is configured and matches, requested_host_id (if supplied) must
      be a valid host_id (otherwise the agent supplies host_id in its hello frame).
    - Otherwise returns authorized=False (fail-closed).
    """
    candidate = token.strip()
    if not candidate:
        return AgentAuthResult(authorized=False)

    req_host = (requested_host_id or "").strip()

    # Check per-host pinned tokens first (iterate all to minimize timing leaks)
    matched_host: str | None = None
    for host_id, secret in per_host_tokens.items():
        if secrets.compare_digest(candidate.encode("utf-8"), secret.encode("utf-8")):
            matched_host = host_id

    if matched_host is not None:
        if not is_valid_host_id(matched_host):
            return AgentAuthResult(authorized=False)
        if req_host and req_host != matched_host:
            return AgentAuthResult(authorized=False)
        return AgentAuthResult(
            authorized=True,
            pinned_host_id=matched_host,
            requested_host_id=matched_host,
        )

    shared = shared_token.strip()
    if shared and secrets.compare_digest(candidate.encode("utf-8"), shared.encode("utf-8")):
        if req_host and not is_valid_host_id(req_host):
            return AgentAuthResult(authorized=False)
        return AgentAuthResult(
            authorized=True,
            pinned_host_id=None,
            requested_host_id=req_host or None,
        )

    return AgentAuthResult(authorized=False)


@dataclass
class ConnectedAgent:
    """Live state for a single connected Dockflare host agent."""

    host_id: str
    arch: str
    public_ip: str | None
    hostname: str | None
    agent_version: str
    websocket: WebSocket
    connected_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    last_seen: datetime = field(default_factory=lambda: datetime.now(UTC))
    containers: list[SanitizedContainer] = field(default_factory=list)
    inventory_updated_at: str | None = None

    def summary(self) -> dict[str, Any]:
        projects = {c.project for c in self.containers if c.project}
        return {
            "host_id": self.host_id,
            "public_ip": self.public_ip,
            "arch": self.arch,
            "hostname": self.hostname,
            "agent_version": self.agent_version,
            "connected_at": self.connected_at.isoformat(),
            "last_seen": self.last_seen.isoformat(),
            "inventory_updated_at": self.inventory_updated_at,
            "container_count": sum(1 for c in self.containers if not c.is_cloudflared),
            "project_count": len(projects),
        }


class AgentRegistry:
    """In-memory registry of connected Dockflare host agents and in-flight RPCs."""

    def __init__(self) -> None:
        self._agents: dict[str, ConnectedAgent] = {}
        self._pending: dict[str, tuple[str, asyncio.Future[AgentCommandResult]]] = {}

    async def register(self, agent: ConnectedAgent) -> None:
        """Register a connected agent, closing any superseded socket for the same host."""
        previous = self._agents.get(agent.host_id)
        if previous is not None and previous.websocket is not agent.websocket:
            logger.info("agent.replacing_existing_connection", host_id=agent.host_id)
            self._fail_pending_for_host(
                agent.host_id, f"Agent '{agent.host_id}' reconnected on a new session"
            )
            try:
                await previous.websocket.close(code=4001, reason="Superseded by new connection")
            except Exception as exc:
                logger.debug("agent.close_previous_failed", host_id=agent.host_id, error=str(exc))

        self._agents[agent.host_id] = agent
        logger.info(
            "agent.connected",
            host_id=agent.host_id,
            public_ip=agent.public_ip,
            arch=agent.arch,
            version=agent.agent_version,
        )

    def unregister(self, host_id: str, websocket: WebSocket) -> None:
        """Remove an agent only if the disconnecting socket is still the active one."""
        current = self._agents.get(host_id)
        if current is None or current.websocket is not websocket:
            return
        del self._agents[host_id]
        self._fail_pending_for_host(host_id, f"Agent '{host_id}' disconnected")
        logger.info("agent.disconnected", host_id=host_id)

    def update_inventory(
        self,
        host_id: str,
        containers: list[SanitizedContainer],
        collected_at: str,
    ) -> None:
        agent = self._agents.get(host_id)
        if agent is None:
            return
        agent.containers = containers
        agent.inventory_updated_at = collected_at
        agent.last_seen = datetime.now(UTC)

    def touch_heartbeat(self, host_id: str) -> None:
        agent = self._agents.get(host_id)
        if agent is not None:
            agent.last_seen = datetime.now(UTC)

    def get_agent(self, host_id: str) -> ConnectedAgent | None:
        return self._agents.get(host_id)

    def list_agents(self) -> list[ConnectedAgent]:
        return sorted(self._agents.values(), key=lambda a: a.host_id)

    def find_agent_for_tunnel(self, tunnel_id: str) -> ConnectedAgent | None:
        """Return the connected agent currently hosting a sidecar for tunnel_id, if any."""
        for agent in self._agents.values():
            for container in agent.containers:
                if container.is_cloudflared and container.tunnel_uuid == tunnel_id:
                    return agent
        return None

    def resolve_command(self, result: AgentCommandResult) -> None:
        """Complete an awaiting Hub RPC future when an Agent sends command_result."""
        entry = self._pending.pop(result.request_id, None)
        if entry is None:
            logger.debug("agent.unknown_command_result", request_id=result.request_id)
            return
        _, future = entry
        if not future.done():
            future.set_result(result)

    async def send_command(
        self,
        host_id: str,
        action: CommandAction,
        payload: dict[str, Any] | None = None,
        *,
        timeout_seconds: float = 30.0,
    ) -> dict[str, Any]:
        """Dispatch a scoped RPC command to a connected agent and await its result."""
        agent = self._agents.get(host_id)
        if agent is None:
            raise AgentUnavailableError(f"Agent '{host_id}' is not connected")

        request_id = str(uuid.uuid4())
        loop = asyncio.get_running_loop()
        future: asyncio.Future[AgentCommandResult] = loop.create_future()
        self._pending[request_id] = (host_id, future)

        command = HubCommand(request_id=request_id, action=action, payload=payload or {})
        try:
            async with asyncio.timeout(timeout_seconds):
                await agent.websocket.send_json(command.model_dump())
                result = await future
        except TimeoutError as exc:
            self._pending.pop(request_id, None)
            raise AgentCommandError(
                f"Timed out waiting for agent '{host_id}' to execute '{action}'"
            ) from exc
        except AgentUnavailableError:
            self._pending.pop(request_id, None)
            raise
        except Exception as exc:
            self._pending.pop(request_id, None)
            raise AgentCommandError(
                f"Failed sending '{action}' to agent '{host_id}': {exc}"
            ) from exc

        if not result.ok:
            raise AgentCommandError(
                result.error or f"Agent '{host_id}' rejected command '{action}'"
            )
        return result.data

    async def close_all(self) -> None:
        """Close all connected agent WebSockets cleanly during Hub shutdown."""
        agents = list(self._agents.values())
        self._agents.clear()
        for request_id, (_, future) in list(self._pending.items()):
            self._pending.pop(request_id, None)
            if not future.done():
                future.set_exception(AgentUnavailableError("Hub shutting down"))
        for agent in agents:
            try:
                await agent.websocket.close(code=1001, reason="Hub shutting down")
            except Exception as exc:
                logger.debug("agent.shutdown_close_failed", host_id=agent.host_id, error=str(exc))

    def _fail_pending_for_host(self, host_id: str, reason: str) -> None:
        for request_id, (owner, future) in list(self._pending.items()):
            if owner != host_id:
                continue
            self._pending.pop(request_id, None)
            if not future.done():
                future.set_exception(AgentUnavailableError(reason))
