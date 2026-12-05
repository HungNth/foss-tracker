---
status: accepted
---

# SQLite-only Notification Channels and provider-agnostic Notifier interface

Notification Channels require sensitive credentials (such as Telegram Bot Tokens) and users need to add, edit, test, and toggle multiple channel instances directly from the Web and Extension UI without restarting Docker or exposing secrets through the live 2-way `config/config.yaml` (ADR 0004). We therefore store Notification Channels, their Notification Rules, per-repo notification mutes, and bounded Notification Delivery history (`50` per channel) exclusively in SQLite—with masked credential readback and optional `env:VAR_NAME` indirection—and dispatch outbound alerts asynchronously behind a provider-agnostic Go `Notifier` interface whose v1 provider calls the Telegram Bot HTTP API directly over `net/http`.

## Considered Options

- **Store Notification Channels in `config/config.yaml` with plaintext credentials**: Keeps configuration portable in YAML backups, but creates high risk of secret leakage through host Git commits, UI YAML exports, or AI agents reading `config/config.yaml`.
- **Store channel definitions in `config/config.yaml` with mandatory `${ENV_VAR}` placeholders**: Keeps plaintext secrets out of YAML, but forces editing `.env` and restarting Docker whenever adding another bot or destination, hurting multi-bot usability.
- **SQLite-only Notification Channels with masked readback, optional `env:VAR_NAME`, and `Notifier` interface (chosen)**: Preserves a secret-free `config/config.yaml`, enables instant multi-instance CRUD and live pre-save testing from the UI, and isolates Telegram transport details behind a minimal interface for future providers (Discord, Slack, Webhook, ntfy).

## Consequences

- `config/config.yaml` export/import and live 2-way reconciliation exclude Notification Channels and credentials.
- REST API read endpoints always mask stored secrets (e.g., `1234…abcd`) and preserve existing secrets when left blank during updates; the embedded MCP `/mcp` server does not expose notification management tools in v1.
- Adding future notification services requires implementing the `Notifier` interface, provider config validation, and a provider UI form without changing routing evaluation or delivery logging.
- Outbound delivery executes asynchronously after snapshot persistence with per-chat pacing, `429 Retry-After` handling, and bounded retries so provider failures never block or fail a `Sync Run`.
