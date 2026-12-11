---
name: foss-tracker-curator
description: Curate starred GitHub repositories in batches and answer repository library questions via the embedded FOSS Tracker MCP server (/mcp). Use when the user asks to organize/categorize/annotate starred Tracked Repos, exclude noisy stars, check recent releases across tracked tools, or find which starred/tracked repository solves a problem.
---

# FOSS Tracker Curator & Q&A

Use the `foss-tracker` MCP server (`/mcp`) instead of loading or editing large `config.yaml` files directly. Every query and batch write stays O(k) tokens and scales cleanly to thousands of Tracked Repos while automatically keeping `config/config.yaml` synchronized.

## Canonical Domain Vocabulary

- **Tracked Repo**: monitored repository (`origin`: `custom`, `starred`, or `custom+starred`) with `group`, `priority` (`1`=P1 High, `2`=P2 Medium, `3`=P3 Low), `track_mode` (`auto`, `release`, `tag`, `commit`), `topics` (read-only GitHub topics), `homepage_url` (effective website: `homepage_override || homepage_url`), `homepage_override`, `note`, and `update_cmd`.
- **Group**: ordered workflow category (`list_groups`, `upsert_group`).
- **Excluded Repo**: noisy starred repo muted from star synchronization without unstarring on GitHub.
- **Sync Error**: fetch failure (`status: "error"`) classified via `error_kind` (`not_found` for upstream 404/deleted/private repos/gists, `fetch_error` for other failures), preserving `last_ok_at`, `error_since`, `last_fetched_at`, and cached `Update History`. Filter via `search_repos(status="error", error_kind="not_found")` and inspect full details with `get_repo`.

## Workflow A: Paginated Batch Star Curation

1. **Inspect taxonomy & backlog size first:**
   - Call `stats` and `list_groups` once to see existing Groups, unorganized (`origin == "starred"`) backlog count, top languages, and top topics.
   - Only create or refine Groups with `upsert_group` when clear gaps exist—avoid proliferating dozens of tiny Groups.
2. **Fetch unorganized stars in compact pages:**
   - Loop `search_repos(unorganized=true, sort="stars", order="desc", limit=30, offset=...)` (pass `order="asc"` to inspect lowest Star Count repos first, or narrow by `language` / `query` when tackling a domain batch).
   - Never pull thousands of repos into context at once.
3. **Inspect sparse repositories selectively:**
   - Only call `get_repo_readme(id_or_repo=..., max_bytes=4000)` when a repository's `description` + `topics` + name are too sparse to tell what it does.
4. **Apply curated batches with manual-edit protection:**
   - Call `bulk_update_repos` in batches of 20–50 items setting `group`, `priority`, concise keyword-rich `note` (what it does + key use cases for future search), optional `homepage_override` (clear with `""`), optional `update_cmd` (only when well-known and unambiguous), or `exclude=true` + `exclude_reason` for irrelevant/archived noise.
   - Leave `overwrite` omitted (`false`) by default so manually curated Tracked Repos (custom edits, moved Groups, or existing notes) are never overwritten unless the user explicitly asks for re-classification.
   - Report `{ updated, skipped, errors }` counts clearly to the user after each batch or run.

## Workflow B: Instant Library Q&A

When the user asks *"do I have a repo for X?"*, *"which reverse proxies do I track?"*, or *"what changed recently in repo Y?"*:

1. **Check Groups & run targeted FTS5 queries (not a single literal query):**
   - Call `list_groups` once if category context helps.
   - Run 2–4 `search_repos` calls mixing synonyms, GitHub topic slugs, and related keywords (e.g., for reverse proxies: `"reverse-proxy"`, `"ingress"`, `"traefik caddy nginx proxy"`; filter by `group` or `language` when relevant).
2. **Verify details & release evidence before answering:**
   - Call `get_repo_evidence(id_or_repo=...)` for shortlisted repos to inspect exact cached Releases/Tags, timestamps, `Stale Release Indicator`, `update_cmd`, and `note` without triggering extra GitHub requests.
   - Only call `get_repo_readme` when implementation capabilities need verification beyond cached metadata.
3. **Ground every answer strictly in tool output:** cite exact `owner/name`, `html_url`, `group`, `priority`, `note`, and `Latest Update` label/timestamp observed from tool responses.
