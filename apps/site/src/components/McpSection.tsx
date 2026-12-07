import { McpClientTabs } from "./McpClientTabs";
import { McpToolsTable } from "./McpToolsTable";

export function McpSection() {
  return (
    <section id="mcp" className="border-t border-line bg-side/50 py-16">
      <div className="mx-auto max-w-6xl space-y-8 px-4 sm:px-6">
        <div className="max-w-2xl space-y-2">
          <h2 className="text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-3xl">
            Embedded MCP server for AI agents
          </h2>
          <p className="text-[15px] leading-relaxed text-ink-2">
            Connect Antigravity, Codex CLI, Claude Code, Claude Desktop, or Cursor directly to{" "}
            <code className="rounded bg-soft px-1.5 py-0.5 font-mono text-[13px] text-ink">/mcp</code> over Streamable HTTP.
            Curate thousands of GitHub Stars in bounded FTS5 batches with overwrite protection and atomic YAML write-back.
          </p>
        </div>

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <McpClientTabs />
          </div>

          <div className="lg:col-span-7">
            <McpToolsTable />
          </div>
        </div>
      </div>
    </section>
  );
}
