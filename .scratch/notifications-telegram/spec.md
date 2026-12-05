# Notifications & Telegram Bot Delivery

Status: done

## Problem Statement

Users running FOSS Tracker currently have to open the Web Dashboard or New Tab Browser Extension to discover that a Tracked Repo has published a new Release, Tag, or Commit. Urgent `P1` updates or critical workflow tools can sit unnoticed between browser sessions.

At the same time, users monitoring dozens or hundreds of repositories across distinct areas (personal utilities, AI tooling, work infrastructure) do not want a single noisy firehose. They need flexible routing by Tracked Repo, Group, and Priority—and the ability to attach multiple independent notification endpoints (for example, several Telegram bots sending to a private user chat, a team group, a specific supergroup Forum Topic, or a broadcast channel)—without triggering spam during initial star imports or exposing Bot Tokens in `config.yaml`.

## Solution

Add a modular, multi-instance **Notifications** subsystem to FOSS Tracker built behind a provider-agnostic `Notifier` architecture, launching with full **Telegram Bot** support across both the Web Dashboard and Browser Extension:

- **Extensible provider architecture with multi-instance Telegram Bot support:** Define a clean provider-agnostic `Notifier` contract in the backend so future services (Discord, Slack, Webhook, ntfy, Email) plug in without changing routing or delivery storage. Implement the `telegram` provider calling the Telegram Bot HTTP API directly, supporting all five Telegram destinations (`chat_id` for private user ID, group, supergroup, `@channel` / numeric channel ID, plus optional `message_thread_id` for supergroup Forum Topics) and allowing unlimited independent Notification Channel instances of the same provider.
- **Live configuration verification (`Send test`):** Provide a `Send test` action usable both while creating or editing a Notification Channel *before saving* and on already-saved channels (reusing stored masked credentials when the token input is left blank), returning immediate confirmation or the exact error reported by the Telegram API.
- **Flexible Notification Rules with per-repo Detail Drawer controls:** Every Notification Channel declares an explicit `All` or `Filtered` Notification Rule combining `Groups`, `Priorities`, and explicit `Tracked Repos` (`(Group AND Priority) OR Specific Repos`). Inside each repository's Detail Drawer, users see which Notification Channels currently match that Tracked Repo and can toggle `Mute notifications` (which overrides all rules without affecting `Unread` state) or pin/unpin specific channels directly.
- **Low-noise triggering, readable Telegram cards & reliable async delivery:** Dispatch notifications asynchronously only when a post-bootstrap Sync Run or Refresh detects a genuinely new `Latest Update` on a non-excluded, non-archived Tracked Repo, deduplicated per `(channel, repo, kind, label)`. Support per-channel `Instant` mode (rich Telegram HTML card with priority, version, group, brief summary, copyable `update_cmd`, and GitHub link, automatically collapsing into a compact Digest when >5 Updates hit a channel in one Sync Run) and explicit `Digest` mode, paced safely for Telegram rate limits with bounded retries and a 50-record Notification Delivery log per channel.
- **Calm `dashboard-design` UI & SQLite-only secret isolation:** Keep the main dashboard's 4-tile KPI strip unchanged. Add a calm `Notifications` entry point in the Header (showing a red indicator dot only when an enabled channel's latest delivery failed) opening a `List and detail` workspace for managing channels, rules, live testing, and delivery history. Store all Notification Channels, secrets, rules, mutes, and delivery logs exclusively in SQLite (ADR 0005) with masked credential readback and optional `env:VAR_NAME` indirection so `config.yaml` remains completely secret-free.

## User Stories

### Multi-Instance Notification Channels & Telegram Targets

1. As a user, I want to create a Telegram Notification Channel targeting my personal Telegram user ID (private chat), so that high-priority updates reach me directly.
2. As a user, I want to create a Telegram Notification Channel targeting a standard Telegram group (negative numeric chat ID), so that shared updates appear in a group chat.
3. As a user, I want to create a Telegram Notification Channel targeting a Telegram supergroup (`-100...` chat ID), so that updates post to larger community or workspace chats.
4. As a user, I want to specify an optional Topic / Thread ID (`message_thread_id`) on a Telegram Notification Channel, so that updates route cleanly into a dedicated supergroup Forum Topic instead of the General topic.
5. As a user, I want to create a Telegram Notification Channel targeting a Telegram channel (`@channel_username` or numeric `-100...` ID), so that updates publish to a read-only broadcast feed.
6. As a user, I want to create multiple Notification Channels using the same provider (for example, two different Telegram bots or one bot targeting three different chats/topics), so that each audience or workflow receives only its relevant updates.
7. As a user, I want to name, edit, pause/resume (enable/disable), and delete any Notification Channel from the UI, so that I can manage destinations over time without restarting the server.
8. As a maintainer planning future integrations, I want the Notification Channel provider layer designed behind a generic `Notifier` interface and provider registry, so that adding Discord, Slack, Webhook, or ntfy later requires minimal isolated changes.

