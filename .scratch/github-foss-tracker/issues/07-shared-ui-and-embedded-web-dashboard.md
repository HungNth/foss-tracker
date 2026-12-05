# 07: Shared TypeScript UI and Embedded Web Dashboard: Core monitoring feed, KPIs, navigation, and Seen actions

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** Establish the pnpm TypeScript workspace (React + Vite + Tailwind CSS) with a shared UI core (zero direct `chrome.*` calls) and a Web runtime adapter embedded into the Go binary via `//go:embed`. Implement the primary monitoring experience strictly following `DESIGN.md`: headline KPI overview, left sidebar (All, Unread, Priority 1, ordered Groups with accurate Unread counts), Group/Priority sorting (`P1 → P2 → P3` then newest) plus flat chronological toggle, `daily.dev`-style Card view and Compact list view toggle, instant search (`/` shortcut), quick filters (Priority, `Release`/`Tag`/`Commit`, Unread-only, Archived toggle, `24h`/`7d`/`30d`/`All`, cleared with `Esc`), distinct badges (`Release`, `Tag`, `Commit`, `Pre-release`, `Archived`, `Error`, `Stale Release Indicator`), relative timestamps with exact local-time tooltips and last Sync Run header pill, Dark default with Light/System themes, one-click `update_cmd` copy with feedback, manual Sync trigger (`r` shortcut), single/Group/bulk Mark as Seen, and complete loading/stale/error/empty/tiny-data states.

**Testing seam:** Seam 2 — Vitest + Testing Library rendering the shared UI wired to an in-memory Runtime Adapter seeded with the deterministic known-totals fixture from `DESIGN.md`.

**Demo path:** Build the Web UI, run the Go binary serving the embedded SPA, open it on desktop and mobile widths, verify KPI numbers match data, toggle Card/Compact and Dark/Light, filter/search with `/` and `Esc`, copy an `update_cmd`, and mark items seen.

**Blocked by:** 02: Dashboard design spec (DESIGN.md) using dashboard-design, 04: Update history, full release notes, and centralized Seen Markers, 05: Group & Tracked Repo management API, per-repo refresh, FTS5 search, and config.yaml portability

**Status:** done

- [ ] Shared UI package contains zero direct `chrome.*` API references and talks exclusively through the Runtime Adapter interface; Web build is embedded and served cleanly by the Go binary.
- [ ] Layout, hierarchy, typography, density, and Light/Dark tokens match `DESIGN.md` (Dark mode default, responsive desktop and phone layouts).
- [ ] Headline KPIs, sidebar Unread counts, and filtered list totals agree across every view and match the deterministic known-totals fixture.
- [ ] Supports Priority-first vs chronological sorting, Card vs Compact view toggle, instant search (`/`), multi-facet filtering (`Esc` to clear), and manual Sync trigger (`r`).
- [ ] Renders all required badges (`Release`, `Tag`, `Commit`, `Pre-release`, `Archived`, `Error`, `Stale Release Indicator`), relative timestamps with local-time tooltips, and last Sync Run freshness pill.
- [ ] One-click copy for `update_cmd` copies to clipboard with clear confirmation; single-repo, Group, and bulk Mark as Seen update server state cleanly.
- [ ] All states (loading, stale-while-revalidate, error, empty, tiny dataset) are implemented and verified through Seam 2 integration tests.
