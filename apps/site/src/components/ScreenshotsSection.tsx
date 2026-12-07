import { useMemo, useState } from "react";
import { Maximize2 } from "lucide-react";
import {
  SCREENSHOT_CATEGORIES,
  SHOWCASE_SCREENSHOTS,
  type ScreenshotCategory,
  type ShowcaseScreenshot,
} from "../data/screenshots";

interface ScreenshotsSectionProps {
  onOpenLightbox: (shotId: string) => void;
}

export function ScreenshotsSection({ onOpenLightbox }: ScreenshotsSectionProps) {
  const [category, setCategory] = useState<"all" | ScreenshotCategory>("all");

  const visibleShots = useMemo(
    () => (category === "all" ? SHOWCASE_SCREENSHOTS : SHOWCASE_SCREENSHOTS.filter((s) => s.category === category)),
    [category]
  );

  return (
    <section id="screenshots" className="border-t border-line py-16">
      <div className="mx-auto max-w-6xl space-y-8 px-4 sm:px-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-3xl">
              Every screen and workflow
            </h2>
            <p className="text-[15px] text-ink-2">
              Twelve HiDPI captures taken deterministically against the real FOSS Tracker binary. Click any screenshot to inspect full resolution.
            </p>
          </div>

          <div role="group" aria-label="Filter screenshots by category" className="flex flex-wrap gap-1.5">
            {SCREENSHOT_CATEGORIES.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(cat.id)}
                  className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors duration-150 ${
                    active
                      ? "border-accent/40 bg-accent/[.10] text-ink"
                      : "border-line bg-card text-ink-2 hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {visibleShots.map((shot: ShowcaseScreenshot) => (
            <button
              key={shot.id}
              type="button"
              data-testid={`gallery-card-${shot.id}`}
              onClick={() => onOpenLightbox(shot.id)}
              className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-card text-left card-surface transition-colors duration-150 hover:border-line-strong"
            >
              <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3.5">
                <div className="space-y-1">
                  <h3 className="text-[14px] font-semibold text-ink">{shot.title}</h3>
                  <p className="text-[13px] leading-snug text-ink-2">{shot.caption}</p>
                </div>
                <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-soft text-muted transition-colors duration-150 group-hover:text-ink">
                  <Maximize2 size={13} />
                </span>
              </div>

              <div className="flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-page">
                {shot.isMobile ? (
                  <div className="flex h-full w-full items-center justify-center bg-soft/40 py-3">
                    <img
                      src={`./screenshots/${shot.file}`}
                      alt={shot.title}
                      width={shot.width}
                      height={shot.height}
                      loading="lazy"
                      className="h-full w-auto rounded-xl border border-line-strong object-contain pop-surface"
                    />
                  </div>
                ) : (
                  <img
                    src={`./screenshots/${shot.file}`}
                    alt={shot.title}
                    width={shot.width}
                    height={shot.height}
                    loading="lazy"
                    className="h-full w-full object-cover object-top"
                  />
                )}
              </div>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
