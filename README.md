# FOSS Tracker

A single-binary, self-hosted tracker for monitoring updates across selected and starred GitHub repositories—organizing them by **Group**, **Priority** (`P1`–`P3`), and **Track Mode** (`auto`, `release`, `tag`, `commit`) with unified **Seen Marker** state across devices and an embedded **MCP Server (`/mcp`)** for AI agent curation and Q&A.

> **Website & Docs:** [hungnth.github.io/foss-tracker](https://hungnth.github.io/foss-tracker/) · [Full Screenshot Gallery (12 views)](docs/screenshots/README.md)

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <p><strong>Dashboard — Cards View (Dark Theme)</strong><br />KPI tiles, Group navigation, Priority ordering, Update badges, and one-click Seen &amp; copy actions.</p>
      <a href="docs/screenshots/01-dashboard-cards-dark.png">
        <img src="docs/screenshots/01-dashboard-cards-dark.png" alt="FOSS Tracker Dashboard Cards View" width="100%" />
      </a>
    </td>
    <td width="50%" valign="top">
      <p><strong>Detail Drawer — Update History &amp; Inline Edit</strong><br />Sanitized Markdown release notes, Update History timeline, Notification Channel pins, and live config editing.</p>
      <a href="docs/screenshots/04-detail-drawer.png">
        <img src="docs/screenshots/04-detail-drawer.png" alt="FOSS Tracker Detail Drawer and Update History" width="100%" />
      </a>
    </td>
  </tr>
</table>

[View all 12 feature screenshots →](docs/screenshots/README.md) · [Interactive showcase &amp; lightbox →](https://hungnth.github.io/foss-tracker/#screenshots)

## Key Features

- **Unified Update Normalization:** Tracks Releases, Git Tags, and Default Branch Commits via GitHub GraphQL (`auto` falls back Release → Tag → Commit, ignoring drafts and respecting per-repo `include_prereleases`), plus read-only GitHub `topics` indexed in SQLite FTS5.
- **Two-Pass Resilient Sync Runs:** Periodic background Sync Runs (configurable via `schedule_hours` in `config/config.yaml`, default `3h`, minimum `30m`) reconcile GitHub Stars and fetch updates in compact fault-isolated batches with automatic split & retry on transient GitHub gateway errors.
- **Tracked Gists:** Starred gists sync automatically (same Stars settings, default Group and Priority) and any gist can be added by pasting `https://gist.github.com/<user>/<id>`, `<user>/<id>` or a bare gist ID. Gists have no Releases or Tags, so each revision is the Update (`Revision abc1234 (+3 −1)`); revision history is fetched over REST only when a gist's `pushedAt` changes. Manually added gists live in their own `gists:` section of `config.yaml` (`gist`, `group`, `priority`, `note`).
- **Live 2-Way External `config/config.yaml`:** Mount `./config:/config` to edit Groups, Tracked Repos, Excluded Repos, and `schedule_hours` directly on the host with instant debounced reconciliation—while Web UI and MCP updates write back atomically to disk.
- **Embedded MCP Server (`/mcp`) + Paginated Agent API:** Built-in Streamable HTTP Model Context Protocol server and matching `/api/repos/query` + `/api/repos/bulk` endpoints scale curation and repository Q&A to thousands of GitHub Stars with `O(k)` token usage, on-demand README previews, and manual-edit overwrite protection.
- **Cross-Device State & Dual Frontends:** Shared SQLite (`WAL` + `FTS5`) source of truth serves an embedded Web Dashboard and a Manifest V3 New Tab Browser Extension (`<50ms` cached load via `chrome.storage.local`), plus a stable `GET /api/feed` JSON endpoint.

## Architecture

- **Backend (`cmd/server`, `internal/`):** Pure-Go HTTP server + SQLite (`modernc.org/sqlite`) + embedded MCP Server (`github.com/modelcontextprotocol/go-sdk/mcp`) + live `configsync` coordinator, embedding built Web assets via `//go:embed`.
- **Shared UI (`packages/ui`):** React + TypeScript + Tailwind CSS v4 (`List and detail` layout, Dark/Light/System themes, `Cards` and `Compact` views, Markdown release notes, and Settings MCP config panel).
- **Web App (`apps/web`) & Extension (`apps/extension`):** Thin runtime adapters around the shared UI.

## Deployment

### Prerequisites

- Docker & Docker Compose
- A GitHub Personal Access Token (`GITHUB_TOKEN`) with read-only access to public repositories (and starred repositories if using Stars sync). GitHub's GraphQL API requires authentication even for public repositories.

### 1. First-Time Setup & Run (No Git Clone Needed)

Create a portable directory containing only `docker-compose.yml`, `.env`, `config/config.yaml`, and `data/foss-tracker.db`, then pull and start the prebuilt multi-arch GHCR image (`ghcr.io/hungnth/foss-tracker`):

```bash
mkdir -p foss-tracker && cd foss-tracker
curl -fsSLO https://raw.githubusercontent.com/HungNth/foss-tracker/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/HungNth/foss-tracker/main/.env.example -o .env

# Edit .env: set GITHUB_TOKEN=github_pat_... (and match PUID/PGID to `id -u` / `id -g` if not 1000)
# Optional: set FOSS_TRACKER_VERSION=v1.0.0 to pin a release, or leave `latest`

docker compose pull && docker compose up -d
```

Open `http://localhost:8080` (or your configured `HOST_PORT`). On first boot with an empty database, an initial background Sync Run starts automatically. SQLite data persists directly on your host under `./data/foss-tracker.db` (`./data:/data`), while `config/config.yaml` persists read-write under `./config/` owned by `PUID:PGID`.

### 2. Live Host Configuration (`config/config.yaml`)

`config/config.yaml` (gitignored) is synced 2 ways by default via `./config:/config` (`CONFIG_PATH=/config/config.yaml`):

- **Host → Server:** Edit `config/config.yaml` in any host editor; valid saves reconcile into SQLite within ~1 second without restarting Docker (recomputing `schedule_hours`, Group assignments, Excluded Repos, and custom Tracked Repos; malformed YAML logs a warning and preserves existing database state).
- **UI / MCP → Host:** Any Group, Priority, Track Mode, note, exclusion, settings, or MCP bulk curation change writes atomically back to `config/config.yaml` on disk.

See [config/config.yaml.example](config/config.yaml.example) for the complete annotated schema.

### 3. Update & Pin Versions

Whenever the Dashboard **App Release** banner reports a newer `v*` release (or to refresh `latest`), pull the prebuilt image and recreate the container (both `./data/foss-tracker.db` and `./config/config.yaml` are preserved):

```bash
docker compose pull && docker compose up -d
```

- **Pin or roll back a version:** Set `FOSS_TRACKER_VERSION=vX.Y.Z` in `.env` and run `docker compose pull && docker compose up -d`.
- **Air-gapped / offline hosts:** Set `APP_UPDATE_CHECK=false` in `.env` to disable background App Release checks.
- **Local source builds (developers):** Clone the repo and override with `docker-compose.dev.yml`:
  ```bash
  docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
  ```
- **Migrating from legacy named volume `foss_tracker_data`:** Before switching to `./data:/data`, copy your existing SQLite files once (`mkdir -p data && docker run --rm -v foss_tracker_data:/from -v "$PWD/data:/to" alpine cp -a /from/. /to/`).

### 4. Operations & Troubleshooting

```bash
# Check container status and health (includes running server version)
docker compose ps
curl -sf http://localhost:8080/api/health

# Follow server logs
docker compose logs -f

# Trigger an immediate Sync Run from the CLI
curl -sf -X POST http://localhost:8080/api/sync

# Stop container (keeps ./data/foss-tracker.db and ./config/config.yaml)
docker compose down
```

### 5. Optional: Manifest V3 New Tab Browser Extension (Chrome)

Download the prebuilt release archive directly from [GitHub Releases](https://github.com/HungNth/foss-tracker/releases/latest) (`foss-tracker-extension-chrome.zip`) and load it in Chrome:

```bash
curl -fsSLO https://github.com/HungNth/foss-tracker/releases/latest/download/foss-tracker-extension-chrome.zip
unzip foss-tracker-extension-chrome.zip -d foss-tracker-extension
```

1. Open `chrome://extensions` (or another Chromium browser's extensions page) and enable **Developer mode**.
2. Click **Load unpacked** and select the extracted `foss-tracker-extension` folder.
3. Open a new tab:
   - If your server has `AUTH_TOKEN` disabled, open **Settings → Extension Connection**, enter your **Server URL** (e.g., `http://localhost:8080`), and click **Save connection**.
   - If `AUTH_TOKEN` is enabled, the **FOSS Tracker Sign In** screen appears with an editable **Server URL** and **Access token (AUTH_TOKEN)** — sign in directly (the token is stored locally on that browser in `chrome.storage.local`, never in `chrome.storage.sync`).

> **Building from source (optional):** Run `pnpm install --frozen-lockfile && pnpm build:extension` and load `apps/extension/dist` unpacked (or run `pnpm package:extension --tag v1.0.0` to create a versioned zip).

## AI Agent Integration (MCP Server)

FOSS Tracker embeds a Streamable HTTP [Model Context Protocol](https://modelcontextprotocol.io/) endpoint at `/mcp` (protected by the same `AUTH_TOKEN` Bearer auth when enabled), backed by SQLite FTS5 (`full_name`, `description`, GitHub `topics`, `note`) and exposed alongside REST endpoints `GET /api/repos/query`, `POST /api/repos/bulk`, and `GET /api/repos/{id}/readme`.

### Client Setup

Open **Settings → MCP Server (AI Agents)** in the Web UI or Browser Extension to copy your resolved `/mcp` URL and ready-made JSON config, or expand the client setup guides below:

<details>
<summary><strong>Client Setup Instructions (JSON Config, Claude Code CLI, Codex CLI, AGY CLI)</strong></summary>

**Antigravity / Claude Desktop / Cursor (`mcpServers` JSON):**

```json
{
  "mcpServers": {
    "foss-tracker": {
      "url": "http://localhost:8080/mcp"
    }
  }
}
```

If `AUTH_TOKEN` is configured, include the header:

```json
{
  "mcpServers": {
    "foss-tracker": {
      "url": "http://localhost:8080/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_AUTH_TOKEN>"
      }
    }
  }
}
```

**Claude Code CLI:**

```bash
claude mcp add --transport http foss-tracker http://localhost:8080/mcp
# Or with AUTH_TOKEN:
# claude mcp add --transport http foss-tracker http://localhost:8080/mcp --header "Authorization: Bearer <YOUR_AUTH_TOKEN>"
```

**Codex CLI (`codex`):**

```bash
codex mcp add foss-tracker --url http://localhost:8080/mcp
# Or with AUTH_TOKEN (uses an environment variable rather than writing the secret inline):
# export FOSS_TRACKER_AUTH_TOKEN="<YOUR_AUTH_TOKEN>"
# codex mcp add foss-tracker --url http://localhost:8080/mcp --bearer-token-env-var FOSS_TRACKER_AUTH_TOKEN
```

**AGY CLI (`agy`):**

```bash
agy mcp add foss-tracker http://localhost:8080/mcp
# Or with AUTH_TOKEN (place flags strictly before the server name):
# agy mcp add --header "Authorization: Bearer <YOUR_AUTH_TOKEN>" foss-tracker http://localhost:8080/mcp
```

</details>

### Available MCP Tools

| Tool | Purpose |
|---|---|
| `list_groups` | List ordered Groups with `total_count` and `unread_count`. |
| `search_repos` | Paginated FTS5 search (`full_name`, `description`, `topics`, `note`) and multi-facet filtering (`unorganized`, `has_note`, `group`, `priority`, `language`, `archived`) returning compact payloads. |
| `get_repo` | Full Tracked Repo record by numeric ID or `owner/name`. |
| `get_repo_readme` | On-demand bounded UTF-8 README slice (`default 4000`, max `16000` bytes) for sparse repositories. |
| `get_repo_evidence` | Deterministic local state + up to 10 cached Updates (zero live GitHub calls). |
| `stats` | Aggregate organized vs. unorganized counts, per-Group breakdown, top languages, and top topics. |
| `bulk_update_repos` | Update up to 50 Tracked Repos per batch with manual-curation overwrite protection (`overwrite=false` default) and one coalesced `config/config.yaml` sync. |
| `upsert_group` | Create or update a Group and sync to `config/config.yaml`. |

A curated workflow guide for agents ships in [the FOSS Tracker Curator Skill](.agents/skills/foss-tracker-curator/SKILL.md).

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `GITHUB_TOKEN` | *(required)* | GitHub PAT sent only to GitHub GraphQL API; never persisted to SQLite or exported YAML. |
| `FOSS_TRACKER_VERSION` | `latest` | Container tag pulled from `ghcr.io/hungnth/foss-tracker` (`latest` or a pinned `v*` tag). |
| `HOST_PORT` | `8080` | Host port mapped to container port `8080` in Docker Compose. |
| `PUID` | `1000` | Host user ID used via `su-exec` inside Docker for `/data` and `/config` ownership. |
| `PGID` | `1000` | Host group ID used via `su-exec` inside Docker for `/data` and `/config` ownership. |
| `AUTH_TOKEN` | *(empty)* | Optional shared secret. Web uses a fixed 30-day `HttpOnly` `HMAC-SHA256` session cookie (invalidated immediately if `AUTH_TOKEN` changes); Extension sends `Authorization: Bearer` stored locally in `chrome.storage.local`; API and `/mcp` accept `Authorization: Bearer`. Leave empty on trusted LAN/Tailscale. |
| `CORS_ORIGINS` | `chrome-extension://*,moz-extension://*` | Comma-separated allowed CORS origins (supports scheme wildcards). |
| `CONFIG_PATH` | `/config/config.yaml` | Live 2-way external YAML path inside the container (configure `schedule_hours` inside `config/config.yaml`). |
| `DB_PATH` | `/data/foss-tracker.db` | SQLite WAL/FTS5 database file path (stored in host `./data:/data`). |
| `LISTEN_ADDR` | `:8080` | Internal HTTP server bind address. |
| `APP_UPDATE_CHECK` | `true` | Background check on `HungNth/foss-tracker` for newer `v*` App Releases; set `false` when offline. |

## Development

### Run Locally (No Docker, Port `8081`)

```bash
pnpm install --frozen-lockfile
pnpm build:web
GITHUB_TOKEN=github_pat_... LISTEN_ADDR=:8081 DB_PATH=./data/dev.db CONFIG_PATH=./config/dev-config.yaml go run ./cmd/server
```

### Run Local Docker Build Side-by-Side (`foss-tracker-dev`, Port `8081`)

`docker-compose.dev.yml` is an override for `docker-compose.yml` (inheriting `DB_PATH`, `CONFIG_PATH`, `./data:/data`, and `./config:/config` from `docker-compose.yml` while overriding `build`, `container_name: foss-tracker-dev`, and `${DEV_HOST_PORT:-8081}:8080` so it does not clash with a production instance on `:8080`):

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.dev.yml down
```

### Test & Build

```bash
# Backend
go vet ./... && go test -race ./...

# Frontend & showcase site
pnpm typecheck && pnpm test
pnpm build:web && pnpm build:extension && pnpm build:site

# End-to-end Playwright suite
pnpm test:e2e
```

### Publish a New App Release

Pushing a `v*` SemVer tag triggers `.github/workflows/release.yml` (test gate → multi-arch `ghcr.io/hungnth/foss-tracker` image → GitHub Release):

```bash
git tag v1.0.1 && git push origin v1.0.1
```

## Documentation

- [Domain Glossary](GLOSSARY.md) — Canonical domain terms and definitions.
- [UI Design Specification](DESIGN.md) — Layout, tokens, KPI rules, and interaction design.
- Architecture Decision Records:
  - [ADR-0001: Self-Hosted Go + SQLite Architecture](docs/adr/0001-self-hosted-go-sqlite-architecture.md)
  - [ADR-0002: Server-Side Seen State with Extension Cache](docs/adr/0002-server-side-seen-state-with-extension-cache.md)
  - [ADR-0003: Shared TypeScript UI with Runtime Adapters](docs/adr/0003-shared-typescript-ui-with-runtime-adapters.md)
  - [ADR-0004: Live 2-Way External config.yaml and Embedded MCP Server](docs/adr/0004-live-external-config-and-embedded-mcp.md)
  - [ADR-0005: SQLite Notification Channels and Provider Interface](docs/adr/0005-sqlite-notification-channels-and-provider-interface.md)
  - [ADR-0006: Server-Side Feed Pagination](docs/adr/0006-server-side-feed-pagination.md)
