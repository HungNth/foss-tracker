# 05: DESIGN.md Motion Docs, Real-Binary E2E & Multi-Width dashboard-design Visual QA

**What to build:** Document finalized overlay motion curves, micro-interaction standards, Delete Repo confirmation flow, and unified `FOSS Tracker` branding in `DESIGN.md`, and verify everything end-to-end in real Chromium against the compiled Go binary with multi-width QA screenshot inspection.

**Blocked by:** 01, 02, 03, 04

**Status:** done

- [x] `DESIGN.md` documents the `FOSS Tracker` title, overlay enter/exit motion curves and durations, micro-interaction rules, and the Delete Repo confirmation dialog behavior.
- [x] Real-binary Playwright E2E verifies `<title>FOSS Tracker</title>`, smooth Detail Drawer and Settings open/close (including `prefers-reduced-motion: reduce`), and end-to-end Delete Repo confirmation (cancel preserves repo; confirm deletes and persists across full page reload).
- [x] Multi-width QA screenshots (`1440px`, `1280px`, `375px`, Dark & Light, including Delete Repo confirmation modal stacked over open Detail Drawer) are captured and visually inspected with zero phone horizontal overflow (`scrollWidth === innerWidth`).
- [x] Full verification suite (`go test -race -count=1 ./...`, `pnpm typecheck`, `pnpm test`, `pnpm build:web`, `pnpm build:extension`, `pnpm test:e2e`) passes cleanly.
