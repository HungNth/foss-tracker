import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, ExternalLink, Plus, Trash2, Upload, X } from "lucide-react";
import type {
  AppReleaseStatus,
  ExtensionConnectionSettings,
  Group,
  Priority,
  RuntimeAdapter,
  Settings,
  TrackMode,
} from "../types";
import { BrandLogo } from "./BrandLogo";
import { useBackdropDismiss } from "./useBackdropDismiss";
import { useBodyScrollLock } from "./useBodyScrollLock";
import { useOverlayPresence } from "./useOverlayPresence";
import { copyTextToClipboard, looksLikeGist, safeHttpsUrl } from "../utils";

const MODAL_EXIT_MS = 150;

export function AddRepoModal({
  open,
  groups,
  adapter,
  onClose,
  onSaved,
}: {
  open: boolean;
  groups: Group[];
  adapter: RuntimeAdapter;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [repo, setRepo] = useState("");
  const [group, setGroup] = useState(groups[0]?.id ?? "stars");
  const [priority, setPriority] = useState<Priority>(2);
  const [trackMode, setTrackMode] = useState<TrackMode>("auto");
  const [includePre, setIncludePre] = useState(false);
  const [branchOverride, setBranchOverride] = useState("");
  const [updateCmd, setUpdateCmd] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { mounted, phase } = useOverlayPresence(open, MODAL_EXIT_MS);
  const backdropHandlers = useBackdropDismiss(onClose);
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setRepo("");
    setGroup(groups[0]?.id ?? "stars");
    setPriority(2);
    setTrackMode("auto");
    setIncludePre(false);
    setBranchOverride("");
    setUpdateCmd("");
    setNote("");
    setError(null);
  }, [open, groups]);

  if (!mounted) {
    return null;
  }

  const isOpenVisual = phase === "open";
  const isClosing = phase === "closing";
  const gist = looksLikeGist(repo);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await adapter.createRepo({
        repo: repo.trim(),
        group,
        priority,
        track_mode: gist ? "commit" : trackMode,
        include_prereleases: gist ? false : includePre,
        branch_override: gist ? undefined : branchOverride.trim() || undefined,
        update_cmd: updateCmd.trim() || undefined,
        note: note.trim() || undefined,
      });
      await adapter.refreshRepo(created.id).catch(() => undefined);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add repository");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      {...backdropHandlers}
      data-state={phase}
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/50 p-4 transition-opacity ${
        isOpenVisual ? "opacity-100 duration-200 ease-out" : "opacity-0 duration-150 ease-in"
      } ${isClosing ? "pointer-events-none" : ""}`}
    >
      <div
        role="dialog"
        aria-label="Add Tracked Repo"
        className={`pop-surface max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-line bg-card p-5 will-change-transform transition-[opacity,transform] ${
          isOpenVisual
            ? "translate-y-0 scale-100 opacity-100 duration-200 ease-out"
            : "translate-y-2 scale-[0.985] opacity-0 duration-150 ease-in"
        }`}
      >
        <div className="flex items-center justify-between border-b border-line pb-3">
          <h2 className="text-[16px] font-semibold text-ink">Add Tracked Repo</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1 text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.95]">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {error && <p className="rounded-lg bg-down/10 px-3 py-2 text-[12px] text-down">{error}</p>}

          <label className="flex flex-col gap-1 text-[12px] text-ink-2">
            <span>Repository (owner/name) or gist URL</span>
            <input
              required
              type="text"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="jdx/mise or https://gist.github.com/user/id"
              className="h-9 rounded-lg border border-line bg-page px-2.5 text-[13px] text-ink"
            />
            {gist && <span className="text-[12px] text-muted">Gist: tracked by revisions only.</span>}
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[12px] text-ink-2">
              <span>Group</span>
              <select value={group} onChange={(e) => setGroup(e.target.value)} className="h-9 rounded-lg border border-line bg-page px-2 text-[13px] text-ink">
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-[12px] text-ink-2">
              <span>Priority</span>
              <select
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) as Priority)}
                className="h-9 rounded-lg border border-line bg-page px-2 text-[13px] text-ink"
              >
                <option value={1}>P1 — High</option>
                <option value={2}>P2 — Medium</option>
                <option value={3}>P3 — Low</option>
              </select>
            </label>
          </div>

          {!gist && (
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[12px] text-ink-2">
              <span>Track Mode</span>
              <select value={trackMode} onChange={(e) => setTrackMode(e.target.value as TrackMode)} className="h-9 rounded-lg border border-line bg-page px-2 text-[13px] text-ink">
                <option value="auto">auto</option>
                <option value="release">release</option>
                <option value="tag">tag</option>
                <option value="commit">commit</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-2">
              <span>Branch override</span>
              <input
                type="text"
                value={branchOverride}
                onChange={(e) => setBranchOverride(e.target.value)}
                placeholder="default"
                className="h-9 rounded-lg border border-line bg-page px-2.5 text-[13px] text-ink"
              />
            </label>
          </div>
          )}

          {!gist && (
          <label className="flex items-center gap-2 text-[12px] text-ink-2">
            <input type="checkbox" checked={includePre} onChange={(e) => setIncludePre(e.target.checked)} />
            <span>Include pre-releases</span>
          </label>
          )}

          <label className="flex flex-col gap-1 text-[12px] text-ink-2">
            <span>Update command</span>
            <input
              type="text"
              value={updateCmd}
              onChange={(e) => setUpdateCmd(e.target.value)}
              placeholder="mise self-update"
              className="h-9 rounded-lg border border-line bg-page px-2.5 font-mono text-[12px] text-ink"
            />
          </label>

          <label className="flex flex-col gap-1 text-[12px] text-ink-2">
            <span>Note</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="h-9 rounded-lg border border-line bg-page px-2.5 text-[13px] text-ink"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line px-3 py-1.5 text-[13px] text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.98]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
            >
              Add repository
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function GroupManagerModal({
  open,
  groups,
  adapter,
  onClose,
  onUpdated,
}: {
  open: boolean;
  groups: Group[];
  adapter: RuntimeAdapter;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [newOrder, setNewOrder] = useState(10);
  const [newColor, setNewColor] = useState("#3b82f6");
  const [edits, setEdits] = useState<Record<string, { name: string; color: string }>>(() =>
    Object.fromEntries(groups.map((g) => [g.id, { name: g.name, color: g.color || "#6b7280" }]))
  );
  const [error, setError] = useState<string | null>(null);
  const { mounted, phase } = useOverlayPresence(open, MODAL_EXIT_MS);
  const backdropHandlers = useBackdropDismiss(onClose);
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    setEdits(Object.fromEntries(groups.map((g) => [g.id, { name: g.name, color: g.color || "#6b7280" }])));
    setError(null);
  }, [open, groups]);

  if (!mounted) {
    return null;
  }

  const isOpenVisual = phase === "open";
  const isClosing = phase === "closing";

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await adapter.createGroup({
        id: newId.trim(),
        name: newName.trim(),
        order: newOrder,
        color: newColor,
      });
      setNewId("");
      setNewName("");
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create group");
    }
  };

  return (
    <div
      {...backdropHandlers}
      data-state={phase}
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/50 p-4 transition-opacity ${
        isOpenVisual ? "opacity-100 duration-200 ease-out" : "opacity-0 duration-150 ease-in"
      } ${isClosing ? "pointer-events-none" : ""}`}
    >
      <div
        role="dialog"
        aria-label="Manage Groups"
        className={`pop-surface flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-line bg-card p-5 will-change-transform transition-[opacity,transform] ${
          isOpenVisual
            ? "translate-y-0 scale-100 opacity-100 duration-200 ease-out"
            : "translate-y-2 scale-[0.985] opacity-0 duration-150 ease-in"
        }`}
      >
        <div className="flex items-center justify-between border-b border-line pb-3">
          <h2 className="text-[16px] font-semibold text-ink">Manage Groups</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1 text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.95]">
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 flex-1 space-y-4 overflow-y-auto overscroll-contain">
          {error && <p className="rounded-lg bg-down/10 px-3 py-2 text-[12px] text-down">{error}</p>}

          <div className="divide-y divide-line rounded-xl border border-line bg-page">
            {[...groups]
              .sort((a, b) => a.order - b.order)
              .map((g) => {
                const draft = edits[g.id] ?? { name: g.name, color: g.color || "#6b7280" };
                const dirty = draft.name.trim() !== g.name || draft.color !== (g.color || "#6b7280");
                return (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[13px]">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <input
                        type="color"
                        aria-label={`Color for ${g.name}`}
                        value={draft.color}
                        onChange={(e) =>
                          setEdits((prev) => ({ ...prev, [g.id]: { ...draft, color: e.target.value } }))
                        }
                        className="h-7 w-8 shrink-0 rounded border border-line bg-card"
                      />
                      <input
                        type="text"
                        aria-label={`Name for ${g.id}`}
                        value={draft.name}
                        onChange={(e) =>
                          setEdits((prev) => ({ ...prev, [g.id]: { ...draft, name: e.target.value } }))
                        }
                        className="h-7 min-w-0 flex-1 rounded border border-line bg-card px-2 text-[13px] text-ink"
                      />
                      <span className="tnum shrink-0 text-[11px] text-muted">
                        {g.id} · #{g.order}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {dirty && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await adapter.patchGroup(g.id, { name: draft.name.trim(), color: draft.color });
                              await onUpdated();
                            } catch (err) {
                              setError(err instanceof Error ? err.message : "Update failed");
                            }
                          }}
                          className="rounded bg-accent px-2 py-0.5 text-[11px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.97]"
                        >
                          Save
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await adapter.patchGroup(g.id, { order: Math.max(0, g.order - 1) });
                          await onUpdated();
                        }}
                        className="rounded border border-line px-2 py-0.5 text-[11px] text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.97]"
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await adapter.patchGroup(g.id, { order: g.order + 1 });
                          await onUpdated();
                        }}
                        className="rounded border border-line px-2 py-0.5 text-[11px] text-ink-2 transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft hover:text-ink active:scale-[0.97]"
                      >
                        Down
                      </button>
                      {groups.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Delete group ${g.id}`}
                          onClick={async () => {
                            try {
                              await adapter.deleteGroup(g.id);
                              await onUpdated();
                            } catch (err) {
                              setError(err instanceof Error ? err.message : "Delete failed");
                            }
                          }}
                          className="rounded p-1 text-down transition-all duration-150 ease-out hover:bg-down/10 active:scale-[0.95]"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>

          <form onSubmit={handleCreate} className="grid grid-cols-2 gap-2.5 rounded-xl border border-line bg-page p-3">
            <input
              required
              type="text"
              value={newId}
              onChange={(e) => setNewId(e.target.value)}
              placeholder="Slug (e.g. tools)"
              className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
            />
            <input
              required
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Display name"
              className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
            />
            <input
              type="number"
              value={newOrder}
              onChange={(e) => setNewOrder(Number(e.target.value))}
              placeholder="Order"
              className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
            />
            <div className="flex items-center gap-2">
              <input type="color" value={newColor} onChange={(e) => setNewColor(e.target.value)} className="h-8 w-10 rounded border border-line bg-card" />
              <button type="submit" className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-accent px-2.5 py-1.5 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]">
                <Plus size={14} />
                <span>Add group</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export function SettingsModal({
  open,
  groups,
  adapter,
  authEnabled = false,
  appRelease,
  onClose,
  onUpdated,
}: {
  open: boolean;
  groups: Group[];
  adapter: RuntimeAdapter;
  authEnabled?: boolean;
  appRelease?: AppReleaseStatus;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [extCfg, setExtCfg] = useState<ExtensionConnectionSettings | null>(null);
  const [yamlText, setYamlText] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedMCP, setCopiedMCP] = useState<"url" | "config" | "prompt" | null>(null);
  const [promptScope, setPromptScope] = useState<"global" | "local">("global");
  const { mounted, phase } = useOverlayPresence(open, MODAL_EXIT_MS);
  const backdropHandlers = useBackdropDismiss(onClose);
  useBodyScrollLock(open);

  const resolvedOrigin =
    adapter.kind === "extension"
      ? (extCfg?.serverUrl ?? "").trim().replace(/\/+$/, "")
      : (typeof window !== "undefined" ? window.location.origin : "").replace(/\/+$/, "");
  const mcpUrl = resolvedOrigin ? `${resolvedOrigin}/mcp` : "";
  const effectiveMcpUrl = mcpUrl || "http://localhost:8080/mcp";
  const mcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        "foss-tracker": {
          url: effectiveMcpUrl,
          ...(authEnabled ? { headers: { Authorization: "Bearer <YOUR_AUTH_TOKEN>" } } : {}),
        },
      },
    },
    null,
    2
  );
  const authPromptLine = authEnabled
    ? "\n- Header: Authorization: Bearer <YOUR_AUTH_TOKEN> (ask me for my AUTH_TOKEN or keep the placeholder for me to fill in)"
    : "";
  const mcpAgentPrompts: Record<"global" | "local", string> = {
    global: `Configure the Streamable HTTP MCP server "foss-tracker" globally (user-level, available across all projects) in my AI client/CLI configuration:\n- Server name: foss-tracker\n- Transport: Streamable HTTP (http)\n- URL: ${effectiveMcpUrl}${authPromptLine}\n\nMerge this entry into my global MCP config without removing existing MCP servers, then verify the connection by calling list_groups or stats.`,
    local: `Configure the Streamable HTTP MCP server "foss-tracker" locally for the current project only (project-scoped MCP config, not global):\n- Server name: foss-tracker\n- Transport: Streamable HTTP (http)\n- URL: ${effectiveMcpUrl}${authPromptLine}\n\nWrite or merge this entry into this project's local MCP config file (for example .mcp.json or the client's project-level MCP config) without touching my global MCP settings, keep any auth tokens out of Git, and verify the connection by calling list_groups or stats.`,
  };
  const activeAgentPrompt = mcpAgentPrompts[promptScope];

  const handleCopyMCP = async (kind: "url" | "config" | "prompt", value: string) => {
    if (!value) return;
    const ok = await copyTextToClipboard(value);
    if (!ok) {
      setErrorMsg("Clipboard copy was blocked by the browser — select and copy manually.");
      return;
    }
    setErrorMsg(null);
    setCopiedMCP(kind);
    setTimeout(() => setCopiedMCP((cur) => (cur === kind ? null : cur)), 1600);
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    setErrorMsg(null);
    setStatusMsg(null);
    setCopiedMCP(null);
    // Load Extension connection settings independently so offline/unconfigured servers never hide them.
    if (adapter.getExtensionSettings) {
      adapter
        .getExtensionSettings()
        .then((ext) => {
          if (active) setExtCfg(ext);
        })
        .catch(() => undefined);
    }
    adapter
      .fetchSettings()
      .then((s) => {
        if (!active) return;
        setSettings(s);
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load settings");
      });
    return () => {
      active = false;
    };
  }, [adapter, open]);

  if (!mounted) {
    return null;
  }

  const isOpenVisual = phase === "open";
  const isClosing = phase === "closing";

  const handleSaveExtension = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extCfg || !adapter.saveExtensionSettings) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await adapter.saveExtensionSettings(extCfg);
      setStatusMsg("Extension connection saved");
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save extension connection");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const updated = await adapter.patchSettings(settings);
      setSettings(updated);
      setStatusMsg("Settings saved");
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save settings");
    }
  };

  const handleExportYAML = async () => {
    try {
      const yaml = await adapter.exportConfigYAML();
      setYamlText(yaml);
      setStatusMsg("Exported config.yaml");
      if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        const blob = new Blob([yaml], { type: "application/yaml" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "config.yaml";
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Export failed");
    }
  };

  const handleImportYAML = async () => {
    if (!yamlText.trim()) return;
    try {
      await adapter.importConfigYAML(yamlText);
      setStatusMsg("Imported config.yaml");
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Import failed");
    }
  };

  return (
    <div
      {...backdropHandlers}
      data-state={phase}
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/50 p-4 transition-opacity ${
        isOpenVisual ? "opacity-100 duration-200 ease-out" : "opacity-0 duration-150 ease-in"
      } ${isClosing ? "pointer-events-none" : ""}`}
    >
      <div
        role="dialog"
        aria-label="Settings"
        className={`pop-surface flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-line bg-card p-5 will-change-transform transition-[opacity,transform] ${
          isOpenVisual
            ? "translate-y-0 scale-100 opacity-100 duration-200 ease-out"
            : "translate-y-2 scale-[0.985] opacity-0 duration-150 ease-in"
        }`}
      >
        <div className="flex items-center justify-between border-b border-line pb-3">
          <h2 className="text-[16px] font-semibold text-ink">Settings</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1 text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.95]">
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 flex-1 space-y-5 overflow-y-auto overscroll-contain pr-1">
          {errorMsg && <p role="alert" className="rounded-lg bg-down/10 px-3 py-2 text-[12px] text-down">{errorMsg}</p>}
          {statusMsg && <p className="rounded-lg bg-up/15 px-3 py-2 text-[12px] text-up">{statusMsg}</p>}

          {extCfg && (
            <form onSubmit={handleSaveExtension} className="space-y-2.5 rounded-xl border border-line bg-page p-3.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-semibold text-ink">Extension Connection</h3>
                <button type="submit" className="rounded-lg bg-accent px-2.5 py-1 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]">
                  Save connection
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-[12px] text-ink-2 sm:col-span-2">
                  <span>Server URL</span>
                  <input
                    type="url"
                    value={extCfg.serverUrl}
                    onChange={(e) => setExtCfg({ ...extCfg, serverUrl: e.target.value })}
                    placeholder="https://tracker.example.com"
                    className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                  <span>Alarm (min)</span>
                  <input
                    type="number"
                    min={30}
                    max={180}
                    value={extCfg.refreshMinutes}
                    onChange={(e) => setExtCfg({ ...extCfg, refreshMinutes: Number(e.target.value) })}
                    className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                <span>Access token (AUTH_TOKEN)</span>
                <input
                  type="password"
                  value={extCfg.apiToken}
                  onChange={(e) => setExtCfg({ ...extCfg, apiToken: e.target.value })}
                  className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
                />
              </label>
            </form>
          )}

          {settings && (
            <form onSubmit={handleSaveSettings} className="space-y-3 rounded-xl border border-line bg-page p-3.5">
              <h3 className="text-[13px] font-semibold text-ink">Sync & Stars</h3>
              <div className="flex flex-wrap gap-4 text-[13px] text-ink-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settings.stars_enabled}
                    onChange={(e) => setSettings({ ...settings, stars_enabled: e.target.checked })}
                  />
                  <span>Sync GitHub Stars</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settings.exclude_private}
                    onChange={(e) => setSettings({ ...settings, exclude_private: e.target.checked })}
                  />
                  <span>Exclude private starred repos</span>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                  <span>Default Stars Group</span>
                  <select
                    value={settings.stars_default_group}
                    onChange={(e) => setSettings({ ...settings, stars_default_group: e.target.value })}
                    className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                  <span>Default Stars Priority</span>
                  <select
                    value={settings.stars_default_priority}
                    onChange={(e) => setSettings({ ...settings, stars_default_priority: Number(e.target.value) as Priority })}
                    className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
                  >
                    <option value={1}>P1</option>
                    <option value={2}>P2</option>
                    <option value={3}>P3</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                  <span>Sync Interval (min ≥30)</span>
                  <input
                    type="number"
                    min={30}
                    value={settings.sync_interval_minutes}
                    onChange={(e) => setSettings({ ...settings, sync_interval_minutes: Number(e.target.value) })}
                    className="h-8 rounded-lg border border-line bg-card px-2 text-[12px] text-ink"
                  />
                </label>
              </div>

              <div className="flex justify-end">
                <button type="submit" className="rounded-lg bg-accent px-3 py-1.5 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]">
                  Save settings
                </button>
              </div>
            </form>
          )}

          {/* MCP Server (AI Agents) */}
          <div className="space-y-2.5 rounded-xl border border-line bg-page p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-ink">MCP Server (AI Agents)</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!mcpUrl}
                  onClick={() => void handleCopyMCP("url", mcpUrl)}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[12px] text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
                >
                  {copiedMCP === "url" ? <Check size={13} className="text-up" /> : <Copy size={13} />}
                  <span>{copiedMCP === "url" ? "Copied URL" : "Copy URL"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyMCP("config", mcpConfigSnippet)}
                  className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]"
                >
                  {copiedMCP === "config" ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedMCP === "config" ? "Copied Config" : "Copy Config"}</span>
                </button>
              </div>
            </div>
            {mcpUrl ? (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-muted">Streamable HTTP Endpoint</span>
                <input
                  readOnly
                  aria-label="MCP Server URL"
                  value={mcpUrl}
                  className="h-8 rounded-lg border border-line bg-card px-2 font-mono text-[12px] text-ink"
                />
              </div>
            ) : (
              <p className="text-[12px] text-muted">
                Configure your Server URL above to resolve the Streamable HTTP <code>/mcp</code> endpoint.
              </p>
            )}
            <pre
              aria-label="MCP client configuration JSON"
              className="overflow-x-auto rounded-lg border border-line bg-card p-2.5 font-mono text-[11px] leading-relaxed text-ink-2"
            >
              {mcpConfigSnippet}
            </pre>
            {authEnabled && (
              <p className="text-[11px] text-muted">
                Authentication is enabled: replace <code>&lt;YOUR_AUTH_TOKEN&gt;</code> with your server <code>AUTH_TOKEN</code>.
              </p>
            )}
            <div className="space-y-2 border-t border-line pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-medium text-ink">Agent Setup Prompt</span>
                  <div
                    role="tablist"
                    aria-label="MCP setup scope"
                    className="inline-flex rounded-lg border border-line bg-card p-0.5 text-[11px]"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={promptScope === "global"}
                      onClick={() => {
                        setPromptScope("global");
                        setCopiedMCP((cur) => (cur === "prompt" ? null : cur));
                      }}
                      className={`rounded-md px-2 py-0.5 font-medium transition-all duration-150 ease-out active:scale-[0.97] ${
                        promptScope === "global" ? "bg-accent text-on-accent" : "text-ink-2 hover:text-ink"
                      }`}
                    >
                      Global
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={promptScope === "local"}
                      onClick={() => {
                        setPromptScope("local");
                        setCopiedMCP((cur) => (cur === "prompt" ? null : cur));
                      }}
                      className={`rounded-md px-2 py-0.5 font-medium transition-all duration-150 ease-out active:scale-[0.97] ${
                        promptScope === "local" ? "bg-accent text-on-accent" : "text-ink-2 hover:text-ink"
                      }`}
                    >
                      Local (Project)
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyMCP("prompt", activeAgentPrompt)}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[12px] text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98]"
                >
                  {copiedMCP === "prompt" ? <Check size={13} className="text-up" /> : <Copy size={13} />}
                  <span>{copiedMCP === "prompt" ? "Copied Prompt" : "Copy Prompt"}</span>
                </button>
              </div>
              <p className="text-[11px] text-muted">
                {promptScope === "global"
                  ? "Adds the MCP server globally across all workspaces."
                  : "Configures the MCP server only for the current project directory."}
              </p>
              <pre
                role="tabpanel"
                aria-label="AI agent MCP setup prompt"
                className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-line bg-card p-2.5 font-mono text-[11px] leading-relaxed text-ink-2"
              >
                {activeAgentPrompt}
              </pre>
            </div>
          </div>

          {/* config.yaml Import / Export */}
          <div className="space-y-2 rounded-xl border border-line bg-page p-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-ink">config.yaml Portability</h3>
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[12px] text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98]">
                  <span>Load file</span>
                  <input
                    type="file"
                    accept=".yaml,.yml"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setYamlText(await f.text());
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void handleExportYAML()}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[12px] text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98]"
                >
                  <Download size={13} />
                  <span>Export YAML</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleImportYAML()}
                  className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]"
                >
                  <Upload size={13} />
                  <span>Import YAML</span>
                </button>
              </div>
            </div>
            <textarea
              rows={5}
              value={yamlText}
              onChange={(e) => setYamlText(e.target.value)}
              placeholder="Paste config.yaml here or click Export YAML..."
              aria-label="config.yaml content"
              className="w-full rounded-lg border border-line bg-card p-2 font-mono text-[12px] text-ink"
            />
          </div>

          {/* Running Server Version */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-page px-3.5 py-2.5 text-[12px]">
            <div className="flex items-center gap-2">
              <span className="text-muted">Server version</span>
              <span className="font-mono font-medium text-ink tnum">
                {appRelease?.current_version ?? "unknown"}
              </span>
            </div>
            {appRelease?.latest_version &&
              (appRelease.update_available || appRelease.current_version === "dev") &&
              (() => {
                const latestHref = safeHttpsUrl(appRelease.release_url);
                if (!latestHref) return null;
                return (
                  <a
                    href={latestHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-accent hover:underline tnum"
                  >
                    <span>Latest: {appRelease.latest_version}</span>
                    <ExternalLink size={11} aria-hidden="true" />
                  </a>
                );
              })()}
          </div>
        </div>
      </div>
    </div>
  );
}

