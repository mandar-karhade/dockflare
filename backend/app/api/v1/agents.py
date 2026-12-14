"""Agent status REST endpoint and authenticated Hub WebSocket endpoint."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

import structlog
from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from app.agent.protocol import (
    AgentCommandResult,
    AgentHeartbeat,
    AgentHello,
    AgentInventory,
    HubHeartbeatAck,
    is_valid_host_id,
)
from app.api.deps import get_agent_registry
from app.config import Settings
from app.services.agent_registry import ConnectedAgent, authenticate_agent_token

logger = structlog.get_logger()

router = APIRouter(prefix="/agents", tags=["agents"])
ws_router = APIRouter(tags=["agent-ws"])

_HELLO_TIMEOUT_SECONDS = 10.0


def _extract_bearer_token(authorization: str) -> str:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "basic" and scheme.lower() == "bearer":
        return token.strip()
    return ""


@router.get("")
async def list_agents(request: Request) -> dict[str, Any]:
    """List connected Dockflare outbound host agents."""
    settings: Settings = request.app.state.settings
    registry = get_agent_registry()
    agents = [agent.summary() for agent in registry.list_agents()]
    return {
        "enabled": settings.agent_auth_enabled(),
        "agents": agents,
        "total": len(agents),
    }


@ws_router.websocket("/ws/agent")
async def agent_websocket(websocket: WebSocket) -> None:
    """Authenticate and maintain a persistent outbound WebSocket from a host agent."""
    settings: Settings = websocket.app.state.settings
    if not settings.agent_auth_enabled():
        logger.warning("agent.ws_rejected_disabled")
        await websocket.close(code=1008)
        return

    token = _extract_bearer_token(websocket.headers.get("authorization", ""))
    requested_host_id = websocket.headers.get("x-dockflare-host-id")
    auth = authenticate_agent_token(
        token,
        requested_host_id,
        shared_token=settings.agent_token,
        per_host_tokens=settings.parsed_agent_tokens(),
    )
    if not auth.authorized:
        logger.warning("agent.ws_rejected_auth", requested_host_id=requested_host_id)
        await websocket.close(code=1008)
        return

    await websocket.accept()

    try:
        raw_hello = await asyncio.wait_for(
            websocket.receive_json(),
            timeout=_HELLO_TIMEOUT_SECONDS,
        )
        hello = AgentHello.model_validate(raw_hello)
    except (TimeoutError, ValidationError, ValueError, WebSocketDisconnect) as exc:
        logger.warning("agent.ws_invalid_hello", error=str(exc))
        try:
            await websocket.close(code=1008, reason="Invalid hello frame")
        except Exception as close_exc:
            logger.debug("agent.ws_close_after_invalid_hello_failed", error=str(close_exc))
        return

    host_id = hello.host_id.strip()
    if not is_valid_host_id(host_id):
        await websocket.close(code=1008, reason="Invalid host_id")
        return
    if auth.pinned_host_id is not None and host_id != auth.pinned_host_id:
        logger.warning(
            "agent.ws_rejected_host_mismatch",
            claimed=host_id,
            pinned=auth.pinned_host_id,
        )
        await websocket.close(code=1008, reason="Host ID does not match token")
        return
    if auth.requested_host_id is not None and host_id != auth.requested_host_id:
        await websocket.close(code=1008, reason="Host ID header mismatch")
        return

    registry = get_agent_registry()
    agent = ConnectedAgent(
        host_id=host_id,
        arch=hello.arch.replace("linux_", ""),
        public_ip=hello.public_ip,
        hostname=hello.hostname,
        agent_version=hello.agent_version,
        websocket=websocket,
    )
    await registry.register(agent)

    try:
        while True:
            raw = await websocket.receive_json()
            if not isinstance(raw, dict):
                continue
            msg_type = raw.get("type")
            if msg_type == "inventory":
                try:
                    inv = AgentInventory.model_validate(raw)
                except ValidationError as exc:
                    logger.warning("agent.invalid_inventory", host_id=host_id, error=str(exc))
                    continue
                registry.update_inventory(host_id, inv.containers, inv.collected_at)
            elif msg_type == "heartbeat":
                try:
                    AgentHeartbeat.model_validate(raw)
                except ValidationError:
                    continue
                registry.touch_heartbeat(host_id)
                ack = HubHeartbeatAck(ts=datetime.now(UTC).isoformat())
                await websocket.send_json(ack.model_dump())
            elif msg_type == "command_result":
                try:
                    result = AgentCommandResult.model_validate(raw)
                except ValidationError as exc:
                    logger.warning("agent.invalid_command_result", host_id=host_id, error=str(exc))
                    continue
                registry.resolve_command(result)
            else:
                logger.debug("agent.unknown_message_type", host_id=host_id, msg_type=msg_type)
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.warning("agent.ws_loop_error", host_id=host_id, error=str(exc))
    finally:
        registry.unregister(host_id, websocket)
