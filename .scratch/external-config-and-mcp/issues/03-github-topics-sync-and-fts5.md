# 03: GitHub Repository Topics Sync & Extended FTS5 Search

**Parent specification:** `.scratch/external-config-and-mcp/spec.md`

**What to build:** Synchronize read-only GitHub repository topics during Sync Runs, store them in SQLite, migrate existing and fresh databases idempotently so SQLite FTS5 and substring fallback search match repository topics alongside full name, description, and notes, and expose `topics` on Tracked Repo payloads returned by `GET /api/feed`.

**Blocked by:** None (can start immediately)

**Status:** done

**Testing seam:** Seam 1 — Go backend integration seam using real SQLite WAL/FTS5 databases (both fresh and pre-populated legacy schema) plus fake GitHub GraphQL responses.

**Demo path:** Run a Sync Run against a fake GitHub repository with `repositoryTopics` (e.g., `reverse-proxy`, `self-hosted`), verify `GET /api/feed` includes normalized `topics` on the Tracked Repo, verify `?q=reverse-proxy` finds it via FTS5 even when the phrase does not appear in name/description/note, and verify opening an existing DB without the `topics` column migrates and rebuilds FTS5 cleanly.

## Acceptance Criteria

- [ ] Pass 1 of GitHub GraphQL repository fetching retrieves up to 20 `repositoryTopics` per repository, normalizing them to trimmed, lowercase, deduplicated strings in stable order.
- [ ] SQLite migrations idempotently add a `topics` column on `tracked_repos`, upgrade `tracked_repos_fts` and its `INSERT`/`UPDATE`/`DELETE` triggers to index `full_name`, `description`, `topics`, and `note`, and trigger an FTS5 index rebuild when migrating a pre-existing database so existing Tracked Repos are immediately topic-searchable.
- [ ] Both FTS5 search and substring `LIKE` fallback search match against `topics` alongside `full_name`, `description`, and `note`.
- [ ] `TrackedRepo` JSON payloads in `GET /api/feed` expose read-only `topics` without introducing separate user-managed tag CRUD or conflicting with `GLOSSARY.md`.
- [ ] Integration tests on Seam 1 verify GraphQL topic ingestion, FTS5 and fallback topic search on `GET /api/feed`, trigger updates when notes/topics change, and idempotent migration + searchability of a pre-existing database.
