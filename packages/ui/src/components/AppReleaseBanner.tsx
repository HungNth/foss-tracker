import { useEffect, useRef, useState } from "react";
import { ArrowUpCircle, Check, Copy, ExternalLink, X } from "lucide-react";
import type { AppReleaseStatus } from "../types";
import { copyTextToClipboard, safeHttpsUrl } from "../utils";

export const APP_UPGRADE_CMD = "docker compose pull && docker compose up -d";

interface AppReleaseBannerProps {
  appRelease?: AppReleaseStatus;
  dismissedVersion?: string;
  onDismiss: (version: string) => void;
}

export function AppReleaseBanner({
  appRelease,
  dismissedVersion,
  onDismiss,
}: AppReleaseBannerProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [appRelease?.latest_version]);

  if (!appRelease?.update_available || !appRelease.latest_version) {
    return null;
  }
  if (dismissedVersion && dismissedVersion === appRelease.latest_version) {
    return null;
  }

  const safeReleaseUrl = safeHttpsUrl(appRelease.release_url);

  const handleCopyCommand = async () => {
    const ok = await copyTextToClipboard(APP_UPGRADE_CMD);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1600);
  };

  return (
    <div
      role="status"
      data-testid="app-release-banner"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/30 bg-accent/[.08] px-4 py-2.5 text-[13px] text-ink"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ArrowUpCircle size={16} strokeWidth={1.5} className="shrink-0 text-accent" aria-hidden="true" />
        <span className="font-medium">New version available:</span>
        <span className="font-mono text-[12px] text-ink-2 tnum">
          {appRelease.current_version} → {appRelease.latest_version}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {safeReleaseUrl && (
          <a
            href={safeReleaseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-line bg-card px-2.5 py-1 text-[12px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98]"
          >
            <span>View release</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
        <button
          type="button"
          onClick={() => void handleCopyCommand()}
          title={APP_UPGRADE_CMD}
          className="inline-flex items-center gap-1 rounded-md border border-line bg-card px-2.5 py-1 text-[12px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98]"
        >
          {copied ? (
            <Check size={12} className="text-up" aria-hidden="true" />
          ) : (
            <Copy size={12} aria-hidden="true" />
          )}
          <span>{copied ? "Copied" : "Copy upgrade cmd"}</span>
        </button>
        <button
          type="button"
          onClick={() => onDismiss(appRelease.latest_version!)}
          aria-label={`Dismiss ${appRelease.latest_version} update`}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] text-ink-2 transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.98]"
        >
          <X size={13} aria-hidden="true" />
          <span>Dismiss</span>
        </button>
      </div>
    </div>
  );
}
