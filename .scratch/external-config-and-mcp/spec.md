# Live External Config, Complete Docker Environment & Embedded AI Agent Integration (MCP)

Status: done

## Problem Statement

Self-hosters running GitHub FOSS Tracker in Docker Compose and curating large collections of starred repositories face three operational and scaling gaps:

- **No default live external configuration:** Seed YAML import currently runs only once on an empty database when commented environment and volume settings are manually enabled. Editing the configuration file on the host has no immediate effect on a running container, and edits made in the Web UI do not write back to the host file—forcing manual YAML export/import cycles or container inspection.
- **Incomplete Docker environment reference and conflicting sync interval settings:** The starter environment template omits variables used in Docker Compose (such as database path, listen address, and host UID/GID settings), while `SYNC_INTERVAL` competes with `schedule_hours` in the YAML configuration and overwrites database preferences on every container restart.
- **Manual curation and AI Q&A do not scale to thousands of stars:** Classifying hundreds or thousands of starred Tracked Repos (assigning Groups, Priorities, notes, local update commands, and Excluded Repos) by hand is slow. Generating a single flat catalog file or asking an AI agent to edit a multi-thousand-line YAML file overflows LLM context windows and risks syntax corruption as the star count grows into the thousands.

## Solution

Deliver a cohesive architecture across configuration management, container packaging, repository metadata indexing, and AI agent tooling:

- **Default live 2-way external configuration:** Enable `CONFIG_PATH` (defaulting to `/config/config.yaml`) over a read-write host config directory mount so host YAML edits take effect immediately with full reconciliation—without touching Docker—and Web UI or AI agent mutations atomically sync back to the host YAML file. Run the container as host-aligned `PUID`/`PGID` so host-mounted YAML files and persisted SQLite volumes remain cleanly writable.
- **Complete, single-source Docker Compose & environment templates:** Expose all Compose runtime variables in the starter environment template, remove the legacy one-shot seed path and competing `SYNC_INTERVAL` variable, and make `schedule_hours` in `config.yaml` the sole sync-interval configuration.
- **GitHub topics synchronization & FTS5 indexing:** Fetch read-only repository topics during Sync Runs and index them alongside repository name, description, and user notes in SQLite FTS5.
- **Embedded MCP Server (`/mcp`), REST Query/Bulk API, Settings UI & Agent Skill:** Embed a Streamable HTTP Model Context Protocol server and matching paginated REST Query/Bulk endpoints inside the Go server so external AI agents can search thousands of stars in `O(k)` tokens, inspect sparse repositories via on-demand truncated README previews, review cached release evidence and stats, upsert Groups, and classify repositories in protected batches—paired with copy-ready MCP config in Settings and an Agent Skill.

## User Stories

### Live External Configuration & 2-Way Sync

1. As a self-hoster starting the container with an existing `config.yaml` on the host, I want the server to load and reconcile that configuration into SQLite on boot, so that edits made while the container was stopped take effect immediately.
2. As a self-hoster upgrading an existing SQLite database that has no host `config.yaml` yet, I want the server to automatically export current Groups, Excluded Repos, star settings, and custom Tracked Repos into a new `config.yaml` on startup, so that I start from my live state without losing any existing Tracked Repos.
3. As a self-hoster editing `config.yaml` in my host editor while the container runs, I want the server to detect the save within a second, validate the YAML, and apply changes automatically, so that updates take effect immediately without entering or restarting Docker.
4. As a self-hoster who accidentally saves invalid YAML syntax or an invalid group reference, I want the server to log a clear warning and preserve my existing valid SQLite state, so that a typo never breaks the running dashboard or wipes data.
5. As a self-hoster removing a `custom` Tracked Repo entry from `config.yaml`, I want reconciliation to delete that Tracked Repo from SQLite, so that the YAML file reflects exact desired state for custom additions.
6. As a self-hoster removing a `custom+starred` Tracked Repo entry from `config.yaml`, I want reconciliation to downgrade it back to a default `starred` Tracked Repo (restoring default star Group, Priority, and `auto` Track Mode while clearing personal notes and update command, yet preserving Update history and Seen Marker), so that un-customizing a starred repo does not discard release history or read state.
7. As a self-hoster deleting a Group from `config.yaml`, I want its Tracked Repos reassigned cleanly to the default Group before removing the Group (while always preserving at least one Group), so that deleting a Group never leaves orphaned repos or foreign-key errors.
8. As a self-hoster removing an entry from `exclude_repos` in `config.yaml`, I want that repository un-excluded in SQLite so the next Sync Run can import it again if still starred.
9. As a self-hoster changing `schedule_hours` inside `config.yaml`, I want the background Sync Run scheduler to reschedule dynamically without restarting the server.
10. As a self-hoster editing a Group, Tracked Repo, Excluded Repo, or Settings in the Web UI or Browser Extension, I want those changes written back atomically to `config.yaml`, so that my host configuration stays permanently synchronized.
11. As a self-hoster with 2-way sync active, I want server write-backs to avoid triggering a redundant reload cycle, so that the database and YAML file never enter a self-reload loop.
12. As a self-hoster running Docker on Linux, I want files created by the container in the mounted config directory to be owned by my configured `PUID` and `PGID`, so that I can edit `config.yaml` directly on the host without `sudo`.

