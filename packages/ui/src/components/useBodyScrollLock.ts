import { useEffect } from "react";

let lockCount = 0;
let prevHtmlOverflow = "";
let prevBodyOverflow = "";
let prevBodyPaddingRight = "";

/**
 * Reference-counted background scroll lock for drawers and modals.
 * Locks root scrolling with scrollbar-width compensation and restores prior inline styles when all overlays close.
 */
export function useBodyScrollLock(active = true): void {
  useEffect(() => {
    if (!active || typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const html = document.documentElement;
    const body = document.body;

    if (lockCount === 0) {
      prevHtmlOverflow = html.style.overflow;
      prevBodyOverflow = body.style.overflow;
      prevBodyPaddingRight = body.style.paddingRight;

      const gutter = getComputedStyle(html).scrollbarGutter ?? "";
      const scrollbarWidth = gutter.includes("stable") ? 0 : Math.max(0, window.innerWidth - html.clientWidth);
      if (scrollbarWidth > 0) {
        const currentPadding = Number.parseFloat(getComputedStyle(body).paddingRight) || 0;
        body.style.paddingRight = `${currentPadding + scrollbarWidth}px`;
      }
      html.style.overflow = "hidden";
      body.style.overflow = "hidden";
    }
    lockCount += 1;

    return () => {
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) {
        html.style.overflow = prevHtmlOverflow;
        body.style.overflow = prevBodyOverflow;
        body.style.paddingRight = prevBodyPaddingRight;
      }
    };
  }, [active]);
}
