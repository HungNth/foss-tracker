# 04: Update history, full release notes, and centralized Seen Markers

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** Persistent Update history storage and centralized Seen Marker / Unread state in SQLite. On initial sync for a Tracked Repo, the collector stores up to 5–10 recent Releases/Tags along with full Markdown release notes, and accumulates every subsequent Update over time, exposed via `GET /api/repos/:id/updates`. Seen Markers live centrally in SQLite and power `unread` status on `GET /api/feed`: a Tracked Repo is Unread only when its Latest Update label differs from its Seen Marker (Default Branch Activity alone never triggers Unread), initial import marks only Updates from the last 7 days as Unread, and `POST /api/repos/:id/seen` plus `POST /api/seen/bulk` acknowledge individual, Group-wide, or filtered updates.

**Testing seam:** Seam 1 — Go HTTP API + real SQLite + fake GitHub GraphQL `httptest.Server`.

**Demo path:** Sync repositories with multi-release history and mixed update ages (>7 days and <7 days), verify `unread` bootstrap counts in `GET /api/feed`, read history via `GET /api/repos/:id/updates`, mark seen via single and bulk endpoints, and confirm a subsequent commit-only change leaves a release-tracked repo read while a new release flips it back to Unread.

**Blocked by:** 01: Core Go + SQLite server, batched Sync Run, and GET /api/feed

**Status:** done

- [ ] Initial Sync Run stores up to 5–10 recent Releases/Tags with full release notes per Tracked Repo and accumulates new Updates across subsequent Sync Runs without duplicating existing labels.
- [ ] `GET /api/repos/:id/updates` returns chronologically ordered Update history including full release notes for the detail drawer.
- [ ] Newly imported Tracked Repos with Latest Update older than 7 days initialize their Seen Marker to the current Latest Update (`unread: false`); updates within the last 7 days initialize as `unread: true`.
- [ ] New Default Branch Activity never marks a release- or tag-tracked repository as Unread; only a change in Latest Update label flips a previously seen repo back to Unread.
- [ ] `POST /api/repos/:id/seen` marks a single Tracked Repo seen at its current Latest Update label, and `POST /api/seen/bulk` marks an entire Group or filtered set seen transactionally.
- [ ] `GET /api/feed` exposes accurate `seen_label`, `unread`, and per-Group/global Unread counts matching SQLite state.
- [ ] All behaviors above are verified through Seam 1 integration tests.
