<div align="center">
  <img src="assets/brand/logo.svg" alt="FOSS Tracker logo" width="72" height="72" />
  <h1>FOSS Tracker</h1>
  <p>
    Self-hosted GitHub release, tag, commit, and gist tracker with a Web Dashboard, Chrome New Tab extension, and embedded MCP server.
  </p>
  <p>
    <a href="https://github.com/HungNth/foss-tracker/releases/latest">
      <img src="https://img.shields.io/github/v/release/HungNth/foss-tracker?sort=semver&style=flat-square&color=3e63dd" alt="Latest release" />
    </a>
    <a href="https://github.com/HungNth/foss-tracker/actions/workflows/release.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/HungNth/foss-tracker/release.yml?style=flat-square&label=release" alt="Release workflow status" />
    </a>
    <a href="https://hungnth.github.io/foss-tracker/">
      <img src="https://img.shields.io/github/actions/workflow/status/HungNth/foss-tracker/deploy-pages.yml?style=flat-square&label=docs" alt="Docs deploy status" />
    </a>
    <a href="go.mod">
      <img src="https://img.shields.io/github/go-mod/go-version/HungNth/foss-tracker?style=flat-square&color=3e63dd" alt="Go version" />
    </a>
    <a href="https://github.com/HungNth/foss-tracker/pkgs/container/foss-tracker">
      <img src="https://img.shields.io/badge/ghcr.io-amd64%20%7C%20arm64-141417?style=flat-square&logo=docker&logoColor=white" alt="GHCR multi-arch image" />
    </a>
  </p>
  <p>
    <a href="https://hungnth.github.io/foss-tracker/">Website &amp; Docs</a>
    &middot;
    <a href="docs/screenshots/README.md">All 12 Screenshots</a>
    &middot;
    <a href="https://github.com/HungNth/foss-tracker/releases/latest">Releases</a>
  </p>
</div>

FOSS Tracker runs as a single Go binary backed by SQLite. It monitors selected and starred GitHub repositories and gists, organizes them by Group, Priority (`P1`–`P3`), and Track Mode (`auto`, `release`, `tag`, `commit`), syncs your Seen Marker across devices, and exposes an embedded MCP server at `/mcp` for AI agent curation and Q&A.

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <p><strong>Dashboard: Cards view (dark)</strong><br />KPI tiles, Group navigation, Priority, Recent, and Star Count (↓/↑) sorting, Update badges, and one-click Seen and copy actions.</p>
      <a href="docs/screenshots/01-dashboard-cards-dark.png">
        <img src="docs/screenshots/01-dashboard-cards-dark.png" alt="FOSS Tracker Dashboard Cards View" width="100%" />
      </a>
    </td>
    <td width="50%" valign="top">
      <p><strong>Detail Drawer: Update History and inline edit</strong><br />Exact Star Count metadata, sanitized Markdown release notes, Update History timeline, Notification Channel pins, and inline config editing.</p>
      <a href="docs/screenshots/04-detail-drawer.png">
        <img src="docs/screenshots/04-detail-drawer.png" alt="FOSS Tracker Detail Drawer and Update History" width="100%" />
      </a>
    </td>
  </tr>
</table>