### Docker Compose & Environment Template

13. As a self-hoster configuring deployment, I want every environment variable referenced by Docker Compose documented with sensible defaults and explanations in the starter environment template, so that I do not have to inspect Compose YAML or source code to discover options.
14. As a self-hoster configuring sync frequency, I want `schedule_hours` in `config.yaml` to be the single authoritative setting instead of fighting with an overriding container environment variable, so that my schedule changes stick across container recreations.
15. As a self-hoster setting up `config.yaml` from the starter example, I want the starter comments and deployment documentation to reflect live 2-way host mounting, so that onboarding instructions match actual behavior.

### GitHub Topics & Full-Text Search

16. As a user tracking repositories with brief descriptions, I want GitHub repository topics synchronized during Sync Runs, so that both I and my AI agents have richer context about each project's domain.
17. As a user or AI agent searching thousands of Tracked Repos, I want SQLite FTS5 and substring fallback search to match repository topics alongside full name, description, and notes, so that conceptual queries find relevant repositories reliably.
18. As a consumer of the feed and query APIs, I want synchronized topics included read-only on each Tracked Repo payload without introducing separate user-managed tag concepts into the UI.

### Embedded MCP Server & Paginated Query / Bulk Curation API

19. As an AI agent user (in Antigravity, Claude Code, Claude Desktop, or Cursor), I want to connect to an embedded Streamable HTTP `/mcp` endpoint directly on the running tracker server, so that I can query and curate my stars from any workspace with zero extra containers.
20. As a self-hoster exposing the server over a network with authentication enabled, I want the `/mcp` endpoint protected by the exact same `AUTH_TOKEN` authentication as the API, so that unauthorized clients cannot read or modify my tracker.
21. As an AI agent preparing to categorize stars, I want tools to list all Groups (with Unread and total counts) and inspect aggregate collection statistics (organized vs. unorganized counts, top languages, top topics, archived and error counts), so that I understand the target taxonomy in a single lightweight call.
22. As an AI agent curating 2,000–5,000+ stars, I want paginated FTS5 search supporting filters (`unorganized`, `has_note`, `group`, `priority`, `language`, `archived`) and compact repo projections that omit heavy changelog bodies, so that each batch costs minimal tokens and never overflows context windows.
23. As an AI agent encountering a repository whose description and topics are insufficient to classify it, I want an on-demand `get_repo_readme` tool that fetches a UTF-8 bounded slice of the repository's default README without bloating SQLite, so that I can write an accurate note and choose the right Group.
24. As an AI agent curating in batches, I want a `bulk_update_repos` tool that applies Group, Priority, Track Mode, note, update command, or exclusion across up to 50 repositories per call while coercing a single atomic write to `config.yaml`, so that bulk curation is fast and crash-safe.
25. As a user who manually curated certain Tracked Repos (assigned a custom Group, edited Priority, or wrote notes), I want `bulk_update_repos` to skip already-curated repositories by default unless `overwrite=true` is explicitly requested, so that batch AI passes never overwrite my personal organization.
26. As an AI agent answering questions like *"do I have a self-hosted reverse proxy or dotfile tool?"* or *"did tool X have breaking releases lately?"*, I want `search_repos`, `get_repo`, and `get_repo_evidence` (returning deterministic local state plus up to 10 cached Updates without triggering live GitHub fan-out), so that answers are grounded, fast, and evidence-backed.
27. As an AI agent needing a new workflow category during curation, I want an `upsert_group` tool to create or update Groups consistently with Web UI rules.
28. As a developer scripting automation outside MCP, I want matching paginated query, bulk curation, and on-demand README REST endpoints under `/api/repos/`, so that scripts and non-MCP tools share the exact same behavior and guarantees.

