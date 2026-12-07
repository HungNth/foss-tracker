import { useCallback, useEffect, useMemo, useState } from "react";
import { DocsView } from "./components/DocsView";
import { FeaturesSection } from "./components/FeaturesSection";
import { HeroSection } from "./components/HeroSection";
import { LightboxModal } from "./components/LightboxModal";
import { McpSection } from "./components/McpSection";
import { QuickStartSection } from "./components/QuickStartSection";
import { ScreenshotsSection } from "./components/ScreenshotsSection";
import { SiteFooter } from "./components/SiteFooter";
import { SiteHeader, type SiteTheme } from "./components/SiteHeader";
import { SHOWCASE_SCREENSHOTS } from "./data/screenshots";

const THEME_STORAGE_KEY = "foss_tracker_site_theme";

function readInitialTheme(): SiteTheme {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function parseHashRoute(rawHash: string): { view: "landing" | "docs"; anchor: string; docsSection: string } {
  const cleaned = rawHash.replace(/^#/, "").trim();
  if (cleaned === "docs" || cleaned.startsWith("docs/")) {
    const section = cleaned.startsWith("docs/") ? cleaned.slice("docs/".length) : "deployment";
    return { view: "docs", anchor: "", docsSection: section || "deployment" };
  }
  return { view: "landing", anchor: cleaned, docsSection: "deployment" };
}

export function App() {
  const [theme, setTheme] = useState<SiteTheme>(readInitialTheme);
  const [hash, setHash] = useState<string>(() => (typeof window !== "undefined" ? window.location.hash : ""));
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const route = useMemo(() => parseHashRoute(hash), [hash]);

  useEffect(() => {
    if (route.view === "docs") {
      window.scrollTo({ top: 0 });
      return;
    }
    if (route.anchor) {
      const target = document.getElementById(route.anchor);
      if (target) {
        target.scrollIntoView();
      }
    }
  }, [route]);

  const navigate = useCallback((nextHash: string) => {
    const normalized = nextHash === "#" ? "" : nextHash;
    if (typeof window !== "undefined") {
      if (normalized) {
        window.location.hash = normalized;
      } else {
        window.history.pushState(null, "", `${window.location.pathname}${window.location.search}`);
        setHash("");
        window.scrollTo({ top: 0 });
      }
    }
  }, []);

  const openLightbox = useCallback((shotId: string) => {
    const idx = SHOWCASE_SCREENSHOTS.findIndex((s) => s.id === shotId);
    if (idx >= 0) setLightboxIndex(idx);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-page text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-[13px] focus:font-medium focus:text-on-accent"
      >
        Skip to content
      </a>

      <SiteHeader
        theme={theme}
        activeRoute={route.view}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onNavigate={navigate}
      />

      <main id="main-content" className="flex-1">
        {route.view === "docs" ? (
          <DocsView
            sectionId={route.docsSection}
            onSelectSection={(sec) => navigate(`#docs/${sec}`)}
            onBackToOverview={() => navigate("#")}
          />
        ) : (
          <>
            <HeroSection onNavigate={navigate} />
            <FeaturesSection />
            <ScreenshotsSection onOpenLightbox={openLightbox} />
            <McpSection />
            <QuickStartSection onNavigate={navigate} />
          </>
        )}
      </main>

      <SiteFooter onNavigate={navigate} />

      <LightboxModal
        screenshots={SHOWCASE_SCREENSHOTS}
        activeIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onSelectIndex={setLightboxIndex}
      />
    </div>
  );
}
