# GitHub FOSS Release & Update Tracker

Status: done

## Problem Statement

Tracking updates across hundreds or thousands of open-source repositories on GitHub—both hand-picked core tools and GitHub Stars—breaks down with existing workflows:

- Release-only trackers and RSS feeds miss repositories that only push Git Tags or commit directly to their default branch without publishing Releases.
- Flat chronological feeds bury high-priority daily tools under noise from hundreds of lower-priority starred repositories.
- Checking updates across desktop browsers and mobile devices leads to duplicated reading when there is no unified way to acknowledge what has already been reviewed.
- Static-file approaches break down at large star counts: browser sync storage caps out at 100 KB, release history cannot be browsed in depth, and reorganizing priorities or notes requires editing config files in Git instead of acting immediately in the interface.

## Solution

Build a single-binary, self-hosted GitHub FOSS Tracker backed by SQLite that periodically runs a Sync Run against GitHub's GraphQL API, normalizes Updates across Releases, Git Tags, and Commits, and serves both an embedded Web Dashboard and a Manifest V3 New Tab Browser Extension through one shared TypeScript UI and stable JSON API.

The system keeps SQLite as the single source of truth for Tracked Repos, Groups, Priorities, Excluded Repos, Update history, and Seen Markers—allowing instant cross-device state synchronization, inline organization from the UI alongside `config.yaml` import/export, instant (<50ms) New Tab opens via local extension caching, and an external read-only feed endpoint for tools such as Glance, Flow Launcher, or CLI scripts.

## User Stories

### Tracking, Sources & Sync Runs

1. As a self-hoster, I want the server to execute an automatic Sync Run every 3 hours (configurable down to a 30-minute minimum), so that repository updates stay fresh without constant polling or hitting GitHub rate limits.
2. As a self-hoster, I want an initial background Sync Run to start automatically on first boot when the database is empty while the HTTP server becomes reachable immediately, so that the dashboard is usable right away.
3. As a self-hoster, I want to trigger a manual full Sync Run from the UI, so that I can fetch fresh Updates immediately after changing settings or hearing about a new release.
4. As a self-hoster, I want concurrent manual and scheduled Sync Runs to coalesce via single-flight execution, so that duplicate triggers never race or waste GitHub API quota.
5. As a self-hoster, I want to refresh a single Tracked Repo on demand from the UI, so that I can check one tool immediately without running a full Sync Run.
6. As a self-hoster, I want the collector to query repositories in batched GitHub GraphQL requests (50–100 repositories per request), so that tracking hundreds or thousands of repositories finishes quickly and uses minimal API points.
7. As a self-hoster, I want to optionally synchronize my GitHub Stars into Tracked Repos under a configurable default Group and default Priority (`P3`), so that newly starred repositories appear automatically without crowding out high-priority tools.
8. As a self-hoster, I want private starred repositories excluded by default (`exclude_private: true`) with an explicit opt-in toggle, so that private repositories are never tracked unexpectedly.
9. As a self-hoster, I want a repository that exists in both my manual list and GitHub Stars to be deduplicated into a single Tracked Repo with Repo Origin `custom+starred` while preserving all manual settings, so that the same repository never appears twice.
10. As a self-hoster, I want editing any field (Group, Priority, Track Mode, note, update command, branch, or pre-release preference) on a `starred` Tracked Repo to upgrade its Repo Origin to `custom+starred`, so that future Sync Runs never overwrite my customizations.
11. As a self-hoster, I want unstarring a pure `starred` Tracked Repo on GitHub to remove it automatically on the next Sync Run, so that my list stays clean without manual pruning.
12. As a self-hoster, I want unstarring a `custom+starred` Tracked Repo on GitHub to retain it as `custom` rather than deleting it, so that customized or pinned tools are never lost.
13. As a self-hoster, I want to mark a starred repository as an Excluded Repo from the UI, so that future Sync Runs skip it without requiring me to unstar it on GitHub.
14. As a self-hoster, I want to view and un-exclude previously Excluded Repos in settings, so that I can restore tracking if I change my mind.
15. As a self-hoster, I want archived Tracked Repos with Repo Origin `starred` to be hidden from the default feed while remaining accessible via a filter, so that abandoned stars do not clutter my daily view.
16. As a self-hoster, I want archived Tracked Repos with Repo Origin `custom` or `custom+starred` to stay visible with a clear `Archived` badge, so that I notice when a tool I actively rely on stops being maintained.
17. As a self-hoster, I want a Tracked Repo that was renamed or transferred on GitHub to follow the redirect automatically and update its canonical `owner/name` without creating a duplicate, so that repository transfers do not break tracking.
18. As a self-hoster, I want a 404, DMCA takedown, or transient network error on one Tracked Repo to be isolated—preserving its last known Latest Update and metadata while flagging an `Error` status with a brief reason—so that one broken repository never aborts a Sync Run or erases prior data.

