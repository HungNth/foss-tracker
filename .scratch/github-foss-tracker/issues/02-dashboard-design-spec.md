# 02: Dashboard design spec (DESIGN.md) using dashboard-design

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** Author `DESIGN.md` at the repository root following the `dashboard-design` skill workflow so all shared Web Dashboard and New Tab Extension UI tickets build against a settled, honest, scannable visual and interaction specification. Include the screen's single question, 3–6 headline KPIs, numeric problem rules and actions, encoding forms, two proposed named layouts from `dashboard-design` with the user's chosen layout locked in, light and dark colour tokens (dark default), component patterns (Sidebar, Card vs Compact rows, badges, detail drawer, inline controls, Extension minimal shortcut), all required states (loading, stale, error, empty, tiny data), and the deterministic known-totals fixture used by Seam 2 and Playwright QA.

**Testing seam:** Design artifact review + user sign-off on the chosen named layout and known-totals fixture expectations.

**Demo path:** Review `DESIGN.md` at repo root and confirm every screen state, KPI total, problem rule, token pair, and layout decision is complete before starting ticket `07`.

**Blocked by:** None (can start immediately)

**Status:** done

- [ ] Follows the `dashboard-design` build sequence: names the screen's single question, 3–6 headline numbers, numeric problem rules, and one-click action for each problem.
- [ ] Proposes two named layouts from `dashboard-design` and records the user's selected layout and full visual hierarchy (desktop wide + phone responsive).
- [ ] Defines a complete token system with paired Light and Dark values (Dark mode default) and clear semantic salience rules (calm healthy state, warm/high-contrast attention signals for `P1 Unread`, `Stale Release Indicator`, `Archived`, `Error`).
- [ ] Specifies both `daily.dev`-style Card view and Compact list view, keyboard shortcuts (`/`, `r`, `Esc`), detail drawer, and minimal Extension chrome (Default New Tab / Bookmarks shortcut only).
- [ ] Documents all required UI states (loading, stale-while-revalidate, error, empty, tiny dataset) and includes a deterministic known-totals fixture with expected totals for automated verification.
