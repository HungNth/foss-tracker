import { LIVE_CONFIG_SNIPPET, REPO_URL } from "./siteContent";

export type DocsSectionId =
  | "deployment"
  | "config"
  | "notifications"
  | "backups"
  | "mcp"
  | "env"
  | "architecture";

export interface DocsSectionMeta {
  id: DocsSectionId;
  navLabel: string;
  title: string;
  summary: string;
}

export const DOCS_SECTIONS: DocsSectionMeta[] = [
  {
    id: "deployment",
    navLabel: "Quick Start & Deployment",
    title: "Quick Start & Deployment",
    summary: "Run FOSS Tracker with Docker Compose, persist SQLite WAL data, and connect the Browser Extension.",
  },
  {
    id: "config",
    navLabel: "Live config.yaml",
    title: "Live config.yaml",
    summary: "Two-way host and server synchronization with atomic write-back and invalid-YAML protection.",
  },
  {
    id: "notifications",
    navLabel: "Notifications",
    title: "Telegram Notification Channels",
    summary: "Route Instant or Digest Update alerts across multiple Telegram Notification Channels, topics, and Notification Rules.",
  },
  {
    id: "backups",
    navLabel: "Automated Backups",
    title: "Automated Backups with rclone",
    summary:
      "Archive .env, docker-compose.yml, ./data, and ./config into ./backups/, upload via rclone, enforce retention, and send standalone Telegram alerts.",
  },
  {
    id: "mcp",
    navLabel: "MCP Server",
    title: "Embedded MCP Server (/mcp)",
    summary: "Connect AI assistants via Streamable HTTP for bounded repository curation and Q&A.",
  },
  {
    id: "env",
    navLabel: "Environment Variables",
    title: "Environment Variables",
    summary: "Runtime environment configuration for GitHub auth, ports, database path, CORS, and secrets.",
  },
  {
    id: "architecture",
    navLabel: "Architecture & ADRs",
    title: "Architecture & ADRs",
    summary: "Go single-binary design, shared UI runtime adapters, Domain Glossary, and Architecture Decision Records.",
  },
];

export const DEPLOY_OPS_SNIPPET = `# Check container status, health, and running server version
docker compose ps
curl -sf http://localhost:8080/api/health

# Follow server logs
docker compose logs -f

# Trigger an immediate Sync Run from CLI
curl -sf -X POST http://localhost:8080/api/sync

# Upgrade from GHCR without losing ./data/foss-tracker.db or ./config/config.yaml
docker compose pull && docker compose up -d

# Developers building locally from a cloned repo:
# docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build`;

export const FULL_CONFIG_EXAMPLE = LIVE_CONFIG_SNIPPET + `\n
# Optional exclusions without unstarring on GitHub:
# stars:
#   exclude_repos:
#     - noisy-org/ci-mirror`;

export const NOTIFICATION_RULE_NOTES = [
  {
    title: "Multiple Independent Channels",
    detail:
      "Create multiple Telegram Notification Channels targeting private User IDs, Groups, Supergroup Forum Topics (message_thread_id), or @channels.",
  },
  {
    title: "Environment Secret Indirection",
    detail:
      "Enter env:TELEGRAM_BOT_TOKEN in the UI to resolve bot secrets from container environment variables without storing raw tokens in SQLite or config exports.",
  },
  {
    title: "Notification Rule Evaluation",
    detail:
      "Choose All Tracked Repos or Filtered: a Tracked Repo triggers a channel when (Group matches AND Priority matches) OR it is explicitly pinned, unless muted per-repo.",
  },
  {
    title: "Delivery Logs & Health Indicator",
    detail:
      "Each channel keeps up to 50 recent Notification Delivery records. Failed deliveries surface on the channel card and trigger the Header Notifications indicator dot.",
  },
] as const;

export const BACKUP_DOWNLOAD_SNIPPET = `curl -fsSLO https://raw.githubusercontent.com/HungNth/foss-tracker/main/scripts/backup.sh
chmod +x backup.sh
# Configure BACKUP_RCLONE_REMOTE, BACKUP_RCLONE_PATH, BACKUP_TIME,
# BACKUP_KEEP_LOCAL, BACKUP_KEEP_REMOTE, and optional BACKUP_TELEGRAM_* in .env`;

export const BACKUP_RUN_SNIPPET = `# Run an immediate backup into ./backups/foss-tracker-backup-YYYYMMDD-HHMMSS.tar.gz
./backup.sh

# Install or update the daily cron job from BACKUP_TIME (24h HH:MM)
./backup.sh --install-cron

# Remove the cron job for this deployment
./backup.sh --uninstall-cron`;

export const BACKUP_RESTORE_SNIPPET = `docker compose down
tar -xzf backups/foss-tracker-backup-YYYYMMDD-HHMMSS.tar.gz
docker compose up -d`;

export const BACKUP_NOTES = [
  {
    title: "SQLite WAL Safety",
    detail:
      "Uses sqlite3 .backup for zero-downtime hot snapshots when the sqlite3 CLI is installed on the host. When absent and foss-tracker is running, the script briefly stops the container while copying ./data and restarts it before uploading.",
  },
  {
    title: "Local & Remote Retention",
    detail:
      "Saves timestamped .tar.gz archives (mode 600) in ./backups/ and uploads via rclone copy. Archives beyond BACKUP_KEEP_LOCAL (default 7) and BACKUP_KEEP_REMOTE (default 30) are pruned only after both archive creation and upload succeed.",
  },
  {
    title: "Encryption via rclone crypt",
    detail:
      "Each archive contains .env (GITHUB_TOKEN, AUTH_TOKEN, Telegram credentials) and data/foss-tracker.db. Point BACKUP_RCLONE_REMOTE at an rclone crypt remote when backing up to cloud storage.",
  },
  {
    title: "Standalone Telegram Alerts",
    detail:
      "Configured in .env separately from in-app SQLite Notification Channels so failure alerts still fire if the container or database is down. Failures always notify when enabled; set BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS=true to also report successes.",
  },
] as const;

