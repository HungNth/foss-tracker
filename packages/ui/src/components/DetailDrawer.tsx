import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Ban, Bell, BellOff, Check, ChevronDown, Clock, Copy, ExternalLink, FileCode2, Globe, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { renderSafeMarkdown } from "../markdown";
import type { Group, NotificationChannel, Priority, RuntimeAdapter, StarGrowthResponse, TrackMode, TrackedRepo, Update } from "../types";
import {
  channelRuleMatchesRepo,
  copyTextToClipboard,
  formatExactStars,
  formatHomepageDisplay,
  formatLocalDateTime,
  formatRelativeTime,
  formatStarsTooltip,
  formatSyncErrorTooltip,
  isGist,
  isNotFoundError,
  normalizeHomepageInput,
  repoDisplayName,
  resolveEffectiveHomepage,
  safeHttpUrl,
  safeHttpsUrl,
} from "../utils";
import { ConfirmDeleteRepoModal } from "./ConfirmDeleteRepoModal";
import { StarGrowthCard } from "./StarGrowthCard";
import { useBackdropDismiss } from "./useBackdropDismiss";
import { useBodyScrollLock } from "./useBodyScrollLock";
import { useOverlayPresence } from "./useOverlayPresence";

const DETAIL_DRAWER_EXIT_MS = 200;

function buildGitHubHistoryUrl(repo: TrackedRepo): string | null {
  const base = safeHttpsUrl(repo.html_url)?.replace(/\/+$/, "");
  if (!base) return null;
  if (isGist(repo)) return `${base}/revisions`;
  const effectiveKind =
    repo.latest?.kind ?? (repo.track_mode === "tag" ? "tag" : repo.track_mode === "commit" ? "commit" : "release");
  if (effectiveKind === "tag") {
    return `${base}/tags`;
  }
  if (effectiveKind === "commit") {
    const branch = repo.branch_override?.trim();
    if (branch) {
      const encoded = branch.split("/").map(encodeURIComponent).join("/");
      return `${base}/commits/${encoded}`;
    }
    return `${base}/commits`;
  }
  return `${base}/releases`;
}

function resolveHomepageOverrideToSave(
  draft: string,
  syncedUrl: string | null
): { value: string; error?: string } {
  const normalized = normalizeHomepageInput(draft);
  if (normalized.error) {
    return normalized;
  }
  if (!normalized.value) {
    return { value: "" };
  }
  if (syncedUrl && safeHttpUrl(normalized.value) === syncedUrl) {
    return { value: "" };
  }
  return { value: normalized.value };
}

interface DetailDrawerProps {
  open: boolean;
  repo: TrackedRepo | null;
  groups: Group[];
  notificationChannels: NotificationChannel[];
  adapter: RuntimeAdapter;
  now?: Date;
  onClose: () => void;
  onRepoUpdated: (updated: TrackedRepo) => void;
  onRepoRemoved: (repoId: number, reason: "deleted" | "excluded") => void;
  onOpenNotifications: () => void;
  onChannelsChanged: () => Promise<void>;
}