### Track Modes, Updates & History

19. As a self-hoster, I want `auto` Track Mode to resolve a Tracked Repo's Latest Update in strict fallback order—latest qualifying Release, else latest Git Tag by commit/tag date, else latest Commit on the default or configured branch—so that repositories without releases are still tracked accurately.
20. As a self-hoster, I want to override Track Mode per Tracked Repo (`auto`, `release`, `tag`, or `commit`) and optionally override the tracked branch, so that repositories with abandoned tags or non-default release branches can still be followed accurately.
21. As a self-hoster, I want draft releases always ignored and pre-releases excluded by default (`include_prereleases: false`), falling back to Tag or Commit under `auto` if only pre-releases exist, with a per-repo opt-in for pre-releases, so that unstable builds do not trigger unwanted updates.
22. As a self-hoster, I want the collector to record Default Branch Activity (latest commit SHA, first-line headline, timestamp, and link) on every Tracked Repo even when its Latest Update is a Release or Tag, so that I can tell whether a repository is actively developed between releases.
23. As a self-hoster, I want a Stale Release Indicator shown when Default Branch Activity is at least 14 days newer than a release- or tag-based Latest Update, so that I can spot repositories that stopped cutting releases and decide whether to switch them to `commit` Track Mode.
24. As a self-hoster, I want the collector to store a concise plain-text summary (approximately 400–500 characters) alongside full release notes for Releases, so that I can scan what changed immediately without opening multiple GitHub tabs.
25. As a self-hoster, I want the server to keep a history of recent Updates per Tracked Repo (fetching up to 5–10 recent Releases/Tags on initial sync and accumulating all subsequent Updates over time), so that I can inspect recent version history in a detail drawer.

### Seen Markers & Unread Attention

26. As a user, I want a Tracked Repo to be marked Unread whenever its Latest Update label differs from its Seen Marker, so that only genuinely new releases, tags, or tracked commits demand my attention.
27. As a user, I want new Default Branch Activity alone never to mark a release- or tag-tracked repository as Unread, so that routine maintenance commits do not create false alarms.
28. As a user, I want the first Sync Run for newly imported repositories to mark only Updates published within the last 7 days as Unread (setting older repositories as seen at their current Latest Update), so that bootstrapping hundreds of starred repositories does not overwhelm me with unread badges.
29. As a user, I want to mark a single Tracked Repo, an entire Group, or all filtered Tracked Repos as seen in one click, so that I can clear reviewed updates quickly.
30. As a user, I want Seen Markers stored centrally in SQLite on the server, so that marking a Tracked Repo seen on my phone's Web Dashboard immediately reflects on my desktop Browser Extension and vice versa.

### Organization, Configuration & Portability

31. As a user, I want to create, rename, reorder, color-code, and delete Groups directly from the UI, so that I can organize Tracked Repos by workflow without editing files on the server.
32. As a user, I want to add a new Tracked Repo manually (`owner/name`) from the UI with its Group, Priority, Track Mode, pre-release option, branch override, local `update_cmd`, and personal `note`, so that I can start tracking any tool in seconds.
33. As a user, I want to edit a Tracked Repo's Group, Priority (`P1`/`P2`/`P3`), Track Mode, `update_cmd`, or `note` inline from the UI, so that promoting a starred repository to `P1` takes one quick action.
34. As a user, I want to import a `config.yaml` file (both via optional initial server seed on startup and via a UI import endpoint) to bulk-create or update Groups, Tracked Repos, Excluded Repos, and star sync settings, so that bootstrapping or restoring configuration is effortless.
35. As a user, I want to export my current Groups, custom Tracked Repos, Excluded Repos, and star sync settings as `config.yaml` (strictly excluding `GITHUB_TOKEN` and `AUTH_TOKEN`), so that I can back up or migrate my configuration safely.

### Web Dashboard & Shared UI Experience