### Live Configuration Testing

9. As a user configuring a new Telegram Notification Channel, I want a `Send test` button right inside the configuration form that works before I save the channel, so that I can verify the Bot Token, Chat ID, and optional Thread ID immediately.
10. As a user editing an existing Notification Channel without re-entering its masked Bot Token, I want `Send test` to reuse the saved Bot Token alongside any edited Chat ID, Thread ID, or options, so that I can validate destination changes without copying the secret again.
11. As a user who enters a wrong Bot Token, unreachable Chat ID, missing bot permissions, or invalid Forum Topic ID, I want `Send test` to display the specific error returned by Telegram, so that I know exactly what to fix.
12. As a user verifying an existing channel later, I want `Send test` to send a clearly labeled test message to Telegram without polluting deduplication state for real repository Updates.

### Flexible Routing Rules & Per-Repo Overrides

13. As a user, I want each Notification Channel to explicitly choose between matching `All` Tracked Repos or `Filtered` Tracked Repos, so that an unconfigured filter never accidentally spams or silently drops alerts.
14. As a user, I want to filter a Notification Channel by one or more `Priorities` (for example, `P1` only), so that urgent releases route to my personal Telegram DM while lower-priority tools stay quiet.
15. As a user, I want to filter a Notification Channel by one or more `Groups` (for example, `AI Agents & MCP Tools`), so that topic-specific releases go to the matching Forum Topic.
16. As a user, I want to combine `Groups` and `Priorities` on a Notification Channel using AND logic (`Group` AND `Priority`), so that I can route only `P1` repositories within a specific Group.
17. As a user, I want to select explicit `Tracked Repos` on a Notification Channel (either alone or alongside Group/Priority filters via OR logic), so that I can monitor a handful of hand-picked repositories on a dedicated channel regardless of their Group or Priority.
18. As a user inspecting a Tracked Repo in the Detail Drawer, I want to see which Notification Channels currently match that repository at a glance, so that I immediately know where its updates will be sent.
19. As a user inspecting a noisy Tracked Repo in the Detail Drawer, I want a `Mute notifications` toggle that suppresses all notifications for that repository across every channel without changing its `Unread` badge on the dashboard, so that noisy repos stop pinging my phone.
20. As a user inspecting a Tracked Repo in the Detail Drawer, I want to pin or unpin specific Notification Channels directly for that repository (or jump to notification setup if no channels exist yet), so that I can adjust per-repo routing during triage without leaving the drawer.
21. As a user who reassigns a Tracked Repo to a different Group or Priority, I want Notification Rules to evaluate dynamically on the next Update, so that routing stays accurate automatically.
22. As a user who deletes a Group referenced by a Notification Channel's rule, I want that Group reference cleaned up automatically without breaking the channel.

### Triggering, Anti-Spam, Message Content & Reliability

23. As a user importing hundreds of GitHub Stars or enabling a new Notification Channel, I want notifications to fire strictly for genuinely new `Latest Updates` detected on already-bootstrapped Tracked Repos, so that initial setup never causes an alert storm.
24. As a user, I want notifications to respect each repository's configured `Track Mode` and `Include pre-releases` setting automatically via `Latest Update`, and to skip `Excluded Repos` and `Archived` repositories.
25. As a user, I want each `(Notification Channel, Tracked Repo, Update kind, Update label)` delivered at most once, so that repeated Sync Runs or manual Refreshes never send duplicate Telegram messages for the same version.
26. As a user receiving an `Instant` Telegram notification, I want a clean HTML-formatted message showing Priority, `owner/name`, version label, Update kind (plus `Pre-release` label when applicable), Group name, a concise summary (~300 characters max), a tappable monospace `update_cmd` block when present, and a direct GitHub link, so that I can triage and update right from my phone.
27. As a user whose Sync Run discovers more than 5 new Updates matching a single `Instant` channel (or who configures a channel in `Digest` mode), I want those Updates grouped into a compact, Priority-ordered Digest message safely split below Telegram's 4096-character limit, so that busy sync windows never flood my chat.
28. As a user, I want per-channel options for `Silent` delivery (`disable_notification`) and `Disable link preview` (enabled by default), so that notifications stay unobtrusive and compact in Telegram.
29. As a user, I want notification dispatching to run asynchronously after Sync Run snapshots are persisted, with per-chat pacing, `429 Retry-After` handling, and bounded transient retries (`429`/`5xx`, max 2 retries, no retries on `400`/`401`/`403`), so that Telegram outages or misconfigurations never fail or delay GitHub synchronization.
30. As a user troubleshooting delivery issues, I want to inspect up to the 50 most recent Notification Delivery records per channel (status, timestamp, target repo/summary, and error message), with older records pruned automatically so SQLite stays compact.