export function DetailDrawer({
  open,
  repo,
  groups,
  notificationChannels,
  adapter,
  now,
  onClose,
  onRepoUpdated,
  onRepoRemoved,
  onOpenNotifications,
  onChannelsChanged,
}: DetailDrawerProps) {
  const lastRepoRef = useRef<TrackedRepo | null>(repo);
  if (repo) {
    lastRepoRef.current = repo;
  }
  const displayRepo = repo ?? lastRepoRef.current;

  const isActive = open && Boolean(displayRepo);
  const { mounted, phase } = useOverlayPresence(isActive, DETAIL_DRAWER_EXIT_MS);
  useBodyScrollLock(isActive);

  const [updates, setUpdates] = useState<Update[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(true);
  const [starGrowth, setStarGrowth] = useState<StarGrowthResponse | null>(null);
  const [loadingStarGrowth, setLoadingStarGrowth] = useState(false);
  const [starGrowthError, setStarGrowthError] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [groupId, setGroupId] = useState(displayRepo?.group ?? "");
  const [priority, setPriority] = useState<Priority>(displayRepo?.priority ?? 2);
  const [trackMode, setTrackMode] = useState<TrackMode>(displayRepo?.track_mode ?? "auto");
  const [includePre, setIncludePre] = useState(displayRepo?.include_prereleases ?? false);
  const [branchOverride, setBranchOverride] = useState(displayRepo?.branch_override ?? "");
  const [isEditingHomepage, setIsEditingHomepage] = useState(false);
  const [homepageDraft, setHomepageDraft] = useState("");
  const [copiedHomepage, setCopiedHomepage] = useState(false);
  const [updateCmd, setUpdateCmd] = useState(displayRepo?.update_cmd ?? "");
  const [note, setNote] = useState(displayRepo?.note ?? "");
  const [notificationsMuted, setNotificationsMuted] = useState(displayRepo?.notifications_muted ?? false);
  const [pinnedChannelIds, setPinnedChannelIds] = useState<number[]>([]);
  const pinsDirtyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [expandedUpdates, setExpandedUpdates] = useState<Record<string, boolean>>({});
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedHomepageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const homepageInputRef = useRef<HTMLInputElement | null>(null);
  const lastInitializedRepoRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;
  const activeRepoId = displayRepo?.id ?? 0;
  const activeRepoIdRef = useRef(activeRepoId);
  activeRepoIdRef.current = activeRepoId;

  const isCurrentMounted = (targetRepoId: number) =>
    mountedRef.current && openRef.current && activeRepoIdRef.current === targetRepoId;

  const clearSaved = useCallback(() => {
    if (savedTimerRef.current) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
    setSaved(false);
  }, []);

  const clearCopiedHomepage = useCallback(() => {
    if (copiedHomepageTimerRef.current) {
      clearTimeout(copiedHomepageTimerRef.current);
      copiedHomepageTimerRef.current = null;
    }
    setCopiedHomepage(false);
  }, []);

  const handleCancelDelete = useCallback(() => {
    setConfirmDeleteOpen(false);
    setDeleteError(null);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (savedTimerRef.current) {
        clearTimeout(savedTimerRef.current);
        savedTimerRef.current = null;
      }
      if (copiedHomepageTimerRef.current) {
        clearTimeout(copiedHomepageTimerRef.current);
        copiedHomepageTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    clearSaved();
    clearCopiedHomepage();
    setBusy(false);
    setIsEditingHomepage(false);
    setHomepageDraft("");
    setErrorMsg(null);
    setConfirmDeleteOpen(false);
    setDeleteError(null);
    setExpandedUpdates({});
    pinsDirtyRef.current = false;
  }, [clearSaved, clearCopiedHomepage, open, activeRepoId]);

  useEffect(() => {
    if (isEditingHomepage) {
      homepageInputRef.current?.focus();
    }
  }, [isEditingHomepage]);

  useEffect(() => {
    if (!open || !isEditingHomepage || confirmDeleteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!busy) {
          setIsEditingHomepage(false);
          setHomepageDraft("");
          setErrorMsg(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [open, isEditingHomepage, confirmDeleteOpen, busy]);

  useEffect(() => {
    if (!open || !displayRepo) {
      lastInitializedRepoRef.current = null;
      return;
    }
    if (lastInitializedRepoRef.current === displayRepo.id) return;
    lastInitializedRepoRef.current = displayRepo.id;
    setGroupId(displayRepo.group);
    setPriority(displayRepo.priority);
    setTrackMode(displayRepo.track_mode);
    setIncludePre(displayRepo.include_prereleases);
    setBranchOverride(displayRepo.branch_override ?? "");
    setUpdateCmd(displayRepo.update_cmd ?? "");
    setNote(displayRepo.note ?? "");
    setNotificationsMuted(displayRepo.notifications_muted ?? false);
  }, [open, displayRepo]);

  useEffect(() => {
    if (!open || !displayRepo || pinsDirtyRef.current) return;
    const repoId = displayRepo.id;
    setPinnedChannelIds(notificationChannels.filter((c) => c.rule_repo_ids.includes(repoId)).map((c) => c.id));
  }, [open, displayRepo, notificationChannels]);

  useEffect(() => {
    if (!open || !activeRepoId) return;
    let active = true;
    setLoadingUpdates(true);
    adapter
      .fetchUpdates(activeRepoId)
      .then((list) => {
        if (active) {
          setUpdates(list);
          setErrorMsg(null);
        }
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load updates");
      })
      .finally(() => {
        if (active) setLoadingUpdates(false);
      });
    return () => {
      active = false;
    };
  }, [adapter, open, activeRepoId]);

  const activeRepoIsGist = displayRepo ? isGist(displayRepo) : false;

  useEffect(() => {
    if (!open || !activeRepoId || activeRepoIsGist) {
      setStarGrowth(null);
      setLoadingStarGrowth(false);
      setStarGrowthError(false);
      return;
    }
    let active = true;
    setStarGrowth(null);
    setLoadingStarGrowth(true);
    setStarGrowthError(false);
    adapter
      .fetchStarGrowth(activeRepoId)
      .then((res) => {
        if (active) {
          setStarGrowth(res);
          setStarGrowthError(false);
        }
      })
      .catch(() => {
        if (active) {
          setStarGrowthError(true);
        }
      })
      .finally(() => {
        if (active) setLoadingStarGrowth(false);
      });
    return () => {
      active = false;
    };
  }, [adapter, open, activeRepoId, activeRepoIsGist]);

  const backdropHandlers = useBackdropDismiss(onClose);

  if (!mounted || !displayRepo) {
    return null;
  }

  const safeRepoUrl = safeHttpsUrl(displayRepo.html_url);
  const effectiveHomepage = resolveEffectiveHomepage(displayRepo);
  const syncedHomepage = safeHttpUrl(displayRepo.homepage_url);
  const safeOverride = safeHttpUrl(displayRepo.homepage_override);
  const hasHomepageOverride = (displayRepo.homepage_override ?? "").trim() !== "";
  const historyUrl = buildGitHubHistoryUrl(displayRepo);
  const gist = isGist(displayRepo);
  const isOpenVisual = phase === "open";
  const isClosing = phase === "closing";

  const openHomepageEdit = () => {
    clearCopiedHomepage();
    setErrorMsg(null);
    const initialDraft =
      (safeOverride ? displayRepo.homepage_override?.trim() || "" : "") ||
      (syncedHomepage ? displayRepo.homepage_url?.trim() || "" : "");
    setHomepageDraft(initialDraft);
    setIsEditingHomepage(true);
  };

  const cancelHomepageEdit = () => {
    setIsEditingHomepage(false);
    setHomepageDraft("");
    setErrorMsg(null);
  };

  const withRepoMutation = async (targetRepoId: number, work: () => Promise<void>, fallbackError: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await work();
    } catch (err) {
      if (isCurrentMounted(targetRepoId)) {
        setErrorMsg(err instanceof Error ? err.message : fallbackError);
      }
    } finally {
      if (isCurrentMounted(targetRepoId)) {
        setBusy(false);
      }
    }
  };

  const handleCopyHomepage = async () => {
    if (!effectiveHomepage) return;
    const targetRepoId = displayRepo.id;
    clearCopiedHomepage();
    const ok = await copyTextToClipboard(effectiveHomepage);
    if (!ok || !isCurrentMounted(targetRepoId)) return;
    setCopiedHomepage(true);
    copiedHomepageTimerRef.current = setTimeout(() => {
      copiedHomepageTimerRef.current = null;
      if (isCurrentMounted(targetRepoId)) {
        setCopiedHomepage(false);
      }
    }, 1500);
  };

  const handleSaveHomepageInline = async (overrideDraft?: string) => {
    if (busy) return;
    const targetRepoId = displayRepo.id;
    const resolvedHomepage = resolveHomepageOverrideToSave(overrideDraft ?? homepageDraft, syncedHomepage);
    if (resolvedHomepage.error) {
      setErrorMsg(resolvedHomepage.error);
      return;
    }
    await withRepoMutation(
      targetRepoId,
      async () => {
        const updated = await adapter.patchRepo(targetRepoId, {
          homepage_override: resolvedHomepage.value,
        });
        if (!isCurrentMounted(targetRepoId)) return;
        clearCopiedHomepage();
        setIsEditingHomepage(false);
        setHomepageDraft("");
        onRepoUpdated(updated);
      },
      "Save failed"
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetRepoId = displayRepo.id;
    const resolvedHomepage = resolveHomepageOverrideToSave(
      isEditingHomepage ? homepageDraft : (displayRepo.homepage_override ?? ""),
      syncedHomepage
    );
    if (resolvedHomepage.error) {
      setErrorMsg(resolvedHomepage.error);
      return;
    }
    clearSaved();
    await withRepoMutation(
      targetRepoId,
      async () => {
        const updated = await adapter.patchRepo(targetRepoId, {
          group: groupId,
          priority,
          track_mode: gist ? "commit" : trackMode,
          include_prereleases: gist ? false : includePre,
          branch_override: gist ? "" : branchOverride,
          homepage_override: resolvedHomepage.value,
          update_cmd: updateCmd,
          note,
          notifications_muted: notificationsMuted,
          ...(notificationChannels.length > 0 ? { notification_channel_ids: pinnedChannelIds } : {}),
        });
        if (!isCurrentMounted(targetRepoId)) return;
        pinsDirtyRef.current = false;
        clearCopiedHomepage();
        setIsEditingHomepage(false);
        setHomepageDraft("");
        onRepoUpdated(updated);
        if (notificationChannels.length > 0) {
          void onChannelsChanged();
        }
        setSaved(true);
        savedTimerRef.current = setTimeout(() => {
          savedTimerRef.current = null;
          if (isCurrentMounted(targetRepoId)) {
            setSaved(false);
          }
        }, 1500);
      },
      "Save failed"
    );
  };

  const handleSwitchToCommit = async () => {
    const targetRepoId = displayRepo.id;
    setBusy(true);
    setErrorMsg(null);
    clearSaved();
    try {
      await adapter.patchRepo(targetRepoId, { track_mode: "commit" });
      if (!isCurrentMounted(targetRepoId)) return;
      const refreshed = await adapter.refreshRepo(targetRepoId);
      if (!isCurrentMounted(targetRepoId)) return;
      setTrackMode(refreshed.track_mode);
      onRepoUpdated(refreshed);
    } catch (err) {
      if (isCurrentMounted(targetRepoId)) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to switch mode");
      }
    } finally {
      if (isCurrentMounted(targetRepoId)) {
        setBusy(false);
      }
    }
  };

  const handleRefresh = async () => {
    const targetRepoId = displayRepo.id;
    const targetIsGist = isGist(displayRepo);
    setBusy(true);
    setErrorMsg(null);
    try {
      const refreshed = await adapter.refreshRepo(targetRepoId);
      const nextUpdates = await adapter.fetchUpdates(targetRepoId);
      if (!isCurrentMounted(targetRepoId)) return;
      setUpdates(nextUpdates);
      onRepoUpdated(refreshed);
      if (!targetIsGist) {
        setLoadingStarGrowth(true);
        setStarGrowthError(false);
        try {
          const nextGrowth = await adapter.fetchStarGrowth(targetRepoId, { force: true });
          if (isCurrentMounted(targetRepoId)) {
            setStarGrowth(nextGrowth);
            setStarGrowthError(false);
          }
        } catch {
          if (isCurrentMounted(targetRepoId)) {
            setStarGrowthError(true);
          }
        } finally {
          if (isCurrentMounted(targetRepoId)) {
            setLoadingStarGrowth(false);
          }
        }
      }
    } catch (err) {
      if (isCurrentMounted(targetRepoId)) {
        setErrorMsg(err instanceof Error ? err.message : "Refresh failed");
      }
    } finally {
      if (isCurrentMounted(targetRepoId)) {
        setBusy(false);
      }
    }
  };

  const handleMarkSeenInDrawer = async () => {
    const targetRepoId = displayRepo.id;
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await adapter.markSeen(targetRepoId);
      if (!isCurrentMounted(targetRepoId)) return;
      onRepoUpdated(updated);
    } catch (err) {
      if (isCurrentMounted(targetRepoId)) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to mark seen");
      }
    } finally {
      if (isCurrentMounted(targetRepoId)) {
        setBusy(false);
      }
    }
  };

  const handleExclude = async () => {
    const targetRepoId = displayRepo.id;
    setBusy(true);
    try {
      await adapter.excludeRepo(targetRepoId, "Muted from detail drawer");
      if (!isCurrentMounted(targetRepoId)) return;
      onRepoRemoved(targetRepoId, "excluded");
      onClose();
    } catch (err) {
      if (isCurrentMounted(targetRepoId)) {
        setErrorMsg(err instanceof Error ? err.message : "Exclude failed");
      }
    } finally {
      if (isCurrentMounted(targetRepoId)) {
        setBusy(false);
      }
    }
  };

  const handleOpenDeleteConfirm = () => {
    setDeleteError(null);
    setConfirmDeleteOpen(true);
  };

  const handleConfirmDelete = async () => {
    const targetRepoId = displayRepo.id;
    setBusy(true);
    setDeleteError(null);
    try {
      await adapter.deleteRepo(targetRepoId);
      if (!isCurrentMounted(targetRepoId)) return;
      setConfirmDeleteOpen(false);
      onRepoRemoved(targetRepoId, "deleted");
      onClose();
    } catch (err) {
      if (isCurrentMounted(targetRepoId)) {
        setDeleteError(err instanceof Error ? err.message : "Delete failed");
      }
    } finally {
      if (isCurrentMounted(targetRepoId)) {
        setBusy(false);
      }
    }
  };

  return (
    <div
      {...backdropHandlers}
      data-state={phase}
      className={`fixed inset-0 z-50 flex justify-end overflow-hidden overscroll-none bg-black/45 transition-opacity ease-[cubic-bezier(.2,.8,.2,1)] ${
        isOpenVisual ? "opacity-100 duration-[260ms]" : "opacity-0 duration-200"
      } ${isClosing ? "pointer-events-none" : ""}`}
    >
      <div
        role="dialog"
        aria-label={`${displayRepo.full_name} details`}
        className={`pop-surface flex h-full w-full flex-col overflow-hidden border-l border-line bg-card will-change-transform transition-transform ease-[cubic-bezier(.2,.8,.2,1)] sm:w-[460px] ${
          isOpenVisual ? "translate-x-0 duration-[260ms]" : "translate-x-full duration-200"
        }`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 title={displayRepo.full_name} className="truncate text-[16px] font-semibold text-ink">
                {repoDisplayName(displayRepo)}
              </h2>
              {safeRepoUrl && (
                <a
                  href={safeRepoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open on GitHub"
                  className="text-muted hover:text-accent"
                >
                  <ExternalLink size={15} />
                </a>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
              {gist && (
                <span className="inline-flex items-center gap-1 rounded border border-line bg-soft px-1.5 py-0.5 text-[11px] font-medium text-ink-2">
                  <FileCode2 size={11} strokeWidth={1.4} />
                  <span>Gist</span>
                </span>
              )}
              <span className="rounded border border-line bg-soft px-1.5 py-0.5 text-[11px]">{displayRepo.origin}</span>
              {!gist && (
                <span
                  title={formatStarsTooltip(displayRepo.stars)}
                  data-testid="drawer-repo-stars"
                  className="tnum"
                >
                  ★ {formatExactStars(displayRepo.stars)}
                </span>
              )}
              {displayRepo.language && <span>{displayRepo.language}</span>}
              {effectiveHomepage && (
                <a
                  href={effectiveHomepage}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={effectiveHomepage}
                  data-testid="drawer-repo-homepage"
                  className="inline-flex max-w-[220px] items-center gap-1 truncate rounded border border-line bg-soft px-1.5 py-0.5 text-[11px] text-ink-2 transition-colors hover:border-line-strong hover:text-accent"
                >
                  <Globe size={11} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{formatHomepageDisplay(effectiveHomepage)}</span>
                </a>
              )}
              {displayRepo.status === "error" && (
                <span
                  title={formatSyncErrorTooltip(displayRepo)}
                  data-testid="drawer-header-error-badge"
                  className="inline-flex items-center gap-1 rounded bg-down/15 px-1.5 py-0.5 text-[11px] font-medium text-down"
                >
                  <AlertTriangle size={11} />
                  <span>{isNotFoundError(displayRepo) ? "Not found (404)" : "Sync error"}</span>
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close drawer"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.95]"
          >
            <X size={18} />
          </button>
        </div>

        <div data-testid="drawer-scroll-body" className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-4">
          {displayRepo.status === "error" && (
            <section
              data-testid="drawer-error-callout"
              aria-label="Sync error details"
              className="space-y-2 rounded-xl border border-down/30 bg-down/10 px-3.5 py-3 text-[12px]"
            >
              <div className="flex items-center gap-1.5 font-semibold text-down">
                <AlertTriangle size={14} strokeWidth={1.6} />
                <span>
                  {isNotFoundError(displayRepo)
                    ? gist
                      ? "Gist unavailable (404)"
                      : "Repository unavailable (404)"
                    : "Sync error"}
                </span>
              </div>
              <p className="text-ink-2">{displayRepo.error || "Fetch error"}</p>
              <dl className="tnum grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-down/20 pt-2 text-[11px]">
                <dt className="text-muted">Last accessible</dt>
                <dd className="text-ink">
                  {displayRepo.last_ok_at
                    ? `${formatLocalDateTime(displayRepo.last_ok_at)} (${formatRelativeTime(displayRepo.last_ok_at, now)})`
                    : "Never"}
                </dd>
                <dt className="text-muted">First detected</dt>
                <dd className="text-ink">
                  {displayRepo.error_since
                    ? `${formatLocalDateTime(displayRepo.error_since)} (${formatRelativeTime(displayRepo.error_since, now)})`
                    : "Unknown"}
                </dd>
                <dt className="text-muted">Last checked</dt>
                <dd className="text-ink">
                  {displayRepo.last_fetched_at
                    ? `${formatLocalDateTime(displayRepo.last_fetched_at)} (${formatRelativeTime(displayRepo.last_fetched_at, now)})`
                    : "—"}
                </dd>
              </dl>
              <p className="text-[11px] text-muted">
                {`Stored Update History, notes, and metadata remain preserved until you delete this ${gist ? "gist" : "repository"}.`}
              </p>
            </section>
          )}
          {errorMsg && (
            <div role="alert" className="rounded-lg border border-down/30 bg-down/10 px-3 py-2 text-[12px] text-down">
              {errorMsg}
            </div>
          )}

          {/* Quick action bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefresh()}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-page px-2.5 py-1.5 text-[12px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
            >
              <RefreshCw size={13} />
              <span>Refresh</span>
            </button>
            {displayRepo.unread && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleMarkSeenInDrawer()}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-page px-2.5 py-1.5 text-[12px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
              >
                <Check size={13} />
                <span>Mark seen</span>
              </button>
            )}
            {displayRepo.stale_release && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSwitchToCommit()}
                className="inline-flex items-center gap-1 rounded-lg border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-[12px] font-medium text-warn transition-all duration-150 ease-out hover:bg-warn/20 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
              >
                <Clock size={13} />
                <span>Switch to commit</span>
              </button>
            )}
            {displayRepo.origin !== "custom" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExclude()}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-page px-2.5 py-1.5 text-[12px] text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
              >
                <Ban size={13} />
                <span>Exclude</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleOpenDeleteConfirm}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-down/30 px-2.5 py-1.5 text-[12px] text-down transition-all duration-150 ease-out hover:bg-down/10 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
            >
              <Trash2 size={13} />
              <span>Delete</span>
            </button>
          </div>

          {!gist && (
            <StarGrowthCard
              growth={starGrowth}
              loading={loadingStarGrowth}
              error={starGrowthError}
              now={now}
            />
          )}

          {/* Inline configuration form */}
          <form onSubmit={handleSave} className="space-y-3 rounded-xl border border-line bg-page p-3.5">
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                <span>Group</span>
                <select
                  value={groupId}
                  onChange={(e) => {
                    clearSaved();
                    setGroupId(e.target.value);
                  }}
                  className="h-8 rounded-lg border border-line bg-card px-2 text-[13px] text-ink"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                <span>Priority</span>
                <select
                  value={priority}
                  onChange={(e) => {
                    clearSaved();
                    setPriority(Number(e.target.value) as Priority);
                  }}
                  className="h-8 rounded-lg border border-line bg-card px-2 text-[13px] text-ink"
                >
                  <option value={1}>P1 — High</option>
                  <option value={2}>P2 — Medium</option>
                  <option value={3}>P3 — Low</option>
                </select>
              </label>

              {!gist && (
              <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                <span>Track Mode</span>
                <select
                  value={trackMode}
                  onChange={(e) => {
                    clearSaved();
                    setTrackMode(e.target.value as TrackMode);
                  }}
                  className="h-8 rounded-lg border border-line bg-card px-2 text-[13px] text-ink"
                >
                  <option value="auto">auto (Release → Tag → Commit)</option>
                  <option value="release">release</option>
                  <option value="tag">tag</option>
                  <option value="commit">commit</option>
                </select>
              </label>
              )}

              {!gist && (
              <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                <span>Branch override</span>
                <input
                  type="text"
                  value={branchOverride}
                  onChange={(e) => {
                    clearSaved();
                    setBranchOverride(e.target.value);
                  }}
                  placeholder="default"
                  className="h-8 rounded-lg border border-line bg-card px-2 text-[13px] text-ink"
                />
              </label>
              )}
            </div>

            {!gist && (
            <label className="flex items-center gap-2 text-[12px] text-ink-2">
              <input
                type="checkbox"
                checked={includePre}
                onChange={(e) => {
                  clearSaved();
                  setIncludePre(e.target.checked);
                }}
              />
              <span>Include pre-releases</span>
            </label>
            )}

            <div className="flex flex-col gap-1 text-[12px] text-ink-2">
              <div className="flex items-center justify-between gap-2">
                {isEditingHomepage ? (
                  <label htmlFor="drawer-website-url">Website URL</label>
                ) : (
                  <span>Website URL</span>
                )}
                {isEditingHomepage ? (
                  syncedHomepage && hasHomepageOverride && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveHomepageInline("")}
                      className="text-[11px] font-medium text-accent hover:underline disabled:opacity-50"
                    >
                      Reset to GitHub
                    </button>
                  )
                ) : (
                  effectiveHomepage && (
                    <span
                      data-testid="drawer-website-source"
                      className="rounded border border-line bg-soft px-1.5 py-0.5 text-[10px] font-medium text-muted"
                    >
                      {hasHomepageOverride ? "Custom" : "GitHub"}
                    </span>
                  )
                )}
              </div>
              {isEditingHomepage ? (
                <div className="flex min-w-0 items-center gap-1.5">
                  <input
                    ref={homepageInputRef}
                    id="drawer-website-url"
                    type="text"
                    value={homepageDraft}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setHomepageDraft(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing && !busy) {
                        e.preventDefault();
                        void handleSaveHomepageInline();
                      }
                    }}
                    placeholder={syncedHomepage ? `${syncedHomepage} (from GitHub)` : "https://example.com"}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-card px-2 text-[13px] text-ink"
                  />
                  <button
                    type="button"
                    aria-label="Save website URL"
                    title="Save website URL"
                    disabled={busy}
                    onClick={() => void handleSaveHomepageInline()}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.95] disabled:opacity-50"
                  >
                    <Check size={14} strokeWidth={2} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Cancel editing website URL"
                    title="Cancel"
                    disabled={busy}
                    onClick={cancelHomepageEdit}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-page text-muted transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.95] disabled:opacity-50"
                  >
                    <X size={14} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div
                  data-testid="drawer-website-row"
                  className="flex min-w-0 items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5"
                >
                  {effectiveHomepage ? (
                    <>
                      <a
                        href={effectiveHomepage}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={effectiveHomepage}
                        data-testid="drawer-website-link"
                        className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[13px] text-accent hover:underline"
                      >
                        <Globe size={13} strokeWidth={1.5} aria-hidden="true" className="shrink-0 text-muted" />
                        <span className="truncate">{formatHomepageDisplay(effectiveHomepage)}</span>
                        <ExternalLink size={12} strokeWidth={1.5} aria-hidden="true" className="shrink-0 opacity-70" />
                      </a>
                      <button
                        type="button"
                        aria-label={copiedHomepage ? "Copied website URL" : "Copy website URL"}
                        title={copiedHomepage ? "Copied" : `Copy URL: ${effectiveHomepage}`}
                        onClick={() => void handleCopyHomepage()}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-page text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.95]"
                      >
                        {copiedHomepage ? (
                          <Check size={13} strokeWidth={2} aria-hidden="true" className="text-up" />
                        ) : (
                          <Copy size={13} strokeWidth={1.5} aria-hidden="true" />
                        )}
                      </button>
                    </>
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-[13px] text-muted">No website URL</span>
                  )}
                  <button
                    type="button"
                    aria-label="Edit website URL"
                    title="Edit website URL"
                    onClick={openHomepageEdit}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-page text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.95]"
                  >
                    <Pencil size={13} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            <label className="flex flex-col gap-1 text-[12px] text-ink-2">
              <span>Update command</span>
              <input
                type="text"
                value={updateCmd}
                onChange={(e) => {
                  clearSaved();
                  setUpdateCmd(e.target.value);
                }}
                placeholder="winget upgrade ... / mise up ..."
                className="h-8 rounded-lg border border-line bg-card px-2 font-mono text-[12px] text-ink"
              />
            </label>

            <label className="flex flex-col gap-1 text-[12px] text-ink-2">
              <span>Note</span>
              <textarea
                rows={2}
                value={note}
                onChange={(e) => {
                  clearSaved();
                  setNote(e.target.value);
                }}
                placeholder="Personal notes..."
                className="rounded-lg border border-line bg-card px-2 py-1.5 text-[13px] text-ink"
              />
            </label>

            {/* Notifications routing & mute */}
            <div className="space-y-2 border-t border-line pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-2">
                  <Bell size={13} />
                  <span>Notifications</span>
                </span>
                {notificationChannels.length === 0 ? (
                  <button
                    type="button"
                    onClick={onOpenNotifications}
                    className="text-[12px] font-medium text-accent hover:underline"
                  >
                    Configure notifications
                  </button>
                ) : (
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
                    <input
                      type="checkbox"
                      checked={notificationsMuted}
                      onChange={(e) => {
                        clearSaved();
                        setNotificationsMuted(e.target.checked);
                      }}
                    />
                    <span>Mute notifications</span>
                  </label>
                )}
              </div>

              {notificationChannels.length === 0 ? (
                <p className="text-[12px] text-muted">No notification channels configured yet.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-1.5" aria-label="Matched notification channels">
                    {notificationsMuted ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-line bg-soft px-2 py-0.5 text-[11px] text-muted">
                        <BellOff size={11} />
                        <span>Muted</span>
                      </span>
                    ) : (
                      (() => {
                        const matched = notificationChannels.filter((ch) => {
                          if (!ch.enabled) return false;
                          const nextPins = pinnedChannelIds.includes(ch.id) ? [displayRepo.id] : [];
                          return channelRuleMatchesRepo(
                            {
                              scope_mode: ch.scope_mode,
                              rule_groups: ch.rule_groups,
                              rule_priorities: ch.rule_priorities,
                              rule_repo_ids: nextPins,
                            },
                            {
                              id: displayRepo.id,
                              group: groupId,
                              priority,
                              archived: displayRepo.archived,
                              notifications_muted: notificationsMuted,
                            }
                          );
                        });
                        if (matched.length === 0) {
                          return <span className="text-[12px] text-muted">No channels match</span>;
                        }
                        return matched.map((ch) => (
                          <span
                            key={ch.id}
                            className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/[.08] px-2 py-0.5 text-[11px] font-medium text-ink"
                          >
                            {ch.name}
                          </span>
                        ));
                      })()
                    )}
                  </div>

                  <div className="space-y-1">
                    <span className="text-[11px] text-muted">Pin to channels</span>
                    <div className="flex flex-wrap gap-1.5">
                      {notificationChannels.map((ch) => {
                        const pinned = pinnedChannelIds.includes(ch.id);
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            aria-pressed={pinned}
                            disabled={notificationsMuted}
                            onClick={() => {
                              clearSaved();
                              pinsDirtyRef.current = true;
                              setPinnedChannelIds((prev) =>
                                prev.includes(ch.id) ? prev.filter((id) => id !== ch.id) : [...prev, ch.id]
                              );
                            }}
                            className={`rounded-md border px-2 py-0.5 text-[11px] transition-all duration-150 ease-out disabled:opacity-45 ${
                              pinned
                                ? "border-accent/50 bg-accent/15 font-medium text-ink"
                                : "border-line bg-card text-muted hover:border-line-strong hover:text-ink"
                            }`}
                          >
                            {pinned ? `✓ ${ch.name}` : `+ ${ch.name}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-all duration-150 ease-out active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 ${
                  saved ? "bg-up text-on-accent" : "bg-accent text-on-accent hover:opacity-90"
                }`}
              >
                {saved && <Check size={13} strokeWidth={2} />}
                <span>{saved ? "Saved" : "Save changes"}</span>
              </button>
            </div>
          </form>

          {gist && (
            <section aria-label="Gist files" className="space-y-2">
              <h3 className="text-[13px] font-semibold text-ink">Files</h3>
              {displayRepo.gist_files && displayRepo.gist_files.length > 0 ? (
                <ul className="divide-y divide-line rounded-xl border border-line bg-page">
                  {displayRepo.gist_files.map((f) => (
                    <li key={f.name} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]">
                      <span className="min-w-0 truncate font-mono text-[12px] text-ink">{f.name}</span>
                      {f.language && <span className="shrink-0 text-[12px] text-muted">{f.language}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[13px] text-muted">No files recorded yet.</p>
              )}
            </section>
          )}

          {/* Chronological Update History */}
          <section aria-label="Update history" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-ink">Update History</h3>
              {historyUrl && (
                <a
                  href={historyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-muted transition-colors duration-150 ease-out hover:text-accent"
                >
                  <span>View all on GitHub</span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
            {loadingUpdates ? (
              <p className="text-[13px] text-muted">Loading history…</p>
            ) : updates.length === 0 ? (
              <p className="text-[13px] text-muted">No recorded update history yet.</p>
            ) : (
              <div className="space-y-3">
                {updates.map((u, i) => {
                  const updateKey = `${u.kind}:${u.label}`;
                  const link = safeHttpsUrl(u.url);
                  const safeHtml = u.body ? renderSafeMarkdown(u.body) : "";
                  const hasNotes = Boolean(safeHtml || u.summary);
                  const isExpanded = i === 0 || Boolean(expandedUpdates[updateKey]);
                  return (
                    <div key={`${updateKey}-${i}`} className="rounded-xl border border-line bg-page p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-soft px-1.5 py-0.5 text-[11px] font-medium uppercase text-ink-2">
                            {u.kind}
                          </span>
                          {link ? (
                            <a
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="tnum text-[13px] font-semibold text-accent hover:underline"
                            >
                              {u.label}
                            </a>
                          ) : (
                            <span className="tnum text-[13px] font-semibold text-ink">{u.label}</span>
                          )}
                          {u.is_prerelease && (
                            <span className="rounded bg-warn/15 px-1.5 py-0.5 text-[11px] text-warn">Pre-release</span>
                          )}
                        </div>
                        <span title={formatLocalDateTime(u.published_at)} className="tnum text-[12px] text-muted">
                          {formatRelativeTime(u.published_at, now)}
                        </span>
                      </div>

                      {u.title && <p className="mt-1 text-[13px] font-medium text-ink">{u.title}</p>}
                      {i > 0 && hasNotes && (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedUpdates((prev) => ({
                              ...prev,
                              [updateKey]: !prev[updateKey],
                            }))
                          }
                          className="mt-2 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.98]"
                        >
                          <ChevronDown
                            size={13}
                            className={`transition-transform duration-150 ease-out ${isExpanded ? "rotate-180" : ""}`}
                          />
                          <span>{isExpanded ? "Hide notes" : "Show notes"}</span>
                        </button>
                      )}
                      {isExpanded &&
                        (safeHtml ? (
                          <div
                            className="prose-notes mt-2 space-y-1.5 text-[13px] text-ink-2 [&_a[href]]:text-accent [&_a[href]]:underline [&_code]:rounded [&_code]:bg-soft [&_code]:px-1 [&_ul]:list-disc [&_ul]:pl-5"
                            dangerouslySetInnerHTML={{ __html: safeHtml }}
                          />
                        ) : (
                          u.summary && <p className="mt-2 text-[13px] text-ink-2">{u.summary}</p>
                        ))}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      <ConfirmDeleteRepoModal
        open={confirmDeleteOpen && isActive}
        repoFullName={displayRepo.full_name}
        isStarred={displayRepo.origin === "starred" || displayRepo.origin === "custom+starred"}
        busy={busy}
        errorMsg={deleteError}
        onCancel={handleCancelDelete}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