export function LoginScreen({
  adapter,
  onSuccess,
}: {
  adapter: RuntimeAdapter;
  onSuccess: () => Promise<void>;
}) {
  const isExtension = adapter.kind === "extension";
  const [serverUrl, setServerUrl] = useState("http://localhost:8080");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const urlDirtyRef = useRef(false);

  useEffect(() => {
    if (!isExtension || !adapter.getExtensionSettings) return;
    let active = true;
    adapter
      .getExtensionSettings()
      .then((ext) => {
        if (active && !urlDirtyRef.current && ext.serverUrl) {
          setServerUrl(ext.serverUrl);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [adapter, isExtension]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (isExtension) {
        await adapter.login(token.trim(), { serverUrl: serverUrl.trim() });
      } else {
        await adapter.login(token.trim());
      }
      await onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid token");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-page px-4">
      <form
        onSubmit={handleSubmit}
        className="pop-surface w-full max-w-sm space-y-4 rounded-2xl border border-line bg-card p-6"
      >
        <div className="flex items-center gap-2.5">
          <BrandLogo size={28} className="shrink-0" />
          <h1 className="text-[16px] font-semibold text-ink">FOSS Tracker Sign In</h1>
        </div>
        {error && <p role="alert" className="rounded-lg bg-down/10 px-3 py-2 text-[12px] text-down">{error}</p>}
        {isExtension && (
          <label className="flex flex-col gap-1 text-[12px] text-ink-2">
            <span>Server URL</span>
            <input
              required
              type="url"
              value={serverUrl}
              onChange={(e) => {
                urlDirtyRef.current = true;
                setServerUrl(e.target.value);
              }}
              placeholder="https://tracker.example.com"
              className="h-9 rounded-lg border border-line bg-page px-2.5 text-[13px] text-ink"
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-[12px] text-ink-2">
          <span>Access token (AUTH_TOKEN)</span>
          <input
            required={!isExtension}
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={isExtension ? "Enter AUTH_TOKEN (blank if disabled)" : "Enter AUTH_TOKEN"}
            className="h-9 rounded-lg border border-line bg-page px-2.5 text-[13px] text-ink"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-accent py-2 text-[13px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
        >
          Sign in
        </button>
      </form>
    </div>
  );
}
