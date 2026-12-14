# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Before answering any question, reason step by step. Many questions contain subtle constraints, hidden assumptions, or trick aspects that are invisible to surface-level pattern matching. Verify that the answer you are about to give is actually sensible given ALL the details in the question, not just the most salient one.


## Repository State

Dockflare is an active full-stack self-hosted Cloudflare Tunnel & Docker management plane:

- **Backend (`backend/`):** Python 3.12+, FastAPI, Pydantic v2, `httpx`, `docker` SDK, `websockets`, `structlog`, `tenacity`, `pytest`, `ruff`, `mypy` (stateless — Cloudflare API & Docker daemons are live sources of truth)
- **Hub + Outbound Agent (`backend/app/agent/`, `backend/app/services/agent_registry.py`, `backend/app/services/host_executor.py`):** Central Hub serves authenticated `/ws/agent` WebSocket; worker hosts run lightweight `python -m app.agent` (`docker/compose.agent.yml`) with zero `CF_TOKEN` and secret-stripped container inventory
- **Frontend (`frontend/`):** React 18 / TypeScript / TanStack Router / TanStack Query / Tailwind CSS / Vite / Vitest (`npm`) — 3-level Devices → Device → Project (Service Cards) UI
- **Deploy (`docker/`, `deploy.sh`, `server-inventory.json`):** Docker Compose + `tecnativa/docker-socket-proxy` + Nginx + Cloudflare Tunnel HTTPS deployment (plus `docker/compose.agent.yml` for worker hosts)
- **Design specs (`docs/design/`):** Original 14-document architecture and roadmap specification

### Git & PR Workflow
- Branch feature/bugfix/improvement PRs from **`dev`** (`branch → dev`), then release `dev → main`.
- Before opening a PR, run backend (`pytest`, `scripts/tests`, `ruff check`, `ruff format --check`, `mypy`) and frontend (`npm run typecheck`, `npm run lint`, `npm test -- --run`, `npm run build`).

## Authoritative Design Docs (`docs/design/`)

`01-architecture.md`, `02-data-model.md`, `03-cloudflare-integration.md`, `04-docker-integration.md`, `05-api-specification.md`, `06-rotation-engine.md`, `07-reconciliation.md`, `08-security.md`, `09-frontend-spec.md`, `10-deployment.md`, `11-implementation-plan.md`, `12-project-structure.md`, `13-testing-strategy.md`, `14-claude-code-guide.md`.

## Common Commands (see `Makefile`)

- Backend tests: `.venv/bin/pytest` and `.venv/bin/python -m unittest discover -s scripts/tests`
- Backend lint/format/typecheck: `.venv/bin/ruff check backend`, `.venv/bin/ruff format --check backend`, `.venv/bin/mypy backend/app`
- Frontend checks (in `frontend/`): `npm run typecheck`, `npm run lint`, `npm test -- --run`, `npm run build`
- Local dev: `make dev-backend` / `make dev-frontend` (Vite supports `DOCKFLARE_API_TARGET` and `DOCKFLARE_DEV_BASIC_AUTH` for proxying to a local backend)

## Non-Negotiable Architectural Rules

Load-bearing — violating these breaks the threat model or reconciliation loop.

- **DB is source of truth for intended state.** CF + Docker are "reality". Drift = mismatch. Reconcile via `reconcile_to_db` (push DB→reality) or `accept_external` (pull reality→DB). Never decide off a stale reality snapshot without reconciling first.
- **Fakes before reals.** Every external client ships with `FakeX` in `app/clients/*/fake.py` implementing the same `typing.Protocol`. Service-layer tests run against fakes — no network / no Docker.
- **Never mount `/var/run/docker.sock` into the manager directly.** Always via `socket-proxy`.
- **Secrets live in Docker secrets at `/run/secrets/*`, not env vars.** Exception: `TUNNEL_TOKEN` must be env on each `cloudflared` sidecar (cloudflared reads only env/argv).
- **`docker-py` is sync — wrap every call in `asyncio.to_thread` from async handlers.**
- **Split DB writes from CF/Docker calls across transactions.** Insert with `status='provisioning'` → external ops outside txn → update to `active`/`error`.
- **Idempotency at service layer.** Same-key create either noops or errors "already exists" — never half-state.
- **Every state-changing service method uses `audit_context`** (`app/core/audit.py`) to write success/failure `audit_log` rows.
- **Every `PUT /cfd_tunnel/{id}/configurations` ends with catch-all `{"service":"http_status:404"}`.** Use the shared ingress builder.
- **Never log secrets.** Redaction util required; lint rule forbids `logger.*` on `*_encrypted` / `*token*` fields (except `token_last_four`).
- **Explicit error hierarchy:** `TMError` → `NotFoundError`, `ConflictError` (→ `DNSConflictError`), `RotationError`, `CFAPIError`. No bare `Exception`. FastAPI handlers map to HTTP.
- **Re-detect conflicts server-side** on every resolution flow — never act on a client flag alone.
- **Pin `cloudflared` to a minor (e.g. `2024.x.x`), not `:latest`**; allow per-tunnel override in settings.

## Dependency Direction (enforced by import-linter in CI)

```
api      →  services  →  clients + core + models
workers  →  services + clients
realtime →  services + core
clients  →  core
services →  clients + models + core        (no api, no workers)
models   →  core
core     →  nothing
```

## Phase Discipline

Phases in `docs/11-implementation-plan.md` are sequential. Inside a phase: DB migration → service logic → API → GUI; tests alongside code. Phase 4 already gives a working happy-path tunnel manager; later phases harden. Don't build everything before v0.1.
