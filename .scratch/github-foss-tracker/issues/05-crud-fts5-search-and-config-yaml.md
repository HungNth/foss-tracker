# 05: Group & Tracked Repo management API, per-repo refresh, FTS5 search, and config.yaml portability

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** Complete inline management APIs, full-text search, feed query filters, and YAML portability: CRUD endpoints for Groups (create, rename, reorder, color, description, delete) and Tracked Repos (manual add, inline edit that upgrades `starred` → `custom+starred`, delete, and single-repo `POST /api/repos/:id/refresh`), SQLite FTS5 instant search across repository name, description, and personal notes combined with `GET /api/feed` filters (`group`, `priority`, `kind`, `unread`, `archived`, `since`, `q`, `sort`), and `config.yaml` startup seeding plus `POST /api/config/import` and `GET /api/config/export` strictly excluding all secrets.

**Testing seam:** Seam 1 — Go HTTP API + real SQLite (with FTS5 virtual table) + fake GitHub GraphQL `httptest.Server`.

**Demo path:** Create/reorder Groups, add and edit a Tracked Repo, trigger single-repo refresh, search via `GET /api/feed?q=...&priority=1&sort=recent`, export `config.yaml`, wipe DB, and re-import `config.yaml` confirming exact restoration without any secrets present.

**Blocked by:** 03: GitHub Stars sync, Repo Origin lifecycle, exclusions, redirects, and fault isolation

**Status:** done

- [ ] `GET/POST/PATCH/DELETE /api/groups` manages ordered Groups (id, name, order, color, description) with safe handling when deleting a Group that still contains Tracked Repos.
- [ ] `POST /api/repos`, `PATCH /api/repos/:id`, and `DELETE /api/repos/:id` support adding, editing, and removing Tracked Repos; editing any user field on a `starred` repo automatically upgrades its Repo Origin to `custom+starred`.
- [ ] `POST /api/repos/:id/refresh` refreshes one Tracked Repo immediately without running a full Sync Run.
- [ ] SQLite FTS5 indexes Tracked Repo `full_name`, `description`, and `note`, staying synchronized across Sync Runs and edits; `GET /api/feed` accurately filters and sorts by `group`, `priority`, `kind`, `unread`, `archived`, `since` (`24h`/`7d`/`30d`), `q`, and `sort` (priority-first vs chronological).
- [ ] Optional startup `config.yaml` seed and `POST /api/config/import` idempotently upsert Groups, custom Tracked Repos, Excluded Repos, and star sync settings.
- [ ] `GET /api/config/export` outputs valid `config.yaml` and never includes `GITHUB_TOKEN` or `AUTH_TOKEN`.
- [ ] All behaviors above are verified through Seam 1 integration tests.
