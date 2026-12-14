# FOSS Tracker

A personal tracker that monitors updates across selected and starred GitHub repositories, organizing them by purpose and urgency so important updates stand out immediately.

## Language

### Tracking & Organization

**Tracked Repo**:
A GitHub repository actively monitored for updates, together with synced repository metadata (such as Star Count, homepage URL, description, language, and GitHub topics) and personal curation (Group, Priority, Track Mode, notes, optional custom homepage override, and optional local update command).
_Avoid_: Project, package, item, entry

**Tracked Gist**:
A GitHub gist actively monitored for updates, sharing a Tracked Repo's curation (Group, Priority, notes, optional custom homepage override, Seen Marker) but tracked only by its revisions, since gists have no Releases or Tags.
_Avoid_: Snippet, paste, Tracked Repo (when the gist distinction matters)

**Repo Origin**:
The provenance of a Tracked Repo: imported from GitHub Stars (`starred`), added or customized manually (`custom`), or both (`custom+starred`).
_Avoid_: Source type, kind

**Star Count**:
The number of GitHub users who have starred a Tracked Repo, synced as repository metadata during each Sync Run; Tracked Gists do not have a Star Count.
_Avoid_: Stars (when ambiguous with GitHub Stars), stargazers, popularity

**Star Growth**:
The change in a Tracked Repo's Star Count over a trailing window (`24h`, `7d`, or `30d`), used to evaluate repository momentum; Tracked Gists do not have Star Growth.
_Avoid_: Star velocity, trending score, star trend

**Star Snapshot**:
A point-in-time observation of a Tracked Repo's Star Count recorded during a Sync Run or manual refresh to build local historical growth data.
_Avoid_: Star sample, star log, history row

**Excluded Repo**:
A starred GitHub repository or gist explicitly muted so automatic star synchronization skips it without unstarring it on GitHub.
_Avoid_: Ignored repo, blacklisted repo, hidden repo

**Group**:
A user-defined, ordered category used to organize Tracked Repos by purpose or workflow.
_Avoid_: Folder, tag, collection, bucket

**Priority**:
An urgency tier (`P1` High, `P2` Medium, `P3` Low) assigned to a Tracked Repo to govern display prominence and attention order.
_Avoid_: Severity, rank, importance

**Track Mode**:
The rule deciding which signal counts as a Tracked Repo's Latest Update: `auto` (Release, falling back to Tag, then Commit), `release`, `tag`, or `commit`.
_Avoid_: Watch mode, sync mode, strategy

### Updates & Attention

**Update**:
A recorded version or change snapshot for a Tracked Repo or Tracked Gist—specifically a Release, a Git Tag, or a Commit (a gist revision counts as a Commit)—with its label, timestamp, and optional release summary or notes.
_Avoid_: Event, notification, entry

**Latest Update**:
The single most recent Update matching a Tracked Repo's Track Mode and pre-release setting, used to determine whether the repository has new changes.
_Avoid_: Current version, head

**Update History**:
The bounded recent window of recorded Updates retained for a Tracked Repo to provide immediate context inside FOSS Tracker, while complete historical archives remain on GitHub.
_Avoid_: Changelog archive, full log

**Default Branch Activity**:
The most recent commit on a Tracked Repo's default or configured branch, tracked alongside Latest Update to show ongoing development when releases are infrequent.
_Avoid_: Latest commit (when ambiguous with a commit-mode Latest Update)

**Stale Release Indicator**:
A secondary signal indicating that Default Branch Activity is at least 14 days newer than a Tracked Repo's release- or tag-based Latest Update.
_Avoid_: Outdated warning, commit alert

**Seen Marker**:
The Latest Update label most recently acknowledged by the user for a Tracked Repo.
_Avoid_: Read state, bookmark, checkpoint

**Unread**:
The state of a Tracked Repo whose current Latest Update differs from its Seen Marker, indicating that the latest change has not yet been reviewed.
_Avoid_: New (as a domain state), dirty, pending

**Sync Run**:
A scheduled or manually triggered pass that reconciles GitHub Stars and fetches fresh repository metadata and Updates from GitHub.
_Avoid_: Crawl, scrape, poll, build

**Sync Error**:
A fetch failure recorded on a Tracked Repo or Tracked Gist during a Sync Run—classified as `not_found` when GitHub reports the upstream repository or gist was deleted or made inaccessible (404), preserving its stored metadata and Update History alongside its last accessible and first-detected failure timestamps.
_Avoid_: Broken repo, dead link, fetch crash

**App Release**:
A published `v*` release or Git tag of FOSS Tracker itself (`HungNth/foss-tracker`), compared against the running server's embedded build version to notify the user when an upgrade is available.
_Avoid_: Update, repo update, version alert

### Notifications

**Notification Channel**:
A configured external delivery destination for a specific provider (such as a Telegram bot targeting a private chat, group, forum topic, or channel), of which multiple instances can coexist independently.
_Avoid_: Service, bot, integration, target

**Notification Rule**:
The routing criteria attached to a Notification Channel—matching by Group, Priority, explicit Tracked Repos, or all Tracked Repos—that determine which repository Updates trigger alerts on that channel, subject to per-repo muting.
_Avoid_: Filter, subscription, alert policy

**Notification Delivery**:
A recorded attempt to dispatch one or more Update alerts to a Notification Channel, capturing delivery status, timestamp, and any failure details for deduplication and health visibility.
_Avoid_: Notification log, message job, push event
