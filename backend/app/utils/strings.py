"""String utilities for hostname parsing and validation."""

from __future__ import annotations

import re

_HOSTNAME_RE = re.compile(r"^(\*\.)?([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$")


def is_valid_hostname(hostname: str) -> bool:
    """Validate a hostname (including wildcard like *.example.com)."""
    return _HOSTNAME_RE.match(hostname) is not None