### Settings UI MCP Panel & Agent Skill

29. As a self-hoster using the Web Dashboard or New Tab Browser Extension, I want an **MCP Server (AI Agents)** panel in the Settings modal displaying the resolved `/mcp` URL and a copy-ready JSON client configuration snippet (including a non-secret `Authorization: Bearer <YOUR_AUTH_TOKEN>` placeholder hint whenever auth is active), so that I can connect my AI client in seconds.
30. As a user asking my coding agent to either organize uncategorized stars or answer questions from my repository library, I want an Agent Skill included in the repository encoding the recommended multi-query FTS5 search, README lookup, manual-edit protection, and batch update workflow, so that any compatible agent follows best practices automatically.

## Implementation Decisions

### 1. External Configuration Manager & 2-Way Sync

- **Configuration path and removal of legacy flags:** Introduce `CONFIG_PATH` defaulting to `/config/config.yaml` inside the container (disabled only if explicitly set empty in non-Docker tests unless configured). Remove `CONFIG_SEED_PATH` and `SYNC_INTERVAL` completely across server startup, Compose manifests, and templates with no backward-compatibility shims.
- **Config Manager module:** Introduce a dedicated config synchronization coordinator managing startup bootstrapping/reconciliation, live file watching, and serialized write-back:
  - **Startup behavior:**
    - If `CONFIG_PATH` exists on disk: read, validate, and run full reconciliation into SQLite before starting HTTP serving and sync scheduling. If parsing or validation fails, log a clear warning and continue booting with existing SQLite state.
    - If `CONFIG_PATH` does not exist on disk: ensure parent directories exist and atomically export current SQLite state to `CONFIG_PATH` so existing databases upgrade seamlessly with an accurate host YAML file.
  - **Host-to-SQLite live watcher:** Run a background context-canceled watch loop compatible with Docker bind mounts and editor atomic save-via-rename patterns (~300ms debounce, ~1s poll check comparing file metadata and SHA-256 content digest). Ignore ticks matching the most recent written or applied SHA-256 digest to eliminate self-reload loops. When valid external changes occur, run full reconciliation inside one SQLite transaction, update the stored digest, and notify the sync scheduler of any interval changes. If the edited file is temporarily empty during an editor write or fails validation, retain existing SQLite state and log a warning without crashing.
  - **SQLite-to-host write-back:** Serialize file writes behind a mutex. Every server operation that mutates persistent configuration (`groups`, Tracked Repo curation edits or deletions, `excluded_repos`, `settings`, bulk curation, or manual YAML import) triggers a single atomic write (write to temporary file in the target directory, `fsync`, rename onto `CONFIG_PATH`), updating the stored SHA-256 digest before rename so the watcher ignores it. If `CONFIG_PATH`'s parent directory is read-only or unwritable, log a non-fatal warning after SQLite commit so the API call does not unexpectedly 500. Bulk updates trigger exactly one coalesced write after completing the batch.