36. As a user, I want the dashboard to answer at first glance which Priority and Group updates need attention right now, following the `dashboard-design` visual hierarchy (clean KPI overview, salient attention signals, calm healthy state, and one-click actions).
37. As a user, I want a left navigation sidebar listing All, Unread, Priority 1, and each Group ordered by `group.order` with accurate Unread counts, so that I can jump straight to what matters.
38. As a user, I want Tracked Repos within a Group sorted by Priority ascending (`P1 → P2 → P3`) and then by `Latest Update` timestamp descending, with a quick toggle to a flat chronological "Recently Updated" view, so that I can work either by urgency or by recency.
39. As a user, I want to switch between a `daily.dev`-style Card view and a Compact list view, so that I can browse visually or scan dense lists quickly.
40. As a user, I want instant search (powered by SQLite FTS5 on the backend and fast local filtering on cached extension snapshots) across repository name, description, and personal notes, triggered with the `/` keyboard shortcut, so that I can locate any tool immediately.
41. As a user, I want quick filters for Priority (`P1`/`P2`/`P3`), Update kind (`Release`/`Tag`/`Commit`), Unread-only, Archived toggle, and timeframe (`24h`/`7d`/`30d`/`All`), cleared with `Esc`, so that I can slice large repository lists effortlessly.
42. As a user, I want distinct badges for `Release`, `Tag`, `Commit`, `Pre-release`, `Archived`, `Error`, and `Stale Release Indicator`, plus relative timestamps with exact local-time tooltips and the last Sync Run timestamp in the header, so that status and freshness are unmistakable.
43. As a user, I want to open a Tracked Repo detail drawer showing its Update history and safely rendered Markdown release notes (XSS-sanitized, restricting external links strictly to `https://`), so that I can read changelogs safely without leaving the dashboard.
44. As a user, I want a one-click button to copy a Tracked Repo's `update_cmd` to my clipboard with visual confirmation, so that I can upgrade local tools immediately.
45. As a user, I want dark mode by default with Light and System theme options, keyboard shortcuts (`/` search, `r` refresh, `Esc` clear filters/close drawer), and responsive layouts for both desktop and mobile viewports, so that the dashboard is comfortable on every screen.
46. As a user, I want every panel to handle loading, stale-while-revalidate, error, empty, and small-dataset states cleanly, so that the interface never flashes blank or displays misleading totals.

### Manifest V3 New Tab Browser Extension

47. As a desktop browser user, I want a Manifest V3 Extension (`chrome_url_overrides.newtab`) that opens my FOSS update feed in under 50ms from `chrome.storage.local` without a loading spinner, so that opening a new tab feels instantaneous.
48. As a desktop browser user, I want the Extension's background service worker to refresh the cached feed snapshot from the server on a configurable `chrome.alarms` interval (default 60 minutes, plus manual refresh `r`), using ETag or last-sync timestamp checks to skip redundant writes, so that cached data stays fresh quietly.
49. As a desktop browser user, I want marking a Tracked Repo seen in the Extension to update the UI and local cache optimistically while posting the change to the server (and surfacing a clear sync failure banner if offline), so that interactions feel immediate and honest.
50. As a desktop browser user, I want the Extension to store only lightweight settings (`server_url`, optional `api_token`, theme, and Card/Compact preference) in `chrome.storage.sync`, so that it syncs cleanly across my Chromium browsers without ever approaching the 100 KB sync quota.
51. As a desktop browser user, I want the New Tab Extension to stay clean and focused on FOSS updates—offering only a compact shortcut to open the browser's Default New Tab or Bookmarks rather than clocks, weather, or web search widgets—so that there is zero visual clutter.

### Security, External Consumers & Self-Hosted Operations

52. As a self-hoster, I want `GITHUB_TOKEN` configured strictly via server environment variable and never written to SQLite, exported YAML, or sent to any client, so that my GitHub credentials remain isolated on the server.
53. As a self-hoster, I want optional `AUTH_TOKEN` authentication via server environment variable—where setting it protects all API routes via `HttpOnly` cookie session (for Web login) or `Authorization: Bearer` header (for Extension and scripts), and leaving it unset disables auth for trusted LAN/Tailscale deployments—so that I can safely expose the dashboard over a reverse proxy or tunnel when needed.
54. As a self-hoster, I want configurable `CORS_ORIGINS` allowing browser extension origins to reach the API cleanly, so that the Manifest V3 Extension works smoothly against my self-hosted URL.
55. As a power user, I want a stable, versioned JSON endpoint (`GET /api/feed`) exposing groups, stats, and Tracked Repos with ISO-8601 UTC timestamps, so that external consumers such as Glance widgets, Flow Launcher plugins, or CLI update scripts can consume the same data.
56. As a self-hoster, I want to run the entire backend and embedded Web UI as a single small Docker container via Docker Compose mounting one persistent `/data` volume for SQLite, and build the unpacked Extension bundle with a single command, so that deployment and upgrades are low-friction.

