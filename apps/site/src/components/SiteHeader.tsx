import { useEffect, useState } from "react";
import { Menu, Moon, Sun, X } from "lucide-react";
import { BrandLogo } from "@foss-tracker/ui/BrandLogo";
import { REPO_URL } from "../data/siteContent";

export type SiteTheme = "dark" | "light";

interface SiteHeaderProps {
  theme: SiteTheme;
  activeRoute: "landing" | "docs";
  onToggleTheme: () => void;
  onNavigate: (hash: string) => void;
}

const NAV_LINKS = [
  { label: "Features", href: "#features" },
  { label: "Screenshots", href: "#screenshots" },
  { label: "MCP & AI", href: "#mcp" },
  { label: "Docs", href: "#docs" },
] as const;

export function SiteHeader({ theme, activeRoute, onToggleTheme, onNavigate }: SiteHeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const handleNavClick = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    e.preventDefault();
    setMobileOpen(false);
    onNavigate(href);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-page/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <a
          href="#"
          onClick={(e) => handleNavClick(e, "#")}
          className="inline-flex shrink-0 items-center gap-2.5 text-[15px] font-semibold tracking-tight text-ink transition-opacity duration-150 hover:opacity-85"
        >
          <BrandLogo size={28} />
          <span>FOSS Tracker</span>
        </a>

        <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((item) => {
            const isDocsActive = item.href === "#docs" && activeRoute === "docs";
            return (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => handleNavClick(e, item.href)}
                aria-current={isDocsActive ? "page" : undefined}
                className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 ease-out ${
                  isDocsActive
                    ? "bg-accent/[.10] text-ink"
                    : "text-ink-2 hover:bg-soft hover:text-ink"
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? "Switch to Light theme" : "Switch to Dark theme"}
            title={theme === "dark" ? "Switch to Light theme" : "Switch to Dark theme"}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-card text-ink-2 transition-colors duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.97]"
          >
            {theme === "dark" ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
          </button>

          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub repository"
            title="View HungNth/foss-tracker on GitHub"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-card text-ink-2 transition-colors duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink"
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
              <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.69-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.08 11.08 0 0 1 5.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.07.78 2.16 0 1.56-.01 2.82-.01 3.2 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
            </svg>
          </a>

          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileOpen}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-card text-ink-2 transition-colors duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink md:hidden"
          >
            {mobileOpen ? <X size={17} /> : <Menu size={17} />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="border-t border-line bg-side px-4 py-3 md:hidden"
        >
          <div className="flex flex-col gap-1">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => handleNavClick(e, item.href)}
                className="rounded-lg px-3 py-2.5 text-[14px] font-medium text-ink-2 hover:bg-soft hover:text-ink"
              >
                {item.label}
              </a>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