- **Full Reconciliation Semantics (Shared by Startup, Live Watch, and `POST /api/config/import`):**
  - Execute the entire reconciliation inside a single SQLite transaction so failures roll back cleanly without partial state.
  - **Validation:** Require valid YAML syntax, at least one Group entry with non-empty unique `id` and `name`, valid `priority` (`1..3`) and `track_mode` (`auto|release|tag|commit`) on all entries, non-empty `owner/name` repo slugs, and `stars.default_group` referencing a Group present in the YAML `groups` list (falling back to `"stars"` only if present when omitted). Reject invalid configs before mutating SQLite.
  - **Settings:** Clamp `schedule_hours` to minimum 30 minutes (`sync_interval_minutes`), and synchronize `stars.enabled`, `stars.default_group`, `stars.default_priority`, and `stars.exclude_private`.
  - **Groups:** Upsert all Groups declared in YAML. For any existing Group omitted from YAML, reassign its Tracked Repos (and `settings.stars_default_group` if pointing to it) to `stars` (or lowest-order remaining Group) before deleting the omitted Group.
  - **Excluded Repos:** Upsert every repo in `stars.exclude_repos` and delete any existing Excluded Repo omitted from YAML.
  - **Custom Tracked Repos (`repos:`):**
    - Upsert each listed entry (`custom`, or `custom+starred` if already starred).
    - For any existing repository **omitted** from YAML `repos:`:
      - If `origin == "custom"`: delete the Tracked Repo (and cascading Updates).
      - If `origin == "custom+starred"`: downgrade `origin` to `"starred"`, reset `group_id` to `stars_default_group`, `priority` to `stars_default_priority`, `track_mode` to `"auto"`, `include_prereleases` to `false`, and clear `branch_override`, `update_cmd`, and `note`, while preserving repository metadata, Update history, and Seen Marker.
      - If `origin == "starred"`: leave completely untouched.

### 2. Container Permissions, Docker Compose & Environment Alignment

- **Directory bind mount:** Change Docker Compose from mounting a single read-only config file to mounting `./config:/config` read-write alongside `CONFIG_PATH: "${CONFIG_PATH:-/config/config.yaml}"`, avoiding Docker directory-creation pitfalls when `config/config.yaml` does not yet exist and enabling live editor atomic renames plus server write-back.
- **Container UID/GID execution:** Add `su-exec` and a minimal runtime entrypoint script to the Alpine image supporting `PUID` and `PGID` environment variables (defaulting to `1000`). On container start, ensure `/data` and `/config` ownership matches `PUID:PGID` (so existing `/data` volumes upgrade cleanly without permission errors) and drop root privileges via `su-exec` before executing the Go server binary.
- **Complete environment reference:** Define and document every Compose runtime variable across Compose YAML and the starter `.env` example: `HOST_PORT` (default `8080`), `PUID` (default `1000`), `PGID` (default `1000`), `GITHUB_TOKEN`, `AUTH_TOKEN`, `CORS_ORIGINS`, `CONFIG_PATH` (default `/config/config.yaml`), `DB_PATH` (default `/data/foss-tracker.db`), and `LISTEN_ADDR` (default `:8080`). Remove `SYNC_INTERVAL` and `CONFIG_SEED_PATH`, and update starter YAML example comments and README deployment/configuration documentation.

### 3. GitHub Topics Synchronization & Extended Search

- **GraphQL collector:** Extend Pass 1 of the repository GraphQL query to request `repositoryTopics(first: 20) { nodes { topic { name } } }`. Normalize topic strings (trimmed, lowercase, deduplicated, stable order) onto `FetchedRepo` and persist them in SQLite as a comma-separated canonical string or JSON array serialized cleanly on read into `[]string` `topics` (always omitted or array per JSON consistency).
- **SQLite schema migration & FTS5 upgrade:** Make SQLite migrations idempotently add a `topics TEXT NOT NULL DEFAULT ''` column to `tracked_repos` when upgrading existing databases. Drop and recreate `tracked_repos_fts` plus its insert, update, and delete triggers to index `(full_name, description, topics, note)`, and run the FTS5 `'rebuild'` command whenever the schema is upgraded on an existing database so all 250+ pre-existing repos become topic-searchable immediately. Update substring fallback search (`LIKE`) to include `topics`.
- **API exposure:** Expose `topics` (read-only) on `TrackedRepo` responses in `GET /api/feed`, `GET /api/repos/query`, and MCP tool outputs. Keep `GLOSSARY.md` cleanly aligned without adding separate user-managed tag CRUD.

### 4. Paginated Query, Protected Bulk Curation & On-Demand README API