### Dashboard UX, Extension Parity & Security

31. As a user scanning the main dashboard, I want the 4 core KPI tiles to remain unchanged and the Header `Notifications` button to stay visually calm—showing a red indicator dot only when an enabled channel's latest delivery failed—so that healthy automation stays out of the way.
32. As a user managing multiple bots and rules, I want the `Notifications` view to follow a responsive `List and detail` layout (left channel list with status icon + text + colour; right editor, routing rules, `Send test`, and recent Notification Deliveries) across both Dark and Light themes and `375px` phone screens, working identically in both the Web Dashboard and Browser Extension.
33. As a security-conscious self-hoster, I want Telegram Bot Tokens stored exclusively in SQLite (never written to `config.yaml` or YAML exports), masked on every API read (`1234…abcd`), preserved when left blank during edits, and optionally resolvable via `env:VAR_NAME` indirection, so that credentials never leak into Git repositories or AI agent contexts.

## Implementation Decisions

### 1. Provider-Agnostic `Notifier` Architecture & Telegram Provider

- **Notification package:** Introduce a dedicated internal notification package defining a provider-agnostic `Notifier` interface (`Provider() string`, `ValidateConfig(raw) error`, `Send(ctx, cfg, msg) error`, `SendTest(ctx, cfg, channelName) error`) and a provider registry keyed by provider ID (`telegram` in v1).
- **Telegram Bot API provider:** Implement the `telegram` provider using Go's standard `net/http` client against a configurable Telegram Bot API base URL (defaulting to `https://api.telegram.org`, overridable for automated integration tests). Call `POST /bot<token>/sendMessage` with JSON payload (`chat_id`, optional `message_thread_id`, `text`, `parse_mode: "HTML"`, `disable_notification`, `link_preview_options: { is_disabled }`, and optional inline keyboard URL button `Open on GitHub` when a valid `https://` URL is present).
- **Credential indirection:** Resolve Bot Tokens at dispatch/test time—if the stored value begins with `env:`, read the named environment variable (returning a clear configuration error if unset or empty); otherwise use the stored token string directly. Never log raw Bot Tokens or include them in error messages (strip/sanitize token segments from HTTP client errors).
- **Message formatting:** Escape all dynamic text for Telegram HTML (`<`, `>`, `&`, `"`).
  - `Instant` message: header with Priority (`[P1]`/`[P2]`/`[P3]`), bold `owner/name`, version label, Update kind badge (`Release`/`Tag`/`Commit` + `Pre-release` if true), `Group` line, truncated plain-text summary (up to ~300 chars), optional `<pre><code>update_cmd</code></pre>` block, and `Open on GitHub` link/button.
  - `Digest` message: header `FOSS Tracker — N new updates`, Priority-ordered bullet rows (`P1` → `P2` → `P3`, then newest first) with repo name, label, group, and GitHub link; split automatically into multiple messages if approaching Telegram's 4096-character limit.

### 2. SQLite Schema & Secret Protection (ADR 0005)

