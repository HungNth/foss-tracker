import { ArrowRight } from "lucide-react";
import { BACKUP_QUICKSTART_SNIPPET, DOCKER_QUICKSTART_SNIPPET, EXTENSION_BUILD_SNIPPET } from "../data/siteContent";
import { CodeSnippetBlock } from "./CodeSnippetBlock";

interface QuickStartSectionProps {
  onNavigate: (hash: string) => void;
}

export function QuickStartSection({ onNavigate }: QuickStartSectionProps) {
  return (
    <section id="quickstart" className="border-t border-line py-16">
      <div className="mx-auto max-w-6xl space-y-8 px-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-3xl">
              Quick start
            </h2>
            <p className="text-[15px] text-ink-2">
              Run the Docker container in under a minute, then optionally load the Manifest V3 New Tab Browser Extension.
            </p>
          </div>
          <a
            href="#docs/deployment"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("#docs/deployment");
            }}
            className="inline-flex items-center gap-1.5 text-[14px] font-medium text-accent hover:underline"
          >
            <span>Full Deployment Docs</span>
            <ArrowRight size={15} />
          </a>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-3">
            <h3 className="text-[16px] font-semibold text-ink">1. Docker Compose Server (GHCR)</h3>
            <p className="text-[14px] text-ink-2">
              Pulls <code className="font-mono text-[12px]">ghcr.io/hungnth/foss-tracker</code> directly without cloning the repo. Persists SQLite data in <code className="font-mono text-[12px]">./data/foss-tracker.db</code> and live config in <code className="font-mono text-[12px]">./config</code>.
            </p>
            <CodeSnippetBlock label="Shell — Docker Compose (GHCR)" code={DOCKER_QUICKSTART_SNIPPET} />
          </div>

          <div className="space-y-3">
            <h3 className="text-[16px] font-semibold text-ink">2. Chrome Extension (Optional)</h3>
            <p className="text-[14px] text-ink-2">
              Download{" "}
              <a
                href="https://github.com/HungNth/foss-tracker/releases/latest/download/foss-tracker-extension-chrome.zip"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[12px] text-accent hover:underline"
              >
                foss-tracker-extension-chrome.zip
              </a>{" "}
              from GitHub Releases, unzip it, enable Developer mode on <code className="font-mono text-[12px]">chrome://extensions</code>, click <strong>Load unpacked</strong>, and sign in with your <strong>Server URL</strong> and <strong>Access token (AUTH_TOKEN)</strong> (stored locally in <code className="font-mono text-[12px]">chrome.storage.local</code>).
            </p>
            <CodeSnippetBlock label="Shell — Chrome Extension (GitHub Release)" code={EXTENSION_BUILD_SNIPPET} />
          </div>
        </div>

        <div className="space-y-3 border-t border-line pt-6">
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-[16px] font-semibold text-ink">3. Automated Backups with rclone (Optional)</h3>
            <a
              href="#docs/backups"
              onClick={(e) => {
                e.preventDefault();
                onNavigate("#docs/backups");
              }}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
            >
              <span>Backup &amp; Restore Docs</span>
              <ArrowRight size={14} aria-hidden="true" />
            </a>
          </div>
          <p className="text-[14px] text-ink-2">
            Download <code className="font-mono text-[12px]">scripts/backup.sh</code> beside{" "}
            <code className="font-mono text-[12px]">docker-compose.yml</code> and{" "}
            <code className="font-mono text-[12px]">.env</code> to archive{" "}
            <code className="font-mono text-[12px]">./data</code> and{" "}
            <code className="font-mono text-[12px]">./config</code> into{" "}
            <code className="font-mono text-[12px]">./backups/</code>, upload to an{" "}
            <code className="font-mono text-[12px]">rclone crypt</code> remote with local and remote retention, and receive standalone Telegram alerts on failures.
          </p>
          <CodeSnippetBlock label="Shell: Automated Backups (rclone)" code={BACKUP_QUICKSTART_SNIPPET} />
        </div>
      </div>
    </section>
  );
}
