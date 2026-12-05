# 05: Real-Binary Playwright E2E, DESIGN.md Update & dashboard-design Visual QA

**Parent spec:** `.scratch/notifications-telegram/spec.md`

**What to build:** Update `DESIGN.md` to document the Header `Notifications` health indicator, the `Notifications` `List and detail` workspace, and the `DetailDrawer` Notifications controls; add end-to-end Playwright verification against the compiled Go server binary wired to a local fake Telegram API server covering the complete creation, pre-save test, sync delivery, and per-repo mute loop; and complete a `dashboard-design` screenshot QA pass across desktop Dark/Light (`1440px`) and phone (`375px`) viewports.

**Blocked by:** 04 (DetailDrawer Per-Repo Notification Controls (Matched Channels, Mute & Pin))

**Status:** done

## Acceptance Criteria

- [x] `DESIGN.md` accurately documents the Header `Notifications` button and failure dot rule, the `Notifications` `List and detail` modal/view anatomy and responsive `375px` folding, and the `DetailDrawer` Notifications section while confirming the 4 core KPI tiles remain unchanged.
- [x] The real-binary Playwright E2E suite wires a local fake Telegram API server and verifies: opening `Notifications`, filling a Telegram channel with `chat_id` and `message_thread_id`, running pre-save `Send test` (asserting the fake Telegram server receives the expected payload and UI reports success), saving the channel, triggering a Sync Run that delivers a new Update recorded in the delivery log, toggling `Mute notifications` in `DetailDrawer`, and observing the Header failure dot when a delivery fails.
- [x] Visual QA screenshots are captured and inspected for desktop `1440px` (Dark and Light themes) and phone `375px` (zero horizontal overflow) covering both the `Notifications` workspace and the updated `DetailDrawer`.
- [x] Full verification suite (`go vet`, `go test -race`, `pnpm typecheck`, `pnpm test`, `pnpm build:web`, `pnpm build:extension`, and `pnpm test:e2e`) passes completely.

## Testing Seam

- Real-Binary E2E & Visual QA Seam (Playwright + compiled Go binary with embedded Web UI + local fake Telegram endpoint + Extension production build).

## Demo Path

1. Run the full Playwright E2E suite against the compiled server binary and fake Telegram server and observe all tests passing end-to-end.
2. Inspect captured Dark/Light `1440px` and `375px` screenshots of the `Notifications` workspace and `DetailDrawer` to verify layout balance, contrast, and zero overflow.