- **Exclusive SQLite persistence:** Add three tables and one column during SQLite schema initialization, with zero changes to `config.yaml` export/import or live 2-way reconciliation:
  - `notification_channels`: `id`, `name`, `provider` (e.g. `telegram`), `enabled`, `config_json` (provider-specific config including Bot Token or `env:VAR`, Chat ID, optional Thread ID, `silent`, `disable_link_preview`), `delivery_mode` (`instant` | `digest`), `scope_mode` (`all` | `filtered`), `rule_groups_json`, `rule_priorities_json`, `rule_repo_ids_json`, `created_at`, `updated_at`.
  - `notification_deliveries`: `id`, `channel_id` (FK cascade delete), `repo_id` (nullable for digest/test), `repo_full_name`, `update_kind`, `update_label`, `delivery_kind` (`instant` | `digest` | `test`), `status` (`sent` | `failed`), `error_message`, `created_at`, plus a deduplication index/table (`notification_sent_keys` on `(channel_id, repo_id, update_kind, update_label)` unique) so pruning the 50-row display log never causes already-notified Updates to be re-sent.
  - `tracked_repos.notifications_muted` (integer boolean, default `0`) added safely via idempotent column migration.
- **Retention & cascade hygiene:**
  - Prune `notification_deliveries` to the newest `50` records per `channel_id` on each insert and during startup initialization (consistent with `MaxRepoUpdates`).
  - Keep `notification_sent_keys` compact by cascading deletes when a channel or repo is deleted (and keeping deduplication intact independently of the 50-row delivery log).
  - When a Group is deleted, strip its ID from every channel's `rule_groups_json` inside the same transaction. When a Tracked Repo is deleted, strip its ID from every channel's `rule_repo_ids_json`.
- **Secret masking:** API responses never return raw Bot Tokens. Return a masked summary (`1234…abcd`, or `env:VAR_NAME` shown as-is since it contains no secret value) plus a boolean `has_secret` indicator. On channel update (`PATCH`), an omitted or empty `bot_token` preserves the existing stored secret; a non-empty value replaces it.

### 3. Triggering & Notification Rule Evaluation

- **Update detection seam:** Extend snapshot persistence so applying a repo snapshot returns whether a genuinely new `Latest Update` occurred (`bootstrapped` was already `1`, incoming `Latest Update` is non-empty, and `(kind, label)` changed from the previous stored `Latest Update`, and the repo is not `archived`). Both full `Sync Run` and single-repo `Refresh` collect these candidate update events without triggering on initial bootstrap.
- **Rule evaluation (pure domain logic):**
  - If `repo.notifications_muted == true` or `repo.archived == true`, match zero channels.
  - For each enabled Notification Channel:
    - If `scope_mode == "all"`, match.
    - If `scope_mode == "filtered"`:
      - Compute `repoExplicitMatch`: `repo.id` is in `rule_repo_ids`.
      - Compute `groupPriorityMatch`:
        - False if both `rule_groups` and `rule_priorities` are empty.
        - Otherwise: `(rule_groups is empty OR repo.group in rule_groups) AND (rule_priorities is empty OR repo.priority in rule_priorities)`.
      - Match iff `groupPriorityMatch OR repoExplicitMatch`.
  - Filter out any `(channel_id, repo_id, kind, label)` already recorded in `notification_sent_keys`.
- **Batching decision:** For each matched channel in a sync batch:
  - If `delivery_mode == "digest"` OR matched new Updates for that channel exceed `5`, format and send as a `Digest` (recording all included keys in `notification_sent_keys` on success).
  - Otherwise send each Update as an `Instant` message (recording each key on success).

### 4. Async Dispatcher, Rate Limiting & Retries

- **Non-blocking dispatch:** After `Sync Run` finishes persisting repo snapshots (or after `RefreshRepo` persists a single repo), hand the batch of new Update events to an in-process asynchronous notification dispatcher running on a background worker queue with graceful shutdown bound to the server lifecycle context.
- **Pacing & retry policy:**
  - Pace consecutive Telegram messages targeting the same `chat_id` (~1 second spacing in production; configurable/zeroable in tests).
  - On HTTP `429`, read Telegram's `parameters.retry_after` (capped safely) and retry up to 2 times.
  - On network errors or `5xx` responses, retry up to 2 times with short backoff.
  - On `400`, `401`, `403`, or `404` configuration/permission errors, fail immediately with Telegram's `description` string without retrying.
  - Record each final outcome (`sent` or `failed` + sanitized error message) in `notification_deliveries` and prune to 50 rows per channel.

### 5. REST API & Shared Runtime Adapter Contract

