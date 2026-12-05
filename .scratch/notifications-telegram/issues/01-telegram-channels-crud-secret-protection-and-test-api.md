# 01: Telegram Notification Channels CRUD, Secret Protection & Live Send Test API

**Parent spec:** `.scratch/notifications-telegram/spec.md`

**What to build:** Build the extensible provider-agnostic `Notifier` backend foundation, the `telegram` Bot API provider (supporting private user ID, group, supergroup, Forum Topic via optional `message_thread_id`, and `@channel` / numeric channel destinations), exclusive SQLite persistence with masked secret handling and `env:VAR_NAME` indirection (ADR 0005), REST CRUD and delivery-log endpoints, feed notification health summary, and live `POST /api/notifications/test` verification for both unsaved configurations and saved channels.

**Blocked by:** None (can start immediately)

**Status:** done

## Acceptance Criteria

- [x] A provider-agnostic `Notifier` interface and provider registry exist, with `telegram` registered as the v1 provider using direct Telegram Bot HTTP API calls (`sendMessage` over `net/http`) and a configurable API base URL for integration testing.
- [x] Multiple independent Notification Channels of the same `telegram` provider can be created, listed, updated, enabled/disabled, and deleted via `/api/notifications/channels`, storing `chat_id` (private user, group, supergroup, `@channel`), optional `message_thread_id`, `delivery_mode` (`instant` | `digest`), `scope_mode` (`all` | `filtered`), `rule_groups`, `rule_priorities`, `rule_repo_ids`, `silent`, and `disable_link_preview`.
- [x] SQLite initializes `notification_channels`, `notification_deliveries`, `notification_sent_keys`, and `tracked_repos.notifications_muted` safely on fresh and existing databases, pruning `notification_deliveries` to at most `50` newest records per channel on insert and startup.
- [x] Notification Channels and Bot Tokens remain exclusively in SQLite and never appear in `config.yaml` export/import or live 2-way config reconciliation; API read responses always mask raw tokens (`1234…abcd`) while preserving `env:VAR_NAME` display, blank token on `PATCH` retains the existing stored secret, and raw tokens never appear in logs or error messages.
- [x] `POST /api/notifications/test` validates and sends a clearly labeled Telegram test message for both unsaved form configs and saved channels (falling back to the stored secret when omitted), returning immediate success or the specific error reported by Telegram (e.g., invalid token, chat not found, thread not found) and recording a `test` Notification Delivery for saved channels without polluting Update deduplication keys.
- [x] `GET /api/notifications/channels/{id}/deliveries` returns up to 50 newest Notification Deliveries, and `GET /api/feed` includes `notifications_summary` (`total_channels`, `enabled_channels`, `failing_channels`) reflecting enabled channels whose latest delivery failed.
- [x] Backend integration tests against SQLite and a fake Telegram `httptest.Server` pass with `-race`, verifying multi-instance CRUD, secret masking/preservation, `env:VAR_NAME`, exclusion from YAML export, pre-save and saved `Send test` success/errors, and 50-row delivery pruning.

## Testing Seam

- Backend Integration Seam (Go HTTP API + SQLite + Fake Telegram `httptest.Server`).

## Demo Path

1. Create two independent Telegram Notification Channels (one targeting a private user ID, one targeting a supergroup Forum Topic with `message_thread_id`) and confirm `GET /api/notifications/channels` returns masked tokens.
2. Call `POST /api/notifications/test` with an unsaved config (valid and invalid) and with a saved channel ID (blank token), observing immediate Telegram delivery or detailed error feedback.
3. Export `config.yaml` via `GET /api/config/export` and confirm zero Notification Channel entries or Bot Tokens appear.
