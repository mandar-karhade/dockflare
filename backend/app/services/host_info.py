"""Cached local host metadata (public IP and normalized architecture)."""

from __future__ import annotations

import asyncio
import json
import platform
import socket
import time
from collections.abc import Awaitable, Callable
from pathlib import Path

import httpx
import structlog

logger = structlog.get_logger()

DEFAULT_IP_TTL_SECONDS = 900.0
DEFAULT_FAILURE_TTL_SECONDS = 60.0
IPIFY_URL = "https://api.ipify.org"


def get_local_arch() -> str:
    """Return host architecture normalized to cloudflared naming."""
    machine = platform.machine()
    if machine in ("x86_64", "AMD64"):
        return "linux_amd64"
    if machine in ("aarch64", "arm64", "ARM64"):
        return "linux_arm64"
    return f"linux_{machine}"


async def _fetch_public_ip() -> str | None:
    try:
        async with httpx.AsyncClient(timeout=5.0) as http:
            resp = await http.get(IPIFY_URL)
            resp.raise_for_status()
            ip = resp.text.strip()
            return ip or None
    except Exception as exc:
        logger.debug("host_info.public_ip_lookup_failed", error=str(exc))
        return None


class PublicIPCache:
    """TTL cache for the host's public IP with in-flight request coalescing."""

    def __init__(
        self,
        *,
        ttl_seconds: float = DEFAULT_IP_TTL_SECONDS,
        failure_ttl_seconds: float = DEFAULT_FAILURE_TTL_SECONDS,
        fetcher: Callable[[], Awaitable[str | None]] = _fetch_public_ip,
    ) -> None:
        self._ttl = ttl_seconds
        self._failure_ttl = failure_ttl_seconds
        self._fetcher = fetcher
        self._lock = asyncio.Lock()
        self._ip: str | None = None
        self._expires_at: float = 0.0
        self._populated = False

    async def get(self, *, force: bool = False) -> str | None:
        now = time.monotonic()
        if not force and self._populated and now < self._expires_at:
            return self._ip

        async with self._lock:
            now = time.monotonic()
            if not force and self._populated and now < self._expires_at:
                return self._ip

            ip = await self._fetcher()
            self._ip = ip
            self._populated = True
            ttl = self._ttl if ip is not None else self._failure_ttl
            self._expires_at = time.monotonic() + ttl
            return self._ip

    def invalidate(self) -> None:
        self._populated = False
        self._expires_at = 0.0
        self._ip = None


_public_ip_cache = PublicIPCache()


async def get_local_public_ip(*, force: bool = False) -> str | None:
    """Return the cached public IP for this host."""
    return await _public_ip_cache.get(force=force)


def reset_public_ip_cache() -> None:
    """Reset the module-level public IP cache (primarily for tests)."""
    _public_ip_cache.invalidate()


def resolve_local_host_id(
    db_path: str | Path,
    inventory: dict[str, str],
    local_public_ip: str | None,
) -> str:
    """Resolve a stable identifier for this host (inventory synonym or local hostname)."""
    state_path = Path(db_path).parent / "deployment-https.json"
    if state_path.exists():
        try:
            state = json.loads(state_path.read_text())
            deploy_ip = state.get("ip") if isinstance(state, dict) else None
            if isinstance(deploy_ip, str) and deploy_ip in inventory:
                return inventory[deploy_ip]
        except (OSError, ValueError) as exc:
            logger.debug("host_info.deploy_state_read_failed", error=str(exc))

    if local_public_ip and local_public_ip in inventory:
        return inventory[local_public_ip]

    hostname = socket.gethostname().split(".")[0].strip()
    return hostname or "local"
