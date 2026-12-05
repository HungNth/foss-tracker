# 02: Bounded Update History (Max 5), Automatic SQLite Pruning & MCP Alignment

**Parent spec:** `.scratch/brand-logo-bounded-history/spec.md`

**What to build:** Enforce a fixed retention cap of 5 newest Updates per Tracked Repo across domain rules, Sync Runs, SQLite storage, HTTP API, and MCP server (with no new Settings or YAML configuration options). Keep GitHub GraphQL fetching at 10 releases/tags so filtering out drafts and pre-releases never misses recent stable releases, prune excess older Updates transactionally during every repository snapshot write, automatically prune any legacy excess records per repository when the SQLite store opens on startup, apply `LIMIT 5` directly in the history SQL query, and align the MCP `get_repo` tool output and description to the 5-Update cap.

**Blocked by:** None (can start immediately)

**Status:** done

## Acceptance Criteria

- [x] A single shared domain constant defines the 5-Update retention cap and is reused consistently by the syncer, SQLite store, HTTP API, and MCP server.
- [x] GraphQL batch queries continue fetching up to 10 releases/tags so repositories with pre-releases disabled still detect a recent stable release ahead of drafts/pre-releases, while sync persistence caps stored history to the 5 newest matching Updates on both initial bootstrap and subsequent Sync Runs.
- [x] Updating a Tracked Repo snapshot prunes any stored Update History rows for that repository beyond its 5 newest records (`published_at DESC, id DESC`) within the same database transaction.
- [x] Opening the SQLite store on startup executes an idempotent prune pass that trims every Tracked Repo with more than 5 pre-existing Update rows down to its 5 newest records without affecting user curation fields.
- [x] The Update History read query enforces `LIMIT 5` in SQL for both `GET /api/repos/{id}/updates` and MCP `get_repo_evidence`, and the MCP `get_repo_evidence` tool description accurately states up to 5 cached Updates.
- [x] Backend integration and MCP tests (`go vet ./... && go test -race -count=1 ./...`) pass, covering >5 release syncing, newest-first pruning when a newer release arrives, pre-release filtering safety, startup DB pruning across multiple repos, and MCP `get_repo_evidence` 5-item cap.

## Testing Seam

- Backend Integration & MCP Seam (Go HTTP API + SQLite + Fake GitHub GraphQL Server + MCP Server).

## Demo Path

1. Seed a SQLite database with >5 Update rows for a Tracked Repo, start/reopen the store, and call `GET /api/repos/{id}/updates` to confirm only the 5 newest Updates remain.
2. Trigger a Sync Run introducing a newer release and confirm the oldest 6th record is pruned while the newest 5 stay ordered newest-first.
3. Call MCP `get_repo` and confirm it returns at most 5 Updates with updated description.
