# 02: 60fps Detail Drawer & Modal Enter/Exit Animations with Anti-Jank Rendering

**What to build:** Eliminate visual stutter when opening or closing the Detail Drawer and modal popups by preventing unnecessary full-list re-renders and scrollbar layout reflows, and add smooth GPU-composited (`transform`/`opacity`) enter and exit transitions across the Detail Drawer and all modals (`Settings`, `Add repo`, `Manage Groups`).

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Repository list avoids unnecessary full-list re-renders when toggling the Detail Drawer or modals, and root scrolling uses a stable scrollbar gutter so opening overlays never causes a horizontal reflow jump.
- [x] Shared overlay presence controller drives enter (`entering` → `open`) and exit (`closing` → unmount) transitions while keeping displayed content intact throughout exit animations and ignoring clicks on closing backdrops.
- [x] Detail Drawer smoothly slides horizontally (`260ms` enter / `200ms` exit, `cubic-bezier(.2,.8,.2,1)`) over a fading backdrop; `Settings`, `Add repo`, and `Manage Groups` modals smoothly fade and subtly scale/rise (`200ms` enter / `150ms` exit, no overshoot/bounce).
- [x] Background scroll lock coordinates cleanly via boolean active state across enter/exit transitions and rapid overlay switching without leaking locked styles.
- [x] Under `prefers-reduced-motion: reduce`, overlays mount and unmount immediately without motion delay; Shared UI integration tests pass cleanly.
