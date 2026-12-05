import { useRef } from "react";
import type { MouseEvent } from "react";

/**
 * Dismisses an overlay only when both pointer press and release/click occur directly
 * on the backdrop, preventing accidental closes during text-selection drags.
 */
export function useBackdropDismiss(onClose: () => void) {
  const startedOnBackdropRef = useRef(false);

  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    startedOnBackdropRef.current = e.target === e.currentTarget;
  };

  const onMouseUp = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) {
      startedOnBackdropRef.current = false;
    }
  };

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const shouldClose = startedOnBackdropRef.current && e.target === e.currentTarget;
    startedOnBackdropRef.current = false;
    if (shouldClose) {
      onClose();
    }
  };

  return { onMouseDown, onMouseUp, onClick };
}
