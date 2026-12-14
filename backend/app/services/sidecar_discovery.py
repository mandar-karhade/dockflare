"""Shared helpers for discovering local cloudflared sidecars and parsing CF connectors."""

from __future__ import annotations

import base64
import json
from typing import Any

import structlog

from app.clients.docker.helpers import get_compose_identity, get_container_name, get_networks
from app.core import labels as lbl

logger = structlog.get_logger()


def extract_tunnel_uuid(attrs: dict[str, Any]) -> str:
    """Extract a Cloudflare tunnel UUID from Dockflare labels, CLI args, or TUNNEL_TOKEN."""
    config = attrs.get("Config", {})
    clabels = config.get("Labels", {})
    tunnel_uuid: str = clabels.get(lbl.TUNNEL_CF_ID, "")
    if tunnel_uuid:
        return tunnel_uuid

    cmd = config.get("Cmd") or []
    token_val = ""
    for i, arg in enumerate(cmd):
        if arg == "--token" and i + 1 < len(cmd):
            token_val = cmd[i + 1]
            break

    if not token_val:
        for env in config.get("Env") or []:
            if env.startswith("TUNNEL_TOKEN="):
                token_val = env.split("=", 1)[1]
                break

    if token_val:
        try:
            decoded = base64.b64decode(token_val + "==")
            token_data = json.loads(decoded)
            return str(token_data.get("t", ""))
        except Exception as exc:
            logger.debug("sidecar_discovery.token_decode_failed", error=str(exc))

    return ""


def discover_local_sidecars(all_containers: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Map Cloudflare tunnel UUIDs to local cloudflared container metadata."""
    sidecars: dict[str, dict[str, Any]] = {}
    for attrs in all_containers:
        img = attrs.get("Config", {}).get("Image", "")
        if "cloudflared" not in img.lower():
            continue

        tunnel_uuid = extract_tunnel_uuid(attrs)
        if not tunnel_uuid:
            continue

        clabels = attrs.get("Config", {}).get("Labels", {})
        tm_project = clabels.get(lbl.TARGET_PROJECT)
        compose_project = get_compose_identity(attrs)[0]
        nets = get_networks(attrs)
        sidecars[tunnel_uuid] = {
            "name": get_container_name(attrs),
            "project": tm_project or compose_project,
            "networks": [n for n in nets if n != "bridge"] or nets,
            "status": attrs["State"]["Status"],
        }
    return sidecars


def parse_connectors(
    raw_conns: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], str | None, str | None]:
    """Flatten CF tunnel connector responses into (connections, origin_ip, connector_arch)."""
    conns: list[dict[str, Any]] = []
    origin_ip: str | None = None
    connector_arch: str | None = None
    for connector in raw_conns:
        if not connector_arch:
            connector_arch = connector.get("arch")
        connector_conns = connector.get("conns") or []
        if not origin_ip and connector_conns:
            origin_ip = connector_conns[0].get("origin_ip")
        conns.extend(connector_conns)
    return conns, origin_ip, connector_arch


def build_sidecar_labels(
    *,
    tunnel_id: str,
    tunnel_name: str,
    project: str,
    service: str,
) -> dict[str, str]:
    """Standard labels applied to Dockflare-managed cloudflared sidecars."""
    return {
        lbl.TUNNEL_ID: tunnel_id,
        lbl.TUNNEL_CF_ID: tunnel_id,
        lbl.TUNNEL_NAME: tunnel_name,
        lbl.TARGET_PROJECT: project,
        lbl.TARGET_SERVICE: service,
        lbl.SIDECAR_ROLE: "cloudflared-sidecar",
    }
