# 06: Optional AUTH_TOKEN authentication and configurable CORS_ORIGINS

**Parent specification:** `.scratch/github-foss-tracker/spec.md`

**What to build:** Optional server-side authentication and extension-friendly CORS support controlled purely via environment variables. When `AUTH_TOKEN` is set, all `/api/*` routes (except auth status/login and health) require either a valid `HttpOnly` `SameSite` session cookie (obtained via `POST /api/auth/login` and cleared via `POST /api/auth/logout`) or an `Authorization: Bearer <token>` header; when `AUTH_TOKEN` is unset, auth is disabled for trusted LAN/Tailscale deployments. Configurable `CORS_ORIGINS` allows browser extension origins (`chrome-extension://*`, `moz-extension://*`, or explicit origins) to make authenticated cross-origin requests and preflight checks cleanly.

**Testing seam:** Seam 1 — Go HTTP API integration tests with `AUTH_TOKEN` set and unset, testing cookie login, Bearer header, unauthorized rejection, and CORS preflight/response headers.

**Demo path:** Start server with `AUTH_TOKEN=secret`, verify `GET /api/feed` returns `401`, authenticate via `POST /api/auth/login` (cookie) and `Authorization: Bearer secret` (header) to access `GET /api/feed`, verify `OPTIONS` preflight with an extension origin returns expected CORS headers, then restart without `AUTH_TOKEN` and confirm direct access works.

**Blocked by:** 01: Core Go + SQLite server, batched Sync Run, and GET /api/feed

**Status:** done

- [ ] When `AUTH_TOKEN` is unset, `GET /api/auth/status` reports auth disabled and all API endpoints are accessible without credentials.
- [ ] When `AUTH_TOKEN` is set, unauthenticated requests to protected `/api/*` endpoints return `401 Unauthorized` (using constant-time token comparison).
- [ ] `POST /api/auth/login` validates the token and sets an `HttpOnly`, `SameSite` session cookie; `POST /api/auth/logout` clears it; `GET /api/auth/status` accurately reports authenticated state.
- [ ] `Authorization: Bearer <token>` authenticates API requests for the Extension and external CLI/Glance consumers without requiring cookies.
- [ ] `CORS_ORIGINS` cleanly handles preflight (`OPTIONS`) and actual cross-origin requests from configured origins including browser extension origins without exposing wildcard credentials.
- [ ] All behaviors above are verified through Seam 1 integration tests.
