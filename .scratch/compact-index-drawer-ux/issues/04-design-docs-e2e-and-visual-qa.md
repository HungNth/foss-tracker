# 04: DESIGN.md Update, Real-Binary Scroll/Lock E2E & dashboard-design Visual QA

**What to build:** Document the updated Compact row layout, selection cues, and overlay scroll/save behavior in `DESIGN.md`, add real-browser Playwright verification for scroll preservation and scroll lock against the compiled Go binary, and inspect multi-width `dashboard-design` QA screenshots.

**Blocked by:** 01, 02, 03

**Status:** done

- [x] `DESIGN.md` documents Compact mode's `1..N` sequence column, active row/card selection highlight, Detail Drawer in-place save with `Saved` state, scroll preservation, and shared overlay scroll lock.
- [x] Real-binary Playwright E2E verifies Compact sequence numbering and vertical alignment, preserved `window.scrollY` after Priority/Note edit + `Save changes` + drawer close, real wheel scroll lock on backdrop and drawer overscroll boundaries, and zero horizontal overflow on `375px` phones.
- [x] Multi-width QA screenshots (`1440px`, `1280px`, `375px`, Dark & Light themes) are captured and visually inspected against `dashboard-design` standards.
- [x] Full verification suite (`go test -race -count=1 ./...`, `pnpm typecheck`, `pnpm test`, `pnpm build:web`, `pnpm build:extension`, `pnpm test:e2e`) passes.
