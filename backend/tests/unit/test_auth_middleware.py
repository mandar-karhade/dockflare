"""Test API Basic Auth middleware."""

from __future__ import annotations

import base64
from pathlib import Path

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.middleware import BasicAuthMiddleware
from app.config import Settings
from app.main import create_app


def _app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(
        BasicAuthMiddleware,
        username="admin",
        password="secret",
        exempt_paths={"/api/v1/health"},
    )

    @app.get("/api/v1/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/v1/zones")
    async def zones() -> dict[str, list[str]]:
        return {"zones": []}

    return app


@pytest.mark.asyncio
async def test_basic_auth_rejects_missing_credentials() -> None:
    transport = ASGITransport(app=_app())
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/v1/zones")

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Basic"


@pytest.mark.asyncio
async def test_basic_auth_rejects_wrong_credentials() -> None:
    transport = ASGITransport(app=_app())
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/v1/zones", auth=("admin", "wrong"))

    assert response.status_code == 401


@pytest.mark.asyncio
async def test_basic_auth_accepts_configured_credentials() -> None:
    transport = ASGITransport(app=_app())
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/v1/zones", auth=("admin", "secret"))

    assert response.status_code == 200
    assert response.json() == {"zones": []}


@pytest.mark.asyncio
async def test_basic_auth_exempts_health_check() -> None:
    transport = ASGITransport(app=_app())
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.asyncio
async def test_create_app_protects_api_when_basic_auth_env_is_set(monkeypatch) -> None:
    monkeypatch.setenv("DOCKFLARE_BASIC_AUTH_USER", "admin")
    monkeypatch.setenv("DOCKFLARE_BASIC_AUTH_PASSWORD", "secret")

    transport = ASGITransport(app=create_app())
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/v1/zones")

    assert response.status_code == 401


@pytest.mark.asyncio
async def test_create_app_hides_openapi_when_debug_is_disabled() -> None:
    settings = Settings(
        _env_file=None,
        DOCKFLARE_BASIC_AUTH_USER="admin",
        DOCKFLARE_BASIC_AUTH_PASSWORD="secret",
    )
    transport = ASGITransport(app=create_app(settings))
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/openapi.json", auth=("admin", "secret"))

    assert response.status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("credentials", ["é:secret", "admin:sécret", "missing-colon"])
async def test_basic_auth_rejects_invalid_credentials_without_server_error(credentials) -> None:
    token = base64.b64encode(credentials.encode("utf-8")).decode("ascii")
    transport = ASGITransport(app=_app())
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/v1/zones", headers={"Authorization": f"Basic {token}"})
    assert response.status_code == 401


def test_basic_auth_accepts_unicode_credentials() -> None:
    middleware = BasicAuthMiddleware(None, username="é", password="sécret")
    token = base64.b64encode("é:sécret".encode()).decode("ascii")
    assert middleware._authorized(f"Basic {token}")


@pytest.mark.asyncio
@pytest.mark.parametrize("user,password", [("", ""), ("admin", ""), ("", "secret")])
async def test_startup_requires_both_credentials(user, password) -> None:
    settings = Settings(_env_file=None, TM_BASIC_AUTH_USER=user, TM_BASIC_AUTH_PASSWORD=password)
    app = create_app(settings)
    with pytest.raises(RuntimeError, match="DOCKFLARE_BASIC_AUTH"):
        async with app.router.lifespan_context(app):
            pytest.fail("Startup must stop before serving requests")


def test_settings_use_project_env_from_backend_directory(monkeypatch) -> None:
    backend = Path(__file__).resolve().parents[2]
    monkeypatch.chdir(backend)
    assert Settings.model_config["env_file"] == backend.parent / ".env"


@pytest.mark.asyncio
async def test_static_files_stay_inside_public_directory(tmp_path, monkeypatch) -> None:
    from app.api import static

    root = tmp_path / "public"
    root.mkdir()
    (root / "index.html").write_text("dashboard")
    outside = tmp_path / "outside.txt"
    outside.write_text("private marker")
    (root / "alias").symlink_to(outside)
    monkeypatch.setattr(static, "STATIC_DIR", root)
    app = create_app(
        Settings(_env_file=None, TM_BASIC_AUTH_USER="admin", TM_BASIC_AUTH_PASSWORD="secret")
    )
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test", auth=("admin", "secret")
    ) as client:
        assert (await client.get("/index.html")).text == "dashboard"
        assert (await client.get("/dashboard")).text == "dashboard"
        for path in ["/%2e%2e/outside.txt", "/%2F" + str(outside).lstrip("/"), "/alias"]:
            assert (await client.get(path)).status_code == 404
