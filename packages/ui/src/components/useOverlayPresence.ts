import { useEffect, useRef, useState } from "react";

export type OverlayPhase = "closed" | "entering" | "open" | "closing";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Manages mount lifetime and GPU-friendly enter/exit transition phases for drawers and modals.
 * Respects `prefers-reduced-motion: reduce` by bypassing transition delays.
 */
export function useOverlayPresence(
  open: boolean,
  exitMs: number
): { mounted: boolean; phase: OverlayPhase } {
  const [phase, setPhase] = useState<OverlayPhase>(() =>
    open ? (prefersReducedMotion() ? "open" : "entering") : "closed"
  );
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);

  useEffect(() => {
    const clearScheduled = () => {
      if (exitTimerRef.current !== null) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      if (raf1Ref.current !== null) {
        cancelAnimationFrame(raf1Ref.current);
        raf1Ref.current = null;
      }
      if (raf2Ref.current !== null) {
        cancelAnimationFrame(raf2Ref.current);
        raf2Ref.current = null;
      }
    };

    clearScheduled();
    const reduced = prefersReducedMotion();

    if (open) {
      if (reduced) {
        setPhase("open");
        return clearScheduled;
      }
      setPhase((prev) => (prev === "open" ? "open" : prev === "closing" ? "open" : "entering"));
      raf1Ref.current = requestAnimationFrame(() => {
        raf1Ref.current = null;
        raf2Ref.current = requestAnimationFrame(() => {
          raf2Ref.current = null;
          setPhase("open");
        });
      });
    } else {
      if (reduced) {
        setPhase("closed");
        return clearScheduled;
      }
      setPhase((prev) => {
        if (prev === "closed") return "closed";
        exitTimerRef.current = setTimeout(() => {
          exitTimerRef.current = null;
          setPhase("closed");
        }, exitMs);
        return "closing";
      });
    }

    return clearScheduled;
  }, [open, exitMs]);

  return {
    mounted: phase !== "closed",
    phase,
  };
}