export const ENV_VARS = [
  {
    name: "GITHUB_TOKEN",
    defaultVal: "(required)",
    description: "GitHub PAT sent only to GitHub GraphQL/REST API; never persisted to SQLite or exported YAML.",
  },
  {
    name: "FOSS_TRACKER_VERSION",
    defaultVal: "latest",
    description: "Container tag pulled from ghcr.io/hungnth/foss-tracker (use latest or pin a v* release).",
  },
  {
    name: "HOST_PORT",
    defaultVal: "8080",
    description: "Host port mapped to container port 8080 in Docker Compose.",
  },
  {
    name: "PUID",
    defaultVal: "1000",
    description: "Host user ID used via su-exec inside Docker for /data and /config ownership.",
  },
  {
    name: "PGID",
    defaultVal: "1000",
    description: "Host group ID used via su-exec inside Docker for /data and /config ownership.",
  },
  {
    name: "AUTH_TOKEN",
    defaultVal: "(empty)",
    description:
      "Optional shared secret. Web uses a 30-day HttpOnly HMAC cookie; Extension stores its Bearer token locally in chrome.storage.local; API & /mcp accept Authorization: Bearer.",
  },
  {
    name: "CORS_ORIGINS",
    defaultVal: "chrome-extension://*,moz-extension://*",
    description: "Comma-separated allowed CORS origins (supports scheme wildcards).",
  },
  {
    name: "CONFIG_PATH",
    defaultVal: "/config/config.yaml",
    description: "Live 2-way external YAML path inside container (configure schedule_hours inside config.yaml).",
  },
  {
    name: "DB_PATH",
    defaultVal: "/data/foss-tracker.db",
    description: "SQLite WAL + FTS5 database file path (stored in host ./data:/data).",
  },
  {
    name: "LISTEN_ADDR",
    defaultVal: ":8080",
    description: "Internal HTTP server bind address.",
  },
  {
    name: "APP_UPDATE_CHECK",
    defaultVal: "true",
    description: "Check HungNth/foss-tracker periodically for newer v* App Releases (set false offline).",
  },
  {
    name: "BACKUP_TIME",
    defaultVal: "02:00",
    description: "Daily backup time in 24-hour HH:MM format used by ./backup.sh --install-cron.",
  },
  {
    name: "BACKUP_RCLONE_REMOTE",
    defaultVal: "(empty)",
    description: "rclone remote name used by backup.sh (prefer an rclone crypt remote for cloud storage).",
  },
  {
    name: "BACKUP_RCLONE_PATH",
    defaultVal: "foss-tracker",
    description: "Destination folder path inside BACKUP_RCLONE_REMOTE.",
  },
  {
    name: "BACKUP_KEEP_LOCAL",
    defaultVal: "7",
    description: "Number of recent .tar.gz archives retained in ./backups/ (0 disables local pruning).",
  },
  {
    name: "BACKUP_KEEP_REMOTE",
    defaultVal: "30",
    description: "Number of recent .tar.gz archives retained on the rclone remote (0 disables remote pruning).",
  },
  {
    name: "BACKUP_TELEGRAM_ENABLED",
    defaultVal: "false",
    description: "Enable standalone Telegram notifications for backup.sh.",
  },
  {
    name: "BACKUP_TELEGRAM_BOT_TOKEN",
    defaultVal: "(empty)",
    description: "Telegram Bot API token for backup alerts.",
  },
  {
    name: "BACKUP_TELEGRAM_CHAT_ID",
    defaultVal: "(empty)",
    description: "Target Telegram chat, group, or channel ID for backup alerts.",
  },
  {
    name: "BACKUP_TELEGRAM_THREAD_ID",
    defaultVal: "(empty)",
    description: "Optional Telegram Forum topic ID (message_thread_id) for backup alerts.",
  },
  {
    name: "BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS",
    defaultVal: "false",
    description: "Send a Telegram summary on successful backups (false sends alerts on failures only).",
  },
] as const;

export const DOC_ADRS = [
  {
    id: "ADR-0001",
    title: "Self-Hosted Go + SQLite Architecture",
    url: `${REPO_URL}/blob/main/docs/adr/0001-self-hosted-go-sqlite-architecture.md`,
  },
  {
    id: "ADR-0002",
    title: "Server-Side Seen State with Extension Cache",
    url: `${REPO_URL}/blob/main/docs/adr/0002-server-side-seen-state-with-extension-cache.md`,
  },
  {
    id: "ADR-0003",
    title: "Shared TypeScript UI with Runtime Adapters",
    url: `${REPO_URL}/blob/main/docs/adr/0003-shared-typescript-ui-with-runtime-adapters.md`,
  },
  {
    id: "ADR-0004",
    title: "Live 2-Way External config.yaml and Embedded MCP Server",
    url: `${REPO_URL}/blob/main/docs/adr/0004-live-external-config-and-embedded-mcp.md`,
  },
  {
    id: "ADR-0005",
    title: "SQLite Notification Channels and Provider Interface",
    url: `${REPO_URL}/blob/main/docs/adr/0005-sqlite-notification-channels-and-provider-interface.md`,
  },
  {
    id: "ADR-0006",
    title: "Server-Side Feed Pagination",
    url: `${REPO_URL}/blob/main/docs/adr/0006-server-side-feed-pagination.md`,
  },
] as const;
