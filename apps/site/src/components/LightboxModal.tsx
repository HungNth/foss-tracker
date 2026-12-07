import { useEffect } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useBackdropDismiss } from "@foss-tracker/ui/useBackdropDismiss";
import { useBodyScrollLock } from "@foss-tracker/ui/useBodyScrollLock";
import type { ShowcaseScreenshot } from "../data/screenshots";

interface LightboxModalProps {
  screenshots: ShowcaseScreenshot[];
  activeIndex: number | null;
  onClose: () => void;
  onSelectIndex: (index: number) => void;
}

export function LightboxModal({ screenshots, activeIndex, onClose, onSelectIndex }: LightboxModalProps) {
  const isOpen = activeIndex !== null && activeIndex >= 0 && activeIndex < screenshots.length;
  const activeShot = isOpen ? screenshots[activeIndex] : null;
  const backdrop = useBackdropDismiss(onClose);

  useBodyScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen || activeIndex === null) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowRight") {
        onSelectIndex((activeIndex + 1) % screenshots.length);
      } else if (e.key === "ArrowLeft") {
        onSelectIndex((activeIndex - 1 + screenshots.length) % screenshots.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeIndex, isOpen, onClose, onSelectIndex, screenshots.length]);

  if (!activeShot || activeIndex === null) return null;

  const goPrev = () => onSelectIndex((activeIndex - 1 + screenshots.length) % screenshots.length);
  const goNext = () => onSelectIndex((activeIndex + 1) % screenshots.length);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Screenshot preview: ${activeShot.title}`}
      onMouseDown={backdrop.onMouseDown}
      onMouseUp={backdrop.onMouseUp}
      onClick={backdrop.onClick}
      className="fixed inset-0 z-50 flex items-center justify-center overscroll-none bg-black/80 p-3 sm:p-6"
    >
      <div className="pop-surface flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-card">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-[14px] font-semibold text-ink sm:text-[15px]">{activeShot.title}</h3>
            <p className="truncate text-[12px] text-ink-2">{activeShot.caption}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="tnum rounded-md border border-line bg-soft px-2 py-1 text-[12px] font-medium text-ink-2">
              {activeIndex + 1} / {screenshots.length}
            </span>
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous screenshot"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-page text-ink-2 hover:border-line-strong hover:text-ink"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Next screenshot"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-page text-ink-2 hover:border-line-strong hover:text-ink"
            >
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-page text-ink-2 hover:border-line-strong hover:text-ink"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto overscroll-contain bg-page p-3 sm:p-4">
          <img
            src={`./screenshots/${activeShot.file}`}
            alt={activeShot.title}
            width={activeShot.width}
            height={activeShot.height}
            className={
              activeShot.isMobile
                ? "max-h-[76vh] w-auto rounded-2xl border border-line-strong object-contain pop-surface"
                : "max-h-[76vh] w-auto rounded-lg border border-line object-contain"
            }
          />
        </div>
      </div>
    </div>
  );
}
