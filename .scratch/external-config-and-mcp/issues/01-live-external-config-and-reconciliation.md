# 01: Live 2-Way External config.yaml & Full Reconciliation

**Parent specification:** `.scratch/external-config-and-mcp/spec.md`

**What to build:** Make an external `config.yaml` (configured via `CONFIG_PATH`, defaulting to `/config/config.yaml` in containerized environments) the default live 2-way configuration source—replacing `CONFIG_SEED_PATH` and `SYNC_INTERVAL` with no backward-compatibility shims. On startup, load and fully reconcile an existing file into SQLite (preserving existing SQLite state and logging a warning if the YAML is malformed or invalid), or atomically export current SQLite state to `CONFIG_PATH` if the file does not yet exist. During runtime, watch `CONFIG_PATH` for host edits (~300ms debounce, ~1s poll compatible with Docker bind mounts and atomic editor renames, SHA-256 content-digest loop guard) to validate and apply full reconciliation immediately inside a single SQLite transaction and reschedule Sync Runs dynamically when `schedule_hours` changes. In the reverse direction, every SQLite mutation to Groups, Tracked Repo curation, Excluded Repos, Settings, or manual YAML import performs a mutex-serialized atomic write-back to `CONFIG_PATH` (logging gracefully if the target directory is unwritable without failing the API response).

**Blocked by:** None (can start immediately)

**Status:** done

**Testing seam:** Seam 1 — Go backend integration seam using real temporary SQLite files, real temporary `config.yaml` files on disk, HTTP API endpoints, and `ConfigManager` lifecycle.

**Demo path:** Boot the server against a populated SQLite database with a missing `CONFIG_PATH` to observe automatic YAML export; edit `config.yaml` on disk to add/remove Groups, custom Tracked Repos, Excluded Repos, and `schedule_hours` and observe immediate reconciliation via HTTP APIs without restarting; then edit a Tracked Repo or Group via HTTP API and observe atomic write-back to disk without a reload loop.

## Acceptance Criteria

- [ ] `CONFIG_PATH` configures live 2-way YAML synchronization (defaulting to `/config/config.yaml` in container builds); `CONFIG_SEED_PATH` and `SYNC_INTERVAL` are removed completely, with `schedule_hours` in `config.yaml` serving as the sole sync-interval configuration (enforcing the 30-minute minimum).
- [ ] Startup bootstraps `CONFIG_PATH` atomically from current SQLite state when the file does not exist (preserving all existing Tracked Repos, Groups, Excluded Repos, and Settings), and validates + reconciles `CONFIG_PATH` into SQLite when the file already exists.
- [ ] Host edits (including editor save-via-rename atomic replacements) reload within ~1s after ~300ms debounce; invalid YAML syntax, temporarily empty writes, or invalid references (such as missing Group or `stars.default_group` not listed in `groups`) log a clear warning and leave SQLite state intact.
- [ ] Full reconciliation executes inside a single SQLite transaction for startup, live host reload, and `POST /api/config/import`:
  - Upserts declared Groups and reassigns Tracked Repos (plus `stars_default_group` if affected) from omitted Groups to `stars` or the lowest-order remaining Group before deleting omitted Groups (preserving at least one Group).
  - Adds listed Excluded Repos and removes omitted Excluded Repos so they are un-excluded.
  - Upserts listed `repos:` entries as `custom` or `custom+starred`; deletes omitted `custom` Tracked Repos; downgrades omitted `custom+starred` Tracked Repos back to `starred` with default star Group, Priority, `auto` Track Mode, `include_prereleases=false`, and cleared `branch_override`, `update_cmd`, and `note` while preserving GitHub metadata, Update history, and `Seen Marker`; leaves pure `starred` Tracked Repos untouched.
- [ ] Mutations via Web UI / HTTP API (`POST/PATCH/DELETE` on Groups, Tracked Repos, Excluded Repos, Settings, and YAML import) perform a serialized atomic write-back (`temp + sync + rename`) to `CONFIG_PATH` and suppress self-reload loops via SHA-256 content-digest tracking (logging a non-fatal warning if the directory is unwritable).
- [ ] Integration tests on Seam 1 verify startup bootstrap, startup reconciliation, live host reload, malformed YAML preservation, full omission reconciliation across `custom` and `custom+starred` Tracked Repos, dynamic scheduler notification, atomic write-back, and self-reload suppression.
