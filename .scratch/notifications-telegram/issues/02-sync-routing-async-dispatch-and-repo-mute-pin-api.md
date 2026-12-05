# 02: Sync-Driven Routing, Async Instant/Digest Dispatch & Per-Repo Mute/Pin API

**Parent spec:** `.scratch/notifications-telegram/spec.md`

**What to build:** Connect Sync Runs and single-repo Refreshes to the Notification Rule engine and an asynchronous, rate-limited Telegram dispatcher so newly discovered post-bootstrap Updates are routed cleanly by Group, Priority, and explicit Tracked Repo pins—delivering readable Telegram HTML `Instant` cards or Priority-ordered `Digest` summaries without duplicates, bootstrap spam, or Sync Run failures—while exposing per-repo mute and channel pinning on `PATCH /api/repos/{id}`.

**Blocked by:** 01 (Telegram Notification Channels CRUD, Secret Protection & Live Send Test API)

**Status:** done

## Acceptance Criteria

- [x] Snapshot persistence detects genuinely new `Latest Updates` only on already-bootstrapped, non-archived Tracked Repos (skipping initial bootstrap, Excluded Repos, and Archived repos) during both full `Sync Run` and single-repo `Refresh`.
- [x] Pure domain Notification Rule evaluation implements `All` vs `Filtered` (`(Group AND Priority) OR Specific Repos`, with empty Groups + empty Priorities matching no implicit repos), enforces `notifications_muted` as a global override across all channels without altering `Unread`, and cleans up deleted Group/Repo references from channel rules transactionally.
- [x] Deduplication via `notification_sent_keys` ensures each `(channel_id, repo_id, update_kind, update_label)` is delivered at most once even after delivery logs prune past 50 entries.
- [x] Telegram HTML formatting escapes all dynamic content safely: `Instant` messages show Priority, bold `owner/name`, version label, Update kind (+ `Pre-release`), Group, truncated summary (~300 chars), monospace `update_cmd` block when present, and an `Open on GitHub` URL button/link; `Digest` mode (or >5 matched Updates for one `Instant` channel in a single sync batch) groups Updates Priority-first (`P1` → `P2` → `P3`) and splits safely below Telegram's 4096-character limit.
- [x] Outbound delivery executes asynchronously on a background worker queue with graceful shutdown, per-chat pacing, `429 Retry-After` support, up to 2 retries on `429`/`5xx`, zero retries on `400`/`401`/`403`/`404`, and isolated error recording so Telegram outages never fail a `Sync Run`.
- [x] `PATCH /api/repos/{id}` and `TrackedRepo` responses support `notifications_muted` and atomic `notification_channel_ids` pinning across channels (keeping `config.yaml` free of notification secrets).
- [x] Backend integration tests against Fake GitHub GraphQL and Fake Telegram `httptest.Server` verify bootstrap silence, rule combinations, mute override, Group deletion cleanup, dedup, `Instant` vs auto-`Digest` (>5) vs explicit `Digest`, HTML escaping & 4096-char splitting, `429` retry, `401` immediate failure, and non-failing Sync Runs.

## Testing Seam

- Backend Integration Seam (Go HTTP API + SQLite + Fake GitHub GraphQL + Fake Telegram `httptest.Server`).

## Demo Path

1. Configure Telegram channels with `P1`, Group+Priority, and explicit Repo rules, run an initial bootstrap Sync Run (confirming zero notifications), then publish new Updates on the fake GitHub server and trigger a Sync Run.
2. Verify matching channels receive properly formatted `Instant` and auto-`Digest` Telegram messages with `update_cmd` and GitHub links, while muted/archived repos stay silent and repeated Sync Runs send zero duplicates.
3. Inject Telegram `429` and `500`/`401` errors and confirm retries, delivery failure logging, and unaffected `Sync Run` completion.