## Implementation Decisions

### Architecture & Module Boundaries
- **Single-binary Go server + pure-Go SQLite (ADR-0001):** Backend implemented in Go using pure-Go SQLite (`modernc.org/sqlite`, no CGO) configured with WAL mode, foreign keys enabled, and FTS5 virtual tables for repository search. The compiled Web Dashboard bundle is embedded into the Go binary via `//go:embed`.
- **Collector & Scheduler module:** Encapsulates GitHub GraphQL API client (batched aliases of 50–100 repos per query, paginated starred repositories query), Track Mode resolution (`Release → Tag → Commit`), Default Branch Activity extraction, Stale Release Indicator calculation (>= 14 days delta), Release note summary extraction (stripped plain text, ~400–500 chars), redirect/rename reconciliation, per-repo fault isolation, and single-flight periodic/manual Sync Run scheduling (`SYNC_INTERVAL`, default `3h`, minimum `30m`).
- **Persistence & Domain Store module:** Manages SQLite migrations and transactional operations for Groups, Tracked Repos, Excluded Repos, Updates (history), Sync Runs, Settings, and FTS5 search indexing. Enforces all domain invariants (bootstrap 7-day Unread window, `Repo Origin` transitions on edit/unstar, deduplication, and `config.yaml` import/export without secrets).
- **HTTP API & Auth module:** Serves the embedded Web SPA, optional `AUTH_TOKEN` gate (login/logout with `HttpOnly` SameSite cookie for Web; `Authorization: Bearer` for Extension and scripts), configurable `CORS_ORIGINS`, health endpoint, and JSON API endpoints:
  - `GET /api/feed`: Stable, versioned read contract (`schema_version`, `generated_at`, `schedule_hours`, `sync_status`, `stats`, `groups`, `repos` with `latest`, `default_branch_commit`, `stale_release`, `seen_label`, `unread`, `status`, `error`), supporting `ETag` / `If-None-Match` and query filters (`group`, `priority`, `kind`, `unread`, `archived`, `since`, `q`, `sort`).
  - `GET /api/repos/:id/updates`: Returns stored Update history and full release notes for the detail drawer.
  - `POST /api/repos`, `PATCH /api/repos/:id`, `DELETE /api/repos/:id`, `POST /api/repos/:id/refresh`, `POST /api/repos/:id/exclude`: Tracked Repo lifecycle and inline edits.
  - `POST /api/repos/:id/seen` and `POST /api/seen/bulk`: Centralized Seen Marker updates (single repo, by Group, or filtered set).
  - `GET/POST/PATCH/DELETE /api/groups`: Group management and ordering.
  - `GET/POST/DELETE /api/excluded`: Excluded Repo management.
  - `GET/PATCH /api/settings`: Star sync settings (`enabled`, `default_group`, `default_priority`, `exclude_private`), sync interval.
  - `POST /api/sync` and `GET /api/sync/status`: Trigger single-flight Sync Run and inspect progress/last run status.
  - `POST /api/config/import` and `GET /api/config/export`: `config.yaml` portability.
  - `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/status`: Optional auth flow.
- **Shared TypeScript UI & Runtime Adapters (ADR-0002, ADR-0003):** Monorepo TypeScript frontend (pnpm workspaces + React + Vite + Tailwind CSS) split into a shared UI core (zero direct `chrome.*` calls) and two thin runtime targets:
  - **Web target:** Talks directly to relative `/api/*` endpoints, handles optional cookie login screen, bundled into the Go binary.
  - **Manifest V3 Extension target:** Overrides `newtab`, reads cached feed snapshot immediately from `chrome.storage.local`, schedules background refreshes via `chrome.alarms` with `ETag` conditional requests, posts optimistic Seen Marker and edit actions to the configured `server_url` with optional `api_token` stored in `chrome.storage.sync`, and exposes a compact Default New Tab / Bookmarks shortcut.
- **UI Visual & Interaction Design:** Before building any UI component, `DESIGN.md` must be authored following the project's `dashboard-design` skill (defining the screen's single question, 3–6 headline numbers, numeric problem rules, known-totals fixture, user-selected named layout, light/dark tokens, and full state coverage).
- **Security invariants:**
  - `GITHUB_TOKEN` and `AUTH_TOKEN` are read solely from environment variables and never persisted to SQLite or returned by API/export endpoints.
  - External text (`description`, release `title`, `summary`, full Markdown release notes, commit `message`) is strictly sanitized against XSS; all rendered external links enforce the `https://` scheme only.
