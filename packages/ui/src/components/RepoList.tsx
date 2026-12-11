import { memo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileCode2,
  FlaskConical,
  GitCommitHorizontal,
  RefreshCw,
  Tag,
  TagIcon,
} from "lucide-react";
import type { Group, TrackedRepo, ViewMode } from "../types";
import {
  copyTextToClipboard,
  formatCompactStars,
  formatLocalDateTime,
  formatRelativeTime,
  formatShortLocalDateTime,
  formatShortRelativeAge,
  formatStarsTooltip,
  formatSyncErrorTooltip,
  isGist,
  isNotFoundError,
  repoDisplayName,
  safeHttpsUrl,
} from "../utils";

interface RepoListProps {
  repos: TrackedRepo[];
  groupsById: Record<string, Group>;
  viewMode: ViewMode;
  selectedRepoId?: number | null;
  pageOffset?: number;
  loading: boolean;
  stale: boolean;
  hasAnyReposInFeed: boolean;
  now?: Date;
  onSelectRepo: (repo: TrackedRepo) => void;
  onMarkSeen: (repoId: number) => void;
  onRefreshRepo: (repoId: number) => void;
  onOpenAddRepo: () => void;
  onOpenSettings: () => void;
  onResetFilters: () => void;
  onHoverListChange?: (hovering: boolean) => void;
}

function KindBadge({ repo }: { repo: TrackedRepo }) {
  const kind = repo.latest?.kind;
  if (!kind) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-soft px-2 py-0.5 text-[12px] text-muted">
        <span>Pending</span>
      </span>
    );
  }
  if (repo.kind === "gist") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-commit/15 px-2 py-0.5 text-[12px] font-medium text-commit">
        <GitCommitHorizontal size={12} strokeWidth={1.5} />
        <span>Revision</span>
      </span>
    );
  }
  if (kind === "release") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-up/15 px-2 py-0.5 text-[12px] font-medium text-up">
        <TagIcon size={12} strokeWidth={1.5} />
        <span>Release</span>
      </span>
    );
  }
  if (kind === "tag") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-tag/15 px-2 py-0.5 text-[12px] font-medium text-tag">
        <Tag size={12} strokeWidth={1.5} />
        <span>Tag</span>
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-commit/15 px-2 py-0.5 text-[12px] font-medium text-commit">
      <GitCommitHorizontal size={12} strokeWidth={1.5} />
      <span>Commit</span>
    </span>
  );
}

function CopyCmdButton({ cmd }: { cmd: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await copyTextToClipboard(cmd);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`Copy command: ${cmd}`}
      className="inline-flex items-center gap-1 rounded-md border border-line bg-page px-2 py-1 text-[12px] text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.97]"
    >
      {copied ? <Check size={13} className="text-up" /> : <Copy size={13} strokeWidth={1.3} />}
      <span>{copied ? "Copied" : "Copy cmd"}</span>
    </button>
  );
}

function GistBadge({ repo }: { repo: TrackedRepo }) {
  if (repo.kind !== "gist") return null;
  return (
    <span
      title={repo.full_name}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-soft px-1.5 py-0.5 text-[11px] font-medium text-ink-2"
    >
      <FileCode2 size={11} strokeWidth={1.4} />
      <span>Gist</span>
    </span>
  );
}

