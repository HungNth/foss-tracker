import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_FEED_PAGE_SIZE,
  type FeedPageSize,
  type FeedResponse,
  type NotificationChannel,
  type RuntimeAdapter,
  type ThemeMode,
  type TrackedRepo,
  type ViewMode,
} from "../types";
import { normalizePageSize } from "../pageSize";
import {
  DEFAULT_FILTER,
  applyRepoRestoreToFeed,
  applyRepoUpdateToFeed,
  buildFeedFilterParams,
  buildFeedQuery,
  excludeRepoFromFeed,
  removeRepoFromFeed,
  type ClientFilterState,
} from "../utils";
import { ExcludedReposView } from "./ExcludedReposView";
import { FeedToolbar } from "./FeedToolbar";
import { Header } from "./Header";
import { AppReleaseBanner } from "./AppReleaseBanner";
import { KpiStrip, type KpiFilterKey } from "./KpiStrip";
import { DetailDrawer } from "./DetailDrawer";
import { AddRepoModal, GroupManagerModal, LoginScreen, SettingsModal } from "./Modals";
import { NotificationsModal } from "./NotificationsModal";
import { PaginationBar } from "./PaginationBar";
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
  const [pageSize, setPageSize] = useState<FeedPageSize>(DEFAULT_FEED_PAGE_SIZE);
  const [dismissedAppVersion, setDismissedAppVersion] = useState<string | undefined>(undefined);
  const [page, setPage] = useState<number>(() => adapter.readPageParam?.() ?? 1);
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

  const hoverListRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const requestSeqRef = useRef(0);
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const debouncedSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryStateRef = useRef({ filter, page, pageSize });
  queryStateRef.current = { filter, page, pageSize };
  const pendingScrollYRef = useRef<number | null>(null);
  const closeRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeRafRef.current !== null) {
        cancelAnimationFrame(closeRafRef.current);
      }
      if (debouncedSearchTimerRef.current !== null) {
        clearTimeout(debouncedSearchTimerRef.current);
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

  const enterLoginScreen = useCallback((options?: { clearError?: boolean; enableAuth?: boolean }) => {
    if (options?.enableAuth) {
      setAuthEnabled(true);
    }
    if (options?.clearError) {
      setErrorBanner(null);
    }
    setNeedsLogin(true);
    setFeed(null);
    setQueuedFeed(null);
    setSettingsOpen(false);
  }, []);

  const loadFeed = useCallback(
    async (overrides?: {
      filter?: ClientFilterState;
      page?: number;
      pageSize?: FeedPageSize;
      scrollToTop?: boolean;
    }) => {
      const targetFilter = overrides?.filter ?? queryStateRef.current.filter;
      const targetPage = overrides?.page ?? queryStateRef.current.page;
      const targetPageSize = overrides?.pageSize ?? queryStateRef.current.pageSize;

      const seq = ++requestSeqRef.current;
      if (feedRef.current !== null) {
        setStale(true);
      } else {
        setLoading(true);
      }
      try {
        const auth = await adapter.getAuthStatus();
        if (seq !== requestSeqRef.current) return;
        setAuthEnabled(auth.enabled);
        if (auth.enabled && !auth.authenticated) {
          enterLoginScreen({ clearError: true });
          setLoading(false);
          setStale(false);
          return;
        }
        setNeedsLogin(false);
        const data = await adapter.fetchFeed(buildFeedQuery(targetFilter, targetPage, targetPageSize));
        if (seq !== requestSeqRef.current) return;
        const effectivePage = data.pagination.page;
        queryStateRef.current = { filter: targetFilter, page: effectivePage, pageSize: targetPageSize };
        setPage(effectivePage);
        if (effectivePage !== targetPage) {
          adapter.writePageParam?.(effectivePage, "replace");
        }
        setErrorBanner(null);
        applyIncomingFeed(data);
        if (
          overrides?.scrollToTop &&
          typeof window !== "undefined" &&
          window.scrollY > 0 &&
          typeof window.scrollTo === "function"
        ) {
          window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
        }
        void adapter
          .fetchNotificationChannels()
          .then((channels) => setNotificationChannels(channels))
          .catch(() => undefined);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        const msg = err instanceof Error ? err.message : "Failed to fetch feed";
        if (msg.toLowerCase().includes("unauthorized")) {
          enterLoginScreen({ clearError: true, enableAuth: true });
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
    [adapter, applyIncomingFeed, enterLoginScreen]
  );

  // Sync browser back/forward URL ?page= navigation when adapter supports page params
  useEffect(() => {
    if (!adapter.subscribePageParam) return;
    return adapter.subscribePageParam((nextPage) => {
      if (nextPage !== queryStateRef.current.page) {
        queryStateRef.current = { ...queryStateRef.current, page: nextPage };
        setPage(nextPage);
        void loadFeed({ page: nextPage, scrollToTop: true });
      }
    });
  }, [adapter, loadFeed]);

  // Initial load: read instant cache first (if Extension) + preferences concurrently, then refresh from server
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let resolvedPageSize = DEFAULT_FEED_PAGE_SIZE;
      const prefsPromise = adapter.loadPreferences?.().catch(() => undefined);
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
      const prefs = await prefsPromise;
      if (cancelled) return;
      if (prefs?.theme) setTheme(prefs.theme);
      if (prefs?.viewMode) setViewMode(prefs.viewMode);
      if (prefs?.pageSize) {
        resolvedPageSize = normalizePageSize(prefs.pageSize);
        queryStateRef.current = { ...queryStateRef.current, pageSize: resolvedPageSize };
        setPageSize(resolvedPageSize);
      }
      if (prefs?.dismissedAppVersion) {
        setDismissedAppVersion(prefs.dismissedAppVersion);
      }
      await loadFeed({ pageSize: resolvedPageSize });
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
      await loadFeed();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setIsSyncing(false);
    }
  }, [adapter, isSyncing, loadFeed]);

  const applyFilterChange = useCallback(
    (patch: Partial<ClientFilterState>) => {
      const prev = queryStateRef.current.filter;
      const next = { ...prev, ...patch };
      if (patch.sidebarView === "p1" && next.priority !== 0) {
        next.priority = 0;
      } else if (patch.priority !== undefined && patch.priority !== 0 && patch.priority !== 1 && prev.sidebarView === "p1") {
        next.sidebarView = "all";
      }

      setFilter(next);
      if (next.sidebarView === "excluded") {
        queryStateRef.current = { ...queryStateRef.current, filter: next };
        return;
      }

      const onlyQueryChanged =
        Object.keys(patch).length === 1 && Object.prototype.hasOwnProperty.call(patch, "query");

      queryStateRef.current = { ...queryStateRef.current, filter: next, page: 1 };
      setPage(1);
      adapter.writePageParam?.(1, "replace");

      if (debouncedSearchTimerRef.current !== null) {
        clearTimeout(debouncedSearchTimerRef.current);
        debouncedSearchTimerRef.current = null;
      }

      if (onlyQueryChanged && (patch.query ?? "") !== "") {
        debouncedSearchTimerRef.current = setTimeout(() => {
          debouncedSearchTimerRef.current = null;
          void loadFeed({ page: 1 });
        }, 150);
      } else {
        void loadFeed({ filter: next, page: 1 });
      }
    },
    [adapter, loadFeed]
  );

  const handleResetFilters = useCallback(() => {
    const { filter: cur, page: curPage } = queryStateRef.current;
    const next: ClientFilterState = { ...DEFAULT_FILTER, sort: cur.sort, order: cur.order };
    const changed =
      cur.sidebarView !== next.sidebarView ||
      cur.priority !== next.priority ||
      cur.kind !== next.kind ||
      cur.unreadOnly !== next.unreadOnly ||
      cur.timeframe !== next.timeframe ||
      cur.showArchivedStars !== next.showArchivedStars ||
      cur.query !== next.query ||
      curPage !== 1;
    if (!changed) return;
    applyFilterChange(next);
  }, [applyFilterChange]);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      const target = Math.max(1, nextPage);
      queryStateRef.current = { ...queryStateRef.current, page: target };
      setPage(target);
      adapter.writePageParam?.(target, "push");
      void loadFeed({ page: target, scrollToTop: true });
    },
    [adapter, loadFeed]
  );

  const handlePageSizeChange = useCallback(
    async (nextSize: FeedPageSize) => {
      const normalized = normalizePageSize(nextSize);
      queryStateRef.current = { ...queryStateRef.current, page: 1, pageSize: normalized };
      setPageSize(normalized);
      setPage(1);
      adapter.writePageParam?.(1, "replace");
      await adapter.savePreferences?.({ pageSize: normalized });
      void loadFeed({ page: 1, pageSize: normalized, scrollToTop: true });
    },
    [adapter, loadFeed]
  );

  const handleRepoUpdatedInPlace = useCallback(
    (updated: TrackedRepo) => {
      if (typeof window !== "undefined") {
        pendingScrollYRef.current = window.scrollY;
      }
      const { filter: curFilter } = queryStateRef.current;
      const activeFilter = buildFeedFilterParams(curFilter);
      const prevSnapshot = feedRef.current;
      const nextSnapshot = prevSnapshot
        ? applyRepoUpdateToFeed(prevSnapshot, updated, curFilter.showArchivedStars, activeFilter)
        : null;
      const shouldReloadPage =
        prevSnapshot !== null &&
        nextSnapshot !== null &&
        prevSnapshot.repos.length > 0 &&
        nextSnapshot.repos.length === 0 &&
        nextSnapshot.pagination.total_items > 0;

      if (nextSnapshot !== null) {
        setFeed(nextSnapshot);
      }
      setSelectedRepo((prev) => (prev && prev.id === updated.id ? updated : prev));
      setErrorBanner(null);
      if (shouldReloadPage && nextSnapshot) {
        void loadFeed({ page: nextSnapshot.pagination.page });
      }
    },
    [loadFeed]
  );

  const handleRepoRemovedInPlace = useCallback(
    (repoId: number, reason: "deleted" | "excluded") => {
      if (typeof window !== "undefined") {
        pendingScrollYRef.current = window.scrollY;
      }
      const { filter: curFilter } = queryStateRef.current;
      const prevSnapshot = feedRef.current;
      const shouldReloadPage =
        prevSnapshot !== null &&
        prevSnapshot.repos.length === 1 &&
        prevSnapshot.repos[0]?.id === repoId &&
        prevSnapshot.pagination.total_items > 1;

      setFeed((prev) =>
        prev
          ? reason === "excluded"
            ? excludeRepoFromFeed(prev, repoId, curFilter.showArchivedStars)
            : removeRepoFromFeed(prev, repoId, curFilter.showArchivedStars)
          : prev
      );
      if (reason === "excluded") {
        setExcludedRevision((v) => v + 1);
      }
      setErrorBanner(null);
      if (shouldReloadPage) {
        void loadFeed();
      }
    },
    [loadFeed]
  );

  const handleRepoRestoredInPlace = useCallback((restored: TrackedRepo) => {
    if (typeof window !== "undefined") {
      pendingScrollYRef.current = window.scrollY;
    }
    setFeed((prev) =>
      prev ? applyRepoRestoreToFeed(prev, restored, queryStateRef.current.filter.showArchivedStars) : prev
    );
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
        if (queryStateRef.current.filter.sidebarView === "excluded") {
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

  const displayedRepos = useMemo(
    () => (filter.sidebarView === "excluded" ? [] : (feed?.repos ?? [])),
    [feed, filter.sidebarView]
  );

  const totalMatchingItems = feed ? feed.pagination.total_items : 0;
  const totalMatchingUnread = feed ? feed.pagination.filtered_unread_count : 0;
  const pageOffset = feed ? (feed.pagination.page - 1) * feed.pagination.page_size : 0;

  const handleKpiSelect = (key: KpiFilterKey) => {
    applyFilterChange({ sidebarView: queryStateRef.current.filter.sidebarView === key ? "all" : key });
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
    if (totalMatchingUnread === 0) return;
    const { filter: curFilter, page: curPage, pageSize: curPageSize } = queryStateRef.current;
    try {
      await adapter.bulkMarkSeen({ filter: buildFeedFilterParams(curFilter) });
      const fresh = await adapter.fetchFeed(buildFeedQuery(curFilter, curPage, curPageSize));
      const effectivePage = fresh.pagination.page;
      queryStateRef.current = { filter: curFilter, page: effectivePage, pageSize: curPageSize };
      setPage(effectivePage);
      adapter.writePageParam?.(effectivePage, "replace");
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
    void adapter.savePreferences?.({ viewMode: mode });
  };

  const handleThemeChange = (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    void adapter.savePreferences?.({ theme: nextTheme });
  };

  const handleDismissAppRelease = (version: string) => {
    setDismissedAppVersion(version);
    void adapter.savePreferences?.({ dismissedAppVersion: version });
  };

  const handleLogout = async () => {
    await adapter.logout();
    enterLoginScreen();
  };

  if (needsLogin) {
    return (
      <LoginScreen
        adapter={adapter}
        onSuccess={() => loadFeed()}
      />
    );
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

        <AppReleaseBanner
          appRelease={feed?.app_release}
          dismissedVersion={dismissedAppVersion}
          onDismiss={handleDismissAppRelease}
        />

        {errorBanner && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-down/30 bg-down/10 px-4 py-2.5 text-[13px] text-ink"
          >
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => void loadFeed()}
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
            onSelectView={(v) => applyFilterChange({ sidebarView: v })}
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
                  filteredCount={totalMatchingItems}
                  filteredUnreadCount={totalMatchingUnread}
                  searchInputRef={searchInputRef}
                  onChangeFilter={applyFilterChange}
                  onResetFilters={handleResetFilters}
                  onOpenAddRepo={() => setAddRepoOpen(true)}
                  onMarkFilteredSeen={() => void handleMarkFilteredSeen()}
                />

                <RepoList
                  repos={displayedRepos}
                  groupsById={groupsById}
                  viewMode={viewMode}
                  selectedRepoId={selectedRepo?.id ?? null}
                  pageOffset={pageOffset}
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

                {feed?.pagination && feed.pagination.total_items > 0 && (
                  <PaginationBar
                    pagination={feed.pagination}
                    pageSize={pageSize}
                    reposOnPage={displayedRepos.length}
                    disabled={stale}
                    onPageChange={handlePageChange}
                    onPageSizeChange={(sz) => void handlePageSizeChange(sz)}
                  />
                )}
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
          await loadFeed();
        }}
      />

      <GroupManagerModal
        open={groupsOpen}
        groups={feed?.groups ?? []}
        adapter={adapter}
        onClose={() => setGroupsOpen(false)}
        onUpdated={async () => {
          await loadFeed();
        }}
      />

      <SettingsModal
        open={settingsOpen}
        groups={feed?.groups ?? []}
        adapter={adapter}
        authEnabled={authEnabled}
        appRelease={feed?.app_release}
        onClose={() => setSettingsOpen(false)}
        onUpdated={async () => {
          await loadFeed();
        }}
      />

      <NotificationsModal
        open={notificationsOpen}
        adapter={adapter}
        groups={feed?.groups ?? []}
        now={now}
        onClose={() => setNotificationsOpen(false)}
        onChannelsUpdated={applyNotificationChannels}
      />
    </div>
  );
}
