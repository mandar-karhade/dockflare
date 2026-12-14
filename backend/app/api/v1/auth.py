"""Session authentication endpoints for the dedicated Dockflare login UI."""

from __future__ import annotations

import time
from collections import deque

import structlog
from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.config import Settings
from app.core.session import (
    SESSION_COOKIE_NAME,
    create_session_token,
    verify_basic_auth_header,
    verify_credentials,
    verify_session_token,
)

logger = structlog.get_logger()

router = APIRouter(prefix="/auth", tags=["auth"])

LOGIN_RATE_LIMIT_MAX_FAILURES = 10
LOGIN_RATE_LIMIT_WINDOW_SECONDS = 60.0


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=256)
    password: str = Field(min_length=1, max_length=1024)


class AuthSessionResponse(BaseModel):
    authenticated: bool
    username: str | None = None
    auth_method: str | None = None


def _is_https_request(request: Request) -> bool:
    forwarded = request.headers.get("x-forwarded-proto", "")
    if forwarded:
        first_proto = forwarded.split(",", 1)[0].strip().lower()
        return first_proto == "https"
    return request.url.scheme == "https"


def _client_key(request: Request) -> str:
    cf_ip = request.headers.get("cf-connecting-ip", "").strip()
    if cf_ip:
        return cf_ip
    xff = request.headers.get("x-forwarded-for", "").strip()
    if xff:
        return xff.split(",", 1)[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _failure_bucket(request: Request) -> dict[str, deque[float]]:
    buckets: dict[str, deque[float]] | None = getattr(
        request.app.state, "_login_failures", None
    )
    if buckets is None:
        buckets = {}
        request.app.state._login_failures = buckets
    return buckets


def _prune_and_check_rate_limit(request: Request, key: str, now: float) -> bool:
    buckets = _failure_bucket(request)
    timestamps = buckets.get(key)
    if not timestamps:
        return False
    cutoff = now - LOGIN_RATE_LIMIT_WINDOW_SECONDS
    while timestamps and timestamps[0] <= cutoff:
        timestamps.popleft()
    if not timestamps:
        buckets.pop(key, None)
        return False
    return len(timestamps) >= LOGIN_RATE_LIMIT_MAX_FAILURES


def _record_login_failure(request: Request, key: str, now: float) -> None:
    buckets = _failure_bucket(request)
    timestamps = buckets.setdefault(key, deque())
    cutoff = now - LOGIN_RATE_LIMIT_WINDOW_SECONDS
    while timestamps and timestamps[0] <= cutoff:
        timestamps.popleft()
    timestamps.append(now)


def _clear_login_failures(request: Request, key: str) -> None:
    _failure_bucket(request).pop(key, None)


@router.get("/session", response_model=AuthSessionResponse)
async def get_session(request: Request, response: Response) -> AuthSessionResponse:
    """Return whether the caller currently has a valid session cookie or Basic Auth header."""
    response.headers["Cache-Control"] = "no-store"
    settings: Settings = request.app.state.settings

    cookie_token = request.cookies.get(SESSION_COOKIE_NAME, "")
    session_user = verify_session_token(
        cookie_token,
        username=settings.basic_auth_user,
        password=settings.basic_auth_password,
        session_secret=settings.session_secret,
    )
    if session_user:
        return AuthSessionResponse(
            authenticated=True, username=session_user, auth_method="session"
        )

    if verify_basic_auth_header(
        request.headers.get("Authorization", ""),
        expected_user=settings.basic_auth_user,
        expected_password=settings.basic_auth_password,
    ):
        return AuthSessionResponse(
            authenticated=True, username=settings.basic_auth_user, auth_method="basic"
        )

    return AuthSessionResponse(authenticated=False, username=None, auth_method=None)


@router.post("/login", response_model=AuthSessionResponse)
async def login(
    body: LoginRequest, request: Request, response: Response
) -> Response | AuthSessionResponse:
    """Validate Hub credentials and issue an HttpOnly signed session cookie."""
    settings: Settings = request.app.state.settings
    client_ip = _client_key(request)
    now = time.monotonic()

    if _prune_and_check_rate_limit(request, client_ip, now):
        logger.warning("auth.login_rate_limited", client_ip=client_ip)
        return JSONResponse(
            {"detail": "Too many failed sign-in attempts. Please wait a minute and try again."},
            status_code=429,
            headers={
                "Cache-Control": "no-store",
                "Retry-After": str(int(LOGIN_RATE_LIMIT_WINDOW_SECONDS)),
            },
        )

    if not verify_credentials(
        body.username.strip(),
        body.password,
        expected_user=settings.basic_auth_user,
        expected_password=settings.basic_auth_password,
    ):
        _record_login_failure(request, client_ip, now)
        logger.warning("auth.login_failed", client_ip=client_ip)
        return JSONResponse(
            {"detail": "Invalid username or password"},
            status_code=401,
            headers={"Cache-Control": "no-store"},
        )

    _clear_login_failures(request, client_ip)
    token = create_session_token(
        settings.basic_auth_user,
        settings.basic_auth_password,
        ttl_seconds=settings.session_ttl_seconds,
        session_secret=settings.session_secret,
    )
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=settings.session_ttl_seconds,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
        path="/",
    )
    logger.info("auth.login_succeeded", username=settings.basic_auth_user, client_ip=client_ip)
    return AuthSessionResponse(
        authenticated=True, username=settings.basic_auth_user, auth_method="session"
    )


@router.post("/logout", response_model=AuthSessionResponse)
async def logout(request: Request, response: Response) -> AuthSessionResponse:
    """Clear the Dockflare session cookie."""
    response.headers["Cache-Control"] = "no-store"
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
    )
    return AuthSessionResponse(authenticated=False, username=None, auth_method=None)
