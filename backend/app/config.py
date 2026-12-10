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

    # Runtime data directory marker (parent directory stores recovery & HTTPS deploy state)
    db_path: str = "tm.db"

    # Docker
    docker_host: str = "tcp://socket-proxy:2375"

    # Cloudflare
    cloudflared_image: str = DEFAULT_CLOUDFLARED_IMAGE

    # CORS (dev only)
    cors_origins: list[str] = ["http://localhost:5173"]

    model_config = {"env_prefix": "TM_", "env_file": PROJECT_ENV, "extra": "ignore"}
