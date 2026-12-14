"""Application configuration via Pydantic Settings."""

from __future__ import annotations

from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings

PROJECT_ENV = Path(__file__).resolve().parents[2] / ".env"
DEFAULT_CLOUDFLARED_IMAGE = "cloudflare/cloudflared:2026.8.3"


class Settings(BaseSettings):
    """Dockflare configuration.

    Values loaded from environment variables or Docker secrets.
    """

    # Application
    app_name: str = "Dockflare"
    debug: bool = False
    host: str = "0.0.0.0"  # noqa: S104
    port: int = 8088
    log_level: str = "info"

    basic_auth_user: str = Field(
        default="",
        validation_alias=AliasChoices("TM_BASIC_AUTH_USER", "DOCKFLARE_BASIC_AUTH_USER"),
    )
    basic_auth_password: str = Field(
        default="",
        validation_alias=AliasChoices("TM_BASIC_AUTH_PASSWORD", "DOCKFLARE_BASIC_AUTH_PASSWORD"),
    )
    session_secret: str = Field(
        default="",
        validation_alias=AliasChoices("TM_SESSION_SECRET", "DOCKFLARE_SESSION_SECRET"),
    )
    session_ttl_seconds: int = Field(
        default=604800,
        ge=300,
        le=2592000,
        validation_alias=AliasChoices("TM_SESSION_TTL_SECONDS", "DOCKFLARE_SESSION_TTL_SECONDS"),
    )

    # Hub-Agent authentication (fail-closed when both are unset)
    public_hostname: str = Field(
        default="",
        validation_alias=AliasChoices("TM_PUBLIC_HOSTNAME", "DOCKFLARE_PUBLIC_HOSTNAME"),
    )
    agent_token: str = Field(
        default="",
        validation_alias=AliasChoices("TM_AGENT_TOKEN", "DOCKFLARE_AGENT_TOKEN"),
    )
    agent_tokens: str = Field(
        default="",
        validation_alias=AliasChoices("TM_AGENT_TOKENS", "DOCKFLARE_AGENT_TOKENS"),
    )
    agent_command_timeout: float = Field(
        default=30.0,
        validation_alias=AliasChoices(
            "TM_AGENT_COMMAND_TIMEOUT", "DOCKFLARE_AGENT_COMMAND_TIMEOUT"
        ),
    )

    # Runtime data directory marker (parent directory stores recovery & HTTPS deploy state)
    db_path: str = "tm.db"

    # Docker (set empty string "" to run in Hub-only mode without a local Docker socket)
    docker_host: str = "tcp://socket-proxy:2375"

    # Cloudflare
    cloudflared_image: str = DEFAULT_CLOUDFLARED_IMAGE

    # CORS (dev only)
    cors_origins: list[str] = ["http://localhost:5173"]

    model_config = {"env_prefix": "TM_", "env_file": PROJECT_ENV, "extra": "ignore"}

    def parsed_agent_tokens(self) -> dict[str, str]:
        """Parse comma-separated 'HOST_ID=SECRET' per-host agent tokens."""
        result: dict[str, str] = {}
        for entry in self.agent_tokens.split(","):
            raw = entry.strip()
            if not raw or "=" not in raw:
                continue
            host_id, _, secret = raw.partition("=")
            host_id = host_id.strip()
            secret = secret.strip()
            if host_id and secret:
                result[host_id] = secret
        return result

    def agent_auth_enabled(self) -> bool:
        """Return True if at least one Hub agent token is configured."""
        return bool(self.agent_token.strip() or self.parsed_agent_tokens())
