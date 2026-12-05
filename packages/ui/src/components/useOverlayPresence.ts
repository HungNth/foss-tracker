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
  const phaseRef = useRef<OverlayPhase>(phase);
  phaseRef.current = phase;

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
    const current = phaseRef.current;

    if (open) {
      if (reduced) {
        phaseRef.current = "open";
        setPhase("open");
        return clearScheduled;
      }
      if (current === "open" || current === "closing") {
        phaseRef.current = "open";
        setPhase("open");
        return clearScheduled;
      }
      phaseRef.current = "entering";
      setPhase("entering");
      raf1Ref.current = requestAnimationFrame(() => {
        raf1Ref.current = null;
        raf2Ref.current = requestAnimationFrame(() => {
          raf2Ref.current = null;
          phaseRef.current = "open";
          setPhase("open");
        });
      });
    } else {
      if (current === "closed") {
        return clearScheduled;
      }
      if (reduced) {
        phaseRef.current = "closed";
        setPhase("closed");
        return clearScheduled;
      }
      phaseRef.current = "closing";
      setPhase("closing");
      exitTimerRef.current = setTimeout(() => {
        exitTimerRef.current = null;
        phaseRef.current = "closed";
        setPhase("closed");
      }, exitMs);
    }

    return clearScheduled;
  }, [open, exitMs]);

  return {
    mounted: phase !== "closed",
    phase,
  };
}
