"""Typed WebSocket protocol and container sanitization shared by Hub and Agent."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.clients.docker.helpers import (
    get_compose_identity,
    get_container_name,
    get_exposed_ports,
    get_networks,
    is_managed,
)
from app.core import labels as lbl
from app.services.sidecar_discovery import extract_tunnel_uuid

AGENT_PROTOCOL_VERSION = "0.1.0"

CommandAction = Literal["sync_inventory", "spawn_cloudflared", "remove_sidecar"]

_HOST_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")
_SIDECAR_NAME_RE = re.compile(r"^cftunnel-[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$")
_CLOUDFLARED_IMAGE_RE = re.compile(
    r"^(?:docker\.io/)?cloudflare/cloudflared(?::[a-zA-Z0-9._-]+|@sha256:[0-9a-fA-F]{64})$"
)


def is_valid_host_id(value: str) -> bool:
    """Validate an agent host identifier (prevents separator/path injection)."""
    return bool(value and "::" not in value and "--" not in value and _HOST_ID_RE.fullmatch(value))


def is_valid_sidecar_name(name: str) -> bool:
    """Validate a Dockflare-managed cloudflared sidecar container name."""
    return bool(name and _SIDECAR_NAME_RE.fullmatch(name))


def is_allowed_cloudflared_image(image: str) -> bool:
    """Allow only official cloudflare/cloudflared tagged or digest-pinned images."""
    return bool(image and _CLOUDFLARED_IMAGE_RE.fullmatch(image.strip()))


class SanitizedContainer(BaseModel):
    """Minimal container metadata safe to transmit from Agent to Hub.

    Intentionally excludes Config.Env, Config.Cmd, HostConfig, and arbitrary labels
    so application secrets never leave the worker host.
    """

    container_id: str
    full_id: str
    name: str
    project: str | None = None
    service: str | None = None
    image: str
    status: str
    ports: list[int] = Field(default_factory=list)
    networks: list[str] = Field(default_factory=list)
    is_cloudflared: bool = False
    managed_by_tm: bool = False
    tunnel_uuid: str | None = None
    target_project: str | None = None
    target_service: str | None = None


def sanitize_container_attrs(attrs: dict[str, Any]) -> SanitizedContainer:
    """Convert raw Docker inspect attrs into a secret-free SanitizedContainer."""
    project, service = get_compose_identity(attrs)
    name = get_container_name(attrs)
    config = attrs.get("Config") or {}
    clabels = config.get("Labels") or {}
    img = str(config.get("Image", ""))
    is_cf = "cloudflared" in img.lower()
    ports = get_exposed_ports(attrs)
    nets = get_networks(attrs)
    state = attrs.get("State") or {}
    status = str(state.get("Status", "unknown"))
    full_id = str(attrs.get("Id", ""))

    tunnel_uuid: str | None = None
    if is_cf:
        extracted = extract_tunnel_uuid(attrs)
        tunnel_uuid = extracted or None

    raw_target_project = clabels.get(lbl.TARGET_PROJECT)
    raw_target_service = clabels.get(lbl.TARGET_SERVICE)

    return SanitizedContainer(
        container_id=full_id[:12],
        full_id=full_id,
        name=name,
        project=project,
        service=service,
        image=img,
        status=status,
        ports=ports,
        networks=nets,
        is_cloudflared=is_cf,
        managed_by_tm=is_managed(attrs),
        tunnel_uuid=tunnel_uuid,
        target_project=str(raw_target_project) if raw_target_project else None,
        target_service=str(raw_target_service) if raw_target_service else None,
    )


class AgentHello(BaseModel):
    """Initial registration message sent by an Agent immediately after WS connect."""

    type: Literal["hello"] = "hello"
    host_id: str
    arch: str
    public_ip: str | None = None
    hostname: str | None = None
    agent_version: str = AGENT_PROTOCOL_VERSION


class AgentInventory(BaseModel):
    """Sanitized Docker container snapshot pushed by an Agent."""

    type: Literal["inventory"] = "inventory"
    containers: list[SanitizedContainer] = Field(default_factory=list)
    collected_at: str


class AgentHeartbeat(BaseModel):
    """Periodic keepalive sent by an Agent (prevents Cloudflare WS idle timeouts)."""

    type: Literal["heartbeat"] = "heartbeat"
    ts: str


class AgentCommandResult(BaseModel):
    """Response from an Agent after executing a Hub RPC command."""

    type: Literal["command_result"] = "command_result"
    request_id: str
    ok: bool
    data: dict[str, Any] = Field(default_factory=dict)
    error: str | None = None


class HubHeartbeatAck(BaseModel):
    """Keepalive acknowledgement sent from Hub to Agent."""

    type: Literal["heartbeat_ack"] = "heartbeat_ack"
    ts: str


class HubCommand(BaseModel):
    """Scoped RPC command dispatched from Hub to a connected Agent."""

    type: Literal["command"] = "command"
    request_id: str
    action: CommandAction
    payload: dict[str, Any] = Field(default_factory=dict)


class SpawnCloudflaredPayload(BaseModel):
    """Validated payload for the spawn_cloudflared agent RPC."""

    name: str
    image: str
    token: str
    tunnel_id: str
    tunnel_name: str
    project: str
    service: str
    networks: list[str] = Field(default_factory=list)
    compose_project: str | None = None
    compose_service: str | None = None


class RemoveSidecarPayload(BaseModel):
    """Validated payload for the remove_sidecar agent RPC."""

    tunnel_id: str
