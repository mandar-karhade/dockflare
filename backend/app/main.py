"""FastAPI application factory and lifespan."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.deps import close_clients
from app.api.middleware import BasicAuthMiddleware, RequestIDMiddleware
from app.api.static import router as static_router
from app.api.v1.agents import ws_router as agents_ws_router
from app.api.v1.router import api_router
from app.config import Settings
from app.core.errors import (
    AgentCommandError,
    AgentUnavailableError,
    CFAPIError,
    ConflictError,
    DockerError,
    NotFoundError,
    TMError,
)
from app.logging_setup import setup_logging

logger = structlog.get_logger()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Startup and shutdown logic."""
    settings: Settings = app.state.settings
    if not settings.basic_auth_user or not settings.basic_auth_password:
        raise RuntimeError("Set DOCKFLARE_BASIC_AUTH_USER and DOCKFLARE_BASIC_AUTH_PASSWORD")
    setup_logging(settings.log_level)
    logger.info("dockflare.starting", host=settings.host, port=settings.port)
    try:
        yield
    finally:
        await close_clients()
        logger.info("dockflare.shutting_down")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build and configure the FastAPI application."""
    if settings is None:
        settings = Settings()

    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        openapi_url="/api/openapi.json" if settings.debug else None,
        docs_url="/api/docs" if settings.debug else None,
        redoc_url="/api/redoc" if settings.debug else None,
        lifespan=lifespan,
    )

    app.state.settings = settings

    # Middleware (order matters — outermost first)
    app.add_middleware(RequestIDMiddleware)
    app.add_middleware(
        BasicAuthMiddleware,
        username=settings.basic_auth_user,
        password=settings.basic_auth_password,
        session_secret=settings.session_secret,
        exempt_paths={
            "/api/v1/health",
            "/api/v1/auth/session",
            "/api/v1/auth/login",
            "/api/v1/auth/logout",
        },
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Domain exception handlers
    @app.exception_handler(NotFoundError)
    async def _handle_not_found(_request: Request, exc: NotFoundError) -> JSONResponse:
        return JSONResponse({"detail": exc.detail}, status_code=404)

    @app.exception_handler(ConflictError)
    async def _handle_conflict(_request: Request, exc: ConflictError) -> JSONResponse:
        return JSONResponse({"detail": exc.detail}, status_code=409)

    @app.exception_handler(CFAPIError)
    async def _handle_cf_error(_request: Request, exc: CFAPIError) -> JSONResponse:
        logger.warning("cloudflare.api_error", cf_code=exc.cf_code, detail=exc.detail)
        return JSONResponse({"detail": f"Cloudflare API error: {exc.detail}"}, status_code=502)

    @app.exception_handler(DockerError)
    async def _handle_docker_error(_request: Request, exc: DockerError) -> JSONResponse:
        logger.warning("docker.api_error", detail=exc.detail)
        return JSONResponse({"detail": f"Docker error: {exc.detail}"}, status_code=502)

    @app.exception_handler(AgentUnavailableError)
    async def _handle_agent_unavailable(
        _request: Request, exc: AgentUnavailableError
    ) -> JSONResponse:
        logger.warning("agent.unavailable", detail=exc.detail)
        return JSONResponse({"detail": exc.detail}, status_code=503)

    @app.exception_handler(AgentCommandError)
    async def _handle_agent_command_error(
        _request: Request, exc: AgentCommandError
    ) -> JSONResponse:
        logger.warning("agent.command_error", detail=exc.detail)
        return JSONResponse({"detail": exc.detail}, status_code=502)

    @app.exception_handler(TMError)
    async def _handle_tm_error(_request: Request, exc: TMError) -> JSONResponse:
        logger.error("dockflare.domain_error", detail=exc.detail)
        return JSONResponse({"detail": exc.detail}, status_code=500)

    # API & Agent WebSocket routes
    app.include_router(api_router)
    app.include_router(agents_ws_router)

    # SPA fallthrough (must be last)
    app.include_router(static_router)

    return app


# Default instance for uvicorn
app = create_app()