- **REST endpoints** (all protected by existing auth middleware under `/api/*`):
  - `GET /api/notifications/channels` — list all Notification Channels (with masked secrets, computed matched-repo count, and latest delivery summary: `last_status`, `last_sent_at`, `last_error`).
  - `POST /api/notifications/channels` — create a Notification Channel after provider config & rule validation.
  - `PATCH /api/notifications/channels/{id}` — update channel fields/rules/enabled state (empty `bot_token` retains existing secret).
  - `DELETE /api/notifications/channels/{id}` — delete a Notification Channel and its delivery history.
  - `POST /api/notifications/test` — send a test message using either an unsaved payload (`provider`, `config`, `name`) or an existing `channel_id` (falling back to the stored secret when `bot_token` is omitted); returns `{ ok, message, error? }` and logs a `test` Notification Delivery when testing a saved channel.
  - `GET /api/notifications/channels/{id}/deliveries` — list up to 50 recent Notification Deliveries newest-first for that channel.
  - `PATCH /api/repos/{id}` — extend existing repo patch endpoint (and `TrackedRepo` payload) with `notifications_muted?: boolean` and optional `notification_channel_ids?: number[]` (updating explicit repo pins across channels atomically) so Detail Drawer edits stay single-save and consistent.
  - `GET /api/feed` — include lightweight `notifications_summary: { total_channels, enabled_channels, failing_channels }` in feed stats/response (or fetch alongside feed) so the Header `Notifications` button can show the calm red failure dot without extra polling.
- **Shared RuntimeAdapter:** Extend the shared frontend `RuntimeAdapter` (implemented in both Web and Extension adapters) with methods for listing/creating/updating/deleting Notification Channels, testing configuration, and fetching channel deliveries.
- **MCP boundary:** Keep `/mcp` tools untouched in v1 (no notification CRUD or secret access exposed via MCP).

### 6. Dashboard UI (`dashboard-design` Compliance)

- **Header entry point:** Add a `Notifications` button (bell icon + label on `sm+`) next to `Settings` in the Header. Calm neutral styling when healthy or unconfigured; displays a compact red (`down`) status dot + descriptive tooltip (e.g. `1 channel failing`) only when `failing_channels > 0`. Keep the existing 4 KPI tiles untouched.
- **`Notifications` modal/view (`List and detail` layout):** Wide responsive dialog (`max-w-5xl` on desktop, full-screen sheet on `375px` phone with list↔detail drill-in) reusing `useOverlayPresence`, `useBodyScrollLock`, `useBackdropDismiss`, and semantic Light/Dark tokens:
  - **Left column (Channel List):** `+ Add channel` button (choosing provider; `Telegram` ready, architecture cleanly labels provider type) + scannable channel rows showing provider icon, channel name, destination summary (`chat_id` + optional `Topic #id`), compact scope badge (`All` / `P1 · 2 groups` / `3 repos`), enabled switch, and status pill pairing icon + text + colour (`Enabled`, `Paused`, `Failed`).
  - **Right column (Selected Channel Detail / New Channel Form):**
    - Configuration section: Name, Provider (`Telegram`), Enabled toggle, Bot Token input (password field with masked hint when saved + `env:VAR_NAME` hint), Chat ID input (compact helper tooltip covering User ID / Group / Supergroup / `@channel`), optional Topic / Thread ID, Delivery mode segmented toggle (`Instant` | `Digest`), `Silent` and `Disable link preview` checkboxes.
    - Action bar: prominent **`Send test`** button (enabled even before saving, showing inline success/error feedback immediately), **`Save`**, and **`Delete`** (with confirmation).
    - **Notification Rule** section: segmented `All Tracked Repos` vs `Filtered` toggle; when `Filtered`, compact multi-select pills for `Priorities` (`P1`, `P2`, `P3`), multi-select chips/checkboxes for `Groups`, searchable multi-select for `Specific Repos`, plus a live tabular preview count (`Matches N Tracked Repos`).
    - **Recent Deliveries** section (for saved channels): compact tabular log (up to 50 rows) showing status icon + text (`Sent`/`Failed`), delivery kind (`Instant`/`Digest`/`Test`), repo/summary, relative time (exact local-time tooltip), and inline failure reason when failed.
- **`DetailDrawer` Notifications section:** Placed cleanly below `Note` inside the existing repo edit form:
  - When no channels exist: single muted line + `Configure notifications` link opening the `Notifications` view.
  - When channels exist: read-only chips showing currently matched enabled channels (or `No channels match` / `Muted`), a `Mute notifications` checkbox, and a compact multi-select control to pin/unpin additional specific channels for this repo (saved together with `Save changes`).
