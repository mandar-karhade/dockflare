"""Unit tests for stateless signed session cookies and /api/v1/auth endpoints."""

from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from app.api.v1.auth import LOGIN_RATE_LIMIT_MAX_FAILURES
from app.config import Settings
from app.core.session import (
    SESSION_COOKIE_NAME,
    create_session_token,
    verify_session_token,
)
from app.main import create_app


def _make_settings(**overrides: object) -> Settings:
    return Settings(
        _env_file=None,
        DOCKFLARE_BASIC_AUTH_USER="admin",
        DOCKFLARE_BASIC_AUTH_PASSWORD="super-secret-password",
        docker_host="",
        **overrides,  # type: ignore[arg-type]
    )


def test_session_token_roundtrip_tamper_expiry_and_password_rotation() -> None:
    token = create_session_token("admin", "pw1", ttl_seconds=600, now=1_000.0)
    assert verify_session_token(token, username="admin", password="pw1", now=1_050.0) == "admin"

    # Expired token rejected
    assert verify_session_token(token, username="admin", password="pw1", now=1_600.0) is None

    # Password rotation immediately invalidates existing tokens
    assert verify_session_token(token, username="admin", password="pw2", now=1_050.0) is None

    # Tampered signature or payload rejected
    payload, _, sig = token.partition(".")
    bad_sig = sig[:-1] + ("A" if sig[-1] != "A" else "B")
    assert (
        verify_session_token(
            f"{payload}.{bad_sig}", username="admin", password="pw1", now=1_050.0
        )
        is None
    )
    assert (
        verify_session_token("not-a-valid-token", username="admin", password="pw1", now=1_050.0)
        is None
    )


@pytest.mark.asyncio
async def test_session_login_protected_route_and_logout_flow() -> None:
    app = create_app(_make_settings())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as client:
        # Unauthenticated session check returns 200 authenticated=False (no 401 popup)
        sess = await client.get("/api/v1/auth/session")
        assert sess.status_code == 200
        assert sess.json() == {"authenticated": False, "username": None, "auth_method": None}
        assert sess.headers.get("cache-control") == "no-store"

        # Protected endpoint rejects unauthenticated requests
        unauth = await client.get("/api/v1/agents")
        assert unauth.status_code == 401
        assert unauth.headers.get("www-authenticate") == "Basic"

        # Fetch requests omit WWW-Authenticate so browsers do not pop a native Basic Auth dialog
        fetch_unauth = await client.get("/api/v1/agents", headers={"X-Requested-With": "fetch"})
        assert fetch_unauth.status_code == 401
        assert "www-authenticate" not in fetch_unauth.headers

        # Wrong password returns 401 without WWW-Authenticate
        bad_login = await client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": "wrong"},
        )
        assert bad_login.status_code == 401
        assert "www-authenticate" not in bad_login.headers

        # Valid login issues HttpOnly SameSite=Lax cookie (+ Secure behind HTTPS proxy)
        ok_login = await client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": "super-secret-password"},
            headers={"X-Forwarded-Proto": "https"},
        )
        assert ok_login.status_code == 200
        assert ok_login.json() == {
            "authenticated": True,
            "username": "admin",
            "auth_method": "session",
        }
        set_cookie = ok_login.headers["set-cookie"]
        assert f"{SESSION_COOKIE_NAME}=" in set_cookie
        assert "HttpOnly" in set_cookie
        assert "SameSite=lax" in set_cookie
        assert "Secure" in set_cookie

        # Session check and protected API now succeed via cookie
        sess_after = await client.get("/api/v1/auth/session")
        assert sess_after.json() == {
            "authenticated": True,
            "username": "admin",
            "auth_method": "session",
        }
        agents_res = await client.get("/api/v1/agents")
        assert agents_res.status_code == 200

        # Logout clears session cookie
        out = await client.post("/api/v1/auth/logout")
        assert out.status_code == 200
        assert out.json()["authenticated"] is False
        assert (await client.get("/api/v1/agents")).status_code == 401


@pytest.mark.asyncio
async def test_session_endpoint_recognizes_basic_auth_header() -> None:
    app = create_app(_make_settings())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/api/v1/auth/session", auth=("admin", "super-secret-password"))
        assert res.status_code == 200
        assert res.json() == {
            "authenticated": True,
            "username": "admin",
            "auth_method": "basic",
        }


@pytest.mark.asyncio
async def test_login_rate_limits_repeated_failures() -> None:
    app = create_app(_make_settings())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        headers = {"CF-Connecting-IP": "203.0.113.42"}
        for _ in range(LOGIN_RATE_LIMIT_MAX_FAILURES):
            resp = await client.post(
                "/api/v1/auth/login",
                json={"username": "admin", "password": "wrong"},
                headers=headers,
            )
            assert resp.status_code == 401

        blocked = await client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": "super-secret-password"},
            headers=headers,
        )
        assert blocked.status_code == 429
        assert "retry-after" in blocked.headers
