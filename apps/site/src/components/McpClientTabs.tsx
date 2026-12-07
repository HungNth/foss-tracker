import { useState } from "react";
import { MCP_CLIENT_TABS, type McpClientId } from "../data/siteContent";
import { CodeSnippetBlock } from "./CodeSnippetBlock";

export function McpClientTabs() {
  const [activeId, setActiveId] = useState<McpClientId>("json");
  const activeTab = MCP_CLIENT_TABS.find((t) => t.id === activeId) ?? MCP_CLIENT_TABS[0];

  return (
    <div className="space-y-3">
      <div
        role="tablist"
        aria-label="MCP client setup format"
        className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border border-line bg-card p-1"
      >
        {MCP_CLIENT_TABS.map((tab) => {
          const active = activeTab.id === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveId(tab.id)}
              className={`rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors duration-150 ${
                active ? "bg-accent/[.12] text-ink" : "text-muted hover:text-ink"
              }`}
            >
              {tab.tabLabel}
            </button>
          );
        })}
      </div>

      <CodeSnippetBlock key={activeTab.id} label={activeTab.snippetLabel} code={activeTab.code} />

      <p className="text-[13px] text-muted">{activeTab.authNote}</p>
    </div>
  );
}
