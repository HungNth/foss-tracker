import { PROJECT_REPOSITORY_URL } from "@foss-tracker/ui/utils";

export const REPO_URL = PROJECT_REPOSITORY_URL ?? "https://github.com/HungNth/foss-tracker";
export const GALLERY_URL = `${REPO_URL}/blob/main/docs/screenshots/README.md`;
export const ISSUES_URL = `${REPO_URL}/issues`;

export const LIVE_CONFIG_SNIPPET = `schedule_hours: 3
stars:
  enabled: true
  default_group: stars
  default_priority: 3
  exclude_private: true
groups:
  - id: core
    name: Core Apps
    order: 1
    color: "#ef4444"
repos:
  - repo: Devolutions/UniGetUI
    group: core
    priority: 1
    update_cmd: "winget upgrade MartiCliment.UniGetUI"
gists:
  - gist: octocat/a1b2c3d4e5f60718293a4b5c6d7e8f90
    group: core
    priority: 2`;

export const FEATURE_ITEMS = [
  {
    title: "Unified Update Normalization & Tracked Gists",
    description:
      "Tracks Releases, Git Tags, and Default Branch Commits in Track Mode auto (Release → Tag → Commit) while filtering drafts and surfacing Stale Release Indicators when commits outpace tags by ≥14 days. Tracked Gists track revision deltas alongside repos.",
  },
  {
    title: "Two-Pass Resilient Sync Runs",
    description:
      "Configurable background Sync Runs (default 3h, minimum 30m) reconcile GitHub Stars and fetch updates in compact GraphQL batches with automatic split-and-retry fault isolation.",
  },
  {
    title: "Multi-Channel Telegram Notifications",
    description:
      "Configure multiple Telegram Notification Channels targeting private chats, groups, forum topics (message_thread_id), or @channels with Instant or Digest delivery, Notification Rules, per-repo mute, and delivery logs.",
  },
  {
    title: "Cross-Device Seen Marker & Pagination",
    description:
      "Server-side Seen Marker and filter-scoped bulk mark-seen keep desktop Web and browser sessions synchronized. Server-side pagination handles thousands of stars smoothly with 50 / 100 / 300 page sizes.",
  },
  {
    title: "Embedded MCP Server & FTS5 Agent API",
    description:
      "Streamable HTTP /mcp endpoint and matching paginated /api/repos/query & /api/repos/bulk routes enable AI coding assistants to search, read bounded READMEs, and curate Groups with overwrite protection.",
  },
  {
    title: "Web Dashboard + Manifest V3 Extension",
    description:
      "Shared React UI serves both the embedded Go HTTP dashboard and an offline-capable New Tab browser extension with <50ms local cache startup.",
  },
] as const;

export const MCP_JSON_SNIPPET = `{
  "mcpServers": {
    "foss-tracker": {
      "url": "http://localhost:8080/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_AUTH_TOKEN>"
      }
    }
  }
}`;

export const MCP_CLI_SNIPPET = `claude mcp add --transport http foss-tracker http://localhost:8080/mcp \\
  --header "Authorization: Bearer <YOUR_AUTH_TOKEN>"`;

export const MCP_TOOLS = [
  { name: "list_groups", purpose: "List ordered Groups with total_count and unread_count." },
  { name: "search_repos", purpose: "Paginated SQLite FTS5 search and multi-facet filtering." },
  { name: "get_repo", purpose: "Fetch complete Tracked Repo metadata by ID or owner/name." },
  { name: "get_repo_readme", purpose: "On-demand bounded UTF-8 README slice (up to 16,000 bytes)." },
  { name: "get_repo_evidence", purpose: "Deterministic local state + up to 10 cached Updates (zero live GitHub calls)." },
  { name: "stats", purpose: "Aggregate organized vs. unorganized counts, top languages, and topics." },
  { name: "bulk_update_repos", purpose: "Batch curate up to 50 Tracked Repos with overwrite protection & YAML sync." },
  { name: "upsert_group", purpose: "Create or update a Group and persist to config/config.yaml." },
] as const;

export const DOCKER_QUICKSTART_SNIPPET = `git clone https://github.com/HungNth/foss-tracker.git
cd foss-tracker
cp .env.example .env
# Edit .env and set GITHUB_TOKEN=github_pat_...
docker compose up -d --build`;

export const EXTENSION_BUILD_SNIPPET = `pnpm install --frozen-lockfile
pnpm build:extension
# Load apps/extension/dist unpacked in chrome://extensions`;
