# 05: Embedded Streamable HTTP MCP Server (/mcp) with Auth Enforcement

**Parent specification:** `.scratch/external-config-and-mcp/spec.md`

**What to build:** Embed a Streamable HTTP Model Context Protocol server at `/mcp` using the official Go MCP SDK (`github.com/modelcontextprotocol/go-sdk/mcp`) wired directly to the existing store, collector, and live config manager, and extend HTTP authentication middleware so `/mcp` requires the exact same `AUTH_TOKEN` Bearer/session auth whenever enabled. Expose 8 structured tools (`list_groups`, `search_repos`, `get_repo`, `get_repo_readme`, `get_repo_evidence`, `stats`, `bulk_update_repos`, `upsert_group`) so external AI agents can curate thousands of Tracked Repos in `O(k)` paginated batches and answer repository questions accurately with zero extra containers or LLM API keys.

**Blocked by:** 04: Paginated Query, Protected Bulk Curation & On-Demand README REST API

**Status:** done

**Testing seam:** Seam 1 — Go backend integration seam driving the live `/mcp` Streamable HTTP endpoint using the official Go MCP SDK client against real SQLite, temp `config.yaml`, and fake GitHub endpoints.

**Demo path:** Start the server with and without `AUTH_TOKEN`; confirm unauthenticated requests to `/mcp` receive `401` when `AUTH_TOKEN` is set; connect an official MCP client with valid Bearer auth and execute `list_groups`, `stats`, `search_repos`, `get_repo`, `get_repo_readme`, `get_repo_evidence`, `upsert_group`, and `bulk_update_repos`, verifying atomic `config.yaml` updates and manual-curation overwrite protection.

## Acceptance Criteria

- [ ] The Go HTTP server mounts a Streamable HTTP MCP handler (`github.com/modelcontextprotocol/go-sdk/mcp`) at `/mcp`.
- [ ] Authentication middleware protects `/mcp` (and `/mcp/` subpaths) identically to `/api/` routes when `AUTH_TOKEN` is configured, rejecting unauthenticated requests with HTTP `401`.
- [ ] All 8 MCP tools are registered and backed by the shared store/collector/config services:
  - `list_groups` (ordered Groups with `total_count` and `unread_count`),
  - `search_repos` (paginated FTS5 search + filters returning compact payloads),
  - `get_repo` (single Tracked Repo by `id` or `owner/name`),
  - `get_repo_readme` (on-demand UTF-8 bounded README preview, default 4,000 max 16,000 bytes),
  - `get_repo_evidence` (deterministic local snapshot + up to 10 cached Updates, zero GitHub API calls),
  - `stats` (aggregate counts, per-Group breakdown, top languages, top topics),
  - `bulk_update_repos` (up to 50 items per call, `overwrite=false` default protecting manual curation, single coalesced atomic `config.yaml` write-back),
  - `upsert_group` (create/update Group and sync to `config.yaml`).
- [ ] End-to-end integration tests using a real Go MCP client over Streamable HTTP verify tool discovery, all 8 tool executions, batch curation with overwrite protection + YAML sync, and `401` / authorized enforcement on `/mcp`.
