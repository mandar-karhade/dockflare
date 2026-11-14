# Dockflare

**A self-hosted management plane for Cloudflare Tunnels.**

One dashboard to manage all your tunnels, routes, and cloudflared sidecars across Docker Compose projects — replacing scattered `.env` tokens and per-project cloudflared services.

![Dockflare Dashboard](docs/images/demo.png)

## Deploying main or dev

Run from your local Git checkout with `.env` beside `deploy.sh`:

```bash
./deploy.sh --host m@192.168.0.161          # origin/main by default
./deploy.sh --main --host m@192.168.0.161   # explicit main
./deploy.sh --dev --host m@192.168.0.161    # origin/dev
./deploy.sh --dev --host m@192.168.0.161 frontend
```

The script fetches the selected branch from `origin` and deploys a temporary snapshot of that exact commit. It prints the branch, commit, and destination before confirmation. Your current branch and uncommitted edits are left untouched; `--dev` does not commit or push local work to GitHub. The local `.env` is copied separately. Both branch flags cannot be used together.

`--sync-only`, component selection (`backend` or `frontend`), `--app-dir`, and the existing host/directory environment overrides remain available. Both branches deploy to the same destination unless you explicitly change the host or app directory. `--setup` only prepares the remote host and does not fetch or deploy either branch.

A committed `frontend/package-lock.json` is used when available. For older branches without one, the script requires local npm and generates a lockfile from the selected branch's manifest in the temporary directory, with package scripts disabled. It never copies your working tree's lockfile. Without a committed lockfile, dependency versions can vary within the manifest's allowed ranges. Temporary source files are removed on completion, failure, or interruption.

## Why

If you run multiple projects on a VPS with Cloudflare Tunnels, you probably have this:

```
project-a/
  docker-compose.yml    # has a cloudflared service
  .env                  # has TUNNEL_TOKEN=eyJ...

project-b/
  docker-compose.yml    # has another cloudflared service
  .env                  # has another TUNNEL_TOKEN=eyJ...

project-c/
  ...same pattern...
```

Every new hostname means editing ingress YAML, every new project means creating a tunnel in the CF dashboard, copying tokens, and restarting stacks. Token rotation? Manual across every project.

**Dockflare replaces all of that:**

- One UI to see all tunnels, routes, containers, and their connections
- Create, edit, delete, and recreate tunnels without touching compose files
- Edit ingress routes with a service picker that shows your running Docker containers
- Export/import tunnel configs for backup and migration
- One-click recreate (token rotation) — same name, same routes, fresh token
- Filter tunnels by machine (IP + architecture) when managing multiple servers
- Remove `cloudflared` from your compose files — Dockflare manages sidecars for you

## Quick Start

### Prerequisites

- A VPS/server running Docker with your projects
- A Cloudflare account with at least one zone

Install the system packages `setup.sh` expects (one-time, requires sudo):

```bash
# make, curl, Python 3.12, Docker
sudo apt update
sudo apt install -y make curl python3.12 python3.12-venv docker.io

# Node.js 20+ (Ubuntu's default 'nodejs' is too old)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

`uv` is *not* a prerequisite — `setup.sh` installs it for you under `~/.local/bin`.

### 1. Create a Cloudflare API Token

Go to [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) and create a **Custom Token** with these permissions:

| Scope | Resource | Access |
|---|---|---|
| Cloudflare Tunnel | Account | Edit |
| DNS | Zone | Edit |
| Zone | Zone | Read |
| Zone Settings | Zone | Read |
| Account Settings | Account | Read |

Set **Account Resources** to your account and **Zone Resources** to "All zones" (or specific zones).

### 2. Clone and Configure

```bash
git clone https://github.com/yourusername/dockflare.git
cd dockflare
```

Create a `.env` file in the project root:

```
CF_TOKEN=your_cloudflare_api_token_here
DOCKFLARE_BASIC_AUTH_USER=admin
DOCKFLARE_BASIC_AUTH_PASSWORD=change_me_to_a_long_random_password
```

The Docker deployment serves the frontend and API through nginx with HTTP Basic Auth.
Port 8088 binds to `127.0.0.1` by default. Use a Cloudflare Tunnel pointing to
`http://frontend:80` on the Compose network for HTTPS access, or use
`ssh -L 8088:127.0.0.1:8088 user@server` for local access.
Requests forwarded by Cloudflare over HTTP redirect to HTTPS.
Set `DOCKFLARE_BIND_ADDRESS` explicitly if a different host binding is required.
Only localhost, private RFC1918 networks, `98.40.139.139`, and `2601:2c3:c37e:7c50:145e:92ce:290a:1ba2` are allowed through the reverse proxy.

