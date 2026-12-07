import { useState } from "react";
import { ArrowRight, Moon, Sun } from "lucide-react";
import { REPO_URL } from "../data/siteContent";

interface HeroSectionProps {
  onNavigate: (hash: string) => void;
}

export function HeroSection({ onNavigate }: HeroSectionProps) {
  const [previewTheme, setPreviewTheme] = useState<"dark" | "light">("dark");

  const previewSrc =
    previewTheme === "dark"
      ? "./screenshots/01-dashboard-cards-dark.png"
      : "./screenshots/02-dashboard-cards-light.png";

  return (
    <section className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pt-16">
      <div className="max-w-3xl space-y-5">
        <h1 className="text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-5xl sm:leading-[1.1]">
          Track GitHub releases, commits, and gists without star noise.
        </h1>
        <p className="text-[16px] leading-relaxed text-ink-2 sm:text-[18px]">
          Self-hosted in one Go binary backed by SQLite WAL and FTS5. Organize repositories by{" "}
          <strong className="font-medium text-ink">Group</strong>,{" "}
          <strong className="font-medium text-ink">Priority</strong>, and{" "}
          <strong className="font-medium text-ink">Track Mode</strong>, route Telegram alerts per rule, and let AI agents
          curate thousands of stars over the embedded <code className="rounded bg-soft px-1.5 py-0.5 font-mono text-[14px] text-ink">/mcp</code> server.
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <a
            href="#quickstart"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("#quickstart");
            }}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-medium text-on-accent transition-opacity duration-150 hover:opacity-90 active:scale-[0.98]"
          >
            <span>Get Started</span>
            <ArrowRight size={15} strokeWidth={1.7} />
          </a>

          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-[14px] font-medium text-ink transition-colors duration-150 hover:border-line-strong hover:bg-soft"
          >
            <span>View on GitHub</span>
          </a>
        </div>
      </div>

      <div className="mt-10 overflow-hidden rounded-2xl border border-line bg-card pop-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-side px-4 py-2.5">
          <p className="text-[12px] font-medium text-ink-2">
            Web Dashboard Preview · {previewTheme === "dark" ? "Dark Theme (Default)" : "Light Theme"}
          </p>
          <div role="group" aria-label="Hero dashboard preview theme" className="inline-flex rounded-lg border border-line bg-card p-0.5">
            <button
              type="button"
              aria-label="Dark preview"
              aria-pressed={previewTheme === "dark"}
              onClick={() => setPreviewTheme("dark")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 ${
                previewTheme === "dark" ? "bg-accent/[.12] text-ink" : "text-muted hover:text-ink"
              }`}
            >
              <Moon size={13} />
              <span>Dark</span>
            </button>
            <button
              type="button"
              aria-label="Light preview"
              aria-pressed={previewTheme === "light"}
              onClick={() => setPreviewTheme("light")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 ${
                previewTheme === "light" ? "bg-accent/[.12] text-ink" : "text-muted hover:text-ink"
              }`}
            >
              <Sun size={13} />
              <span>Light</span>
            </button>
          </div>
        </div>
        <img
          data-testid="hero-preview-image"
          src={previewSrc}
          alt={`FOSS Tracker dashboard Cards view in ${previewTheme} theme`}
          width={2880}
          height={1800}
          fetchPriority="high"
          className="block aspect-[16/10] w-full bg-page object-cover object-top"
        />
      </div>
    </section>
  );
}
