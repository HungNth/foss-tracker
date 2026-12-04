import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedResponse, RuntimeAdapter, ThemeMode, TrackedRepo, ViewMode } from "../types";
import { DEFAULT_FILTER, filterAndSortRepos, type ClientFilterState } from "../utils";
import { FeedToolbar } from "./FeedToolbar";
import { Header } from "./Header";
import { KpiStrip, type KpiFilterKey } from "./KpiStrip";
import { DetailDrawer } from "./DetailDrawer";
import { AddRepoModal, GroupManagerModal, LoginScreen, SettingsModal } from "./Modals";
import { RepoList } from "./RepoList";
import { Sidebar } from "./Sidebar";

export interface AppProps {
  adapter: RuntimeAdapter;
  now?: Date;
  onOpenRepoDetail?: (repo: TrackedRepo) => void;
  onOpenAddRepo?: () => void;
  onOpenManageGroups?: () => void;
  onOpenSettings?: () => void;
  renderOverlays?: (ctx: {
    feed: FeedResponse | null;
    reloadFeed: () => Promise<void>;
    selectedRepo: TrackedRepo | null;
    closeRepoDetail: () => void;
    addRepoOpen: boolean;
    closeAddRepo: () => void;
    groupsOpen: boolean;
    closeGroups: () => void;
    settingsOpen: boolean;
    closeSettings: () => void;
  }) => React.ReactNode;
}

function resolveEffectiveTheme(mode: ThemeMode): "dark" | "light" {
  if (mode === "dark" || mode === "light") return mode;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

export function App({ adapter, now, renderOverlays }: AppProps) {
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
  const [settingsOpen, setSettingsOpen] = useState(false);

  const hoverListRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);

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

  const applyIncomingFeed = useCallback((next: FeedResponse) => {
    if (hoverListRef.current) {
      setQueuedFeed(next);
    } else {
      setFeed(next);
      setQueuedFeed(null);
    }
  }, []);

  const loadFeed = useCallback(
    async (includeArchivedStars = filter.showArchivedStars) => {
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
        const data = await adapter.fetchFeed(includeArchivedStars);
        if (seq !== requestSeqRef.current) return;
        setErrorBanner(null);
        applyIncomingFeed(data);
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
    [adapter, applyIncomingFeed, feed, filter.showArchivedStars]
  );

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
          setSelectedRepo(null);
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
        if (settingsOpen) {
          setSettingsOpen(false);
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
  }, [addRepoOpen, groupsOpen, handleResetFilters, handleSync, selectedRepo, settingsOpen]);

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

  const handleMarkSeen = async (repoId: number) => {
    try {
      await adapter.markSeen(repoId);
      const fresh = await adapter.fetchFeed(filter.showArchivedStars);
      setFeed(fresh);
      setQueuedFeed(null);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to mark seen");
    }
  };

  const handleMarkFilteredSeen = async () => {
    if (filteredUnreadIds.length === 0) return;
    try {
      await adapter.bulkMarkSeen({ repo_ids: filteredUnreadIds });
      const fresh = await adapter.fetchFeed(filter.showArchivedStars);
      setFeed(fresh);
      setQueuedFeed(null);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to mark seen");
    }
  };

  const handleRefreshRepo = async (repoId: number) => {
    try {
      await adapter.refreshRepo(repoId);
      const fresh = await adapter.fetchFeed(filter.showArchivedStars);
      setFeed(fresh);
      setQueuedFeed(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to refresh repo");
    }
  };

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
    if (renderOverlays) {
      return (
        <div className="min-h-screen bg-page text-ink">
          {renderOverlays({
            feed,
            reloadFeed: () => loadFeed(filter.showArchivedStars),
            selectedRepo,
            closeRepoDetail: () => setSelectedRepo(null),
            addRepoOpen,
            closeAddRepo: () => setAddRepoOpen(false),
            groupsOpen,
            closeGroups: () => setGroupsOpen(false),
            settingsOpen,
            closeSettings: () => setSettingsOpen(false),
          })}
        </div>
      );
    }
    return <LoginScreen adapter={adapter} onSuccess={() => loadFeed(filter.showArchivedStars)} />;
  }

  const defaultStats = feed?.stats ?? {
    total_repos: 0,
    visible_repos: 0,
    archived_hidden: 0,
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
          onSync={() => void handleSync()}
          onViewModeChange={handleViewModeChange}
          onThemeChange={handleThemeChange}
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
              className="rounded-md border border-down/40 px-2.5 py-1 text-[12px] font-medium text-down hover:bg-down/15"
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
              className="rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-on-accent"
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
              loading={loading}
              stale={stale}
              hasAnyReposInFeed={(feed?.stats.total_repos ?? 0) > 0}
              now={now}
              onSelectRepo={(repo) => setSelectedRepo(repo)}
              onMarkSeen={(id) => void handleMarkSeen(id)}
              onRefreshRepo={(id) => void handleRefreshRepo(id)}
              onOpenAddRepo={() => setAddRepoOpen(true)}
              onOpenSettings={() => setSettingsOpen(true)}
              onResetFilters={handleResetFilters}
              onHoverListChange={(h) => {
                hoverListRef.current = h;
              }}
            />
          </main>
        </div>
      </div>

      {renderOverlays?.({
        feed,
        reloadFeed: () => loadFeed(filter.showArchivedStars),
        selectedRepo,
        closeRepoDetail: () => setSelectedRepo(null),
        addRepoOpen,
        closeAddRepo: () => setAddRepoOpen(false),
        groupsOpen,
        closeGroups: () => setGroupsOpen(false),
        settingsOpen,
        closeSettings: () => setSettingsOpen(false),
      })}

      {!renderOverlays && selectedRepo && (
        <DetailDrawer
          repo={feed?.repos.find((r) => r.id === selectedRepo.id) ?? selectedRepo}
          groups={feed?.groups ?? []}
          adapter={adapter}
          now={now}
          onClose={() => setSelectedRepo(null)}
          onUpdated={async () => {
            await loadFeed(filter.showArchivedStars);
          }}
        />
      )}

      {!renderOverlays && addRepoOpen && (
        <AddRepoModal
          groups={feed?.groups ?? []}
          adapter={adapter}
          onClose={() => setAddRepoOpen(false)}
          onSaved={async () => {
            await loadFeed(filter.showArchivedStars);
          }}
        />
      )}

      {!renderOverlays && groupsOpen && (
        <GroupManagerModal
          groups={feed?.groups ?? []}
          adapter={adapter}
          onClose={() => setGroupsOpen(false)}
          onUpdated={async () => {
            await loadFeed(filter.showArchivedStars);
          }}
        />
      )}

      {!renderOverlays && settingsOpen && (
        <SettingsModal
          groups={feed?.groups ?? []}
          adapter={adapter}
          onClose={() => setSettingsOpen(false)}
          onUpdated={async () => {
            await loadFeed(filter.showArchivedStars);
          }}
        />
      )}
    </div>
  );
}
