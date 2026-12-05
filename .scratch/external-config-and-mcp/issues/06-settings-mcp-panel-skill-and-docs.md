# 06: Settings UI MCP Config Panel, Agent Skill & Updated Documentation

**Parent specification:** `.scratch/external-config-and-mcp/spec.md`

**What to build:** Expose the MCP connection workflow to users and agents across the UI, design spec, repository Agent Skill, and README: add an **MCP Server (AI Agents)** panel in the shared Settings modal (both Web Dashboard and Browser Extension) with the resolved `/mcp` endpoint URL, a copy-ready JSON client configuration snippet (showing a safe non-secret `Bearer <YOUR_AUTH_TOKEN>` header placeholder when authentication is active), and one-click Copy URL / Copy Config buttons; update `DESIGN.md`; create a repository Agent Skill guiding AI agents through batch curation and FTS5 Q&A; and update `README.md` with external live `config/config.yaml`, complete Compose/environment docs, and MCP setup examples.

**Blocked by:** 02: Container PUID/PGID Packaging, Complete .env.example & Compose Alignment, 05: Embedded Streamable HTTP MCP Server (/mcp) with Auth Enforcement

**Status:** done

**Testing seam:** Seam 2 — Shared TypeScript UI integration tests (`App` + fake `RuntimeAdapter` in Vitest + Testing Library) and the Playwright E2E regression suite.

**Demo path:** Open Settings in the Web Dashboard and Browser Extension, inspect the **MCP Server (AI Agents)** card, verify Copy URL and Copy Config clipboard feedback and conditional auth header rendering, run the UI test suite and Playwright E2E, and review the Agent Skill and `README.md` MCP setup guide.

## Acceptance Criteria

- [ ] Shared Settings Modal includes an **MCP Server (AI Agents)** section rendering the resolved `/mcp` URL (current origin in Web mode; configured server URL in Extension mode) and a copy-ready JSON configuration snippet for MCP clients.
- [ ] When authentication is active, the Settings MCP snippet includes `"headers": { "Authorization": "Bearer <YOUR_AUTH_TOKEN>" }` and a concise placeholder reminder without ever reading, transmitting, or revealing any real `AUTH_TOKEN` secret; when authentication is disabled, the `headers` block is omitted.
- [ ] One-click **Copy URL** and **Copy Config** buttons copy the respective strings to the clipboard and show brief accessible confirmation feedback.
- [ ] `DESIGN.md` documents the Settings Modal **MCP Server (AI Agents)** panel and its token-redaction convention.
- [ ] A repository Agent Skill instructs compatible AI agents on both primary workflows: (a) paginated batch star curation (`stats` → `list_groups` → paginated `search_repos(unorganized=true)` → `get_repo_readme` when needed → `upsert_group` → `bulk_update_repos` respecting overwrite protection) and (b) instant multi-query FTS5 Q&A (`search_repos` + `get_repo_evidence`).
- [ ] `README.md` reflects live 2-way `config/config.yaml` operation, the complete environment variable table (`HOST_PORT`, `PUID`, `PGID`, `CONFIG_PATH`, etc.), removal of `SYNC_INTERVAL`/`CONFIG_SEED_PATH`, and MCP setup snippets for Antigravity, Claude Code, Claude Desktop, and Cursor.
- [ ] Shared UI tests (Seam 2, covering Web & Extension URL resolution, auth-enabled/disabled snippets, and clipboard copy), Web + Extension builds, and the Playwright E2E suite all pass.
