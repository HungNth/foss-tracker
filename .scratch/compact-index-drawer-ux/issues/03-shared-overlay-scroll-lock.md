# 03: Shared Overlay Background Scroll Lock & Overscroll Containment

**What to build:** Lock background page scrolling whenever the Detail Drawer or any modal (`AddRepoModal`, `GroupManagerModal`, `SettingsModal`) is open and contain overscroll inside overlay containers so scrolling never leaks through to the repository list behind.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Shared reference-counted body scroll-lock hook locks `html`/`body` overflow with scrollbar-width right-padding compensation (preventing horizontal layout shift while keeping `window.scrollY` intact) and restores exact prior inline styles when all overlays close.
- [x] Detail Drawer, `AddRepoModal`, `GroupManagerModal`, and `SettingsModal` all use the shared scroll-lock hook and contain overscroll (`overscroll-contain` on scrollable bodies, `overscroll-none` on fixed backdrops).
- [x] Wheel, trackpad, or touch scrolling past Detail Drawer top/bottom boundaries or over dimmed backdrops does not scroll the underlying page.
- [x] Shared UI integration tests verify lock/unlock behavior, scrollbar-width compensation, and reference-counted overlapping/sequential overlay lifecycles.
