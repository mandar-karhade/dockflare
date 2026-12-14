"""Exception hierarchy for Dockflare.

Mapped to HTTP responses via FastAPI exception handlers in app.main.
"""

from __future__ import annotations


class TMError(Exception):
    """Base error for all Dockflare domain exceptions."""

    def __init__(self, message: str = "", *, detail: str | None = None) -> None:
        self.detail = detail or message
        super().__init__(message)


class NotFoundError(TMError):
    """Entity not found."""

    def __init__(self, entity_type: str, entity_id: int | str) -> None:
        self.entity_type = entity_type
        self.entity_id = entity_id
        super().__init__(f"{entity_type} {entity_id} not found")


class ConflictError(TMError):
    """Resource conflict."""


class CFAPIError(TMError):
    """Cloudflare API returned an error."""

    def __init__(self, cf_code: int, message: str) -> None:
        self.cf_code = cf_code
        super().__init__(message)


class DockerError(TMError):
    """Docker operation failure."""


class AgentUnavailableError(TMError):
    """Requested remote Dockflare agent is not connected."""


class AgentCommandError(TMError):
    """Remote Dockflare agent failed to execute a command."""
