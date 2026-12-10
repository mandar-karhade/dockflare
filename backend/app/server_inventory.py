"""Validate the explicit server inventory without network access or dependencies."""

from __future__ import annotations

import ipaddress
import json
import re
import sys
from pathlib import Path

DOMAIN = "abbrv8.com"
INVENTORY_PATH = Path(__file__).resolve().parents[1] / "server-inventory.json"
if not INVENTORY_PATH.exists():
    INVENTORY_PATH = INVENTORY_PATH.parent.parent / "server-inventory.json"


def _unique_entries(pairs: list[tuple[str, str]]) -> dict[str, str]:
    entries = {}
    for ip, synonym in pairs:
        if ip in entries:
            raise ValueError(f"Duplicate IP in inventory: {ip}")
        entries[ip] = synonym
    return entries


def hostname_for_ip(ip: str, inventory_path: Path = INVENTORY_PATH) -> str:
    """Return a hostname only after validating every inventory entry."""
    ip = str(ipaddress.IPv4Address(ip))
    inventory = json.loads(inventory_path.read_text(), object_pairs_hook=_unique_entries)
    if not isinstance(inventory, dict):
        raise ValueError("Server inventory must map IP addresses to synonyms.")
    synonyms = set()
    for address, synonym in inventory.items():
        address = str(ipaddress.IPv4Address(address))
        if not isinstance(synonym, str) or not re.fullmatch(r"[0-9]{3}[HR]", synonym):
            raise ValueError(f"Invalid synonym for {address}: use three digits followed by H or R.")
        if synonym in synonyms:
            raise ValueError(f"Duplicate server synonym: {synonym}")
        if synonym[:3] != f"{int(address.split('.')[-1]):03d}":
            raise ValueError(f"Synonym {synonym} must match the last octet of {address}.")
        synonyms.add(synonym)
    if ip not in inventory:
        raise ValueError(
            f"No inventory entry for {ip}. "
            "Add its synonym to server-inventory.json before deploying."
        )
    return f"{inventory[ip].lower()}-dockflare.{DOMAIN}"


if __name__ == "__main__":
    try:
        print(
            hostname_for_ip(sys.argv[1], Path(sys.argv[2]) if len(sys.argv) > 2 else INVENTORY_PATH)
        )
    except (ValueError, OSError, IndexError) as exc:
        sys.exit(str(exc))
