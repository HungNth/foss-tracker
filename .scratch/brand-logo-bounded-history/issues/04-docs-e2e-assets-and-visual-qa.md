# 04: Docs Alignment, Real-Binary E2E, Asset Verification & Visual QA

**Parent spec:** `.scratch/brand-logo-bounded-history/spec.md`

**What to build:** Align domain and design documentation with the new brand identity and bounded Update History, expand the real-binary Playwright E2E suite to verify served Web favicons, built Extension Manifest V3 PNG icon dimensions, and Detail Drawer collapsible history + GitHub jump link, and complete the `dashboard-design` visual QA pass across Dark, Light, and Drawer screenshots.

**Blocked by:** 01, 02, 03

**Status:** done

## Acceptance Criteria

- [x] Domain glossary defines **Update History** in pure domain language (bounded recent window retained in FOSS Tracker; complete archives remain on GitHub) with zero implementation details.
- [x] Design specification documents the canonical `BrandLogo`/favicon asset system and the bounded, collapsible Detail Drawer Update History with the `"View all on GitHub"` link.
- [x] Real-binary Playwright E2E verifies every favicon/icon link in the served Web HTML returns HTTP 200 and that the built Extension bundle declares and contains valid PNG files matching exact `16×16`, `32×32`, `48×48`, and `128×128` pixel dimensions.
- [x] Real-binary Playwright E2E verifies Detail Drawer expands Update `#1` by default, collapses older Updates until toggled open, and renders the `"View all on GitHub"` link with the expected GitHub URL.
- [x] Full verification suite passes (`go vet`, `go test -race`, `pnpm typecheck`, `pnpm test`, `pnpm build:web`, `pnpm build:extension`, `pnpm test:e2e`) and Dark, Light, Sign In / Header logo, and Detail Drawer QA screenshots are visually inspected with zero regressions.

## Testing Seam

- Real-Binary E2E & Asset Verification Seam (Playwright against compiled Go binary + built Web and Extension bundles + `dashboard-design` screenshot QA).

## Demo Path

1. Run the full Go, frontend, build, and Playwright E2E verification commands and observe all checks pass.
2. Inspect the captured Dark, Light, and Detail Drawer QA screenshots to confirm crisp `BrandLogo` rendering and clean collapsible Update History hierarchy.
