# 04: Paginated Query, Protected Bulk Curation & On-Demand README REST API

**Parent specification:** `.scratch/external-config-and-mcp/spec.md`

**What to build:** Build reusable query, bulk-curation, statistics, local evidence, and on-demand README services together with authenticated REST endpoints (`GET /api/repos/query`, `POST /api/repos/bulk`, `GET /api/repos/{id}/readme`). Enable external agents and scripts to paginate cleanly across thousands of Tracked Repos with compact payloads, apply batch Group/Priority/Track Mode/note/update command/exclusion changes with default manual-curation overwrite protection and a single coalesced `config.yaml` write-back, and inspect bounded README previews for repositories with sparse descriptions—while also providing the store statistics and cached-evidence primitives shared with the MCP server.

**Blocked by:** 01: Live 2-Way External config.yaml & Full Reconciliation, 03: GitHub Repository Topics Sync & Extended FTS5 Search

**Status:** done

**Testing seam:** Seam 1 — Go backend integration seam using real SQLite WAL/FTS5, real temp `config.yaml`, `httptest.Server`, and fake GitHub HTTP handler.

**Demo path:** Query `GET /api/repos/query?unorganized=true&limit=20&offset=0` to retrieve paginated unorganized stars without release bodies; inspect a sparse repo via `GET /api/repos/{id}/readme?max_bytes=4000`; run `POST /api/repos/bulk` with both unorganized and already-curated repos confirming curated repos are skipped when `overwrite=false`, updated when `overwrite=true`, and written cleanly to `config.yaml` in one atomic pass.

## Acceptance Criteria

- [ ] `GET /api/repos/query` supports FTS5/fallback `q`, filters (`group`, `priority`, `origin`, `language`, `archived`, `unorganized`, `has_note`), `sort` (`priority`, `stars`, `updated`, `name`), and pagination (`limit` default 30 max 100, `offset`), returning `{ total, limit, offset, has_more, repos }` with compact projections that include `topics`, `note`, `update_cmd`, and `Latest Update` metadata while omitting full release changelog bodies.
- [ ] `POST /api/repos/bulk` accepts up to 100 items identified by numeric `id` or `owner/name` `repo` (supporting Group, Priority, Track Mode, `include_prereleases`, `branch_override`, `update_cmd`, `note`, or `exclude` + `exclude_reason`), protects manually curated Tracked Repos by default when `overwrite=false` (`origin != "starred"`, non-empty `note`, or `group != stars_default_group`) by listing them in `skipped`, promotes modified `starred` repos to `custom+starred`, returns `{ updated, skipped, errors }`, and performs a single coalesced write-back to `CONFIG_PATH`.
- [ ] `GET /api/repos/{id}/readme` fetches the repository's default README on demand via GitHub API (never persisting README content in SQLite), performs UTF-8 boundary-safe truncation (default 4,000 bytes, configurable `max_bytes` up to 16,000), and returns `{ full_name, content, truncated, byte_length }`.
- [ ] Reusable store methods provide aggregate collection statistics (`GetCollectionStats`: totals, visible, organized vs. unorganized, with notes, archived, errors, per-Group breakdown, top languages, top topics) and deterministic local evidence (`GetRepoEvidence`: Tracked Repo snapshot plus up to 10 cached Updates with zero outbound GitHub requests).
- [ ] Integration tests on Seam 1 cover pagination, filter combinations, overwrite protection (`overwrite=false` vs `overwrite=true`), single coalesced `config.yaml` write-back, UTF-8 README truncation against a fake GitHub endpoint, collection stats, and local evidence retrieval.
