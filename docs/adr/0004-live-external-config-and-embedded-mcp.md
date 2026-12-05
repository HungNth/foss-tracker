---
status: accepted
---

# Live 2-way external config.yaml and embedded MCP server

To let the host user edit configuration directly without entering Docker while enabling external AI agents to classify, annotate, and query repositories at a scale of thousands of GitHub Stars, we adopt a live 2-way external `config/config.yaml` (mounted via `./config:/config` and configured via `CONFIG_PATH=/config/config.yaml`, with `schedule_hours` as the sole sync-interval source) paired with an embedded Streamable HTTP MCP Server (`/mcp` using `github.com/modelcontextprotocol/go-sdk/mcp`) and matching paginated REST Query/Bulk endpoints backed by SQLite FTS5 (extended with GitHub topics).

## Considered Options

- **One-shot YAML seed + static flat catalog file (`config/catalog.md`) edited directly by AI**: Simple at ~250 repos, but blows LLM context windows and risks YAML truncation or syntax corruption when GitHub Stars grow to 2,000–5,000+ entries.
- **Built-in LLM auto-enrichment worker inside the Go server + read-only MCP**: Automates background triage without an external agent, but adds LLM provider credentials, prompt/concurrency management, job queues, and separate API costs inside the container when the user already operates external AI agents.
- **Live 2-way external `config/config.yaml` + embedded read/batch-write MCP `/mcp` & REST Query/Bulk API (chosen)**: Preserves instant host editing and git-friendly YAML backups while scaling AI curation and Q&A to thousands of repos in `O(k)` tokens via FTS5 pagination, batch updates, on-demand README fetching (`get_repo_readme`), cached evidence/stats (`get_repo_evidence`, `stats`), and manual-curation overwrite protection—with zero extra containers, vector databases, or in-server LLM keys.

## Consequences

- `CONFIG_SEED_PATH` and `SYNC_INTERVAL` are removed (no backward-compatibility shims); `docker-compose.yml` and `.env.example` expose the complete, aligned set of runtime environment variables.
- Startup loads and reconciles `config/config.yaml` into SQLite if the file exists on the host, or exports SQLite to `config/config.yaml` if missing.
- Runtime Web UI mutations and `bulk_update_repos` calls atomically write `config/config.yaml` (coalesced once per bulk batch), guarded against self-reload loops via SHA-256 content comparison and ~300ms debouncing.
- External edits to `config/config.yaml` perform full reconciliation into SQLite: removing a `custom` Tracked Repo deletes it; removing a `custom+starred` Tracked Repo resets it to default `starred` state; removing a Group reassigns its Tracked Repos to the default Group before deletion; removing an entry from `exclude_repos` un-excludes it.
- AI bulk updates protect manually curated Tracked Repos by default unless explicitly overridden, and the Web UI Settings modal exposes the `/mcp` endpoint URL with copy-ready agent JSON config.
