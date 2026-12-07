import { FEATURE_ITEMS, LIVE_CONFIG_SNIPPET } from "../data/siteContent";
import { CodeSnippetBlock } from "./CodeSnippetBlock";

export function FeaturesSection() {
  return (
    <section id="features" className="border-t border-line bg-side/50 py-16">
      <div className="mx-auto max-w-6xl space-y-10 px-4 sm:px-6">
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-6">
            <h2 className="text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-3xl">
              Single Go binary. Live two-way config. Zero drift across devices.
            </h2>
            <p className="text-[15px] leading-relaxed text-ink-2">
              Mount <code className="rounded bg-soft px-1.5 py-0.5 font-mono text-[13px] text-ink">config/config.yaml</code> directly
              from your host machine. Edit Groups, Tracked Repos, Excluded Repos, and sync intervals in any text editor with ~1s
              debounced reconciliation—while Web UI edits and MCP batch curation write cleanly back to disk.
            </p>
            <ul className="space-y-2 text-[14px] text-ink-2">
              <li>• Pure Go HTTP server embedding built web assets and pure-Go SQLite (<code className="font-mono text-[12px]">modernc.org/sqlite</code>)</li>
              <li>• Shared Seen Marker across Web Dashboard, Manifest V3 Browser Extension, and JSON feed</li>
              <li>• Export and import <code className="font-mono text-[12px]">config.yaml</code> without storing secrets like <code className="font-mono text-[12px]">GITHUB_TOKEN</code> inside DB or YAML</li>
            </ul>
          </div>
          <div className="lg:col-span-6">
            <CodeSnippetBlock label="config/config.yaml" code={LIVE_CONFIG_SNIPPET} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-x-8 gap-y-6 border-t border-line pt-10 md:grid-cols-2 lg:grid-cols-3">
          {FEATURE_ITEMS.map((item) => (
            <div key={item.title} className="space-y-2">
              <h3 className="text-[15px] font-semibold text-ink">{item.title}</h3>
              <p className="text-[14px] leading-relaxed text-ink-2">{item.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
