import { LIVE_CONFIG_SNIPPET, REPO_URL } from "./siteContent";

export type DocsSectionId =
  | "deployment"
  | "config"
  | "notifications"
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
