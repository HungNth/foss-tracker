import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FeedResponse, NotificationChannel, RuntimeAdapter, ThemeMode, TrackedRepo, ViewMode } from "../types";
import {
  DEFAULT_FILTER,
  applyRepoRestoreToFeed,
  applyRepoUpdateToFeed,
  excludeRepoFromFeed,
  filterAndSortRepos,
  removeRepoFromFeed,
  type ClientFilterState,
} from "../utils";
import { ExcludedReposView } from "./ExcludedReposView";
import { FeedToolbar } from "./FeedToolbar";
import { Header } from "./Header";
import { KpiStrip, type KpiFilterKey } from "./KpiStrip";
import { DetailDrawer } from "./DetailDrawer";
import { AddRepoModal, GroupManagerModal, LoginScreen, SettingsModal } from "./Modals";
import { NotificationsModal } from "./NotificationsModal";
import { RepoList } from "./RepoList";
import { Sidebar } from "./Sidebar";

export interface AppProps {
  adapter: RuntimeAdapter;
  now?: Date;
}

function resolveEffectiveTheme(mode: ThemeMode): "dark" | "light" {
  if (mode === "dark" || mode === "light") return mode;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

export function App({ adapter, now }: AppProps) {
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [queuedFeed, setQueuedFeed] = useState<FeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("cards");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [filter, setFilter] = useState<ClientFilterState>(DEFAULT_FILTER);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);

  const [selectedRepo, setSelectedRepo] = useState<TrackedRepo | null>(null);
  const [addRepoOpen, setAddRepoOpen] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [excludedRevision, setExcludedRevision] = useState(0);
  const [notificationChannels, setNotificationChannels] = useState<NotificationChannel[]>([]);
  const [unfilteredRepos, setUnfilteredRepos] = useState<TrackedRepo[]>([]);

  const hoverListRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const requestSeqRef = useRef(0);
  const initialSearchSkippedRef = useRef(false);
  const latestFilterRef = useRef(filter);
  latestFilterRef.current = filter;
  const pendingScrollYRef = useRef<number | null>(null);
  const closeRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeRafRef.current !== null) {
        cancelAnimationFrame(closeRafRef.current);
      }
    };
  }, []);

  const restoreScrollPosition = useCallback((targetY: number) => {
    if (typeof window === "undefined" || typeof window.scrollTo !== "function") return;
    const docEl = document.documentElement;
    const maxY = Math.max(0, (docEl?.scrollHeight ?? 0) - window.innerHeight);
    const clamped = Math.min(targetY, maxY);
    if (Math.abs(window.scrollY - clamped) > 1) {
      window.scrollTo({ top: clamped, behavior: "instant" as ScrollBehavior });
    }
  }, []);

  useLayoutEffect(() => {
    const targetY = pendingScrollYRef.current;
    if (targetY === null) return;
    restoreScrollPosition(targetY);
    const rafId = requestAnimationFrame(() => {
      restoreScrollPosition(targetY);
      pendingScrollYRef.current = null;
    });
    return () => cancelAnimationFrame(rafId);
  }, [feed, selectedRepo, restoreScrollPosition]);

  // Apply theme attribute to document root
  useEffect(() => {
    const effective = resolveEffectiveTheme(theme);
    document.documentElement.setAttribute("data-theme", effective);
  }, [theme]);

  // Load saved UI preferences if adapter provides them
  useEffect(() => {
    let active = true;
    adapter.loadPreferences?.().then((prefs) => {
      if (!active || !prefs) return;
      if (prefs.theme) setTheme(prefs.theme);
      if (prefs.viewMode) setViewMode(prefs.viewMode);
    });
    return () => {
      active = false;
    };
  }, [adapter]);

  const applyNotificationChannels = useCallback((list: NotificationChannel[]) => {
    setNotificationChannels(list);
    const enabled = list.filter((c) => c.enabled);
    const failing = enabled.filter((c) => c.last_status === "failed").length;
    setFeed((prev) =>
      prev
        ? {
            ...prev,
            notifications_summary: {
              total_channels: list.length,
              enabled_channels: enabled.length,
              failing_channels: failing,
            },
          }
        : prev
    );
  }, []);

  const refreshNotificationChannels = useCallback(async () => {
    try {
      const list = await adapter.fetchNotificationChannels();
      setNotificationChannels(list);
      applyNotificationChannels(list);
    } catch {
      // Non-blocking: feed notifications_summary remains authoritative if channel list is unavailable
    }
  }, [adapter, applyNotificationChannels]);

  const applyIncomingFeed = useCallback((next: FeedResponse) => {
    if (hoverListRef.current) {
      setQueuedFeed(next);
    } else {
      setFeed(next);
      setQueuedFeed(null);
    }
  }, []);

  const loadFeed = useCallback(
    async (includeArchivedStars = filter.showArchivedStars, searchQuery = filter.query) => {
      const seq = ++requestSeqRef.current;
      if (feed) {
        setStale(true);
      } else {
        setLoading(true);
      }
      try {
        const auth = await adapter.getAuthStatus();
        if (seq !== requestSeqRef.current) return;
        setAuthEnabled(auth.enabled);
        if (auth.enabled && !auth.authenticated) {
          setNeedsLogin(true);
          setLoading(false);
          setStale(false);
          return;
        }
        setNeedsLogin(false);
        const data = await adapter.fetchFeed(includeArchivedStars, searchQuery);
        if (seq !== requestSeqRef.current) return;
        setErrorBanner(null);
        applyIncomingFeed(data);
        if (!searchQuery.trim()) {
          setUnfilteredRepos(data.repos);
        }
        void adapter
          .fetchNotificationChannels()
          .then((channels) => setNotificationChannels(channels))
          .catch(() => undefined);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        const msg = err instanceof Error ? err.message : "Failed to fetch feed";
        if (msg.toLowerCase().includes("unauthorized")) {
          setNeedsLogin(true);
        } else {
          setErrorBanner(`Couldn't refresh: ${msg}`);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setStale(false);
        }
      }
    },
    [adapter, applyIncomingFeed, feed, filter.query, filter.showArchivedStars]
  );

  // Debounced backend FTS5 search for Web runtime when query changes
  useEffect(() => {
    if (adapter.kind !== "web") return;
    if (!initialSearchSkippedRef.current) {
      initialSearchSkippedRef.current = true;
      return;
    }
    const t = setTimeout(() => {
      void loadFeed(latestFilterRef.current.showArchivedStars, latestFilterRef.current.query);
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter.kind, filter.query]);

  // Initial load: read instant cache first (if Extension), then refresh from server
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (adapter.readCachedFeed) {
        try {
          const snap = await adapter.readCachedFeed();
          if (!cancelled && snap.feed) {
            setFeed(snap.feed);
            setLoading(false);
            if (snap.lastError) {
              setErrorBanner(snap.lastError);
            }
          }
        } catch {
          // Ignore cache error and fall back to network load
        }
      }
      if (!cancelled) {
        await loadFeed(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter]);

  const handleSync = useCallback(async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      await adapter.triggerSync();
      await loadFeed(filter.showArchivedStars);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setIsSyncing(false);
    }
  }, [adapter, filter.showArchivedStars, isSyncing, loadFeed]);

  const handleResetFilters = useCallback(() => {
    setFilter((prev) => ({ ...DEFAULT_FILTER, sort: prev.sort }));
  }, []);

  const handleRepoUpdatedInPlace = useCallback((updated: TrackedRepo) => {
    if (typeof window !== "undefined") {
      pendingScrollYRef.current = window.scrollY;
    }
    setFeed((prev) => (prev ? applyRepoUpdateToFeed(prev, updated, latestFilterRef.current.showArchivedStars) : prev));
    setUnfilteredRepos((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    setSelectedRepo((prev) => (prev && prev.id === updated.id ? updated : prev));
    setErrorBanner(null);
  }, []);

  const handleRepoRemovedInPlace = useCallback((repoId: number, reason: "deleted" | "excluded") => {
    if (typeof window !== "undefined") {
      pendingScrollYRef.current = window.scrollY;
    }
    setFeed((prev) =>
      prev
        ? reason === "excluded"
          ? excludeRepoFromFeed(prev, repoId, latestFilterRef.current.showArchivedStars)
          : removeRepoFromFeed(prev, repoId, latestFilterRef.current.showArchivedStars)
        : prev
    );
    if (reason === "excluded") {
      setExcludedRevision((v) => v + 1);
    }
    setUnfilteredRepos((prev) => prev.filter((r) => r.id !== repoId));
    setErrorBanner(null);
  }, []);

  const handleRepoRestoredInPlace = useCallback((restored: TrackedRepo) => {
    if (typeof window !== "undefined") {
      pendingScrollYRef.current = window.scrollY;
    }
    setFeed((prev) =>
      prev ? applyRepoRestoreToFeed(prev, restored, latestFilterRef.current.showArchivedStars) : prev
    );
    setUnfilteredRepos((prev) => {
      const idx = prev.findIndex((r) => r.id === restored.id);
      return idx === -1 ? [...prev, restored] : prev.map((r, i) => (i === idx ? restored : r));
    });
    setErrorBanner(null);
  }, []);

  const closeDrawer = useCallback(() => {
    const savedScrollY = typeof window !== "undefined" ? window.scrollY : 0;
    pendingScrollYRef.current = savedScrollY;
    setSelectedRepo(null);
    if (closeRafRef.current !== null) {
      cancelAnimationFrame(closeRafRef.current);
    }
    closeRafRef.current = requestAnimationFrame(() => {
      closeRafRef.current = null;
      const el = lastFocusRef.current;
      if (el && el.isConnected && typeof el.focus === "function") {
        const rect = el.getBoundingClientRect();
        const inOrNearViewport =
          typeof window === "undefined" || (rect.bottom >= -120 && rect.top <= window.innerHeight + 120);
        if (inOrNearViewport) {
          el.focus({ preventScroll: true });
        }
      }
      restoreScrollPosition(savedScrollY);
    });
  }, [restoreScrollPosition]);

  // Global keyboard shortcuts: / focus search, r sync, Esc reset/close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if (e.key === "Escape") {
        if (selectedRepo) {
          closeDrawer();
          return;
        }
        if (addRepoOpen) {
          setAddRepoOpen(false);
          return;
        }
        if (groupsOpen) {
          setGroupsOpen(false);
          return;
        }
        if (notificationsOpen) {
          setNotificationsOpen(false);
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (latestFilterRef.current.sidebarView === "excluded") {
          return;
        }
        handleResetFilters();
        return;
      }

      if (isInput) return;

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "r" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        void handleSync();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addRepoOpen, closeDrawer, groupsOpen, handleResetFilters, handleSync, notificationsOpen, selectedRepo, settingsOpen]);

  const groupsById = useMemo(() => {
    const map: Record<string, NonNullable<FeedResponse["groups"]>[number]> = {};
    for (const g of feed?.groups ?? []) {
      map[g.id] = g;
    }
    return map;
  }, [feed]);

  const filteredRepos = useMemo(
    () => filterAndSortRepos(feed, filter, now),
    [feed, filter, now]
  );

  const filteredUnreadIds = useMemo(
    () => filteredRepos.filter((r) => r.unread).map((r) => r.id),
    [filteredRepos]
  );

  const handleKpiSelect = (key: KpiFilterKey) => {
    setFilter((prev) => ({
      ...prev,
      sidebarView: prev.sidebarView === key ? "all" : key,
    }));
  };

  const handleSelectRepo = useCallback((repo: TrackedRepo) => {
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    setSelectedRepo(repo);
  }, []);

  const handleOpenAddRepo = useCallback(() => setAddRepoOpen(true), []);
  const handleOpenSettings = useCallback(() => setSettingsOpen(true), []);
  const handleHoverListChange = useCallback((h: boolean) => {
    hoverListRef.current = h;
  }, []);

  const handleMarkSeen = useCallback(
    async (repoId: number) => {
      try {
        const updated = await adapter.markSeen(repoId);
        handleRepoUpdatedInPlace(updated);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "Failed to mark seen");
      }
    },
    [adapter, handleRepoUpdatedInPlace]
  );

  const handleMarkFilteredSeen = async () => {
    if (filteredUnreadIds.length === 0) return;
    try {
      await adapter.bulkMarkSeen({ repo_ids: filteredUnreadIds });
      const fresh = await adapter.fetchFeed(filter.showArchivedStars, filter.query);
      setFeed(fresh);
      setQueuedFeed(null);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to mark seen");
    }
  };

  const handleRefreshRepo = useCallback(
    async (repoId: number) => {
      try {
        const updated = await adapter.refreshRepo(repoId);
        handleRepoUpdatedInPlace(updated);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "Failed to refresh repo");
      }
    },
    [adapter, handleRepoUpdatedInPlace]
  );

  const handleMarkSeenAction = useCallback(
    (id: number) => {
      void handleMarkSeen(id);
    },
    [handleMarkSeen]
  );

  const handleRefreshRepoAction = useCallback(
    (id: number) => {
      void handleRefreshRepo(id);
    },
    [handleRefreshRepo]
  );

  const handleViewModeChange = (mode: ViewMode) => {
    setViewMode(mode);
    void adapter.savePreferences?.({ viewMode: mode, theme });
  };

  const handleThemeChange = (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    void adapter.savePreferences?.({ viewMode, theme: nextTheme });
  };

  const handleLogout = async () => {
    await adapter.logout();
    setNeedsLogin(true);
    setFeed(null);
  };

  if (needsLogin) {
    return <LoginScreen adapter={adapter} onSuccess={() => loadFeed(filter.showArchivedStars, filter.query)} />;
  }

  const defaultStats = feed?.stats ?? {
    total_repos: 0,
    visible_repos: 0,
    archived_hidden: 0,
    excluded_count: 0,
    gist_count: 0,
    unread_total: 0,
    p1_total: 0,
    p1_unread: 0,
    stale_releases: 0,
    by_kind: {},
    errors: 0,
  };

  return (
    <div className="min-h-screen bg-page text-ink">
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 py-4 min-[112.5rem]:max-w-[1640px]">
        <Header
          generatedAt={feed?.generated_at}
          syncStatus={feed?.sync_status}
          isSyncing={isSyncing}
          viewMode={viewMode}
          theme={theme}
          now={now}
          authEnabled={authEnabled}
          isExtension={adapter.kind === "extension"}
          notificationsSummary={feed?.notifications_summary}
          onSync={() => void handleSync()}
          onViewModeChange={handleViewModeChange}
          onThemeChange={handleThemeChange}
          onOpenNotifications={() => setNotificationsOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onLogout={authEnabled ? () => void handleLogout() : undefined}
          onOpenNewTab={adapter.openBrowserNewTab}
          onOpenBookmarks={adapter.openBrowserBookmarks}
        />

        {errorBanner && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-down/30 bg-down/10 px-4 py-2.5 text-[13px] text-ink"
          >
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => void loadFeed(filter.showArchivedStars)}
              className="rounded-md border border-down/40 px-2.5 py-1 text-[12px] font-medium text-down transition-all duration-150 ease-out hover:bg-down/15 active:scale-[0.98]"
            >
              Retry
            </button>
          </div>
        )}

        {queuedFeed && (
          <div className="flex items-center justify-between rounded-xl border border-accent/30 bg-accent/10 px-4 py-2 text-[13px]">
            <span>New feed snapshot available</span>
            <button
              type="button"
              onClick={() => {
                setFeed(queuedFeed);
                setQueuedFeed(null);
              }}
              className="rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]"
            >
              Apply update
            </button>
          </div>
        )}

        <KpiStrip stats={defaultStats} activeView={filter.sidebarView} onSelect={handleKpiSelect} />

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <Sidebar
            groups={feed?.groups ?? []}
            stats={defaultStats}
            activeView={filter.sidebarView}
            onSelectView={(v) => setFilter((prev) => ({ ...prev, sidebarView: v }))}
            onManageGroups={() => setGroupsOpen(true)}
          />

          <main className="flex min-w-0 flex-1 flex-col gap-3">
            {filter.sidebarView === "excluded" ? (
              <ExcludedReposView
                adapter={adapter}
                now={now}
                refreshRevision={excludedRevision}
                overlayOpen={selectedRepo !== null || addRepoOpen || groupsOpen || notificationsOpen || settingsOpen}
                onRepoRestored={handleRepoRestoredInPlace}
                onOpenRepo={handleSelectRepo}
              />
            ) : (
              <>
                <FeedToolbar
                  filter={filter}
                  filteredCount={filteredRepos.length}
                  filteredUnreadCount={filteredUnreadIds.length}
                  searchInputRef={searchInputRef}
                  onChangeFilter={(patch) => {
                    const nextArchived = patch.showArchivedStars;
                    setFilter((prev) => ({ ...prev, ...patch }));
                    if (typeof nextArchived === "boolean" && nextArchived !== filter.showArchivedStars) {
                      void loadFeed(nextArchived);
                    }
                  }}
                  onResetFilters={handleResetFilters}
                  onOpenAddRepo={() => setAddRepoOpen(true)}
                  onMarkFilteredSeen={() => void handleMarkFilteredSeen()}
                />

                <RepoList
                  repos={filteredRepos}
                  groupsById={groupsById}
                  viewMode={viewMode}
                  selectedRepoId={selectedRepo?.id ?? null}
                  loading={loading}
                  stale={stale}
                  hasAnyReposInFeed={(feed?.stats.total_repos ?? 0) > 0}
                  now={now}
                  onSelectRepo={handleSelectRepo}
                  onMarkSeen={handleMarkSeenAction}
                  onRefreshRepo={handleRefreshRepoAction}
                  onOpenAddRepo={handleOpenAddRepo}
                  onOpenSettings={handleOpenSettings}
                  onResetFilters={handleResetFilters}
                  onHoverListChange={handleHoverListChange}
                />
              </>
            )}
          </main>
        </div>
      </div>

      <DetailDrawer
        open={selectedRepo !== null}
        repo={selectedRepo ? (feed?.repos.find((r) => r.id === selectedRepo.id) ?? selectedRepo) : null}
        groups={feed?.groups ?? []}
        notificationChannels={notificationChannels}
        adapter={adapter}
        now={now}
        onClose={closeDrawer}
        onRepoUpdated={handleRepoUpdatedInPlace}
        onRepoRemoved={handleRepoRemovedInPlace}
        onOpenNotifications={() => {
          closeDrawer();
          setNotificationsOpen(true);
        }}
        onChannelsChanged={refreshNotificationChannels}
      />

      <AddRepoModal
        open={addRepoOpen}
        groups={feed?.groups ?? []}
        adapter={adapter}
        onClose={() => setAddRepoOpen(false)}
        onSaved={async () => {
          setExcludedRevision((v) => v + 1);
          await loadFeed(filter.showArchivedStars, filter.query);
        }}
      />

      <GroupManagerModal
        open={groupsOpen}
        groups={feed?.groups ?? []}
        adapter={adapter}
        onClose={() => setGroupsOpen(false)}
        onUpdated={async () => {
          await loadFeed(filter.showArchivedStars, filter.query);
        }}
      />

      <SettingsModal
        open={settingsOpen}
        groups={feed?.groups ?? []}
        adapter={adapter}
        authEnabled={authEnabled}
        onClose={() => setSettingsOpen(false)}
        onUpdated={async () => {
          await loadFeed(filter.showArchivedStars, filter.query);
        }}
      />

      <NotificationsModal
        open={notificationsOpen}
        adapter={adapter}
        groups={feed?.groups ?? []}
        repos={unfilteredRepos.length > 0 ? unfilteredRepos : (feed?.repos ?? [])}
        now={now}
        onClose={() => setNotificationsOpen(false)}
        onChannelsUpdated={applyNotificationChannels}
      />
    </div>
  );
}