### 3. Run setup

```bash
./scripts/setup.sh
# or, equivalently:
make setup
```

The script is idempotent (safe to re-run) and performs:

1. **Install `uv`** to `~/.local/bin` via the official installer if missing.
2. **Verify `node`/`npm`** are on `PATH`; aborts with an install hint if not.
3. **Create `.venv`** with Python 3.12 (`uv venv`) and install Python deps editably with dev extras (`uv pip install -e ".[dev]"`).
4. **`npm install`** inside `frontend/`.
5. **`alembic upgrade head`** to initialize the SQLite DB.
6. **Add your user to the `docker` group** via `sudo usermod -aG docker` if not already a member — required so the manager can read `/var/run/docker.sock`.
7. **Start uvicorn** on `0.0.0.0:8088` with auto-reload. If the docker group was just added, uvicorn is launched under `sg docker` so it inherits the new group without you logging out.

Flags: `--no-start` (install only), `--no-frontend`, `--no-migrate`.

If the docker group was added on this run, your *existing* shells still won't see it until you log out and back in. Until then, run new commands inside `newgrp docker` or just re-run `./scripts/setup.sh`.

### 4. Start the frontend

In a second terminal:

```bash
cd frontend
npm run dev
```

Open **http://your-server-ip:5173** in your browser.

### 5. What You'll See

The dashboard shows:

- **All your CF tunnels** with connection status, origin IP, and machine identifier
- **All Docker Compose projects** with their containers, services, ports, and networks
- **Route mappings** — which hostname points to which container/service
- **Machine filter** — filter tunnels by server (distinguishes by IP + architecture)

### 6. Managing Tunnels