- **Domain & Store extensions:** Add reusable store methods shared between REST handlers and MCP tools:
  - **Paginated Query (`QueryRepos`):** Accepts `Query` (FTS5 + substring fallback matching `full_name`, `description`, `topics`, `note`), `Group`, `Priority`, `Origin`, `Language` (case-insensitive exact match), `Archived` (`true`, `false`, or `all`—defaulting to hiding archived starred repos consistently with feed behavior unless requested), `Unorganized` (`true` filters `origin == "starred"`), `HasNote` (`true` = non-empty `note`; `false` = empty `note`), `Sort` (`priority`, `stars`, `updated`, `name`), `Limit` (default 30, clamped `1..100`), and `Offset` (default `>= 0`). Returns compact projections (omitting release `body` / full Update arrays) with `{ total, limit, offset, has_more, repos }`.
  - **Protected Bulk Update (`BulkUpdateRepos`):** Accepts `Overwrite` (default `false`) and up to 100 items (`id` or `repo` full name `owner/name`; optional `group`, `priority`, `track_mode`, `include_prereleases`, `branch_override`, `update_cmd`, `note`, or `exclude` boolean + `exclude_reason`). Runs validation cleanly per item and commits valid updates inside a transaction:
    - When `Overwrite == false`: consider a Tracked Repo already manually curated if `origin != "starred"` OR `strings.TrimSpace(note) != ""` OR (`stars_default_group != ""` and `group_id != stars_default_group`). Skip such entries with `"already manually curated; pass overwrite=true to update"` in `skipped` rather than modifying them. Exclude requests also honor overwrite protection unless `overwrite=true`.
    - When updating a `starred` repo with curation fields, promote `origin` to `custom+starred` identically to single-repo `PATCH`.
    - When `exclude == true`, exclude the repo via store exclusion logic.
    - Return `{ updated: [...full_names], skipped: [{ repo, reason }], errors: [{ repo, error }] }` and trigger at most one coalesced write-back to `CONFIG_PATH`.
  - **Collection Statistics (`GetCollectionStats`):** Compute single-pass SQLite/store aggregates: total Tracked Repos, visible count, organized (`custom` + `custom+starred`), unorganized (`starred`), with notes, archived, error count, per-Group breakdown (ID, name, total, unread), top languages (top 15), and top topics (top 25).
  - **Repo Evidence (`GetRepoEvidence`):** Given numeric `id` or `owner/name`, return deterministic local Tracked Repo snapshot, `Latest Update`, `Default Branch Activity`, `Stale Release Indicator`, `Seen Marker`, `topics`, and up to 10 cached Updates from SQLite (zero outbound GitHub API calls).
- **On-Demand README Fetch (`Collector.FetchRepoReadme` & `GET /api/repos/{id}/readme`):**
  - Fetch the repository's default README cleanly via GitHub API (GraphQL `object(expression: "HEAD:README.md")` fallback or GitHub REST `/repos/{owner}/{repo}/readme` with `Accept: application/vnd.github.raw+json` using server `GITHUB_TOKEN`, deriving the REST base cleanly when running against a test endpoint).
  - Never persist README bodies into SQLite or `config.yaml`. Enforce UTF-8 boundary-safe truncation (default `max_bytes = 4000`, maximum `16000`) and return `{ full_name, content, truncated, byte_length }`.
- **HTTP endpoints:** Register `GET /api/repos/query`, `POST /api/repos/bulk`, and `GET /api/repos/{id}/readme` under standard auth and CORS middleware.

### 5. Embedded Streamable HTTP MCP Server (`/mcp`)