- **Packaging:** Multi-stage `Dockerfile` (builds frontend → builds static Go binary with embedded UI → minimal runtime image) plus `docker-compose.yml` mounting `/data` for SQLite persistence, and a one-command Extension unpacked build (`pnpm build:extension`).

## Testing Decisions

- **Testing philosophy:** Tests assert only externally observable behavior through high-level seams—never mocking SQLite queries, internal service methods, or React internal hooks—so refactoring internals never causes false test failures while behavioral regressions are always caught.
- **Prior art:** This is a greenfield repository; these testing seams establish the project's baseline testing standards.
- **Seam 1 — Go Backend Integration Seam (HTTP API + Real SQLite + Fake GitHub GraphQL `httptest.Server`):**
  - Boots the real HTTP router, scheduler, collector, and SQLite store (against a temp/in-memory SQLite DB with real migrations, WAL, and FTS5), injecting only a fake GitHub GraphQL HTTP base URL.
  - Verifies: batched GraphQL Sync Runs, single-flight coalescing, Track Mode fallback (`Release → Tag → Commit`), draft/pre-release filtering, 14-day Stale Release Indicator, Repo Origin transitions (`starred` → `custom+starred` → `custom`, unstar removal vs preservation), Excluded Repos, archived visibility rules, GitHub rename/redirect deduplication, 404/network fault isolation preserving previous snapshots, 7-day bootstrap Unread window, Seen Marker rules, Group/Repo CRUD, FTS5 search, `config.yaml` import/export (including secret exclusion), optional `AUTH_TOKEN` (Bearer + cookie) and CORS headers, and `GET /api/feed` contract + `ETag` behavior.
- **Seam 2 — Frontend & Extension Integration Seam (Rendered Shared UI + Runtime Adapter + Deterministic Fixture):**
  - Renders the shared React UI (Vitest + Testing Library) wired to an in-memory Runtime Adapter seeded with a fixed known-totals fixture covering every state (`P1 Unread`, `Stale Release Indicator`, `Archived`, `Error`, `Loading`, `Stale`, `Empty`).
  - Verifies: known totals accuracy, Group/Priority sorting and chronological toggle, Card/Compact mode, instant search and keyboard shortcuts (`/`, `r`, `Esc`), optimistic Seen Marker updates and offline error surfacing, release history drawer XSS sanitization and `https://`-only link enforcement, one-click `update_cmd` copy, and inline edit/exclude actions.
  - Verifies the Manifest V3 Extension Runtime Adapter against a minimal `chrome.storage` / `chrome.alarms` + fake `fetch` boundary (instant local-cache read, background `ETag` refresh, optimistic write + failure handling, `chrome.storage.sync` minimal footprint).
- **End-to-End Smoke & Visual QA Pass (Playwright against Real Embedded Go Binary):**
  - Boots the compiled Go binary (with embedded Web UI) against a fake GitHub GraphQL server to verify end-to-end auth, Sync Run, and UI rendering, and executes the `dashboard-design` QA pass across 3 viewport widths, Dark/Light themes, reduced motion, zero-sentence audit, and known-totals verification.

## Out of Scope

- Parallel GitHub Actions + GitHub Pages static `data.json` deployment pipeline (explicitly replaced by ADR-0001).
- Multi-user accounts, role-based access control, public template onboarding, or Chrome Web Store / Firefox Add-ons publishing workflows.
- Atom/RSS `feed.xml` generation (deferred to a post-V1 iteration).
- Push notifications via `ntfy`, Telegram, or webhooks for `P1` releases (deferred to a post-V1 iteration).
- Non-FOSS New Tab widgets (clocks, weather, quotes, web search bars, bookmarks managers).
- Built-in package manager execution on the host machine (the tracker only displays and copies `update_cmd` for the user to run locally).

## Further Notes

- **Domain documentation:** Canonical terminology is governed by `GLOSSARY.md`; architectural trade-offs are recorded in `docs/adr/0001-self-hosted-go-sqlite-architecture.md`, `docs/adr/0002-server-side-seen-state-with-extension-cache.md`, and `docs/adr/0003-shared-typescript-ui-with-runtime-adapters.md`.
- **UI design prerequisite:** Before implementing any frontend ticket, create `DESIGN.md` at the repository root using the `dashboard-design` skill (including proposing two named layouts for user selection and defining the known-totals fixture used in Seam 2 and Playwright QA).
- **Initial research reference:** `docs/github-foss-tracker-spec.md` captures the initial static-Pages concept that preceded this specification and is superseded by this spec and ADR-0001.