- **Documentation:** Update `DESIGN.md` with the Header `Notifications` indicator, `Notifications` `List and detail` layout specification, and `DetailDrawer` Notifications section.

## Testing Decisions

Good tests verify external observable behavior across high-level boundaries rather than internal implementation details (such as private helper functions, SQL query strings, or internal React state keys). All verification reuses the codebase's **three existing high-level seams**, adding only an injectable Telegram API base URL on the backend server/dispatcher so real HTTP calls execute against a local fake Telegram server:

1. **Backend Integration Seam (Go HTTP API + SQLite + Fake GitHub GraphQL + Fake Telegram `httptest.Server`):**
   - *Prior art:* Existing server integration tests exercising HTTP routes, SQLite persistence, and Sync Runs against a fake GitHub GraphQL server.
   - Verify full Notification Channel CRUD, multi-instance Telegram channels, secret masking on GET, secret preservation on blank PATCH, `env:VAR_NAME` resolution, and complete exclusion of channels/tokens from `GET /api/config/export`.
   - Verify `POST /api/notifications/test` for both unsaved configurations and saved channels (with masked token fallback), covering `chat_id` formats, `message_thread_id`, success, and surfaced Telegram `400`/`401` errors.
   - Verify end-to-end Sync Run / Refresh notification triggering: bootstrap silence, new Update delivery, deduplication across repeated syncs, rule matching (`All`, `Group AND Priority`, `Specific Repos` OR, `Mute` override, Group deletion cleanup), `Instant` vs auto-`Digest` (>5 Updates) vs explicit `Digest`, HTML escaping & 4096-char splitting, `429 Retry-After` retry, non-retry on `400`/`401`, non-failing Sync Run during Telegram outage, and 50-row delivery log pruning.
2. **Shared UI Component Seam (Vitest + React Testing Library):**
   - *Prior art:* Existing shared UI application test suite exercising Header, DetailDrawer, and modals via a `RuntimeAdapter` test double.
   - Verify Header `Notifications` button stays calm when healthy and shows the failure indicator when `failing_channels > 0`.
   - Verify `Notifications` modal `List and detail` flows: creating multiple Telegram channels, running pre-save `Send test` and displaying success/error feedback, configuring `All` vs `Filtered` rules (Groups/Priorities/Specific Repos), toggling enabled state, inspecting recent deliveries, and deleting a channel.
   - Verify `DetailDrawer` Notifications section: empty-state CTA when no channels exist, matched channel chips, `Mute notifications` toggle, and pinning/unpinning channels saved via `patchRepo`.
3. **Real-Binary E2E & Visual QA Seam (Playwright + Compiled Go Binary + Fake Telegram Endpoint):**
   - *Prior art:* Existing Playwright dashboard and `dashboard-design` visual QA suite against the compiled server binary with embedded Web UI.
   - Verify creating a Telegram channel in the UI, clicking `Send test` (asserting the fake Telegram server receives the expected `chat_id` + `message_thread_id` payload and UI shows success), saving rules, triggering a Sync Run that produces a new Update, confirming the Telegram delivery appears in the channel's delivery log, toggling `Mute` in `DetailDrawer`, and visually inspecting desktop (`1440px` Dark & Light) and phone (`375px`) screenshots of the `Notifications` view and updated `DetailDrawer`.

## Out of Scope

- Non-Telegram notification providers in v1 (Discord, Slack, Webhook, ntfy, Email) — only the provider-agnostic `Notifier` seam and `telegram` provider are implemented now.
- Notifications triggered by `Sync Errors`, `Stale Release Indicator`, or `Archived` state changes.
- Storing or exporting Notification Channels or Bot Tokens in `config/config.yaml`.
- MCP `/mcp` tools for reading, creating, or triggering Notification Channels.
- Inbound Telegram bot webhooks or interactive slash commands (such as marking repos seen from Telegram).
- Quiet hours, custom Jinja/Handlebars message templates, or per-user multi-tenant accounts.

## Further Notes

- Domain terminology (**Notification Channel**, **Notification Rule**, **Notification Delivery**) is finalized in `GLOSSARY.md`.
- The SQLite-only secret isolation and provider-agnostic `Notifier` decision is recorded in ADR 0005 (`docs/adr/0005-sqlite-notification-channels-and-provider-interface.md`).
- Because Browser Extension and Web Dashboard share `packages/ui` via `RuntimeAdapter`, both clients gain identical Notifications management and Detail Drawer controls automatically.