- **SDK & transport:** Add official `github.com/modelcontextprotocol/go-sdk/mcp` dependency. Construct an `*mcp.Server` instance with `mcp.NewStreamableHTTPHandler` mounted on `/mcp` (plus `/mcp/` prefix if needed by mux rules) on the main Go HTTP server.
- **Auth enforcement:** Extend HTTP auth middleware so any request to `/mcp` (or `/mcp/...`) requires valid authentication (Bearer `AUTH_TOKEN` or authenticated session cookie) whenever `AUTH_TOKEN` is configured, returning HTTP `401` JSON/status cleanly when unauthorized.
- **Registered MCP Tools (8 tools):**
  1. `list_groups`: Return all ordered Groups with `id`, `name`, `order`, `description`, `total_count`, `unread_count`.
  2. `search_repos`: Paginated FTS5 search + filters (`query`, `group`, `priority`, `origin`, `language`, `archived`, `unorganized`, `has_note`, `sort`, `limit` max 100 default 25, `offset`) returning compact Tracked Repo records (metadata, `topics`, `group`, `priority`, `note`, `update_cmd`, `latest` label/kind/timestamp/summary without `body`, `unread`).
  3. `get_repo`: Fetch a single Tracked Repo by numeric `id` or `owner/name` `full_name`.
  4. `get_repo_readme`: On-demand truncated README preview (`id_or_repo`, optional `max_bytes` up to 16000, default 4000).
  5. `get_repo_evidence`: Deterministic local Tracked Repo record plus up to 10 cached Updates (zero GitHub API calls).
  6. `stats`: Aggregate repository, Group, organization progress, language, and topic statistics.
  7. `bulk_update_repos`: Batch update up to 50 Tracked Repos per call (curation fields or exclusion), defaulting `overwrite=false` to protect manual curation, returning `{ updated, skipped, errors }` and coalescing one atomic `config.yaml` write.
  8. `upsert_group`: Create a new Group or update an existing Group's `name`, `order`, `color`, or `description`, writing back to `config.yaml`.

### 6. Settings UI MCP Panel, Design Spec & Agent Skill

- **Settings Modal MCP Panel:**
  - Add an **MCP Server (AI Agents)** card inside the shared Settings modal (`SettingsModal`) for both Web Dashboard and Extension modes:
    - Derive the `/mcp` endpoint URL from the active server origin (current `window.location.origin` in Web mode; configured server URL in Extension mode, or clear prompt if unconfigured).
    - Render a read-only URL row with **Copy URL** button (showing transient confirmation) and a copy-ready JSON client configuration snippet with **Copy Config** button.
    - When authentication is enabled (determined from auth status already enforced by the server session—never embedding or exposing any live secret token in API responses or DOM), include `"headers": { "Authorization": "Bearer <YOUR_AUTH_TOKEN>" }` in the generated JSON snippet along with a concise helper note telling the user to substitute their `AUTH_TOKEN`.
- **UI Design Documentation:** Update the project UI design specification (`DESIGN.md`) to describe the new Settings Modal **MCP Server (AI Agents)** section and its copy/security conventions.
- **Repository Agent Skill & README:**
  - Add an Agent Skill (under the standard repository agent skills directory) guiding AI agents on: (1) inspecting Groups and collection `stats`, (2) paginated batch curation using `search_repos(unorganized=true)` + `get_repo_readme` fallback + `upsert_group` + `bulk_update_repos` respecting overwrite protection, and (3) answering user questions accurately at multi-thousand-star scale using multi-query FTS5 `search_repos` + `get_repo_evidence`.
  - Update the project README with MCP setup instructions for Antigravity, Claude Code, Claude Desktop, and Cursor alongside the updated Deployment and `.env.example` documentation.

## Testing Decisions

A good test verifies observable external behavior—HTTP responses, MCP tool call outputs over Streamable HTTP transport, persisted SQLite behavior visible through API/MCP reads, atomic YAML contents on disk, and user-facing UI DOM/clipboard interactions—without asserting internal struct fields, unexported helper calls, or exact SQL strings. Tests run against real SQLite WAL/FTS5 instances, real temporary config files, in-process fake GitHub HTTP handlers, and simulated browser runtimes rather than mocking the storage or MCP layers.

Testing maps cleanly onto the repository's **two primary high-level seams**:

1. **Seam 1 — Go Backend Integration Seam (HTTP + SQLite + External Config Files + Fake GitHub + Real MCP Client):**
   - **Prior art:** Existing full-stack HTTP integration tests using `httptest.Server`, real temporary SQLite files, and fake GitHub GraphQL handlers.
   - **Behavior verified:**
     - Config Manager startup bootstrapping (DB → missing YAML), startup reconciliation (existing YAML → DB), live host-file edit detection & debounced full reconciliation (updating `schedule_hours`, deleting omitted `custom` repos, downgrading omitted `custom+starred` repos to `starred` while keeping Updates & `Seen Marker`, reassigning omitted Groups, un-excluding omitted exclusions), malformed YAML resilience (retaining prior state), and atomic write-back from UI API / bulk calls without triggering reload loops.
     - GraphQL `topics` collection + FTS5 schema migration/rebuild + topic search via `/api/feed`, `/api/repos/query`, and MCP.
     - `GET /api/repos/query` filtering (`unorganized`, `has_note`, `group`, `priority`, `language`, `archived`) and pagination (`total`, `limit`, `offset`, `has_more`).
     - `POST /api/repos/bulk` curation, exclusion, manual-curation protection (`overwrite=false` skipping curated repos vs `overwrite=true` updating them), validation errors, and single coalesced `config.yaml` write.
     - `GET /api/repos/{id}/readme` UTF-8 safe truncation (`truncated` flag) against fake GitHub HTTP handler.
     - Embedded `/mcp` endpoint exercised by the official Go MCP client over Streamable HTTP across all 8 tools (`list_groups`, `search_repos`, `get_repo`, `get_repo_readme`, `get_repo_evidence`, `stats`, `bulk_update_repos`, `upsert_group`) plus `401 Unauthorized` / Bearer token enforcement when `AUTH_TOKEN` is set.
     - Compose validation (`docker compose config --quiet`), starter `.env.example` variable parity against Compose, and Docker build + container `PUID`/`PGID` startup verification.

2. **Seam 2 — Shared TypeScript UI Seam (Vitest + Testing Library + Playwright E2E):**
   - **Prior art:** Existing `App` integration tests driving the real shared UI through a fake `RuntimeAdapter`, plus the Playwright E2E browser smoke suite.
   - **Behavior verified:**
     - Settings Modal renders the resolved `/mcp` URL and copy-ready JSON snippet in both Web mode (`window.location.origin + /mcp`) and Extension mode (`serverUrl + /mcp`).
     - Auth-enabled state includes the non-secret `"Authorization": "Bearer <YOUR_AUTH_TOKEN>"` placeholder header while auth-disabled state omits headers.
     - Clicking Copy URL and Copy Config copies the expected strings and displays transient feedback.
     - Playwright E2E regression passes against the live compiled Go binary serving `/mcp` and the embedded UI.

## Out of Scope

- Built-in LLM API clients, API key storage, prompt concurrency queues, or background auto-categorization workers inside the Go binary (all LLM reasoning is performed by external AI agents via `/mcp`).
- Vector embedding generation, semantic similarity indexes, or external Vector DB workers (Cloudflare Vectorize, `sqlite-vec`, etc.).
- Bidirectional synchronization with GitHub Lists.
- Separate user-created manual Tag entities in SQLite/YAML (beyond Groups and synced read-only GitHub `topics`).
- Backward compatibility for removed environment variables (`CONFIG_SEED_PATH`, `SYNC_INTERVAL`).
- Multi-account profile isolation or desktop Electron packaging.

## Further Notes

- **Architecture & Glossary Alignment:** Follows ADR 0004 (`docs/adr/0004-live-external-config-and-embedded-mcp.md`) and uses canonical terminology from `GLOSSARY.md`.
- **Existing Deployment Compatibility (`PUID`/`PGID`):** Because existing Docker Compose deployments stored SQLite under `/data` owned by legacy UID `10001` while typical Linux hosts run UID/GID `1000`, the container entrypoint harmonizing `/data` and `/config` ownership to `PUID:PGID` via `su-exec` ensures both existing `/data` databases and newly host-mounted `./config/config.yaml` files work immediately without manual `chown` on the host.
- **External Repo Inspiration:** Adapts high-leverage agent patterns observed in `AmintaCCCP/GithubStarsManager` (embedded Streamable HTTP MCP server with copyable config, deterministic local evidence retrieval, on-demand README inspection for sparse descriptions, and overwrite protection for manual curation) while strictly avoiding heavyweight Electron/vector-index/LLM-worker complexity.
