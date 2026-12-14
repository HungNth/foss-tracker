---
status: accepted
---

# Dual-source Star Growth with 2-tier local Star Snapshot retention

Tracked Repos compute Star Growth (`24h`, `7d`, `30d`, plus a 30-day daily sparkline in the Detail Drawer) from two deliberately separated SQLite tables: `repo_star_snapshots` (observed local Star Count readings recorded on every successful Sync Run or manual refresh) and `repo_star_history_cache` (cached responses from GitHub's `GET /repos/{owner}/{repo}/stargazers/history` REST endpoint with a 6-hour TTL). While a Tracked Repo has fewer than 30 days of complete local Star Snapshot coverage (such as newly added repos or after extended server downtime), `GET /api/repos/{id}/star-growth` fetches GitHub `/stargazers/history` on demand (skipping remote calls when REST quota remaining is `<= 10` or the repo is in `404` `Sync Error`) and falls back to `repo_star_snapshots` (or stale cache if local snapshots cover zero windows) on failure. Once `repo_star_snapshots` covers all three trailing windows (`24h`, `7d`, `30d`), Star Growth reads 100% from local snapshots with zero GitHub REST calls. To support future long-term windows (`3m`, `6m`, `1y`) locally without bloating SQLite, `repo_star_snapshots` keeps sub-daily observations for the last 7 days (preserving hourly precision for `24h`) and compacts older rows to the final observation per UTC day retained indefinitely. Tracked Gists have no Star Count and are excluded.

## Considered Options

- **Fetch GitHub `/stargazers/history` during background Sync Runs**: Ensures instant warm data for every Tracked Repo, but requires one REST request per repo per run (unlike batched GraphQL metadata syncs), risking REST rate-limit exhaustion on large star libraries.
- **Pure local Star Snapshots only**: Zero extra API calls, but newly added Tracked Repos cannot show `7d` or `30d` Star Growth until weeks later.
- **Always API-first even after 30 days of local snapshots**: Avoids switching provenance at day 30, but continues spending REST quota indefinitely, suffers from GitHub's ~1-day UTC rollup lag on `24h`, omits unstars, and diverges from the local-database path planned for `3m`/`6m`/`1y` windows.
- **Backfill GitHub history into `repo_star_snapshots`**: Unifies storage into one table, but mixes GitHub's non-negative daily additions (which omit unstars) with observed net Star Count readings, corrupting provenance.
- **On-demand GitHub `/stargazers/history` + 6h cache with automatic graduation to 2-tier local Star Snapshots (chosen)**: Delivers immediate `24h`/`7d`/`30d` growth for newly added repos, protects REST quota, preserves strict provenance separation, and accumulates compact daily history (~8–10 MB/year per 1,000 repos) ready for future `3m`/`6m`/`1y` queries directly from SQLite.

## Consequences

- Newly added Tracked Repos display `24h`, `7d`, and `30d` Star Growth immediately on Detail Drawer open (`24h` reflects the latest populated UTC day when sourced from GitHub history, labeled in the UI source/tooltip).
- Once a Tracked Repo graduates to local Star Snapshots (≥ 30 days of complete window coverage), `24h` reflects true rolling 24-hour net change (including unstars) and requires zero GitHub REST requests.
- At the 30-day graduation boundary, numbers may shift slightly due to unstars or GitHub's ~1-day UTC rollup lag; the UI surfaces the active source (`GitHub history` vs `Local snapshots`) so the transition is transparent.
- Under fallback with partial local history, windows lacking a sufficiently old snapshot display `—` with an explanatory tooltip rather than approximating from an earlier baseline.
- Deleting a Tracked Repo cascades deletion to its `repo_star_snapshots` and `repo_star_history_cache` rows (matching `repo_updates`).
