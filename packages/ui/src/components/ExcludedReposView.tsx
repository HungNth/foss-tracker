import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, CheckCircle2, ExternalLink, FileCode2, RotateCcw, Search, X } from "lucide-react";
import type { ExcludedRepo, RuntimeAdapter, TrackedRepo } from "../types";
import { formatLocalDateTime, formatRelativeTime, safeHttpsUrl } from "../utils";

interface ExcludedReposViewProps {
  adapter: RuntimeAdapter;
  now?: Date;
  refreshRevision: number;
  overlayOpen: boolean;
  onRepoRestored: (repo: TrackedRepo) => void;
  onOpenRepo: (repo: TrackedRepo) => void;
}

export function ExcludedReposView({
  adapter,
  now,
  refreshRevision,
  overlayOpen,
  onRepoRestored,
  onOpenRepo,
}: ExcludedReposViewProps) {
  const [excluded, setExcluded] = useState<ExcludedRepo[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [restoringNames, setRestoringNames] = useState<Record<string, boolean>>({});
  const [lastRestored, setLastRestored] = useState<TrackedRepo | null>(null);
  const seqRef = useRef(0);
  const hasLoadedRef = useRef(false);

  const loadExcluded = useCallback(
    async (silent = false) => {
      const seq = ++seqRef.current;
      if (!silent) {
        setLoading(true);
      }
      try {
        const list = await adapter.fetchExcluded();
        if (seq !== seqRef.current) return;
        hasLoadedRef.current = true;
        setExcluded(list);
        setLastRestored((cur) => {
          if (!cur) return null;
          const reExcluded = list.some((ex) => ex.full_name.toLowerCase() === cur.full_name.toLowerCase());
          return reExcluded ? null : cur;
        });
        setErrorMsg(null);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : "Failed to load excluded repos");
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
        }
      }
    },
    [adapter]
  );

  useEffect(() => {
    void loadExcluded(hasLoadedRef.current);
  }, [loadExcluded, refreshRevision]);

  useEffect(() => {
    if (overlayOpen || !query) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setQuery("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlayOpen, query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return excluded;
    return excluded.filter((ex) => {
      const hay = `${ex.full_name} ${ex.reason ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [excluded, query]);

  const handleRestore = async (fullName: string) => {
    if (restoringNames[fullName]) return;
    setRestoringNames((prev) => ({ ...prev, [fullName]: true }));
    setErrorMsg(null);
    try {
      const restored = await adapter.restoreExcluded(fullName);
      setExcluded((prev) => prev.filter((item) => item.full_name.toLowerCase() !== fullName.toLowerCase()));
      setLastRestored(restored);
      onRepoRestored(restored);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Failed to restore ${fullName}`);
    } finally {
      setRestoringNames((prev) => {
        const next = { ...prev };
        delete next[fullName];
        return next;
      });
    }
  };

  return (
    <section aria-label="Excluded Repos" className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-card p-3.5 card-surface">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Ban size={16} strokeWidth={1.4} className="text-muted" />
              <h2 className="text-[15px] font-semibold text-ink">Excluded Repos</h2>
              <span className="tnum rounded-full bg-soft px-2 py-0.5 text-[11px] font-medium text-ink-2">
                {excluded.length}
              </span>
            </div>
            <p className="text-[12px] text-muted">
              Excluded Repos are skipped during GitHub Stars Sync Runs. Restore adds a Tracked Repo back and fetches its Latest Update right away.
            </p>
          </div>
        </div>

        <div className="relative">
          <Search
            size={15}
            strokeWidth={1.3}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
            placeholder="Search excluded repos by name or reason"
            aria-label="Search excluded repositories"
            className="h-9 w-full rounded-lg border border-line bg-page pl-9 pr-8 text-[13px] text-ink placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear excluded search"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted transition-all duration-150 ease-out hover:text-ink active:scale-[0.98]"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {lastRestored && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-up/30 bg-up/10 px-4 py-2.5 text-[13px] text-ink"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 size={16} className="shrink-0 text-up" />
            <span>
              Restored <strong className="font-semibold">{lastRestored.full_name}</strong>
              {lastRestored.latest?.label ? <span className="tnum"> ({lastRestored.latest.label})</span> : null}
            </span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenRepo(lastRestored)}
              className="rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]"
            >
              Open
            </button>
            <button
              type="button"
              aria-label="Dismiss restore notice"
              onClick={() => setLastRestored(null)}
              className="rounded p-1 text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.98]"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-down/30 bg-down/10 px-4 py-2.5 text-[13px] text-ink"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadExcluded(false)}
            className="rounded-md border border-down/40 px-2.5 py-1 text-[12px] font-medium text-down transition-all duration-150 ease-out hover:bg-down/15 active:scale-[0.98]"
          >
            Retry
          </button>
        </div>
      )}

      {loading && excluded.length === 0 ? (
        <div className="space-y-2 rounded-2xl border border-line bg-card p-4 card-surface">
          <div className="h-10 animate-pulse rounded-lg bg-soft" />
          <div className="h-10 animate-pulse rounded-lg bg-soft" />
        </div>
      ) : excluded.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-line bg-card px-6 py-12 text-center card-surface">
          <Ban size={24} strokeWidth={1.2} className="text-muted" />
          <h3 className="text-[14px] font-semibold text-ink">No excluded repositories</h3>
          <p className="max-w-md text-[12px] text-muted">
            Starred Tracked Repos you exclude from the Detail Drawer appear here so you can restore them anytime.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-line bg-card px-6 py-10 text-center card-surface">
          <h3 className="text-[14px] font-semibold text-ink">No excluded repositories match filters</h3>
          <button
            type="button"
            onClick={() => setQuery("")}
            className="rounded-lg border border-line bg-page px-3 py-1.5 text-[12px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98]"
          >
            Clear search
          </button>
        </div>
      ) : (
        <div className="divide-y divide-line rounded-2xl border border-line bg-card card-surface">
          {filtered.map((ex) => {
            const isRestoring = !!restoringNames[ex.full_name];
            const isGistItem = ex.kind === "gist";
            const githubUrl = safeHttpsUrl(`https://${isGistItem ? "gist.github.com" : "github.com"}/${ex.full_name}`);
            return (
              <div
                key={ex.full_name}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-ink">{ex.full_name}</span>
                    {isGistItem && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-soft px-1.5 py-0.5 text-[11px] font-medium text-ink-2">
                        <FileCode2 size={11} strokeWidth={1.4} />
                        <span>Gist</span>
                      </span>
                    )}
                    {githubUrl && (
                      <a
                        href={githubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${ex.full_name} on GitHub`}
                        title="Open on GitHub"
                        className="shrink-0 text-muted transition-colors hover:text-accent"
                      >
                        <ExternalLink size={13} />
                      </a>
                    )}
                    <span
                      title={formatLocalDateTime(ex.excluded_at)}
                      className="tnum text-[11px] text-muted"
                    >
                      Excluded {formatRelativeTime(ex.excluded_at, now)}
                    </span>
                  </div>
                  {ex.reason && (
                    <p className="truncate text-[12px] text-ink-2" title={ex.reason}>
                      {ex.reason}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isRestoring}
                  aria-label={`Restore ${ex.full_name}`}
                  onClick={() => void handleRestore(ex.full_name)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-page px-3 py-1.5 text-[12px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
                >
                  <RotateCcw size={13} className={isRestoring ? "animate-spin" : ""} />
                  <span>{isRestoring ? "Restoring…" : "Restore"}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
