---
status: accepted
---

# Self-hosted Go + SQLite single-binary architecture

Instead of running a static collector on GitHub Actions that publishes `data.json` to GitHub Pages (as originally sketched in `docs/github-foss-tracker-spec.md`), we run a single self-hosted Go server backed by pure-Go SQLite (`modernc.org/sqlite`, WAL + FTS5) with the Web UI embedded via `//go:embed` and deployed via Docker Compose with a `/data` volume. This removes static-file bottlenecks for large star lists (hundreds to thousands of repos), supports release history storage, enables direct UI editing of Groups/Priorities/notes alongside `config.yaml` import/export, provides optional `AUTH_TOKEN` protection and private-repo opt-in, and still exposes a stable `GET /api/feed` JSON endpoint for the New Tab Extension and external consumers.

## Considered Options

- **GitHub Actions + GitHub Pages static `data.json`**: Zero hosting cost, but lacks multi-device seen sync beyond `chrome.storage.sync`'s 100 KB limit, cannot store deep release history or support in-UI edits, suffers cron jitter, and forces public exposure on free Pages.
- **Self-hosted Go + SQLite + embedded UI (chosen)**: Single small binary/container (~20–30 MB RAM), built-in scheduler (default 3h, single-flight) plus on-demand sync, full-text search, and centralized state at the cost of running a personal server/Docker host.

## Consequences

- `GITHUB_TOKEN` is supplied strictly via server environment variable and never stored in SQLite or exposed to clients.
- We do not maintain a parallel GitHub Actions/Pages deployment path.
