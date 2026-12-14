"""Request middleware for logging, request IDs, and security headers."""

from __future__ import annotations

import uuid

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp

from app.core.session import (
    SESSION_COOKIE_NAME,
    verify_basic_auth_header,
    verify_session_token,
)


class RequestIDMiddleware(BaseHTTPMiddleware):
    """Attach a unique request ID to every request/response."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        request_id = str(uuid.uuid4())
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        return response


class BasicAuthMiddleware(BaseHTTPMiddleware):
    """Require either a valid Dockflare session cookie or HTTP Basic Auth for protected routes."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        username: str,
        password: str,
        session_secret: str = "",
        exempt_paths: set[str] | None = None,
    ) -> None:
        super().__init__(app)
        self.username = username
        self.password = password
        self.session_secret = session_secret
        self.exempt_paths = exempt_paths or set()

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        if request.method == "OPTIONS" or request.url.path in self.exempt_paths:
            return await call_next(request)

        has_basic = self._authorized(request.headers.get("Authorization", ""))
        has_session = self._authorized_session(request.cookies.get(SESSION_COOKIE_NAME, ""))
        if not (has_basic or has_session):
            headers: dict[str, str] = {}
            if request.headers.get("X-Requested-With", "").lower() != "fetch":
                headers["WWW-Authenticate"] = "Basic"
            return JSONResponse(
                {"detail": "Authentication required"},
                status_code=401,
                headers=headers,
            )

        return await call_next(request)

    def _authorized(self, authorization: str) -> bool:
        return verify_basic_auth_header(
            authorization,
            expected_user=self.username,
            expected_password=self.password,
        )

    def _authorized_session(self, cookie_token: str) -> bool:
        return (
            verify_session_token(
                cookie_token,
                username=self.username,
                password=self.password,
                session_secret=self.session_secret,
            )
            is not None
        )
