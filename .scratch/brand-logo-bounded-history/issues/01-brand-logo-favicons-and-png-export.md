# 01: Canonical SVG Brand Mark, PNG Export, Favicons & Shared BrandLogo

**Parent spec:** `.scratch/brand-logo-bounded-history/spec.md`

**What to build:** Establish a unified visual identity for FOSS Tracker derived from a single canonical minimalist geometric SVG brand mark (dark rounded squircle housing a brand-blue release/radar node mark paired with an emerald release-signal dot, legible from `16×16` to `128×128` on both Dark and Light browser chrome). Provide a repeatable script that exports all required PNG sizes from that canonical SVG without manual redrawing, wire favicons into the Web Dashboard and Browser Extension (including Manifest V3 icon declarations), and replace the plain `FT` header badge and generic sign-in key icon with a shared `BrandLogo` UI component.

**Blocked by:** None (can start immediately)

**Status:** done

## Acceptance Criteria

- [x] A single canonical square SVG (`viewBox="0 0 128 128"`) exists using the project's dark surface, brand accent blue, and emerald release signal palette with crisp geometry free of embedded text.
- [x] A deterministic icon generation script exports all required PNG assets from the canonical SVG (Web `32×32` favicon fallback and `180×180` Apple touch icon; Browser Extension `16×16`, `32×32`, `48×48`, and `128×128` PNGs) and generated PNGs are committed so production and Docker builds do not require ImageMagick at runtime.
- [x] The Web Dashboard HTML declares the SVG favicon, `32×32` PNG fallback, and `180×180` Apple touch icon, and the production Web bundle includes all referenced icon files.
- [x] The Browser Extension Manifest V3 manifest declares `"icons"` for `16`, `32`, `48`, and `128`, the Extension new-tab HTML links the favicon, and the production Extension bundle includes every declared icon file.
- [x] A shared `BrandLogo` vector component replaces the `FT` text badge in the Header and the generic key icon in the Sign In screen, marked `aria-hidden="true"` when paired with visible `"FOSS Tracker"` headings.
- [x] Shared UI unit tests verify `BrandLogo` renders in both Header (with no plain `FT` badge) and Sign In screen, and typecheck + Web/Extension builds pass cleanly.

## Testing Seam

- Shared UI Component Seam (Vitest + React Testing Library) + production Web and Extension builds verifying bundled icon outputs.

## Demo Path

1. Run the icon generation script and confirm all Web and Extension PNG icons regenerate cleanly from the canonical SVG.
2. Build and open the Web Dashboard (Dark and Light themes) and Sign In screen to verify the browser tab favicon and vector `BrandLogo`.
3. Build the Browser Extension and verify the Manifest V3 icon set (`16`/`32`/`48`/`128`) and new-tab favicon.
