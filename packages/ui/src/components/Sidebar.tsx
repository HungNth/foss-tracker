import { useEffect, useRef, useState } from "react";
import { ArrowUp, Ban, Bell, FileCode2, Flame, FolderPlus, Layers, Menu, X } from "lucide-react";
import type { FeedStats, Group } from "../types";

interface SidebarProps {
  groups: Group[];
  stats: FeedStats;
  activeView: string;
  onSelectView: (view: string) => void;
  onManageGroups: () => void;
}

export function Sidebar({ groups, stats, activeView, onSelectView, onManageGroups }: SidebarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [menuOpen]);

  const smartViews = [
    { id: "all", label: "All", count: stats.unread_total, total: stats.visible_repos, icon: Layers },
    { id: "unread", label: "Unread", count: stats.unread_total, icon: Bell },
    { id: "p1", label: "Priority 1", count: stats.p1_unread, icon: Flame },
    { id: "gists", label: "Gists", count: stats.gist_count, icon: FileCode2 },
    { id: "excluded", label: "Excluded", count: stats.excluded_count, icon: Ban },
  ];

  const orderedGroups = [...groups].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const activeGroupObj = orderedGroups.find((g) => g.id === activeView);
  const activeSmartObj = smartViews.find((s) => s.id === activeView);
  const currentLabel = activeGroupObj?.name ?? activeSmartObj?.label ?? "All";

  const pick = (id: string) => {
    onSelectView(id);
    setMenuOpen(false);
  };

  return (
    <>
      {/* Phone navigation (< lg): Menu button opening a 3-column grid popover, never sideways scroll */}
      <div ref={menuRef} className="relative flex items-center justify-between gap-2 lg:hidden">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[13px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98]"
          >
            {menuOpen ? <X size={15} strokeWidth={1.3} /> : <Menu size={15} strokeWidth={1.3} />}
            <span>Menu</span>
          </button>
          <span className="text-[13px] font-medium text-ink-2">{currentLabel}</span>
        </div>
        <button
          type="button"
          onClick={onManageGroups}
          className="inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[12px] text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98]"
        >
          <FolderPlus size={14} strokeWidth={1.2} />
          <span>Groups</span>
        </button>

        {menuOpen && (
          <div
            role="dialog"
            aria-label="Navigation menu"
            className="pop-surface absolute left-0 top-11 z-40 w-full max-w-sm rounded-2xl border border-line bg-card p-3"
          >
            <div className="grid grid-cols-3 gap-2">
              {smartViews.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => pick(item.id)}
                    className={`flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center transition-all duration-150 ease-out active:scale-[0.97] ${
                      active ? "bg-accent/[.10] text-ink ring-1 ring-inset ring-accent/25" : "bg-soft/60 text-ink-2 hover:bg-soft"
                    }`}
                  >
                    <Icon size={16} strokeWidth={active ? 1.5 : 1.2} />
                    <span className="truncate text-[12px] font-medium">{item.label}</span>
                    <span className="tnum text-[11px] text-muted">{item.count}</span>
                  </button>
                );
              })}
              {orderedGroups.map((g) => {
                const active = activeView === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => pick(g.id)}
                    className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center transition-all duration-150 ease-out active:scale-[0.97] ${
                      active ? "bg-accent/[.10] text-ink ring-1 ring-inset ring-accent/25" : "bg-soft/60 text-ink-2 hover:bg-soft"
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: g.color || "var(--token-muted)" }}
                    />
                    <span className="max-w-full truncate text-[12px] font-medium" title={g.name}>
                      {g.name}
                    </span>
                    <span
                      title={`${g.unread_count} unread / ${g.total_count} ${g.total_count === 1 ? "repo" : "repos"}`}
                      className="tnum inline-flex items-center gap-1 text-[11px]"
                    >
                      <span data-testid={`mobile-group-total-${g.id}`} className="text-muted">
                        {g.total_count}
                      </span>
                      <span className="sr-only"> total</span>
                      {g.unread_count > 0 && (
                        <>
                          <span
                            data-testid={`mobile-group-unread-${g.id}`}
                            className="inline-flex items-center gap-0.5 rounded-full bg-accent/15 px-1 py-0.5 text-[10px] font-medium leading-none text-accent"
                          >
                            <ArrowUp size={9} strokeWidth={2.2} aria-hidden="true" />
                            <span>{g.unread_count}</span>
                          </span>
                          <span className="sr-only"> unread</span>
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Desktop left sidebar */}
      <aside aria-label="Feed navigation" className="hidden w-[300px] shrink-0 flex-col gap-4 lg:flex">
        <nav className="flex flex-col gap-1 rounded-2xl border border-line bg-side p-2">
          {smartViews.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectView(item.id)}
                className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] transition-all duration-150 ease-out active:scale-[0.99] ${
                  active
                    ? "bg-accent/[.08] font-medium text-ink ring-1 ring-inset ring-accent/20"
                    : "text-ink-2 hover:bg-soft/70 hover:text-ink"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon size={15} strokeWidth={active ? 1.5 : 1.1} className={active ? "text-accent" : "text-muted"} />
                  <span>{item.label}</span>
                </span>
                <span className={`tnum rounded-full px-1.5 py-0.5 text-[11px] ${item.count > 0 ? "bg-soft text-ink" : "text-muted"}`}>
                  {item.count}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="flex flex-col gap-1 rounded-2xl border border-line bg-side p-2">
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[12px] font-medium uppercase tracking-wider text-muted">Groups</span>
            <button
              type="button"
              onClick={onManageGroups}
              title="Manage Groups"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-ink-2 transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.97]"
            >
              <FolderPlus size={14} strokeWidth={1.2} />
              <span>Edit</span>
            </button>
          </div>

          {orderedGroups.map((g) => {
            const active = activeView === g.id;
            return (
              <button
                key={g.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectView(g.id)}
                className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] transition-all duration-150 ease-out active:scale-[0.99] ${
                  active
                    ? "bg-accent/[.08] font-medium text-ink ring-1 ring-inset ring-accent/20"
                    : "text-ink-2 hover:bg-soft/70 hover:text-ink"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: g.color || "var(--token-muted)" }}
                  />
                  <span className="truncate" title={g.name}>
                    {g.name}
                  </span>
                </span>
                <span
                  title={`${g.unread_count} unread / ${g.total_count} ${g.total_count === 1 ? "repo" : "repos"}`}
                  className="tnum flex shrink-0 items-center gap-1.5 text-[11px]"
                >
                  <span data-testid={`sidebar-group-total-${g.id}`} className="text-muted">
                    {g.total_count}
                  </span>
                  <span className="sr-only"> total</span>
                  {g.unread_count > 0 && (
                    <>
                      <span
                        data-testid={`sidebar-group-unread-${g.id}`}
                        className="inline-flex items-center gap-0.5 rounded-full bg-accent/15 px-1.5 py-0.5 font-medium text-accent"
                      >
                        <ArrowUp size={10} strokeWidth={2.2} aria-hidden="true" />
                        <span>{g.unread_count}</span>
                      </span>
                      <span className="sr-only"> unread</span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </aside>
    </>
  );
}
