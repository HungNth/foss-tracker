import { MCP_TOOLS } from "../data/siteContent";

interface McpToolsTableProps {
  heading?: string;
}

export function McpToolsTable({ heading }: McpToolsTableProps) {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-card card-surface">
      <div className="border-b border-line bg-soft/60 px-4 py-2.5 text-[12px] font-medium text-ink-2">
        {heading ?? `Available MCP Tools (${MCP_TOOLS.length})`}
      </div>
      <div className="divide-y divide-line">
        {MCP_TOOLS.map((tool) => (
          <div key={tool.name} className="grid grid-cols-1 gap-1 px-4 py-2.5 sm:grid-cols-12 sm:items-baseline sm:gap-3">
            <code className="font-mono text-[13px] font-medium text-accent sm:col-span-4">{tool.name}</code>
            <span className="text-[13px] text-ink-2 sm:col-span-8">{tool.purpose}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
