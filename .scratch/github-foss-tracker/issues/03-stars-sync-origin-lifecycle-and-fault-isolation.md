# 03: GitHub Stars sync, Repo Origin lifecycle, exclusions, redirects, and fault isolation

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** Full GitHub Stars synchronization and resilient repository lifecycle management during Sync Runs: paginated Stars ingestion with `exclude_private: true` by default (opt-in toggle in settings), deduplication into `custom+starred` preserving manual settings, automatic removal of unstarred pure `starred` Tracked Repos while retaining unstarred `custom+starred` repos as `custom`, Excluded Repo muting/un-muting via API so muted stars are skipped without unstarring on GitHub, archived visibility rules (hide archived `starred` repos from default feed while keeping archived `custom`/`custom+starred` visible with `Archived` badge), automatic GitHub redirect/rename canonicalization without duplicates, and per-repo fault isolation (404/DMCA/network errors preserve the last good Latest Update and flag `status: "error"` with a short reason).

**Testing seam:** Seam 1 — Go HTTP API + real SQLite + fake GitHub GraphQL `httptest.Server` (simulating multi-page stars, private repos, unstarring, redirects, and per-repo errors).

**Demo path:** Configure Stars sync via `PATCH /api/settings`, run `POST /api/sync` against scripted GitHub responses, exclude a repo via `POST /api/repos/:id/exclude`, simulate an unstar, rename, and 404 on subsequent Sync Runs, and verify `GET /api/feed` and `GET /api/excluded` reflect every rule accurately.

**Blocked by:** 01: Core Go + SQLite server, batched Sync Run, and GET /api/feed

**Status:** done

- [ ] Paginated GitHub Stars sync imports starred repositories under configured `default_group` and `default_priority` (`P3` default) and skips private repos unless `exclude_private` is explicitly set to `false`.
- [ ] A repository present in both custom configuration and Stars deduplicates to a single Tracked Repo with `Repo Origin = custom+starred`, preserving all custom fields.
- [ ] Unstarring a pure `starred` Tracked Repo removes it on the next Sync Run; unstarring a `custom+starred` Tracked Repo keeps it and transitions its Repo Origin to `custom`.
- [ ] `POST /api/repos/:id/exclude` and `GET/POST/DELETE /api/excluded` manage Excluded Repos so future Sync Runs skip them until un-excluded.
- [ ] Archived `starred` Tracked Repos are hidden from the default `GET /api/feed` response (retrievable via `archived` filter), while archived `custom`/`custom+starred` Tracked Repos stay visible with `archived: true`.
- [ ] GitHub repository renames/transfers update the Tracked Repo's canonical `owner/name` automatically without creating duplicate rows.
- [ ] Per-repo 404/DMCA/transient errors never abort the Sync Run and preserve the previous Latest Update/metadata while setting `status: "error"` and `error` message.
- [ ] `GET/PATCH /api/settings` persists star sync settings and sync interval (enforcing the 30-minute minimum).
- [ ] All behaviors above are verified through Seam 1 integration tests.
