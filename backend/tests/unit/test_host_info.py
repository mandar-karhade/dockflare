"""Tests for TTL-cached host info (public IP and architecture)."""

from __future__ import annotations

import asyncio

import pytest

from app.services import host_info
from app.services.host_info import PublicIPCache, get_local_arch


@pytest.mark.asyncio
async def test_public_ip_cache_coalesces_concurrent_requests_and_caches_within_ttl() -> None:
    calls = 0

    async def fetcher() -> str:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.02)
        return "203.0.113.10"

    cache = PublicIPCache(ttl_seconds=60.0, fetcher=fetcher)

    results = await asyncio.gather(*(cache.get() for _ in range(5)))
    cached_again = await cache.get()

    assert results == ["203.0.113.10"] * 5
    assert cached_again == "203.0.113.10"
    assert calls == 1


@pytest.mark.asyncio
async def test_public_ip_cache_refreshes_on_force_and_expiry() -> None:
    values = iter(["203.0.113.1", "203.0.113.2", "203.0.113.3"])

    async def fetcher() -> str:
        return next(values)

    cache = PublicIPCache(ttl_seconds=0.02, fetcher=fetcher)

    assert await cache.get() == "203.0.113.1"
    assert await cache.get(force=True) == "203.0.113.2"
    await asyncio.sleep(0.03)
    assert await cache.get() == "203.0.113.3"


@pytest.mark.asyncio
async def test_public_ip_cache_uses_shorter_ttl_on_failure() -> None:
    responses: list[str | None] = [None, "198.51.100.5"]

    async def fetcher() -> str | None:
        return responses.pop(0)

    cache = PublicIPCache(ttl_seconds=60.0, failure_ttl_seconds=0.02, fetcher=fetcher)

    assert await cache.get() is None
    assert await cache.get() is None  # Still within failure TTL
    await asyncio.sleep(0.03)
    assert await cache.get() == "198.51.100.5"


@pytest.mark.parametrize(
    ("raw_machine", "expected"),
    [
        ("x86_64", "linux_amd64"),
        ("AMD64", "linux_amd64"),
        ("aarch64", "linux_arm64"),
        ("arm64", "linux_arm64"),
        ("armv7l", "linux_armv7l"),
    ],
)
def test_get_local_arch_normalizes_machine_names(
    monkeypatch: pytest.MonkeyPatch, raw_machine: str, expected: str
) -> None:
    monkeypatch.setattr(host_info.platform, "machine", lambda: raw_machine)
    assert get_local_arch() == expected
