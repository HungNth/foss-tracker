import { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";
import { useBackdropDismiss } from "./useBackdropDismiss";
import { useBodyScrollLock } from "./useBodyScrollLock";
import { useOverlayPresence } from "./useOverlayPresence";

const CONFIRM_MODAL_EXIT_MS = 150;

interface ConfirmDeleteRepoModalProps {
  open: boolean;
  repoFullName: string;
  isStarred: boolean;
  busy: boolean;
  errorMsg: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Animated confirmation modal protecting Tracked Repo deletion inside DetailDrawer.
 * Captures Escape before parent drawer listeners so cancelling preserves drawer state.
 */
export function ConfirmDeleteRepoModal({
  open,
  repoFullName,
  isStarred,
  busy,
  errorMsg,
  onCancel,
  onConfirm,
}: ConfirmDeleteRepoModalProps) {
  const { mounted, phase } = useOverlayPresence(open, CONFIRM_MODAL_EXIT_MS);
  useBodyScrollLock(open);

  const backdropHandlers = useBackdropDismiss(() => {
    if (!busy) {
      onCancel();
    }
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!busy) {
          onCancel();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [open, busy, onCancel]);

  if (!mounted) {
    return null;
  }

  const isOpenVisual = phase === "open";
  const isClosing = phase === "closing";

  return (
    <div
      data-state={phase}
      onMouseDown={(e) => {
        e.stopPropagation();
        backdropHandlers.onMouseDown(e);
      }}
      onMouseUp={(e) => {
        e.stopPropagation();
        backdropHandlers.onMouseUp(e);
      }}
      onClick={(e) => {
        e.stopPropagation();
        backdropHandlers.onClick(e);
      }}
      className={`fixed inset-0 z-[60] flex items-center justify-center overflow-hidden overscroll-none bg-black/55 p-4 transition-opacity ${
        isOpenVisual ? "opacity-100 duration-200 ease-out" : "opacity-0 duration-150 ease-in"
      } ${isClosing ? "pointer-events-none" : ""}`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Confirm delete repository"
        className={`pop-surface w-full max-w-md overflow-hidden rounded-2xl border border-line bg-card p-5 will-change-transform transition-[opacity,transform] ${
          isOpenVisual
            ? "translate-y-0 scale-100 opacity-100 duration-200 ease-out"
            : "translate-y-2 scale-[0.985] opacity-0 duration-150 ease-in"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-down/15 text-down">
              <AlertTriangle size={18} strokeWidth={1.6} />
            </span>
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-ink">Delete repository?</h3>
              <p className="mt-1 break-all font-mono text-[13px] font-medium text-ink">{repoFullName}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cancel delete"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg p-1 text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.95] disabled:opacity-50 disabled:active:scale-100"
          >
            <X size={17} />
          </button>
        </div>

        <div className="mt-3 space-y-1.5 text-[13px] leading-relaxed text-ink-2">
          <p>Removes this Tracked Repo and its local Update history from FOSS Tracker.</p>
          <p className="text-[12px] text-muted">
            {isStarred
              ? "Because this repository is starred on GitHub, the next Sync Run will re-import it unless you use Exclude."
              : "If this repository is starred on GitHub, the next Sync Run will re-import it unless you use Exclude."}
          </p>
        </div>

        {errorMsg && (
          <p role="alert" className="mt-3 rounded-lg border border-down/30 bg-down/10 px-3 py-2 text-[12px] text-down">
            {errorMsg}
          </p>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg border border-line bg-page px-3 py-1.5 text-[12px] font-medium text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="rounded-lg bg-down px-3 py-1.5 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
          >
            {busy ? "Deleting…" : "Delete repo"}
          </button>
        </div>
      </div>
    </div>
  );
}
