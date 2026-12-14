"""Configuration for the standalone Dockflare outbound host agent."""

from __future__ import annotations

import re
import socket
from urllib.parse import urlsplit, urlunsplit

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings

from app.agent.protocol import is_valid_host_id


def _default_host_id() -> str:
    raw = socket.gethostname().split(".")[0].strip()
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", raw).strip(".-")
    cleaned = cleaned.replace("--", "-")
    if cleaned and is_valid_host_id(cleaned):
        return cleaned
    return "dockflare-host"


class AgentSettings(BaseSettings):
    """Settings for running Dockflare in outbound host-agent mode.

    Intentionally excludes Cloudflare credentials (CF_TOKEN) and admin Basic Auth.
    """

    hub_url: str = Field(
        default="",
        validation_alias=AliasChoices("DOCKFLARE_HUB_URL", "TM_HUB_URL"),
    )
    agent_token: str = Field(
        default="",
        validation_alias=AliasChoices("DOCKFLARE_AGENT_TOKEN", "TM_AGENT_TOKEN"),
    )
    host_id: str = Field(
        default_factory=_default_host_id,
        validation_alias=AliasChoices("DOCKFLARE_HOST_ID", "TM_HOST_ID"),
    )
    docker_host: str = Field(
        default="tcp://socket-proxy:2375",
        validation_alias=AliasChoices("DOCKFLARE_DOCKER_HOST", "TM_DOCKER_HOST"),
    )
    heartbeat_interval: float = Field(
        default=25.0,
        validation_alias=AliasChoices("DOCKFLARE_HEARTBEAT_INTERVAL", "TM_HEARTBEAT_INTERVAL"),
    )
    sync_interval: float = Field(
        default=15.0,
        validation_alias=AliasChoices("DOCKFLARE_SYNC_INTERVAL", "TM_SYNC_INTERVAL"),
    )
    log_level: str = Field(
        default="info",
        validation_alias=AliasChoices("DOCKFLARE_LOG_LEVEL", "TM_LOG_LEVEL"),
    )

    model_config = {"extra": "ignore"}

    def websocket_url(self) -> str:
        """Normalize DOCKFLARE_HUB_URL (http/https/ws/wss) into the /ws/agent endpoint."""
        raw = self.hub_url.strip()
        if not raw:
            raise ValueError("DOCKFLARE_HUB_URL must be configured")

        if "://" not in raw:
            raw = f"https://{raw}"

        parsed = urlsplit(raw)
        scheme_map = {
            "https": "wss",
            "http": "ws",
            "wss": "wss",
            "ws": "ws",
        }
        ws_scheme = scheme_map.get(parsed.scheme.lower())
        if not ws_scheme or not parsed.netloc:
            raise ValueError(f"Unsupported DOCKFLARE_HUB_URL: {self.hub_url!r}")

        path = parsed.path.rstrip("/")
        if not path.endswith("/ws/agent"):
            path = f"{path}/ws/agent"

        return urlunsplit((ws_scheme, parsed.netloc, path, "", ""))