**cloudflared version:** New sidecars use `cloudflare/cloudflared:2026.8.3`, pinned to the [Cloudflare release](https://github.com/cloudflare/cloudflared/releases/tag/2026.8.3). Set `TM_CLOUDFLARED_IMAGE` to override it. The same default applies to tunnel creation, adoption, import, and recreation.

Updating Dockflare or restarting an existing container does **not** change that container's image. To clear an unsupported-version warning on an existing connector, replace the cloudflared container using the new image and the existing tunnel token and Docker networks; preserve its Dockflare labels if it is managed by Dockflare. Verify the replacement connects before removing the old container. Cloudflare's [Docker update instructions](https://developers.cloudflare.com/tunnel/downloads/update-cloudflared/) describe this process. The dashboard's **Recreate** action also uses the configured image, but replaces the Cloudflare tunnel and updates DNS, so it is not a connector-only upgrade.

**Adopting existing tunnels:** Your current tunnels appear automatically. To have Dockflare manage a tunnel's sidecar, remove `cloudflared` from that project's `docker-compose.yml` and use the "Recreate" button — Dockflare will spawn and manage the sidecar.

**Creating new tunnels:** Click "New Tunnel", specify a name and optionally a target compose project/service.

**Editing routes:** Click "Edit" on a tunnel to modify its ingress rules. The service picker dropdown shows all running Docker containers with their ports.

**Tunnel recreation.** Recreate saves the complete Cloudflare configuration before it stops the connector or deletes the tunnel. The switch to the replacement tunnel causes downtime. If a later step fails, look for the newest matching `tunnel-recovery-*.json` beside the backend database (in `/app/data` under Docker). The file contains the original tunnel ID, name, and full `config` object. To recover, apply that object to the replacement tunnel, reconnect its connector, and verify each DNS target. Recovery files are private to the backend user and retained across retries.

**Backup/migration:** "Export" downloads a JSON config. "Import" creates a new tunnel from that config. Use this to move tunnels between servers.

## Architecture

```
Browser  -->  Vite (dev) / Static (prod)  -->  FastAPI Backend
                                                   |
                                    +--------------+--------------+
                                    |              |              |
                              Docker API    Cloudflare API    SQLite DB
                              (containers)  (tunnels/DNS)    (state)
```

- **Backend:** Python 3.12, FastAPI, SQLModel, httpx, docker-py
- **Frontend:** React 18, TypeScript, TanStack Query, Tailwind CSS, Vite
- **Database:** SQLite (WAL mode) for tunnel state, audit logs, and caching

## Docker Compose Standard

When Dockflare manages your tunnels, your compose files simplify to just the project services:

```yaml
# Before
services:
  web:
    image: my-app
  cloudflared:              # <-- remove this
    image: cloudflare/cloudflared
    command: tunnel run
    environment:
      TUNNEL_TOKEN: ${CF_TUNNEL_TOKEN}

# After
services:
  web:
    image: my-app
  # cloudflared managed by Dockflare
```

Let Docker Compose create the default network automatically. Dockflare discovers the network and attaches the cloudflared sidecar to it.

## Development

```bash
# Run tests
make test-backend

# Lint
make lint-backend

# Type check
make typecheck-backend

# Format
make format
```

## License

MIT

### Application version

The header displays Dockflare's version beside its name and connection status, using `major.minor.patch` format (currently `0.1.0`). It is read from `frontend/package.json` at build time, so rebuild the frontend when changing the version. Keep the frontend package version, Python project version in `pyproject.toml`, and FastAPI version in `backend/app/main.py` aligned when making a release.

## Deploy with an inventory HTTPS URL

Register each target IP in the root `server-inventory.json` before deployment.
Values use the last IPv4 octet padded to three digits, followed by `H` for home
or `R` for remote. For example, `192.168.0.161` maps to `161H` and
`152.53.135.70` maps to `070R`. The resulting URLs are
`https://161h-dockflare.abbrv8.com` and `https://070r-dockflare.abbrv8.com`.

Run `./deploy.sh --host user@SERVER_IPV4` (optionally `--app-dir /existing/path`).
Deployment validates the entire inventory, requires a unique synonym for the target,
and stops before remote access if an entry is missing or invalid. The local inventory
and the committed inventory on the selected origin branch must agree on the target.
Commit and push inventory changes before using the regular deployment script.
The same validation also applies to `--setup`, `--sync-only`, and direct HTTPS provisioning.

The hostname and tunnel ID are saved in `deployment-https.json` inside the
backend data volume. Existing installations reuse their saved tunnel and add the
inventory hostname while retaining previous routes and addresses. Redeployment
reuses the saved identity. Keep the data volume when upgrading. A hostname or tunnel
name already owned by another service stops provisioning.

The existing server `.env` is preserved. On a new server the local `.env` seeds
the configuration, with a fresh encryption key if none was specified. The
Cloudflare token must access `abbrv8.com` and allow tunnel editing and DNS editing.
The connector runs as the Compose `cloudflared` service in the `https` profile.
Its token is stored in `.https-tunnel.env` with mode 600, outside Git. Existing
standalone tunnel connectors are left untouched.

A deployment succeeds only after the containers are healthy and its public URL
passes TLS, authentication, API health and HTTP-to-HTTPS redirect checks. It prints
the HTTPS URL and exits. `--sync-only` does not provision or start the tunnel.
