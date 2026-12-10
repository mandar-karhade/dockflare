"""FastAPI application factory and lifespan."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.deps import close_clients
from app.api.middleware import BasicAuthMiddleware, RequestIDMiddleware
from app.api.static import router as static_router
from app.api.v1.router import api_router
from app.config import Settings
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
        exempt_paths={"/api/v1/health"},
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # API routes
    app.include_router(api_router)

    # SPA fallthrough (must be last)
    app.include_router(static_router)

    return app


# Default instance for uvicorn
app = create_app()
