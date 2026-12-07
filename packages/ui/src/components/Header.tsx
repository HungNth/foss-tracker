import { Bell, Bookmark, ExternalLink, Github, LayoutGrid, List, LogOut, Moon, RefreshCw, Settings as SettingsIcon, Sun, Monitor } from "lucide-react";
import type { NotificationsSummary, SyncRun, ThemeMode, ViewMode } from "../types";
import { PROJECT_REPOSITORY_URL, formatLocalDateTime, formatRelativeTime } from "../utils";
import { BrandLogo } from "./BrandLogo";

interface HeaderProps {
  generatedAt?: string;
  syncStatus?: SyncRun;
  isSyncing: boolean;
  viewMode: ViewMode;
  theme: ThemeMode;
  now?: Date;
  authEnabled?: boolean;
  isExtension: boolean;
  notificationsSummary?: NotificationsSummary;
  repositoryUrl?: string | null;
  onSync: () => void;
  onViewModeChange: (mode: ViewMode) => void;
  onThemeChange: (theme: ThemeMode) => void;
  onOpenNotifications: () => void;
  onOpenSettings: () => void;
  onLogout?: () => void;
  onOpenNewTab?: () => void;
  onOpenBookmarks?: () => void;
}

export function Header({
  generatedAt,
  syncStatus,
  isSyncing,
  viewMode,
  theme,
  now,
  authEnabled,
  isExtension,
  notificationsSummary,
  repositoryUrl = PROJECT_REPOSITORY_URL,
  onSync,
  onViewModeChange,
  onThemeChange,
  onOpenNotifications,
  onOpenSettings,
  onLogout,
  onOpenNewTab,
  onOpenBookmarks,
}: HeaderProps) {
  const updatedLabel = generatedAt ? `Updated ${formatRelativeTime(generatedAt, now)}` : "Not synced";
  const updatedTitle = generatedAt
    ? `Last sync: ${formatLocalDateTime(generatedAt)}${syncStatus ? ` (${syncStatus.status})` : ""}`
    : "No sync recorded yet";

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
      <div className="flex items-center gap-3">
        <BrandLogo size={32} className="shrink-0 card-surface rounded-lg" />
        <h1 className="text-[16px] font-semibold tracking-tight text-ink">FOSS Tracker</h1>
        <span
          title={updatedTitle}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-2.5 py-1 text-[12px] text-ink-2 tnum"
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              isSyncing ? "animate-pulse bg-live" : syncStatus?.status === "error" ? "bg-down" : "bg-line-strong"
            }`}
          />
          <span>{isSyncing ? "Syncing…" : updatedLabel}</span>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {isExtension && (onOpenNewTab || onOpenBookmarks) && (
          <div className="flex items-center gap-1 rounded-lg border border-line bg-card p-0.5">
            {onOpenNewTab && (
              <button
                type="button"
                onClick={onOpenNewTab}
                title="Open Chrome Default Tab"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] text-ink-2 transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.98]"
              >
                <ExternalLink size={14} strokeWidth={1.2} />
                <span className="hidden sm:inline">Chrome Tab</span>
              </button>
            )}
            {onOpenBookmarks && (
              <button
                type="button"
                onClick={onOpenBookmarks}
                title="Open Bookmarks"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] text-ink-2 transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.98]"
              >
                <Bookmark size={14} strokeWidth={1.2} />
                <span className="hidden sm:inline">Bookmarks</span>
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onSync}
          disabled={isSyncing}
          title="Run Sync (shortcut: r)"
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[13px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
        >
          <RefreshCw size={15} strokeWidth={1.4} className={isSyncing ? "animate-spin" : ""} />
          <span>Sync now</span>
          <kbd className="hidden rounded border border-line bg-soft px-1 text-[11px] text-muted sm:inline">r</kbd>
        </button>

        <div role="group" aria-label="View mode" className="inline-flex rounded-lg border border-line bg-card p-0.5">
          <button
            type="button"
            aria-pressed={viewMode === "cards"}
            onClick={() => onViewModeChange("cards")}
            title="Card view"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium transition-all duration-150 ease-out active:scale-[0.98] ${
              viewMode === "cards" ? "bg-accent/[.10] text-ink" : "text-muted hover:text-ink"
            }`}
          >
            <LayoutGrid size={15} strokeWidth={viewMode === "cards" ? 1.5 : 1.2} />
            <span className="hidden sm:inline">Cards</span>
          </button>
          <button
            type="button"
            aria-pressed={viewMode === "compact"}
            onClick={() => onViewModeChange("compact")}
            title="Compact list view"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium transition-all duration-150 ease-out active:scale-[0.98] ${
              viewMode === "compact" ? "bg-accent/[.10] text-ink" : "text-muted hover:text-ink"
            }`}
          >
            <List size={15} strokeWidth={viewMode === "compact" ? 1.5 : 1.2} />
            <span className="hidden sm:inline">Compact</span>
          </button>
        </div>

        <div role="group" aria-label="Theme" className="inline-flex rounded-lg border border-line bg-card p-0.5">
          {(
            [
              { id: "dark", icon: Moon, label: "Dark theme" },
              { id: "light", icon: Sun, label: "Light theme" },
              { id: "system", icon: Monitor, label: "System theme" },
            ] as const
          ).map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              aria-label={label}
              aria-pressed={theme === id}
              title={label}
              onClick={() => onThemeChange(id)}
              className={`rounded-md p-1.5 transition-all duration-150 ease-out active:scale-[0.96] ${
                theme === id ? "bg-accent/[.10] text-ink" : "text-muted hover:text-ink"
              }`}
            >
              <Icon size={15} strokeWidth={theme === id ? 1.5 : 1.2} />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenNotifications}
          title={
            (notificationsSummary?.failing_channels ?? 0) > 0
              ? `Notifications (${notificationsSummary?.failing_channels} channel failing)`
              : "Notifications"
          }
          aria-label="Notifications"
          className="relative inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[13px] font-medium text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98]"
        >
          <span className="relative inline-flex">
            <Bell size={15} strokeWidth={1.3} />
            {(notificationsSummary?.failing_channels ?? 0) > 0 && (
              <span
                data-testid="notifications-failure-dot"
                aria-label="Notification delivery failing"
                className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-down ring-2 ring-card"
              />
            )}
          </span>
          <span className="hidden sm:inline">Notifications</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Settings"
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[13px] font-medium text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98]"
        >
          <SettingsIcon size={15} strokeWidth={1.3} />
          <span className="hidden sm:inline">Settings</span>
        </button>

        {repositoryUrl && (
          <a
            href={repositoryUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="GitHub repository"
            aria-label="GitHub repository"
            className="inline-flex items-center justify-center rounded-lg border border-line bg-card p-2 text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98]"
          >
            <Github size={15} strokeWidth={1.3} aria-hidden="true" />
          </a>
        )}

        {authEnabled && onLogout && (
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            aria-label="Sign out"
            className="inline-flex items-center rounded-lg border border-line bg-card p-1.5 text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98]"
          >
            <LogOut size={15} strokeWidth={1.3} />
          </button>
        )}
      </div>
    </header>
  );
}