[View all 12 screenshots](docs/screenshots/README.md) · [Open web gallery](https://hungnth.github.io/foss-tracker/#screenshots)

## Key Features

- Tracks GitHub Releases, Git Tags, and default branch commits over GraphQL (`auto` falls back from Release to Tag to Commit, skipping drafts and respecting per-repo `include_prereleases`), with read-only GitHub `topics` indexed in SQLite FTS5.
- Runs scheduled background Sync Runs (set via `schedule_hours` in `config/config.yaml`, default `3h`, minimum `30m`) to reconcile GitHub Stars and fetch updates in small batches, splitting and retrying on transient GitHub gateway errors.
- Syncs starred gists automatically using your Stars settings, and lets you add any gist by URL (`https://gist.github.com/<user>/<id>`), `<user>/<id>`, or bare ID. Each gist revision appears as an Update (`Revision abc1234 (+3 −1)`), fetched over REST only when `pushedAt` changes, with manually added gists stored under `gists:` in `config.yaml` (`gist`, `group`, `priority`, `note`).
- Syncs `config/config.yaml` two ways over `./config:/config`: host edits to Groups, Tracked Repos, Excluded Repos, and `schedule_hours` reconcile after a short debounce, while Web UI and MCP changes write back atomically to disk.
- Embeds a Streamable HTTP MCP server at `/mcp` alongside `/api/repos/query` and `/api/repos/bulk` for paginated curation across large GitHub Stars lists, with `O(k)` token usage, on-demand README previews, and manual-edit overwrite protection.
- Shares one SQLite (`WAL` + `FTS5`) database across the embedded Web Dashboard, a Manifest V3 Chrome New Tab extension (`<50ms` cached load via `chrome.storage.local`), and the `GET /api/feed` JSON endpoint.

## Architecture

- Backend (`cmd/server`, `internal/`): pure-Go HTTP server, SQLite (`modernc.org/sqlite`), embedded MCP server (`github.com/modelcontextprotocol/go-sdk/mcp`), live `configsync`, and built Web assets via `//go:embed`.
- Shared UI (`packages/ui`): React, TypeScript, and Tailwind CSS v4 (`List and detail` layout, Dark/Light/System themes, `Cards` and `Compact` views, Markdown release notes, and MCP settings panel).
- Web App (`apps/web`) and Extension (`apps/extension`): thin runtime adapters around the shared UI.

## Deployment

### Prerequisites

- Docker and Docker Compose
- A GitHub Personal Access Token (`GITHUB_TOKEN`) with read-only access to public repositories (and starred repositories if you enable Stars sync). GitHub's GraphQL API requires a token even for public repositories.

### 1. First-Time Setup & Run (No Git Clone Needed)

Create a directory for `docker-compose.yml`, `.env`, `config/config.yaml`, and `data/foss-tracker.db`, then pull and start the prebuilt multi-arch image from `ghcr.io/hungnth/foss-tracker`:

```bash
mkdir -p foss-tracker && cd foss-tracker
curl -fsSLO https://raw.githubusercontent.com/HungNth/foss-tracker/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/HungNth/foss-tracker/main/.env.example -o .env

# Edit .env: set GITHUB_TOKEN=github_pat_... (and match PUID/PGID to `id -u` / `id -g` if not 1000)
# Optional: set FOSS_TRACKER_VERSION=v1.0.0 to pin a release, or leave `latest`

docker compose pull && docker compose up -d
```

Open `http://localhost:8080` (or your configured `HOST_PORT`). On first boot with an empty database, an initial Sync Run starts in the background. SQLite persists on the host at `./data/foss-tracker.db` (`./data:/data`), and `config/config.yaml` lives read-write under `./config/` owned by `PUID:PGID`.

### 2. Live Host Configuration (`config/config.yaml`)

`config/config.yaml` (gitignored) syncs two ways by default via `./config:/config` (`CONFIG_PATH=/config/config.yaml`):

- Host to server: edit `config/config.yaml` in any editor on the host. Valid saves reconcile into SQLite within about 1 second without restarting Docker, updating `schedule_hours`, Group assignments, Excluded Repos, and custom Tracked Repos. Malformed YAML logs a warning and leaves database state intact.
- UI or MCP to host: Group, Priority, Track Mode, note, exclusion, settings, and MCP bulk curation changes write back atomically to `config/config.yaml`.

See [config/config.yaml.example](config/config.yaml.example) for the full annotated schema.

### 3. Update & Pin Versions

When the Dashboard App Release banner reports a newer `v*` release, or when you want to refresh `latest`, pull the image and recreate the container. Both `./data/foss-tracker.db` and `./config/config.yaml` stay intact:

```bash
docker compose pull && docker compose up -d
```

- Pin or roll back a version: set `FOSS_TRACKER_VERSION=vX.Y.Z` in `.env`, then run `docker compose pull && docker compose up -d`.
- Air-gapped or offline hosts: set `APP_UPDATE_CHECK=false` in `.env` to turn off background App Release checks.
- Local source builds: clone the repo and run with the dev override file:
  ```bash
  docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
  ```
- Migrating from the legacy named volume `foss_tracker_data`: copy existing SQLite files once before switching to `./data:/data` (`mkdir -p data && docker run --rm -v foss_tracker_data:/from -v "$PWD/data:/to" alpine cp -a /from/. /to/`).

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

### 5. Automated Backups with rclone

Download `scripts/backup.sh` into the same directory as `docker-compose.yml` and `.env`:

```bash
curl -fsSLO https://raw.githubusercontent.com/HungNth/foss-tracker/main/scripts/backup.sh
chmod +x backup.sh
```

**Host prerequisites:**

- Install and configure [`rclone`](https://rclone.org/) (`rclone config`). Because each archive contains `.env` (`GITHUB_TOKEN`, `AUTH_TOKEN`, Telegram credentials) and `data/foss-tracker.db`, use an [`rclone crypt`](https://rclone.org/crypt/) remote when backing up to cloud storage.
- Optional: install the `sqlite3` CLI on the host for zero-downtime hot SQLite WAL snapshots (`.backup`). If `sqlite3` is absent and the `foss-tracker` container is running, the script briefly stops it while copying `./data` and restarts it immediately before uploading.

**Configure `.env` and run:**

Set `BACKUP_RCLONE_REMOTE` (and optionally `BACKUP_RCLONE_PATH`, `BACKUP_TIME`, `BACKUP_KEEP_LOCAL`, `BACKUP_KEEP_REMOTE`, and `BACKUP_TELEGRAM_*`) in `.env`. Backup Telegram alerts default to failures only (`BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS=false`) and stay independent from the app's SQLite Notification Channels so alerts still fire if the container or database is down.

```bash
# Run an immediate backup into ./backups/foss-tracker-backup-YYYYMMDD-HHMMSS.tar.gz and upload via rclone
./backup.sh

# Install or update the daily cron job from BACKUP_TIME (24h HH:MM)
./backup.sh --install-cron

# Remove the cron job for this deployment
./backup.sh --uninstall-cron
```

Logs are written to `./backups/backup.log`. Old archives beyond `BACKUP_KEEP_LOCAL` and `BACKUP_KEEP_REMOTE` are pruned only after both archive creation and `rclone` upload succeed.

**Restore from an archive:**

```bash
docker compose down
tar -xzf backups/foss-tracker-backup-YYYYMMDD-HHMMSS.tar.gz
docker compose up -d
```

### 6. Optional: Manifest V3 New Tab Browser Extension (Chrome)

Download the prebuilt `foss-tracker-extension-chrome.zip` archive from [GitHub Releases](https://github.com/HungNth/foss-tracker/releases/latest) and unpack it:

```bash
curl -fsSLO https://github.com/HungNth/foss-tracker/releases/latest/download/foss-tracker-extension-chrome.zip
unzip foss-tracker-extension-chrome.zip -d foss-tracker-extension
```

1. Open `chrome://extensions` (or another Chromium browser's extensions page) and turn on Developer mode.
2. Click Load unpacked and select the extracted `foss-tracker-extension` folder.
3. Open a new tab:
   - If your server has `AUTH_TOKEN` disabled, open Settings > Extension Connection, enter your Server URL (for example, `http://localhost:8080`), and click Save connection.
   - If `AUTH_TOKEN` is enabled, the FOSS Tracker Sign In screen opens with an editable Server URL and Access token (`AUTH_TOKEN`). Sign in directly; the token is saved locally in `chrome.storage.local` on that browser and never synced via `chrome.storage.sync`.

> [!TIP]
> To build from source instead, run `pnpm install --frozen-lockfile && pnpm build:extension` and load `apps/extension/dist` unpacked (or run `pnpm package:extension --tag v1.0.0` to build a versioned zip).

## AI Agent Integration (MCP Server)

FOSS Tracker embeds a Streamable HTTP [Model Context Protocol](https://modelcontextprotocol.io/) endpoint at `/mcp` (protected by the same `AUTH_TOKEN` Bearer auth when enabled), backed by SQLite FTS5 (`full_name`, `description`, GitHub `topics`, `note`) alongside `GET /api/repos/query`, `POST /api/repos/bulk`, and `GET /api/repos/{id}/readme`.

### Client Setup

Open **Settings → MCP Server (AI Agents)** in the Web UI or Browser Extension to copy your resolved `/mcp` URL and JSON config, or expand the client setup guides below:

<details>
<summary>Client setup instructions (JSON Config, Claude Code CLI, Codex CLI, AGY CLI)</summary>

#### Antigravity / Claude Desktop / Cursor (`mcpServers` JSON)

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

#### Claude Code CLI

```bash
claude mcp add --transport http foss-tracker http://localhost:8080/mcp
# Or with AUTH_TOKEN:
# claude mcp add --transport http foss-tracker http://localhost:8080/mcp --header "Authorization: Bearer <YOUR_AUTH_TOKEN>"
```

#### Codex CLI (`codex`)

```bash
codex mcp add foss-tracker --url http://localhost:8080/mcp
# Or with AUTH_TOKEN (uses an environment variable rather than writing the secret inline):
# export FOSS_TRACKER_AUTH_TOKEN="<YOUR_AUTH_TOKEN>"
# codex mcp add foss-tracker --url http://localhost:8080/mcp --bearer-token-env-var FOSS_TRACKER_AUTH_TOKEN
```

#### AGY CLI (`agy`)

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
| `search_repos` | Paginated FTS5 search (`full_name`, `description`, `topics`, `note`), filtering (`unorganized`, `has_note`, `group`, `priority`, `language`, `archived`), and `sort` (`priority`, `stars`, `updated`, `name`) + `order` (`asc` / `desc`) with compact payloads. |
| `get_repo` | Full Tracked Repo record by numeric ID or `owner/name`. |
| `get_repo_readme` | On-demand bounded UTF-8 README slice (`default 4000`, max `16000` bytes). |
| `get_repo_evidence` | Local state plus up to 10 cached Updates with zero live GitHub calls. |
| `stats` | Organized vs. unorganized counts, per-Group breakdown, top languages, and top topics. |
| `bulk_update_repos` | Update up to 50 Tracked Repos per batch with manual-edit overwrite protection (`overwrite=false` default) and one coalesced `config/config.yaml` sync. |
| `upsert_group` | Create or update a Group and sync to `config/config.yaml`. |

An agent curation workflow ships in [the FOSS Tracker Curator Skill](.agents/skills/foss-tracker-curator/SKILL.md).

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `GITHUB_TOKEN` | *(required)* | GitHub PAT sent only to the GitHub GraphQL API; never written to SQLite or exported YAML. |
| `FOSS_TRACKER_VERSION` | `latest` | Image tag pulled from `ghcr.io/hungnth/foss-tracker` (`latest` or a pinned `v*` tag). |
| `HOST_PORT` | `8080` | Host port mapped to container port `8080` in Docker Compose. |
| `PUID` | `1000` | Host user ID used via `su-exec` inside Docker for `/data` and `/config` ownership. |
| `PGID` | `1000` | Host group ID used via `su-exec` inside Docker for `/data` and `/config` ownership. |
| `AUTH_TOKEN` | *(empty)* | Optional shared secret. Web uses a fixed 30-day `HttpOnly` `HMAC-SHA256` session cookie (invalidated immediately if `AUTH_TOKEN` changes); Extension sends `Authorization: Bearer` stored locally in `chrome.storage.local`; API and `/mcp` accept `Authorization: Bearer`. Leave empty on trusted LAN/Tailscale. |
| `CORS_ORIGINS` | `chrome-extension://*,moz-extension://*` | Comma-separated allowed CORS origins (supports scheme wildcards). |
| `CONFIG_PATH` | `/config/config.yaml` | Live 2-way external YAML path inside the container (configure `schedule_hours` inside `config/config.yaml`). |
| `DB_PATH` | `/data/foss-tracker.db` | SQLite WAL/FTS5 database path (stored on the host via `./data:/data`). |
| `LISTEN_ADDR` | `:8080` | Internal HTTP server bind address. |
| `APP_UPDATE_CHECK` | `true` | Background check on `HungNth/foss-tracker` for newer `v*` App Releases; set `false` when offline. |
| `BACKUP_TIME` | `02:00` | Daily backup time in 24-hour `HH:MM` format used by `./backup.sh --install-cron`. |
| `BACKUP_RCLONE_REMOTE` | *(empty)* | `rclone` remote name used by `backup.sh` (prefer an `rclone crypt` remote for cloud storage). |
| `BACKUP_RCLONE_PATH` | `foss-tracker` | Destination folder path inside `BACKUP_RCLONE_REMOTE`. |
| `BACKUP_KEEP_LOCAL` | `7` | Number of recent `.tar.gz` archives retained in `./backups/` (`0` disables local pruning). |
| `BACKUP_KEEP_REMOTE` | `30` | Number of recent `.tar.gz` archives retained on the `rclone` remote (`0` disables remote pruning). |
| `BACKUP_TELEGRAM_ENABLED` | `false` | Enable standalone Telegram notifications for `backup.sh`. |
| `BACKUP_TELEGRAM_BOT_TOKEN` | *(empty)* | Telegram Bot API token for backup alerts. |
| `BACKUP_TELEGRAM_CHAT_ID` | *(empty)* | Target Telegram chat, group, or channel ID for backup alerts. |
| `BACKUP_TELEGRAM_THREAD_ID` | *(empty)* | Optional Telegram Forum topic ID (`message_thread_id`) for backup alerts. |
| `BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS` | `false` | Send a Telegram summary on successful backups (`false` sends alerts on failures only). |

## Development

### Run Locally (No Docker, Port `8081`)

```bash
pnpm install --frozen-lockfile
pnpm build:web
GITHUB_TOKEN=github_pat_... LISTEN_ADDR=:8081 DB_PATH=./data/dev.db CONFIG_PATH=./config/dev-config.yaml go run ./cmd/server
```

### Run Local Docker Build Side-by-Side (`foss-tracker-dev`, Port `8081`)

`docker-compose.dev.yml` overrides `docker-compose.yml` with a local `build`, `container_name: foss-tracker-dev`, and `${DEV_HOST_PORT:-8081}:8080` while keeping `DB_PATH`, `CONFIG_PATH`, `./data:/data`, and `./config:/config`, so it runs beside a production instance on `:8080`:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.dev.yml down
```

### Test & Build

```bash
# Backend
go vet ./... && go test -race ./...

# Frontend & docs site
pnpm typecheck && pnpm test
pnpm build:web && pnpm build:extension && pnpm build:site

# End-to-end Playwright suite
pnpm test:e2e
```

### Publish a New App Release

Pushing a `v*` SemVer tag triggers `.github/workflows/release.yml`, which runs tests, publishes the multi-arch `ghcr.io/hungnth/foss-tracker` image, packages `foss-tracker-extension-chrome.zip`, and creates the GitHub Release:

```bash
git tag v1.0.1 && git push origin v1.0.1
```

## Documentation

- [Domain Glossary](GLOSSARY.md): canonical domain terms and definitions.
- [UI Design Specification](DESIGN.md): layout, tokens, KPI rules, and interaction design.
- Architecture Decision Records:
  - [ADR-0001: Self-Hosted Go + SQLite Architecture](docs/adr/0001-self-hosted-go-sqlite-architecture.md)
  - [ADR-0002: Server-Side Seen State with Extension Cache](docs/adr/0002-server-side-seen-state-with-extension-cache.md)
  - [ADR-0003: Shared TypeScript UI with Runtime Adapters](docs/adr/0003-shared-typescript-ui-with-runtime-adapters.md)
  - [ADR-0004: Live 2-Way External config.yaml and Embedded MCP Server](docs/adr/0004-live-external-config-and-embedded-mcp.md)
  - [ADR-0005: SQLite Notification Channels and Provider Interface](docs/adr/0005-sqlite-notification-channels-and-provider-interface.md)
  - [ADR-0006: Server-Side Feed Pagination](docs/adr/0006-server-side-feed-pagination.md)
