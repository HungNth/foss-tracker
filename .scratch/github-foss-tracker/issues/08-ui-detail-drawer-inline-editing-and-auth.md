# 08: Shared UI: Update history detail drawer, inline repo/Group editing, Settings, and Web Auth login

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** Complete interactive workflows in the shared UI and Web adapter: a Tracked Repo detail drawer displaying chronological Update history and safely rendered Markdown release notes (strict XSS sanitization and `https://`-only external links), inline add/edit/exclude/single-refresh flows for Tracked Repos (including promoting `starred` → `custom+starred` directly from cards/rows), Group management (create, rename, reorder, color, delete), Settings panel (Stars sync toggle, `exclude_private` toggle, default Group/Priority, sync interval, Excluded Repos review/un-exclude, `config.yaml` import/export download), and the Web login screen when server `AUTH_TOKEN` is enabled.

**Testing seam:** Seam 2 — Vitest + Testing Library integration tests covering drawer sanitization, inline CRUD, Settings/YAML import-export triggers, and Auth login/logout flows against the Runtime Adapter.

**Demo path:** Log into the embedded Web Dashboard when `AUTH_TOKEN` is enabled, open a Tracked Repo detail drawer to inspect Update history and release notes, add a manual repo, promote a starred repo to `P1` with a custom `update_cmd`, exclude and un-exclude a starred repo, reorder Groups, and export `config.yaml`.

**Blocked by:** 06: Optional AUTH_TOKEN authentication and configurable CORS_ORIGINS, 07: Shared TypeScript UI and Embedded Web Dashboard: Core monitoring feed, KPIs, navigation, and Seen actions

**Status:** done

- [ ] Clicking a Tracked Repo opens the detail drawer loading `GET /api/repos/:id/updates` with full Update history and Markdown release notes strictly sanitized against XSS (script tags, event handlers, and non-`https://` links blocked).
- [ ] Users can add a new Tracked Repo manually, edit Group/Priority/Track Mode/branch/pre-release/`update_cmd`/`note` inline, trigger single-repo refresh, or exclude a starred repo without leaving the dashboard.
- [ ] Group management UI supports creating, renaming, reordering, recoloring, and deleting Groups.
- [ ] Settings UI supports editing Stars sync options and sync interval, viewing/restoring Excluded Repos, importing `config.yaml`, and exporting `config.yaml`.
- [ ] When `AUTH_TOKEN` is enabled on the server, the Web Dashboard presents a clean login screen using cookie auth and supports logout.
- [ ] All behaviors above—including XSS and `javascript:`/`http:` link rejection tests—are verified through Seam 2 integration tests.
