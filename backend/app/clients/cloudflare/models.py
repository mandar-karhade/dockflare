"""Cloudflare-specific helper predicates."""

from __future__ import annotations

from typing import Any


def owns_tunnel_cname(record: dict[str, Any], tunnel_id: str) -> bool:
    return (
        record.get("type") == "CNAME"
        and (record.get("content") or "").lower().rstrip(".")
        == f"{tunnel_id.lower()}.cfargotunnel.com"
    )
