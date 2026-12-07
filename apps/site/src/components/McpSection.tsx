import { useState } from "react";
import { MCP_CLI_SNIPPET, MCP_JSON_SNIPPET } from "../data/siteContent";
import { CodeSnippetBlock } from "./CodeSnippetBlock";
import { McpToolsTable } from "./McpToolsTable";

export function McpSection() {
  const [clientMode, setClientMode] = useState<"json" | "cli">("json");

  return (
    <section id="mcp" className="border-t border-line bg-side/50 py-16">
      <div className="mx-auto max-w-6xl space-y-8 px-4 sm:px-6">
        <div className="max-w-2xl space-y-2">
          <h2 className="text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-3xl">
            Embedded MCP server for AI agents
          </h2>
          <p className="text-[15px] leading-relaxed text-ink-2">
            Connect Cursor, Claude Desktop, Claude Code, or Antigravity directly to{" "}
            <code className="rounded bg-soft px-1.5 py-0.5 font-mono text-[13px] text-ink">/mcp</code> over Streamable HTTP.
            Curate thousands of GitHub Stars in bounded FTS5 batches with overwrite protection and atomic YAML write-back.
          </p>
        </div>

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-5">
            <div role="tablist" aria-label="MCP client setup format" className="inline-flex rounded-lg border border-line bg-card p-0.5">
              <button
                type="button"
                role="tab"
                aria-selected={clientMode === "json"}
                onClick={() => setClientMode("json")}
                className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors duration-150 ${
                  clientMode === "json" ? "bg-accent/[.12] text-ink" : "text-muted hover:text-ink"
                }`}
              >
                JSON Config
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={clientMode === "cli"}
                onClick={() => setClientMode("cli")}
                className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors duration-150 ${
                  clientMode === "cli" ? "bg-accent/[.12] text-ink" : "text-muted hover:text-ink"
                }`}
              >
                Claude Code CLI
              </button>
            </div>

            {clientMode === "json" ? (
              <CodeSnippetBlock label="mcpServers JSON" code={MCP_JSON_SNIPPET} />
            ) : (
              <CodeSnippetBlock label="Claude Code CLI" code={MCP_CLI_SNIPPET} />
            )}

            <p className="text-[13px] text-muted">
              Protected by the same <code className="font-mono text-[12px]">AUTH_TOKEN</code> Bearer header when authentication is enabled.
            </p>
          </div>

          <div className="lg:col-span-7">
            <McpToolsTable />
          </div>
        </div>
      </div>
    </section>
  );
}
