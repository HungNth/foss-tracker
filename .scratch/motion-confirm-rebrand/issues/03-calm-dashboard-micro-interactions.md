# 03: Calm dashboard-design Micro-Interactions Across Dashboard Controls

**What to build:** Add subtle, cohesive hover, active-press, focus, and state-change micro-interactions across header controls, KPI tiles, sidebar items, filter pills, segmented toggles, repository cards/rows, and drawer/modal action buttons following `dashboard-design` Quiet motion principles.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Interactive buttons, filter pills, segmented controls, and KPI tiles apply consistent `120–150ms ease-out` hover/border/surface transitions and subtle tactile active press feedback (`active:scale-[0.98]`, disabled when button is disabled).
- [x] Tracked Repo cards and Compact rows smoothly elevate border/surface on hover without shifting layout or jittering tabular figures.
- [x] Stateful actions (`Copy cmd`, Settings MCP copy actions, `Save changes` → `Saved`, `Sync now`) transition smoothly between states while settled screens remain completely still with zero idle looping animations.
- [x] All transitions collapse cleanly under `prefers-reduced-motion: reduce`, and Shared UI tests & typechecks pass.
