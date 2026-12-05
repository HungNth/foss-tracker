# 01: Core Go + SQLite server, batched Sync Run, and GET /api/feed

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** A runnable single-binary Go server backed by pure-Go SQLite (WAL mode, foreign keys enabled) that fetches GitHub repository updates in batched GraphQL requests (50–100 repositories per query), resolves each Tracked Repo's Latest Update using Track Mode (`auto` fallback `Release → Tag → Commit`, plus explicit `release`, `tag`, `commit`, branch override, and draft/pre-release filtering), records Default Branch Activity, computes the 14-day Stale Release Indicator and plain-text Release summary (~400–500 chars), runs single-flight scheduled (default 3h, minimum 30m) and manual Sync Runs (including automatic background initial sync on empty DB boot), and exposes a versioned `GET /api/feed` JSON endpoint with `ETag` / `If-None-Match` and `GET /api/sync/status`. `GITHUB_TOKEN` is read exclusively from environment variables.

**Testing seam:** Seam 1 — Go HTTP API + real SQLite database (with migrations) + fake GitHub GraphQL `httptest.Server`.

**Demo path:** Start the Go server against a temp SQLite database and fake/real GitHub GraphQL endpoint, trigger `POST /api/sync`, inspect `GET /api/sync/status`, and fetch `GET /api/feed` (including a second request with `If-None-Match` returning `304 Not Modified`).

**Blocked by:** None (can start immediately)

**Status:** done

- [ ] Server boots immediately with pure-Go SQLite (`modernc.org/sqlite`, WAL mode) and kicks off a non-blocking initial background Sync Run when empty.
- [ ] Collector batches GraphQL queries (50–100 repos per request) and reads `GITHUB_TOKEN` strictly from environment variables (never stored in SQLite or returned in HTTP responses).
- [ ] `auto` Track Mode resolves `Release → Tag → Commit` in strict order; drafts are always ignored; pre-releases are skipped when `include_prereleases: false` (falling back to Tag/Commit if only pre-releases exist) and included when enabled.
- [ ] Explicit `track_mode` overrides (`release`, `tag`, `commit`) and custom `branch` overrides are respected.
- [ ] Every Tracked Repo records Default Branch Activity, computes `stale_release: true` only when Default Branch Activity is at least 14 days newer than a release- or tag-based Latest Update, and stores a stripped plain-text Release `summary` (~400–500 chars).
- [ ] Concurrent manual (`POST /api/sync`) and scheduled Sync Runs coalesce via single-flight execution without racing.
- [ ] `GET /api/feed` returns the versioned JSON schema with ISO-8601 UTC timestamps, stats, groups, repos, and working `ETag` / `304 Not Modified` handling.
- [ ] All behaviors above are verified through Seam 1 integration tests.
