import { ArrowLeft, ExternalLink } from "lucide-react";
import {
  BACKUP_DOWNLOAD_SNIPPET,
  BACKUP_NOTES,
  BACKUP_RESTORE_SNIPPET,
  BACKUP_RUN_SNIPPET,
  DEPLOY_OPS_SNIPPET,
  DOC_ADRS,
  DOCS_SECTIONS,
  ENV_VARS,
  FULL_CONFIG_EXAMPLE,
  NOTIFICATION_RULE_NOTES,
  type DocsSectionId,
} from "../data/docs";
import {
  DOCKER_QUICKSTART_SNIPPET,
  EXTENSION_BUILD_SNIPPET,
  MCP_TOOLS,
  REPO_URL,
} from "../data/siteContent";
import { CodeSnippetBlock } from "./CodeSnippetBlock";
import { McpClientTabs } from "./McpClientTabs";
import { McpToolsTable } from "./McpToolsTable";

interface DocsViewProps {
  sectionId: string;
  onSelectSection: (section: DocsSectionId) => void;
  onBackToOverview: () => void;
}

function normalizeSection(raw: string): DocsSectionId {
  const match = DOCS_SECTIONS.find((s) => s.id === raw);
  return match ? match.id : "deployment";
}

export function DocsView({ sectionId, onSelectSection, onBackToOverview }: DocsViewProps) {
  const activeId = normalizeSection(sectionId);
  const activeMeta = DOCS_SECTIONS.find((s) => s.id === activeId)!;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-5">
        <div>
          <button
            type="button"
            onClick={onBackToOverview}
            className="mb-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
          >
            <ArrowLeft size={14} />
            <span>Back to Overview</span>
          </button>
          <p className="text-[13px] text-muted">FOSS Tracker Documentation</p>
        </div>

        <a
          href={`${REPO_URL}/blob/main/config/config.yaml.example`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] font-medium text-ink-2 hover:border-line-strong hover:text-ink"
        >
          <span>config.yaml.example</span>
          <ExternalLink size={13} />
        </a>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          <nav
            aria-label="Documentation sections"
            className="flex flex-wrap gap-1.5 lg:sticky lg:top-20 lg:flex-col lg:rounded-2xl lg:border lg:border-line lg:bg-side lg:p-2"
          >
            {DOCS_SECTIONS.map((sec) => {
              const active = sec.id === activeId;
              return (
                <button
                  key={sec.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelectSection(sec.id)}
                  className={`rounded-xl px-3 py-2 text-left text-[13px] font-medium transition-colors duration-150 ${
                    active
                      ? "bg-accent/[.10] text-ink ring-1 ring-inset ring-accent/25"
                      : "border border-line bg-card text-ink-2 hover:bg-soft hover:text-ink lg:border-transparent lg:bg-transparent"
                  }`}
                >
                  {sec.navLabel}
                </button>
              );
            })}
          </nav>
        </aside>

        <article className="space-y-6 lg:col-span-9">
          <header className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-3xl">{activeMeta.title}</h1>
            <p className="text-[15px] leading-relaxed text-ink-2">{activeMeta.summary}</p>
          </header>

          {activeId === "deployment" && (
            <div className="space-y-6">
              <div className="rounded-xl border border-line bg-card p-5 space-y-2">
                <h2 className="text-[16px] font-semibold text-ink">Prerequisites</h2>
                <ul className="space-y-1.5 text-[14px] text-ink-2">
                  <li>
                    • Docker and Docker Compose v2 (pulls prebuilt multi-arch images from{" "}
                    <code className="font-mono text-[12px]">ghcr.io/hungnth/foss-tracker</code>, storing data in{" "}
                    <code className="font-mono text-[12px]">./data</code> and config in{" "}
                    <code className="font-mono text-[12px]">./config</code>).
                  </li>
                  <li>
                    • A GitHub Personal Access Token (<code className="font-mono text-[12px]">GITHUB_TOKEN</code>) with
                    read-only access to public repositories (and starred repositories if using Stars sync).
                  </li>
                </ul>
              </div>
              <CodeSnippetBlock label="1. First-Time Setup" code={DOCKER_QUICKSTART_SNIPPET} />
              <CodeSnippetBlock label="2. Health Check, Sync Run & Upgrade" code={DEPLOY_OPS_SNIPPET} />
              <CodeSnippetBlock label="3. Chrome Extension (GitHub Release ZIP)" code={EXTENSION_BUILD_SNIPPET} />
              <div className="flex flex-col gap-3 rounded-xl border border-line bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <h2 className="text-[15px] font-semibold text-ink">4. Automated Backups with rclone</h2>
                  <p className="text-[14px] text-ink-2">
                    Schedule off-site <code className="font-mono text-[12px]">.tar.gz</code> backups of{" "}
                    <code className="font-mono text-[12px]">.env</code>,{" "}
                    <code className="font-mono text-[12px]">./data</code>, and{" "}
                    <code className="font-mono text-[12px]">./config</code> with retention and Telegram alerts.
                  </p>
                </div>
                <a
                  href="#docs/backups"
                  onClick={(e) => {
                    e.preventDefault();
                    onSelectSection("backups");
                  }}
                  className="shrink-0 text-[13px] font-medium text-accent hover:underline"
                >
                  Open Automated Backups
                </a>
              </div>
            </div>
          )}

          {activeId === "config" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-card p-4 space-y-1.5">
                  <h2 className="text-[15px] font-semibold text-ink">Host → Server Reconciliation</h2>
                  <p className="text-[14px] text-ink-2">
                    Edit <code className="font-mono text-[12px]">config/config.yaml</code> directly on your host. Valid saves apply within ~1s without container restarts; invalid YAML preserves existing SQLite state.
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-card p-4 space-y-1.5">
                  <h2 className="text-[15px] font-semibold text-ink">UI &amp; MCP → Host Write-Back</h2>
                  <p className="text-[14px] text-ink-2">
                    Group updates, Priority overrides, Track Mode changes, Excluded Repos, and MCP batch curation write atomically back to disk.
                  </p>
                </div>
              </div>
              <CodeSnippetBlock label="config/config.yaml" code={FULL_CONFIG_EXAMPLE} />
            </div>
          )}

          {activeId === "notifications" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {NOTIFICATION_RULE_NOTES.map((note) => (
                <div key={note.title} className="rounded-xl border border-line bg-card p-5 space-y-2 card-surface">
                  <h2 className="text-[15px] font-semibold text-ink">{note.title}</h2>
                  <p className="text-[14px] leading-relaxed text-ink-2">{note.detail}</p>
                </div>
              ))}
            </div>
          )}

          {activeId === "backups" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {BACKUP_NOTES.map((note) => (
                  <div key={note.title} className="rounded-xl border border-line bg-card p-5 space-y-2 card-surface">
                    <h2 className="text-[15px] font-semibold text-ink">{note.title}</h2>
                    <p className="text-[14px] leading-relaxed text-ink-2">{note.detail}</p>
                  </div>
                ))}
              </div>
              <CodeSnippetBlock label="1. Download & Configure backup.sh" code={BACKUP_DOWNLOAD_SNIPPET} />
              <CodeSnippetBlock label="2. Run Manually & Schedule Cron" code={BACKUP_RUN_SNIPPET} />
              <CodeSnippetBlock label="3. Restore from Archive" code={BACKUP_RESTORE_SNIPPET} />
              <a
                href={`${REPO_URL}/blob/main/scripts/backup.sh`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-line bg-card px-4 py-3 text-[14px] font-medium text-ink hover:border-line-strong hover:bg-soft"
              >
                <span>View scripts/backup.sh on GitHub</span>
                <ExternalLink size={14} aria-hidden="true" className="text-muted" />
              </a>
            </div>
          )}

          {activeId === "mcp" && (
            <div className="space-y-6">
              <McpClientTabs />
              <McpToolsTable heading={`Embedded MCP Server Tools (${MCP_TOOLS.length})`} />
            </div>
          )}

          {activeId === "env" && (
            <div className="overflow-x-auto rounded-xl border border-line bg-card card-surface">
              <table className="w-full min-w-[560px] border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-soft/60 text-ink-2">
                    <th className="px-4 py-2.5 font-medium">Variable</th>
                    <th className="px-4 py-2.5 font-medium">Default</th>
                    <th className="px-4 py-2.5 font-medium">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {ENV_VARS.map((v) => (
                    <tr key={v.name}>
                      <td className="px-4 py-2.5 font-mono font-medium text-ink">{v.name}</td>
                      <td className="px-4 py-2.5 font-mono text-muted">{v.defaultVal}</td>
                      <td className="px-4 py-2.5 text-ink-2">{v.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeId === "architecture" && (
            <div className="space-y-6">
              <div className="rounded-xl border border-line bg-card p-5 space-y-2">
                <h2 className="text-[16px] font-semibold text-ink">System Architecture</h2>
                <p className="text-[14px] leading-relaxed text-ink-2">
                  FOSS Tracker compiles a pure-Go HTTP server embedding built web assets alongside a SQLite WAL + FTS5 datastore, GraphQL/REST GitHub sync engine, two-way config coordinator, Telegram notification dispatcher, and Streamable HTTP MCP server. A shared TypeScript UI package drives both the Web Dashboard and the Manifest V3 Browser Extension.
                </p>
              </div>

              <div className="space-y-3">
                <h2 className="text-[16px] font-semibold text-ink">Domain Terminology</h2>
                <a
                  href={`${REPO_URL}/blob/main/GLOSSARY.md`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between rounded-xl border border-line bg-card px-4 py-3 text-[14px] font-medium text-ink hover:border-line-strong hover:bg-soft"
                >
                  <span>Domain Glossary (GLOSSARY.md)</span>
                  <ExternalLink size={14} className="text-muted" />
                </a>
              </div>

              <div className="space-y-3">
                <h2 className="text-[16px] font-semibold text-ink">Architecture Decision Records</h2>
                <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card card-surface">
                  {DOC_ADRS.map((adr) => (
                    <a
                      key={adr.id}
                      href={adr.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-3 px-4 py-3 text-[14px] text-ink-2 hover:bg-soft hover:text-ink"
                    >
                      <span>
                        <strong className="font-mono text-[13px] text-accent">{adr.id}</strong> — {adr.title}
                      </span>
                      <ExternalLink size={14} className="shrink-0 text-muted" />
                    </a>
                  ))}
                </div>
              </div>
            </div>
          )}
        </article>
      </div>
    </div>
  );
}
