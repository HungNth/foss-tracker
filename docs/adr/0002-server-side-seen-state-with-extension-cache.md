---
status: accepted
---

# Server-side Seen Marker with Extension local cache

We store each Tracked Repo's Seen Marker centrally in the server's SQLite database rather than in `chrome.storage.sync` or browser `localStorage`. The Manifest V3 New Tab Extension caches the latest feed snapshot and stores its `Access token (AUTH_TOKEN)` locally in `chrome.storage.local` (so secret tokens stay local to the device and cached tabs render in <50ms), applies optimistic UI updates when marking items seen while posting changes to the server, refreshes periodically via `chrome.alarms`, and uses `chrome.storage.sync` only for lightweight non-secret connection and UI preferences (`serverUrl`, refresh interval, theme, layout mode, page size).

## Considered Options

- **`chrome.storage.sync` for seen state + `localStorage` on Web**: Zero server writes, but hits Chrome's 100 KB sync quota at large repo counts and cannot sync seen state between desktop extensions and mobile/web browsers.
- **SQLite source of truth + `chrome.storage.local` cache (chosen)**: Unlimited capacity, true cross-device sync across Web, mobile, and desktop Extensions, and zero-wait New Tab opens.

## Consequences

- Marking a Tracked Repo seen while offline in the Extension requires reconciling on the next connection or surfacing a sync failure if the write cannot reach the server.
- First-time bootstrap only marks updates from the last 7 days as Unread so importing hundreds of starred repos does not flood the user with unread badges.
