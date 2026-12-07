import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyTextToClipboard } from "@foss-tracker/ui/utils";

interface CodeSnippetBlockProps {
  label: string;
  code: string;
  copyLabel?: string;
}

export function CodeSnippetBlock({ label, code, copyLabel = "Copy" }: CodeSnippetBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-card card-surface">
      <div className="flex items-center justify-between border-b border-line bg-soft/60 px-3.5 py-2">
        <span className="text-[12px] font-medium text-ink-2">{label}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={`${copyLabel} ${label}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1 text-[12px] font-medium text-ink-2 transition-colors duration-150 ease-out hover:border-line-strong hover:text-ink active:scale-[0.98]"
        >
          {copied ? <Check size={13} className="text-up" /> : <Copy size={13} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-[12px] leading-relaxed text-ink-2">
        <code>{code}</code>
      </pre>
    </div>
  );
}
