---
status: accepted
---

# Shared TypeScript UI with Web and Extension runtime adapters

We build a single React + TypeScript + Vite + Tailwind CSS UI package shared by both the Web Dashboard (embedded into the Go binary) and the Manifest V3 New Tab Extension, separated only by thin runtime adapters for data fetching, caching, authentication, and minimal browser-specific affordances (such as a compact Default New Tab / Bookmarks shortcut in the Extension). Both surfaces share ~90% of the same monitoring workflow—Group/Priority views, Card and Compact modes, filtering, search, release history drawer, copyable update commands, and Seen actions—so sharing one UI avoids duplicating features and diverging designs.

## Considered Options

- **Separate Web and Extension frontends**: Allows completely distinct New Tab widgets (clocks, weather, web search), but doubles UI maintenance and was explicitly rejected in favor of a focused FOSS-update-only New Tab.
- **Shared UI core + thin `web` and `extension` adapters (chosen)**: Single component library, single visual design system (`DESIGN.md`), and two Vite build targets.

## Consequences

- All shared UI work must follow `DESIGN.md` (designed using the `dashboard-design` skill) and remain free of direct `chrome.*` API calls inside shared components.