function RepoExternalLink({ repo }: { repo: TrackedRepo }) {
  const repoUrl = safeHttpsUrl(repo.html_url);
  if (!repoUrl) return null;
  const label = `Open ${repo.full_name} on GitHub`;
  return (
    <a
      href={repoUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      aria-label={label}
      title={label}
      className="inline-flex shrink-0 items-center rounded p-0.5 text-muted transition-colors duration-150 ease-out hover:text-accent focus-visible:text-accent"
    >
      <ExternalLink size={14} strokeWidth={1.4} />
    </a>
  );
}

export const RepoList = memo(function RepoList({
  repos,
  groupsById,
  viewMode,
  selectedRepoId = null,
  pageOffset = 0,
  loading,
  stale,
  hasAnyReposInFeed,
  now,
  onSelectRepo,
  onMarkSeen,
  onRefreshRepo,
  onOpenAddRepo,
  onOpenSettings,
  onResetFilters,
  onHoverListChange,
}: RepoListProps) {
  if (loading) {
    return (
      <div aria-busy="true" aria-label="Loading repositories" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="h-44 rounded-2xl border border-line bg-card p-5 card-surface">
            <div className="h-4 w-1/2 rounded bg-soft" />
            <div className="mt-3 h-3 w-3/4 rounded bg-soft" />
            <div className="mt-6 h-3 w-full rounded bg-soft" />
          </div>
        ))}
      </div>
    );
  }

  if (!hasAnyReposInFeed) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-strong bg-card px-6 py-12 text-center card-surface">
        <p className="text-[15px] font-medium text-ink">No repositories tracked yet</p>
        <p className="max-w-md text-[13px] text-muted">
          Add a repository manually, import a config.yaml file, or enable GitHub Stars synchronization.
        </p>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onOpenAddRepo}
            className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]"
          >
            Add repo
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-lg border border-line bg-page px-3 py-1.5 text-[13px] font-medium text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98]"
          >
            Open Settings
          </button>
        </div>
      </div>
    );
  }

  if (repos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-strong bg-card px-6 py-10 text-center card-surface">
        <p className="text-[14px] font-medium text-ink">No repositories match active filters</p>
        <button
          type="button"
          onClick={onResetFilters}
          className="rounded-lg border border-line bg-page px-3 py-1.5 text-[12px] font-medium text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98]"
        >
          Reset filters (Esc)
        </button>
      </div>
    );
  }

  const containerStateClass = stale ? "opacity-40 pointer-events-none" : "";

  if (viewMode === "compact") {
    const maxIndex = pageOffset + repos.length;
    const indexWidthClass =
      maxIndex >= 1000 ? "min-w-[4ch]" : maxIndex >= 100 ? "min-w-[3ch]" : "min-w-[2ch]";

    return (
      <div
        onMouseEnter={() => onHoverListChange?.(true)}
        onMouseLeave={() => onHoverListChange?.(false)}
        className={`[overflow-anchor:none] overflow-hidden rounded-2xl border border-line bg-card card-surface ${containerStateClass}`}
      >
        <div className="divide-y divide-line">
          {repos.map((repo, idx) => {
            const grp = groupsById[repo.group];
            const updateUrl = safeHttpsUrl(repo.latest?.url) ?? safeHttpsUrl(repo.html_url);
            const relTime = formatRelativeTime(repo.latest?.published_at, now);
            const exactTime = formatLocalDateTime(repo.latest?.published_at);
            const isSelected = selectedRepoId === repo.id;

            return (
              <div
                key={repo.id}
                data-testid={`repo-row-${repo.id}`}
                data-selected={isSelected ? "true" : undefined}
                className={`flex flex-col gap-1.5 px-3 py-2.5 transition-all duration-150 ease-out sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:px-4 ${
                  isSelected ? "bg-accent/[.06] ring-1 ring-inset ring-accent/20" : "hover:bg-soft/60"
                }`}
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 sm:flex-nowrap">
                  <div className="flex min-w-0 basis-full items-center gap-2 sm:basis-auto">
                    <span
                      aria-hidden="true"
                      data-testid={`repo-row-index-${repo.id}`}
                      className={`tnum shrink-0 select-none text-right text-[12px] text-muted ${indexWidthClass}`}
                    >
                      {pageOffset + idx + 1}
                    </span>
                    <span
                      aria-label={repo.unread ? "Unread" : "Seen"}
                      className={`h-2 w-2 shrink-0 rounded-full ${repo.unread ? "bg-accent" : "bg-line-strong"}`}
                    />
                    <span className="tnum shrink-0 rounded border border-line px-1.5 py-0.5 text-[11px] font-medium text-ink-2">
                      P{repo.priority}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectRepo(repo)}
                      className="min-w-0 truncate text-left text-[13px] font-medium text-ink hover:text-accent"
                    >
                      {repoDisplayName(repo)}
                    </button>
                    <GistBadge repo={repo} />
                    <RepoExternalLink repo={repo} />
                  </div>
                  {grp && (
                    <span className="hidden shrink-0 items-center gap-1 text-[12px] text-muted sm:inline-flex">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: grp.color || "var(--token-muted)" }} />
                      <span>{grp.name}</span>
                    </span>
                  )}
                  {!isGist(repo) && (
                    <span
                      title={formatStarsTooltip(repo.stars)}
                      data-testid={`repo-stars-${repo.id}`}
                      className="tnum inline-flex shrink-0 items-center text-[12px] text-muted"
                    >
                      ★ {formatCompactStars(repo.stars)}
                    </span>
                  )}
                  <KindBadge repo={repo} />
                  {repo.latest && updateUrl && (
                    <a
                      href={updateUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tnum max-w-[160px] truncate text-[12px] font-medium text-ink-2 hover:text-accent hover:underline sm:max-w-none"
                    >
                      {repo.latest.label}
                    </a>
                  )}
                  {repo.latest?.is_prerelease && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-warn/15 px-1.5 py-0.5 text-[11px] text-warn">
                      <FlaskConical size={11} />
                      <span>Pre</span>
                    </span>
                  )}
                  {repo.stale_release && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-warn/15 px-1.5 py-0.5 text-[11px] text-warn">
                      <Clock size={11} />
                      <span>Stale ≥14d</span>
                    </span>
                  )}
                  {repo.archived && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-soft px-1.5 py-0.5 text-[11px] text-muted">
                      <Archive size={11} />
                      <span>Archived</span>
                    </span>
                  )}
                  {repo.status === "error" && (() => {
                    const notFound = isNotFoundError(repo);
                    const age = formatShortRelativeAge(repo.error_since, now);
                    const label = notFound ? (age ? `Not found · ${age}` : "Not found") : (age ? `Error · ${age}` : "Error");
                    return (
                      <span
                        title={formatSyncErrorTooltip(repo)}
                        data-testid={`repo-error-badge-${repo.id}`}
                        className="tnum inline-flex shrink-0 items-center gap-0.5 rounded bg-down/15 px-1.5 py-0.5 text-[11px] font-medium text-down"
                      >
                        <AlertTriangle size={11} />
                        <span>{label}</span>
                      </span>
                    );
                  })()}
                  <span className="hidden max-w-[260px] truncate text-[12px] text-muted xl:inline">
                    {repo.latest?.summary || repo.latest?.title || repo.description || ""}
                  </span>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                  <span title={exactTime} className="tnum text-[12px] text-muted">
                    {relTime}
                  </span>
                  {repo.status === "error" && (
                    <button
                      type="button"
                      onClick={() => onRefreshRepo(repo.id)}
                      title="Retry fetch"
                      className="inline-flex items-center gap-1 rounded-md border border-down/30 px-2 py-1 text-[12px] text-down transition-all duration-150 ease-out hover:bg-down/10 active:scale-[0.97]"
                    >
                      <RefreshCw size={12} />
                      <span>Retry</span>
                    </button>
                  )}
                  {repo.update_cmd && <CopyCmdButton cmd={repo.update_cmd} />}
                  {repo.unread && (
                    <button
                      type="button"
                      onClick={() => onMarkSeen(repo.id)}
                      title="Mark as seen"
                      className="inline-flex items-center gap-1 rounded-md border border-line bg-page px-2 py-1 text-[12px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.97]"
                    >
                      <Check size={13} />
                      <span>Seen</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      onMouseEnter={() => onHoverListChange?.(true)}
      onMouseLeave={() => onHoverListChange?.(false)}
      className={`[overflow-anchor:none] grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 min-[112.5rem]:grid-cols-4 ${containerStateClass}`}
    >
      {repos.map((repo) => {
        const grp = groupsById[repo.group];
        const updateUrl = safeHttpsUrl(repo.latest?.url) ?? safeHttpsUrl(repo.html_url);
        const relTime = formatRelativeTime(repo.latest?.published_at, now);
        const exactTime = formatLocalDateTime(repo.latest?.published_at);
        const isHighAttention = repo.priority === 1 && repo.unread;
        const isSelected = selectedRepoId === repo.id;

        return (
          <article
            key={repo.id}
            data-testid={`repo-card-${repo.id}`}
            data-selected={isSelected ? "true" : undefined}
            className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 card-surface transition-all duration-150 ease-out ${
              isSelected
                ? "border-accent/45 bg-accent/[.06] ring-1 ring-inset ring-accent/20"
                : isHighAttention
                  ? "border-accent/35 bg-card ring-1 ring-inset ring-accent/20 hover:border-accent/55"
                  : "border-line bg-card hover:border-line-strong hover:bg-soft/[.25]"
            }`}
          >
            <div className="flex flex-col gap-2.5">
              {/* Top row: repo name + priority + unread dot */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-label={repo.unread ? "Unread" : "Seen"}
                      className={`h-2 w-2 shrink-0 rounded-full ${repo.unread ? "bg-accent" : "bg-line-strong"}`}
                    />
                    <button
                      type="button"
                      onClick={() => onSelectRepo(repo)}
                      className="min-w-0 truncate text-left text-[15px] font-semibold text-ink hover:text-accent"
                    >
                      {repoDisplayName(repo)}
                    </button>
                    <GistBadge repo={repo} />
                    <RepoExternalLink repo={repo} />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                    {grp && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: grp.color || "var(--token-muted)" }} />
                        <span>{grp.name}</span>
                      </span>
                    )}
                    {!isGist(repo) && (
                      <span
                        title={formatStarsTooltip(repo.stars)}
                        data-testid={`repo-stars-${repo.id}`}
                        className="tnum"
                      >
                        ★ {formatCompactStars(repo.stars)}
                      </span>
                    )}
                    {repo.language && <span>{repo.language}</span>}
                  </div>
                </div>

                <span
                  className={`tnum shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                    repo.priority === 1
                      ? "bg-accent/15 text-accent"
                      : "border border-line bg-soft text-ink-2"
                  }`}
                >
                  P{repo.priority}
                </span>
              </div>

              {/* Latest Update row */}
              <div className="flex flex-wrap items-center gap-1.5">
                <KindBadge repo={repo} />
                {repo.latest && updateUrl && (
                  <a
                    href={updateUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tnum truncate text-[13px] font-medium text-ink hover:text-accent hover:underline"
                  >
                    {repo.latest.label}
                  </a>
                )}
                {repo.latest?.is_prerelease && (
                  <span className="inline-flex items-center gap-1 rounded bg-warn/15 px-1.5 py-0.5 text-[11px] font-medium text-warn">
                    <FlaskConical size={11} />
                    <span>Pre-release</span>
                  </span>
                )}
                {repo.stale_release && (
                  <span
                    title="Default branch has commits ≥14 days newer than this release/tag"
                    className="inline-flex items-center gap-1 rounded bg-warn/15 px-1.5 py-0.5 text-[11px] font-medium text-warn"
                  >
                    <Clock size={11} />
                    <span>Stale ≥14d</span>
                  </span>
                )}
                {repo.archived && (
                  <span className="inline-flex items-center gap-1 rounded bg-soft px-1.5 py-0.5 text-[11px] text-muted">
                    <Archive size={11} />
                    <span>Archived</span>
                  </span>
                )}
                {repo.status === "error" && (
                  <span
                    title={formatSyncErrorTooltip(repo)}
                    data-testid={`repo-error-badge-${repo.id}`}
                    className="inline-flex items-center gap-1 rounded bg-down/15 px-1.5 py-0.5 text-[11px] font-medium text-down"
                  >
                    <AlertTriangle size={11} />
                    <span>{isNotFoundError(repo) ? "Not found (404)" : "Error"}</span>
                  </span>
                )}
                <span title={exactTime} className="tnum ml-auto text-[12px] text-muted">
                  {relTime}
                </span>
              </div>

              {/* Summary / Title / Error line */}
              {repo.status === "error" ? (
                <div className="space-y-1">
                  {repo.error && <p className="line-clamp-2 text-[13px] text-down">{repo.error}</p>}
                  {(repo.error_since || repo.last_ok_at) && (
                    <div
                      data-testid={`repo-error-window-${repo.id}`}
                      className="tnum flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted"
                    >
                      {repo.error_since && (
                        <span title={formatLocalDateTime(repo.error_since)}>
                          {isNotFoundError(repo) ? "Missing since" : "Failing since"} {formatRelativeTime(repo.error_since, now)}
                        </span>
                      )}
                      {repo.error_since && repo.last_ok_at && <span aria-hidden="true">·</span>}
                      {repo.last_ok_at && (
                        <span title={formatLocalDateTime(repo.last_ok_at)}>
                          Last OK {formatShortLocalDateTime(repo.last_ok_at)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <p className="line-clamp-2 text-[13px] text-ink-2">
                  {repo.latest?.summary || repo.latest?.title || repo.description || "—"}
                </p>
              )}

              {/* Subtle default branch activity when strictly newer than release/tag */}
              {repo.default_branch_commit &&
                repo.latest &&
                repo.latest.kind !== "commit" &&
                Date.parse(repo.default_branch_commit.committed_at) > Date.parse(repo.latest.published_at) && (
                  <div className="flex items-center gap-1.5 truncate text-[12px] text-muted">
                    <GitCommitHorizontal size={12} className="shrink-0" />
                    <span className="tnum shrink-0">{repo.default_branch_commit.sha}</span>
                    <span className="truncate">{repo.default_branch_commit.message}</span>
                  </div>
                )}
            </div>

            {/* Footer actions */}
            <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
              <div className="flex items-center gap-1.5">
                {repo.update_cmd && <CopyCmdButton cmd={repo.update_cmd} />}
                {repo.status === "error" && (
                  <button
                    type="button"
                    onClick={() => onRefreshRepo(repo.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-down/30 px-2 py-1 text-[12px] text-down transition-all duration-150 ease-out hover:bg-down/10 active:scale-[0.97]"
                  >
                    <RefreshCw size={12} />
                    <span>Refresh</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {repo.unread && (
                  <button
                    type="button"
                    onClick={() => onMarkSeen(repo.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-page px-2.5 py-1 text-[12px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.97]"
                  >
                    <Check size={13} />
                    <span>Seen</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectRepo(repo)}
                  className="rounded-md px-2 py-1 text-[12px] text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.97]"
                >
                  Details
                </button>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
});
