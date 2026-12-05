# 03: Dashboard Notifications Workspace (List and Detail) & Header Health Indicator

**Parent spec:** `.scratch/notifications-telegram/spec.md`

**What to build:** Expose Notification Channel management across both the Web Dashboard and Browser Extension via the shared `RuntimeAdapter`, adding a calm Header `Notifications` entry point (showing a red indicator dot only when an enabled channel's latest delivery failed while keeping the 4 core KPI tiles untouched) and a responsive `List and detail` `Notifications` modal/view following `dashboard-design` principles for multi-instance Telegram setup, live pre-save `Send test`, interactive rule configuration, and recent Notification Delivery inspection.

**Blocked by:** 01 (Telegram Notification Channels CRUD, Secret Protection & Live Send Test API)

**Status:** done

## Acceptance Criteria

- [x] The shared `RuntimeAdapter` (and both Web and Browser Extension adapter implementations) support listing, creating, updating, and deleting Notification Channels, calling `POST /api/notifications/test`, and fetching channel Notification Deliveries.
- [x] The main dashboard keeps its 4 KPI tiles unchanged and adds a calm `Notifications` button next to `Settings` in the Header that displays a red (`down`) indicator dot and failure tooltip only when `failing_channels > 0`.
- [x] The `Notifications` overlay follows the `dashboard-design` `List and detail` layout across Dark and Light themes (`max-w-5xl` desktop, list↔detail drill-in with zero horizontal overflow at `375px` phone), sharing standard overlay transitions, backdrop dismiss, `Esc` handling, and scroll locking.
- [x] Users can create and manage multiple Telegram Notification Channels with Name, Enabled toggle, Bot Token (masked hint when saved, `env:VAR_NAME` hint, blank preserves secret), Chat ID (User/Group/Supergroup/`@channel` helper tooltip), optional Topic / Thread ID, `Instant`/`Digest` segmented toggle, `Silent`, and `Disable link preview` (default checked).
- [x] A prominent `Send test` button works both before saving a new/edited channel and on saved channels, displaying immediate inline success confirmation or the specific Telegram API error message.
- [x] The Notification Rule builder provides an explicit `All Tracked Repos` vs `Filtered` toggle, multi-select controls for `Priorities`, `Groups`, and searchable `Specific Repos`, plus a live tabular matched-repo count preview; saved channels show up to 50 recent Notification Deliveries with icon + text + colour status badges (`Sent`/`Failed`) and failure details.
- [x] Shared UI tests (Vitest + React Testing Library) and typechecks/builds for Web and Extension pass, verifying Header failure dot, multi-channel CRUD, pre-save `Send test` success/error, rule configuration, and delivery log rendering.

## Testing Seam

- Shared UI Component Seam (Vitest + React Testing Library + `RuntimeAdapter` test double) + Web/Extension typechecks and builds.

## Demo Path

1. Open the Web Dashboard (or Browser Extension), click `Notifications` in the Header, and create two Telegram channels (e.g., Personal P1 DM and AI Forum Topic).
2. Click `Send test` before saving to confirm live validation feedback, save both channels, adjust `Filtered` rules watching the live matched-repo count update, and inspect recent delivery logs.
3. Verify the Header `Notifications` button stays calm when healthy and shows a red dot when a channel has a failed latest delivery.
