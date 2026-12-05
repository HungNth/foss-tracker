# GitHub FOSS Release & Update Tracker

A single-binary, self-hosted tracker for monitoring updates across selected and starred GitHub repositories—organizing them by **Group**, **Priority** (`P1`–`P3`), and **Track Mode** (`auto`, `release`, `tag`, `commit`) with unified **Seen Marker** state across devices.

## Key Features

- **Unified Update Normalization:** Tracks Releases, Git Tags, and Default Branch Commits via GitHub GraphQL (`auto` falls back Release → Tag → Commit, ignoring drafts and respecting per-repo `include_prereleases`).
- **Two-Pass Resilient Sync Runs:** Periodic background Sync Runs (default `3h`, minimum `30m`) reconcile GitHub Stars and fetch updates in compact fault-isolated batches with automatic split & retry on transient GitHub gateway errors.
- **Organization & Attention Hierarchy:** Ordered **Groups**, **Priority** tiers (`P1` High, `P2` Medium, `P3` Low), **Excluded Repos** (mute noisy stars without unstarring on GitHub), **Stale Release Indicator** (flags Releases/Tags ≥14 days behind Default Branch Activity), personal notes, and one-click `Copy cmd` for local update commands.
- **Cross-Device State & Dual Frontends:** Shared SQLite (`WAL` + `FTS5`) source of truth serves an embedded Web Dashboard and a Manifest V3 New Tab Browser Extension (`<50ms` cached load via `chrome.storage.local`), plus a stable `GET /api/feed` JSON endpoint.
- **Portable Configuration:** Manage Tracked Repos, Groups, and Exclusions directly in the UI, or seed/import/export via `config/config.yaml`.

## Architecture

- **Backend (`cmd/server`, `internal/`):** Pure-Go HTTP server + SQLite (`modernc.org/sqlite`), embedding built Web assets via `//go:embed`.
- **Shared UI (`packages/ui`):** React + TypeScript + Tailwind CSS v4 (`List and detail` layout, Dark/Light/System themes, `Cards` and `Compact` views, Markdown release notes).
- **Web App (`apps/web`) & Extension (`apps/extension`):** Thin runtime adapters around the shared UI.

## Deployment

### Prerequisites

- Docker & Docker Compose
- A GitHub Personal Access Token (`GITHUB_TOKEN`) with read-only access to public repositories (and starred repositories if using Stars sync). GitHub's GraphQL API requires authentication even for public repositories.

### 1. First-Time Setup & Run

Create `.env` from the template and set `GITHUB_TOKEN`, then build and start the container:

```bash
cp .env.example .env
# Edit .env and set GITHUB_TOKEN=github_pat_...
docker compose up -d --build
```

Open `http://localhost:8080`. On first boot with an empty database, an initial background Sync Run starts automatically. SQLite data persists in the named Docker volume `foss_tracker_data` (`/data/foss-tracker.db`).

### 2. Rebuild & Update

After pulling code changes or editing source files, rebuild the image and recreate the container (your SQLite volume `foss_tracker_data` is preserved):

```bash
git pull
docker compose up -d --build
```

### 3. Operations & Troubleshooting

```bash
# Check container status and health
docker compose ps
curl -sf http://localhost:8080/api/health

# Follow server logs
docker compose logs -f

# Trigger an immediate Sync Run from the CLI
curl -sf -X POST http://localhost:8080/api/sync

# Stop container (keeps foss_tracker_data volume)
docker compose down
```

### 4. Optional: Seed Custom Repos & Groups from YAML

To pre-populate custom Tracked Repos, Groups, and Excluded Repos on an empty database (or import manually via **Settings → Import YAML**):

1. Copy the starter template:
   ```bash
   cp config/config.yaml.example config/config.yaml
   ```
2. Edit [config/config.yaml.example](config/config.yaml.example) rules in your copied `config/config.yaml` (which is gitignored).
3. In `docker-compose.yml`, uncomment `CONFIG_SEED_PATH: "/config/config.yaml"` and `./config/config.yaml:/config/config.yaml:ro`, then recreate the container:
   ```bash
   docker compose up -d --build
   ```

### 5. Optional: Manifest V3 New Tab Browser Extension

Build the unpacked Chromium extension bundle and load it locally:

```bash
pnpm install --frozen-lockfile
pnpm build:extension
```

1. Open `chrome://extensions` (or your Chromium browser's extensions page) and enable **Developer mode**.
2. Click **Load unpacked** and select `apps/extension/dist`.
3. Open a new tab, open **Settings**, enter your self-hosted **Server URL** (e.g., `http://localhost:8080`) and optional **Auth Token**, and click **Save connection**.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `GITHUB_TOKEN` | *(required)* | GitHub PAT sent only to GitHub GraphQL API; never persisted to SQLite or exported YAML. |
| `AUTH_TOKEN` | *(empty)* | Optional shared secret enabling HMAC-signed cookie login (Web) and `Authorization: Bearer` auth (Extension/CLI). Leave empty on trusted LAN/Tailscale. |
| `SYNC_INTERVAL` | `3h` | Background Sync Run interval (duration like `3h` or minutes; minimum `30m`). |
| `CORS_ORIGINS` | `chrome-extension://*,moz-extension://*` | Comma-separated allowed CORS origins (supports scheme wildcards). |
| `CONFIG_SEED_PATH` | *(empty)* | Path inside container to seed YAML when the database has 0 Tracked Repos. |
| `DB_PATH` | `/data/foss-tracker.db` | SQLite database file path. |
| `LISTEN_ADDR` | `:8080` | HTTP server bind address. |

## Local Development & Testing

```bash
# Backend vet + race tests
go vet ./...
go test -race ./...

# Frontend typecheck, unit tests, and builds
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build:web
pnpm build:extension

# End-to-end Playwright suite (requires built web assets)
pnpm test:e2e
```

## Documentation

- [Domain Glossary](GLOSSARY.md) — Canonical domain terms and definitions.
- [UI Design Specification](DESIGN.md) — Layout, tokens, KPI rules, and interaction design.
- Architecture Decision Records:
  - [ADR-0001: Self-Hosted Go + SQLite Architecture](docs/adr/0001-self-hosted-go-sqlite-architecture.md)
  - [ADR-0002: Server-Side Seen State with Extension Cache](docs/adr/0002-server-side-seen-state-with-extension-cache.md)
  - [ADR-0003: Shared TypeScript UI with Runtime Adapters](docs/adr/0003-shared-typescript-ui-with-runtime-adapters.md)
