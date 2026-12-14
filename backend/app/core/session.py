"""Stateless HMAC-signed session cookies and constant-time credential checks."""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import secrets
import time

SESSION_COOKIE_NAME = "dockflare_session"
DEFAULT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60


def verify_credentials(
    provided_user: str,
    provided_password: str,
    *,
    expected_user: str,
    expected_password: str,
) -> bool:
    """Compare username and password in constant time (fail-closed if unconfigured)."""
    if not expected_user or not expected_password:
        return False
    return secrets.compare_digest(
        provided_user.encode("utf-8"), expected_user.encode("utf-8")
    ) and secrets.compare_digest(
        provided_password.encode("utf-8"), expected_password.encode("utf-8")
    )


def verify_basic_auth_header(
    authorization: str,
    *,
    expected_user: str,
    expected_password: str,
) -> bool:
    """Validate an HTTP Authorization: Basic header."""
    scheme, _, encoded = authorization.partition(" ")
    if not expected_user or not expected_password:
        return False
    if scheme.lower() != "basic" or not encoded:
        return False

    try:
        decoded = base64.b64decode(encoded, validate=True).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError):
        return False

    username, separator, password = decoded.partition(":")
    if not separator:
        return False

    return verify_credentials(
        username,
        password,
        expected_user=expected_user,
        expected_password=expected_password,
    )


def _derive_signing_key(username: str, password: str, session_secret: str = "") -> bytes:
    """Derive an HMAC key bound to credentials so password rotation revokes sessions."""
    material = f"{session_secret}\x00{username}\x00{password}".encode()
    return hmac.new(b"dockflare-session-v1", material, hashlib.sha256).digest()


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode((data + padding).encode("ascii"))


def create_session_token(
    username: str,
    password: str,
    *,
    ttl_seconds: int = DEFAULT_SESSION_TTL_SECONDS,
    session_secret: str = "",
    now: float | None = None,
) -> str:
    """Issue a signed, expiring session token."""
    current = time.time() if now is None else now
    payload = {"u": username, "exp": int(current) + int(ttl_seconds)}
    payload_bytes = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    payload_b64 = _b64url_encode(payload_bytes)
    key = _derive_signing_key(username, password, session_secret)
    sig = hmac.new(key, payload_b64.encode("ascii"), hashlib.sha256).digest()
    return f"{payload_b64}.{_b64url_encode(sig)}"


def verify_session_token(
    token: str,
    *,
    username: str,
    password: str,
    session_secret: str = "",
    now: float | None = None,
) -> str | None:
    """Verify a signed session token and return the authenticated username or None."""
    if not token or not username or not password:
        return None
    if "." not in token:
        return None
    payload_b64, _, sig_b64 = token.partition(".")
    if not payload_b64 or not sig_b64 or "." in sig_b64:
        return None

    try:
        payload_b64.encode("ascii")
        provided_sig = _b64url_decode(sig_b64)
    except (UnicodeEncodeError, binascii.Error, ValueError):
        return None

    key = _derive_signing_key(username, password, session_secret)
    expected_sig = hmac.new(key, payload_b64.encode("ascii"), hashlib.sha256).digest()
    if not hmac.compare_digest(provided_sig, expected_sig):
        return None

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return None

    if not isinstance(payload, dict):
        return None
    token_user = payload.get("u")
    exp = payload.get("exp")
    if not isinstance(token_user, str) or not isinstance(exp, int) or isinstance(exp, bool):
        return None

    current = int(time.time() if now is None else now)
    if exp <= current:
        return None

    if not secrets.compare_digest(token_user.encode("utf-8"), username.encode("utf-8")):
        return None

    return username
