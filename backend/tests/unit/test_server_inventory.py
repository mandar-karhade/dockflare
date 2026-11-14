"""Reject ambiguous inventory data before a deployment can contact a server."""

import json

import pytest

from app.server_inventory import hostname_for_ip


@pytest.mark.parametrize(
    "contents, message",
    [
        ('{"192.168.0.161":"161H","192.168.0.161":"161R"}', "Duplicate IP"),
        ('{"192.168.0.161":"161H","10.0.0.161":"161H"}', "Duplicate server synonym"),
        ('{"192.168.0.161":"61H"}', "Invalid synonym"),
        ('{"192.168.0.161":"161X"}', "Invalid synonym"),
        ('{"192.168.0.161":"162H"}', "must match"),
        ('{"invalid":"161H"}', "Expected"),
        ("[]", "must map"),
        ("{", "property name"),
    ],
)
def test_invalid_inventory_stops_deployment(tmp_path, contents, message):
    inventory = tmp_path / "server-inventory.json"
    inventory.write_text(contents)
    with pytest.raises(ValueError, match=message):
        hostname_for_ip("192.168.0.161", inventory)


def test_missing_inventory_stops_deployment(tmp_path):
    with pytest.raises(FileNotFoundError):
        hostname_for_ip("192.168.0.161", tmp_path / "missing.json")


def test_only_explicit_synonym_is_used(tmp_path):
    inventory = tmp_path / "server-inventory.json"
    inventory.write_text(json.dumps({"192.168.0.161": "161R"}))
    assert hostname_for_ip("192.168.0.161", inventory) == "161r-dockflare.abbrv8.com"
