# 01: Instant Restore API, Feed Count & Exclusion Domain Guards

**Parent specification:** `.scratch/excluded-repos-restore/spec.md`

**What to build:** Expose the Excluded Repos count directly in feed stats, provide an atomic restore endpoint that un-excludes a starred repository, recreates its Tracked Repo with `origin = "starred"` under the configured default Group and Priority (with `bootstrapped = 0`), and fetches its Latest Update immediately from GitHub while keeping config synchronization accurate. Enforce domain boundaries on backend mutations by rejecting exclusion requests against pure `custom` Tracked Repos with `409 Conflict` and automatically clearing any matching Excluded Repo record when a user manually adds a repository.

**Blocked by:** None (can start immediately)

**Status:** done

**Testing seam:** Backend Integration Seam (HTTP server backed by a real temporary SQLite store and fake GitHub GraphQL server).

**Demo path:** Call `GET /api/feed` to observe `stats.excluded_count`; call `POST /api/repos/{id}/exclude` on a starred repo and see it appear in `GET /api/excluded` (while `POST /api/repos/{id}/exclude` on a pure `custom` repo returns `409 Conflict`); call `POST /api/excluded/restore` with `full_name` and receive `200 OK` with a freshly fetched `TrackedRepo` (`origin = "starred"`, `bootstrapped = 0`), `stats.excluded_count` decremented, and `config.yaml` updated; call `POST /api/repos` for another excluded repository and confirm it disappears from `GET /api/excluded`.

## Acceptance criteria

- [x] `GET /api/feed` includes `stats.excluded_count` reflecting the exact count of rows in `excluded_repos` (updating accurately across add, exclude, and restore operations).
- [x] `POST /api/excluded/restore` validates `full_name`, returns `404 Not Found` if not excluded, atomically deletes the row from `excluded_repos`, inserts a `Tracked Repo` (`origin = "starred"`, `track_mode = "auto"`, `bootstrapped = 0`, using configured `stars_default_group` with `"stars"` fallback and `stars_default_priority`), triggers config synchronization so `config.yaml` drops the exclusion without writing the restored repo under manual `repos:`, immediately refreshes that single repository from GitHub, and returns `200 OK` with the resulting `TrackedRepo` JSON.
- [x] When GitHub fails or returns an error during the single-repo refresh inside `POST /api/excluded/restore`, the un-exclusion and Tracked Repo creation remain committed (`200 OK`) with repository `status = "error"` so the user can retry with Refresh later.
- [x] Restoring an Excluded Repo keeps `bootstrapped = 0` so initial fetch never triggers false notification deliveries.
- [x] `POST /api/repos/{id}/exclude` enforces `origin != "custom"` and returns `409 Conflict` when called on a pure `custom` Tracked Repo, while continuing to succeed for `starred` and `custom+starred` repositories.
- [x] `POST /api/repos` (manual Add repo) atomically deletes any case-insensitively matching entry from `excluded_repos` inside the same transaction and triggers config synchronization.
- [x] All backend unit/integration tests covering these behaviors pass under `go vet ./... && go test -race -count=1 ./...`.
