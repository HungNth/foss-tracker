import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Check,
  HelpCircle,
  PauseCircle,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import type {
  Group,
  NotificationChannel,
  NotificationDelivery,
  NotificationDeliveryMode,
  NotificationProvider,
  NotificationRepoOption,
  NotificationScopeMode,
  NotificationTestResult,
  Priority,
  RuntimeAdapter,
} from "../types";
import { channelRuleMatchesRepo, formatLocalDateTime, formatRelativeTime } from "../utils";
import { useBackdropDismiss } from "./useBackdropDismiss";
import { useBodyScrollLock } from "./useBodyScrollLock";
import { useOverlayPresence } from "./useOverlayPresence";

const MODAL_EXIT_MS = 150;

interface ChannelDraft {
  name: string;
  provider: NotificationProvider;
  enabled: boolean;
  botToken: string;
  chatId: string;
  messageThreadId: string;
  deliveryMode: NotificationDeliveryMode;
  scopeMode: NotificationScopeMode;
  ruleGroups: string[];
  rulePriorities: Priority[];
  ruleRepoIds: number[];
  silent: boolean;
  disableLinkPreview: boolean;
}

function emptyDraft(): ChannelDraft {
  return {
    name: "",
    provider: "telegram",
    enabled: true,
    botToken: "",
    chatId: "",
    messageThreadId: "",
    deliveryMode: "instant",
    scopeMode: "filtered",
    ruleGroups: [],
    rulePriorities: [],
    ruleRepoIds: [],
    silent: false,
    disableLinkPreview: true,
  };
}

function draftFromChannel(ch: NotificationChannel): ChannelDraft {
  return {
    name: ch.name,
    provider: ch.provider,
    enabled: ch.enabled,
    botToken: "",
    chatId: ch.config.chat_id ?? "",
    messageThreadId: ch.config.message_thread_id ? String(ch.config.message_thread_id) : "",
    deliveryMode: ch.delivery_mode,
    scopeMode: ch.scope_mode,
    ruleGroups: [...ch.rule_groups],
    rulePriorities: [...ch.rule_priorities],
    ruleRepoIds: [...ch.rule_repo_ids],
    silent: ch.config.silent,
    disableLinkPreview: ch.config.disable_link_preview,
  };
}

function formatScopeSummary(ch: NotificationChannel): string {
  if (ch.scope_mode === "all") return "All repos";
  const parts: string[] = [];
  if (ch.rule_priorities.length > 0) {
    parts.push([...ch.rule_priorities].sort((a, b) => a - b).map((p) => `P${p}`).join("/"));
  }
  if (ch.rule_groups.length > 0) {
    parts.push(`${ch.rule_groups.length} grp`);
  }
  if (ch.rule_repo_ids.length > 0) {
    parts.push(`${ch.rule_repo_ids.length} repo${ch.rule_repo_ids.length > 1 ? "s" : ""}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "No rule";
}

function buildConfigPayload(draft: ChannelDraft) {
  const threadRaw = draft.messageThreadId.trim();
  let messageThreadId: number | null = null;
  if (threadRaw !== "") {
    const parsed = Number(threadRaw);
    messageThreadId = Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
  }
  return {
    bot_token: draft.botToken.trim() || undefined,
    chat_id: draft.chatId.trim(),
    message_thread_id: messageThreadId,
    silent: draft.silent,
    disable_link_preview: draft.disableLinkPreview,
  };
}

export interface NotificationsModalProps {
  open: boolean;
  adapter: RuntimeAdapter;
  groups: Group[];
  now?: Date;
  onClose: () => void;
  onChannelsUpdated: (channels: NotificationChannel[]) => void;
}

export function NotificationsModal({
  open,
  adapter,
  groups,
  now,
  onClose,
  onChannelsUpdated,
}: NotificationsModalProps) {
  const { mounted, phase } = useOverlayPresence(open, MODAL_EXIT_MS);
  const backdropHandlers = useBackdropDismiss(onClose);
  useBodyScrollLock(open);

  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [repos, setRepos] = useState<NotificationRepoOption[]>([]);
  const [selectedId, setSelectedId] = useState<number | "new" | null>(null);
  const selectedIdRef = useRef<number | "new" | null>(selectedId);
  selectedIdRef.current = selectedId;
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [draft, setDraft] = useState<ChannelDraft>(emptyDraft);
  const [repoSearch, setRepoSearch] = useState("");
  const [deliveries, setDeliveries] = useState<NotificationDelivery[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [testResult, setTestResult] = useState<NotificationTestResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedChannel = useMemo(
    () => (typeof selectedId === "number" ? channels.find((c) => c.id === selectedId) ?? null : null),
    [channels, selectedId]
  );

  const loadDeliveries = useCallback(
    async (channelId: number) => {
      setLoadingDeliveries(true);
      try {
        const list = await adapter.fetchNotificationDeliveries(channelId);
        setDeliveries(list);
      } catch {
        setDeliveries([]);
      } finally {
        setLoadingDeliveries(false);
      }
    },
    [adapter]
  );

  const loadChannels = useCallback(
    async (opts?: { preferSelectId?: number | "new"; preserveDraft?: boolean }) => {
      setLoadingChannels(true);
      try {
        const list = await adapter.fetchNotificationChannels();
        setChannels(list);
        onChannelsUpdated(list);

        const prefer = opts?.preferSelectId;
        let nextId: number | "new" = "new";
        if (prefer === "new") {
          nextId = "new";
        } else if (typeof prefer === "number" && list.some((c) => c.id === prefer)) {
          nextId = prefer;
        } else if (list.length > 0) {
          const cur = selectedIdRef.current;
          const existing = typeof cur === "number" ? list.find((c) => c.id === cur) : undefined;
          nextId = existing ? existing.id : list[0].id;
        }

        setSelectedId(nextId);
        if (nextId === "new") {
          if (!opts?.preserveDraft) {
            setDraft(emptyDraft());
          }
          setDeliveries([]);
        } else {
          const found = list.find((c) => c.id === nextId);
          if (found && !opts?.preserveDraft) {
            setDraft(draftFromChannel(found));
          }
          void loadDeliveries(nextId);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load notification channels");
      } finally {
        setLoadingChannels(false);
      }
    },
    [adapter, loadDeliveries, onChannelsUpdated]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setErrorMsg(null);
    setStatusMsg(null);
    setTestResult(null);
    setConfirmDelete(false);
    setMobileDetailOpen(false);
    setRepoSearch("");
    void loadChannels();
    void adapter
      .fetchNotificationRepos()
      .then((list) => {
        if (!cancelled) setRepos(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, adapter, loadChannels]);

  const handleSelectChannel = (ch: NotificationChannel) => {
    setSelectedId(ch.id);
    setDraft(draftFromChannel(ch));
    setMobileDetailOpen(true);
    setTestResult(null);
    setStatusMsg(null);
    setErrorMsg(null);
    setConfirmDelete(false);
    void loadDeliveries(ch.id);
  };

  const handleStartNew = () => {
    setSelectedId("new");
    setDraft(emptyDraft());
    setDeliveries([]);
    setMobileDetailOpen(true);
    setTestResult(null);
    setStatusMsg(null);
    setErrorMsg(null);
    setConfirmDelete(false);
  };

  const matchedPreviewCount = useMemo(() => {
    return repos.filter((repo) =>
      channelRuleMatchesRepo(
        {
          scope_mode: draft.scopeMode,
          rule_groups: draft.ruleGroups,
          rule_priorities: draft.rulePriorities,
          rule_repo_ids: draft.ruleRepoIds,
        },
        repo
      )
    ).length;
  }, [draft.ruleGroups, draft.rulePriorities, draft.ruleRepoIds, draft.scopeMode, repos]);

  const searchableRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    const sorted = [...repos].sort((a, b) => a.full_name.localeCompare(b.full_name));
    if (!q) return sorted.slice(0, 40);
    return sorted.filter((r) => r.full_name.toLowerCase().includes(q)).slice(0, 40);
  }, [repoSearch, repos]);

  const repoById = useMemo(() => new Map(repos.map((r) => [r.id, r])), [repos]);

  const handleSendTest = async () => {
    setTesting(true);
    setTestResult(null);
    setErrorMsg(null);
    try {
      const res = await adapter.testNotificationChannel({
        channel_id: typeof selectedId === "number" ? selectedId : undefined,
        name: draft.name.trim() || "Telegram",
        provider: draft.provider,
        config: buildConfigPayload(draft),
      });
      setTestResult(res);
      if (typeof selectedId === "number") {
        await loadChannels({ preferSelectId: selectedId, preserveDraft: true });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : "Test notification failed",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setTestResult(null);
    try {
      const cfgPayload = buildConfigPayload(draft);
      if (selectedId === "new" || selectedId === null) {
        const created = await adapter.createNotificationChannel({
          name: draft.name.trim(),
          provider: draft.provider,
          enabled: draft.enabled,
          config: cfgPayload,
          delivery_mode: draft.deliveryMode,
          scope_mode: draft.scopeMode,
          rule_groups: draft.ruleGroups,
          rule_priorities: draft.rulePriorities,
          rule_repo_ids: draft.ruleRepoIds,
        });
        setStatusMsg("Channel created");
        await loadChannels({ preferSelectId: created.id });
      } else {
        const updated = await adapter.updateNotificationChannel(selectedId, {
          name: draft.name.trim(),
          enabled: draft.enabled,
          config: cfgPayload,
          delivery_mode: draft.deliveryMode,
          scope_mode: draft.scopeMode,
          rule_groups: draft.ruleGroups,
          rule_priorities: draft.rulePriorities,
          rule_repo_ids: draft.ruleRepoIds,
        });
        setStatusMsg("Channel saved");
        await loadChannels({ preferSelectId: updated.id });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save channel");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (typeof selectedId !== "number") return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await adapter.deleteNotificationChannel(selectedId);
      setConfirmDelete(false);
      setMobileDetailOpen(false);
      setStatusMsg("Channel deleted");
      await loadChannels();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete channel");
    } finally {
      setBusy(false);
    }
  };

  const togglePriority = (p: Priority) => {
    setDraft((prev) => ({
      ...prev,
      rulePriorities: prev.rulePriorities.includes(p)
        ? prev.rulePriorities.filter((x) => x !== p)
        : [...prev.rulePriorities, p].sort((a, b) => a - b),
    }));
  };

  const toggleGroup = (gid: string) => {
    setDraft((prev) => ({
      ...prev,
      ruleGroups: prev.ruleGroups.includes(gid)
        ? prev.ruleGroups.filter((x) => x !== gid)
        : [...prev.ruleGroups, gid],
    }));
  };

  const toggleRepoId = (rid: number) => {
    setDraft((prev) => ({
      ...prev,
      ruleRepoIds: prev.ruleRepoIds.includes(rid)
        ? prev.ruleRepoIds.filter((x) => x !== rid)
        : [...prev.ruleRepoIds, rid],
    }));
  };

  if (!mounted) {
    return null;
  }

  const isOpenVisual = phase === "open";
  const isClosing = phase === "closing";

  return (
    <div
      {...backdropHandlers}
      data-state={phase}
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/50 p-0 transition-opacity sm:p-4 ${
        isOpenVisual ? "opacity-100 duration-200 ease-out" : "opacity-0 duration-150 ease-in"
      } ${isClosing ? "pointer-events-none" : ""}`}
    >
      <div
        role="dialog"
        aria-label="Notifications"
        className={`pop-surface flex h-full w-full flex-col overflow-hidden bg-card will-change-transform transition-[opacity,transform] sm:max-h-[92vh] sm:max-w-5xl sm:rounded-2xl sm:border sm:border-line ${
          isOpenVisual
            ? "translate-y-0 scale-100 opacity-100 duration-200 ease-out"
            : "translate-y-2 scale-[0.985] opacity-0 duration-150 ease-in"
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            {mobileDetailOpen && (
              <button
                type="button"
                onClick={() => setMobileDetailOpen(false)}
                aria-label="Back to channels"
                className="rounded-lg p-1 text-muted hover:bg-soft hover:text-ink md:hidden"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <Bell size={16} className="text-accent" />
            <h2 className="text-[16px] font-semibold text-ink">Notifications</h2>
            <span className="rounded-full border border-line bg-page px-2 py-0.5 text-[11px] text-muted tnum">
              {channels.length} {channels.length === 1 ? "channel" : "channels"}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-1 text-muted transition-all duration-150 ease-out hover:bg-soft hover:text-ink active:scale-[0.95]"
          >
            <X size={18} />
          </button>
        </div>

        {/* Shared error banner visible on both mobile channel list and detail views */}
        {errorMsg && (
          <div className="border-b border-down/25 bg-down/10 px-5 py-2">
            <p role="alert" className="text-[12px] text-down">
              {errorMsg}
            </p>
          </div>
        )}

        {/* List and detail split */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Left column: Channel List */}
          <div
            className={`${
              mobileDetailOpen ? "hidden md:flex" : "flex"
            } min-h-0 w-full shrink-0 flex-col border-b border-line bg-side md:w-[300px] md:border-b-0 md:border-r`}
          >
            <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
              <span className="text-[12px] font-medium text-ink-2">Channels</span>
              <button
                type="button"
                onClick={handleStartNew}
                className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[12px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98]"
              >
                <Plus size={13} />
                <span>Add channel</span>
              </button>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto overscroll-contain p-2.5">
              {loadingChannels && channels.length === 0 ? (
                <p className="px-2 py-4 text-[12px] text-muted">Loading channels…</p>
              ) : channels.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line p-4 text-center">
                  <p className="text-[12px] text-muted">No notification channels yet.</p>
                  <button
                    type="button"
                    onClick={handleStartNew}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-soft"
                  >
                    <Plus size={12} />
                    <span>Add Telegram channel</span>
                  </button>
                </div>
              ) : (
                channels.map((ch) => {
                  const isSelected = selectedId === ch.id;
                  const isFailed = ch.enabled && ch.last_status === "failed";
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => handleSelectChannel(ch)}
                      className={`flex w-full flex-col gap-1.5 rounded-xl border px-3 py-2.5 text-left transition-all duration-150 ease-out ${
                        isSelected
                          ? "border-accent/45 bg-accent/[.08] ring-1 ring-inset ring-accent/20"
                          : "border-line bg-card hover:border-line-strong hover:bg-soft/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-ink">{ch.name}</span>
                        {isFailed ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-down/15 px-1.5 py-0.5 text-[11px] font-medium text-down">
                            <AlertTriangle size={11} />
                            <span>Failed</span>
                          </span>
                        ) : !ch.enabled ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-soft px-1.5 py-0.5 text-[11px] text-muted">
                            <PauseCircle size={11} />
                            <span>Paused</span>
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-up/15 px-1.5 py-0.5 text-[11px] font-medium text-up">
                            <Check size={11} />
                            <span>Enabled</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted tnum">
                        <span className="inline-flex items-center gap-1 truncate">
                          <Send size={10} />
                          <span className="truncate">
                            {ch.config.chat_id}
                            {ch.config.message_thread_id ? ` · #${ch.config.message_thread_id}` : ""}
                          </span>
                        </span>
                        <span className="shrink-0 rounded border border-line bg-page px-1.5 py-0.5">
                          {formatScopeSummary(ch)}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right column: Detail Editor + Rule Builder + Deliveries */}
          <div
            className={`${
              mobileDetailOpen ? "flex" : "hidden md:flex"
            } min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain p-4 sm:px-5 sm:py-4`}
          >
            <form onSubmit={handleSave} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-ink">
                    {selectedId === "new" || !selectedChannel ? "New Notification Channel" : selectedChannel.name}
                  </h3>
                </div>
                <label className="inline-flex items-center gap-2 text-[12px] font-medium text-ink-2">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                  />
                  <span>Enabled</span>
                </label>
              </div>

              {statusMsg && (
                <p className="rounded-lg bg-up/15 px-3 py-2 text-[12px] text-up">{statusMsg}</p>
              )}
              {testResult && (
                <div
                  role={testResult.ok ? "status" : "alert"}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px] ${
                    testResult.ok
                      ? "border-up/30 bg-up/15 text-up"
                      : "border-down/30 bg-down/10 text-down"
                  }`}
                >
                  {testResult.ok ? <Check size={14} /> : <AlertTriangle size={14} />}
                  <span>{testResult.ok ? testResult.message || "Test notification sent" : testResult.error}</span>
                </div>
              )}

              {/* Provider & Credentials */}
              <div className="space-y-3 rounded-xl border border-line bg-page p-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                    <span>Channel Name</span>
                    <input
                      required
                      type="text"
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      placeholder="Personal P1 DM"
                      className="h-9 rounded-lg border border-line bg-card px-2.5 text-[13px] text-ink"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                    <span>Provider</span>
                    <select
                      value={draft.provider}
                      onChange={(e) => setDraft({ ...draft, provider: e.target.value as NotificationProvider })}
                      disabled={typeof selectedId === "number"}
                      className="h-9 rounded-lg border border-line bg-card px-2 text-[13px] text-ink disabled:opacity-60"
                    >
                      <option value="telegram">Telegram Bot</option>
                    </select>
                  </label>
                </div>

                <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                  <span className="inline-flex items-center gap-1">
                    <span>Bot Token</span>
                    <span title="From @BotFather, or enter env:VAR_NAME to read from container environment">
                      <HelpCircle size={12} className="text-muted" />
                    </span>
                    {selectedChannel?.config.has_bot_token && (
                      <span className="ml-auto font-mono text-[11px] text-muted">
                        Saved: {selectedChannel.config.bot_token_masked}
                      </span>
                    )}
                  </span>
                  <input
                    type="password"
                    required={selectedId === "new" || !selectedChannel?.config.has_bot_token}
                    value={draft.botToken}
                    onChange={(e) => setDraft({ ...draft, botToken: e.target.value })}
                    placeholder={
                      selectedChannel?.config.has_bot_token
                        ? "Leave blank to keep saved token · or env:VAR_NAME"
                        : "123456:ABC... or env:TELEGRAM_BOT_TOKEN"
                    }
                    className="h-9 rounded-lg border border-line bg-card px-2.5 font-mono text-[12px] text-ink"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-[12px] text-ink-2 sm:col-span-2">
                    <span className="inline-flex items-center gap-1">
                      <span>Chat ID</span>
                      <span title="User ID (123456789), Group (-987654), Supergroup (-100...), or Channel (@name / -100...)">
                        <HelpCircle size={12} className="text-muted" />
                      </span>
                    </span>
                    <input
                      required
                      type="text"
                      value={draft.chatId}
                      onChange={(e) => setDraft({ ...draft, chatId: e.target.value })}
                      placeholder="123456789, -100..., or @channel"
                      className="h-9 rounded-lg border border-line bg-card px-2.5 font-mono text-[12px] text-ink"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[12px] text-ink-2">
                    <span className="inline-flex items-center gap-1">
                      <span>Topic / Thread ID</span>
                      <span title="Optional Telegram Forum message_thread_id">
                        <HelpCircle size={12} className="text-muted" />
                      </span>
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={draft.messageThreadId}
                      onChange={(e) => setDraft({ ...draft, messageThreadId: e.target.value })}
                      placeholder="optional"
                      className="h-9 rounded-lg border border-line bg-card px-2.5 font-mono text-[12px] text-ink tnum"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] text-ink-2">Delivery</span>
                    <div role="group" aria-label="Delivery mode" className="inline-flex rounded-lg border border-line bg-card p-0.5 text-[12px]">
                      {(["instant", "digest"] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={draft.deliveryMode === mode}
                          onClick={() => setDraft({ ...draft, deliveryMode: mode })}
                          className={`rounded-md px-2.5 py-1 font-medium capitalize transition-all duration-150 ease-out ${
                            draft.deliveryMode === mode ? "bg-accent text-on-accent" : "text-ink-2 hover:text-ink"
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-[12px] text-ink-2">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={draft.silent}
                        onChange={(e) => setDraft({ ...draft, silent: e.target.checked })}
                      />
                      <span>Silent</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={draft.disableLinkPreview}
                        onChange={(e) => setDraft({ ...draft, disableLinkPreview: e.target.checked })}
                      />
                      <span>Disable link preview</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Notification Rule */}
              <div className="space-y-3 rounded-xl border border-line bg-page p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-semibold text-ink">Notification Rule</span>
                    <span className="rounded-full border border-line bg-card px-2 py-0.5 text-[11px] text-ink-2 tnum">
                      Matches {matchedPreviewCount} {matchedPreviewCount === 1 ? "repo" : "repos"}
                    </span>
                  </div>

                  <div role="group" aria-label="Rule scope" className="inline-flex rounded-lg border border-line bg-card p-0.5 text-[12px]">
                    <button
                      type="button"
                      aria-pressed={draft.scopeMode === "all"}
                      onClick={() => setDraft({ ...draft, scopeMode: "all" })}
                      className={`rounded-md px-2.5 py-1 font-medium transition-all duration-150 ease-out ${
                        draft.scopeMode === "all" ? "bg-accent text-on-accent" : "text-ink-2 hover:text-ink"
                      }`}
                    >
                      All Tracked Repos
                    </button>
                    <button
                      type="button"
                      aria-pressed={draft.scopeMode === "filtered"}
                      onClick={() => setDraft({ ...draft, scopeMode: "filtered" })}
                      className={`rounded-md px-2.5 py-1 font-medium transition-all duration-150 ease-out ${
                        draft.scopeMode === "filtered" ? "bg-accent text-on-accent" : "text-ink-2 hover:text-ink"
                      }`}
                    >
                      Filtered
                    </button>
                  </div>
                </div>

                {draft.scopeMode === "filtered" && (
                  <div className="space-y-3 pt-1">
                    {/* Priorities */}
                    <div className="space-y-1.5">
                      <span className="text-[12px] text-ink-2">Priorities</span>
                      <div className="flex flex-wrap gap-1.5">
                        {([1, 2, 3] as const).map((p) => {
                          const active = draft.rulePriorities.includes(p);
                          return (
                            <button
                              key={p}
                              type="button"
                              aria-pressed={active}
                              onClick={() => togglePriority(p)}
                              className={`rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-all duration-150 ease-out ${
                                active
                                  ? "border-accent/50 bg-accent/15 text-ink"
                                  : "border-line bg-card text-muted hover:border-line-strong hover:text-ink"
                              }`}
                            >
                              P{p}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Groups */}
                    <div className="space-y-1.5">
                      <span className="text-[12px] text-ink-2">Groups</span>
                      <div className="flex flex-wrap gap-1.5">
                        {groups.map((g) => {
                          const active = draft.ruleGroups.includes(g.id);
                          return (
                            <button
                              key={g.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => toggleGroup(g.id)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] transition-all duration-150 ease-out ${
                                active
                                  ? "border-accent/50 bg-accent/15 text-ink"
                                  : "border-line bg-card text-muted hover:border-line-strong hover:text-ink"
                              }`}
                            >
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: g.color || "#6b7280" }}
                              />
                              <span>{g.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Specific Repos */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] text-ink-2">Specific Repos (OR pinned)</span>
                        <span className="text-[11px] text-muted tnum">{draft.ruleRepoIds.length} pinned</span>
                      </div>
                      {draft.ruleRepoIds.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {draft.ruleRepoIds.map((rid) => {
                            const repo = repoById.get(rid);
                            return (
                              <button
                                key={rid}
                                type="button"
                                onClick={() => toggleRepoId(rid)}
                                className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] text-ink hover:bg-accent/20"
                              >
                                <span>{repo?.full_name ?? `Repo #${rid}`}</span>
                                <X size={11} />
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <input
                        type="text"
                        value={repoSearch}
                        onChange={(e) => setRepoSearch(e.target.value)}
                        placeholder="Filter repositories to pin..."
                        aria-label="Filter specific repos"
                        className="h-8 w-full rounded-lg border border-line bg-card px-2.5 text-[12px] text-ink"
                      />
                      {searchableRepos.length > 0 && (
                        <div className="max-h-20 space-y-0.5 overflow-y-auto rounded-lg border border-line bg-card p-1.5">
                          {searchableRepos.map((r) => {
                            const checked = draft.ruleRepoIds.includes(r.id);
                            return (
                              <label
                                key={r.id}
                                className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-[12px] text-ink-2 hover:bg-soft"
                              >
                                <span className="flex items-center gap-2 truncate">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleRepoId(r.id)}
                                  />
                                  <span className="truncate">{r.full_name}</span>
                                </span>
                                <span className="shrink-0 text-[11px] text-muted tnum">P{r.priority}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Action bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={testing || busy}
                    onClick={() => void handleSendTest()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card px-3 py-1.5 text-[13px] font-medium text-ink transition-all duration-150 ease-out hover:border-line-strong hover:bg-soft active:scale-[0.98] disabled:opacity-50"
                  >
                    <Send size={13} />
                    <span>{testing ? "Testing…" : "Send test"}</span>
                  </button>

                  <button
                    type="submit"
                    disabled={busy || testing}
                    className="rounded-lg bg-accent px-3.5 py-1.5 text-[13px] font-medium text-on-accent transition-all duration-150 ease-out hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
                  >
                    {selectedId === "new" || !selectedChannel ? "Create channel" : "Save channel"}
                  </button>
                </div>

                {typeof selectedId === "number" && (
                  <div className="flex items-center gap-2">
                    {confirmDelete ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete()}
                          className="rounded-lg bg-down px-2.5 py-1.5 text-[12px] font-medium text-on-accent hover:opacity-90"
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDelete(false)}
                          className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-ink-2 hover:bg-soft"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDelete(true)}
                        className="inline-flex items-center gap-1 rounded-lg border border-down/30 px-2.5 py-1.5 text-[12px] text-down hover:bg-down/10"
                      >
                        <Trash2 size={13} />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </form>

            {/* Recent Deliveries */}
            {typeof selectedId === "number" && (
              <div className="mt-5 space-y-2 border-t border-line pt-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-[13px] font-semibold text-ink">Recent Deliveries</h4>
                  <button
                    type="button"
                    disabled={loadingDeliveries}
                    onClick={() => void loadDeliveries(selectedId)}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-page px-2 py-1 text-[11px] text-ink-2 hover:bg-soft hover:text-ink"
                  >
                    <RefreshCw size={11} className={loadingDeliveries ? "animate-spin" : ""} />
                    <span>Refresh</span>
                  </button>
                </div>

                {deliveries.length === 0 ? (
                  <p className="text-[12px] text-muted">No deliveries recorded yet.</p>
                ) : (
                  <div className="divide-y divide-line rounded-xl border border-line bg-page">
                    {deliveries.map((d) => (
                      <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px]">
                        <div className="flex min-w-0 items-center gap-2">
                          {d.status === "sent" ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-up/15 px-1.5 py-0.5 text-[11px] font-medium text-up">
                              <Check size={11} />
                              <span>Sent</span>
                            </span>
                          ) : (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-down/15 px-1.5 py-0.5 text-[11px] font-medium text-down">
                              <AlertTriangle size={11} />
                              <span>Failed</span>
                            </span>
                          )}
                          <span className="shrink-0 rounded border border-line bg-card px-1.5 py-0.5 text-[10px] uppercase text-muted">
                            {d.delivery_kind}
                          </span>
                          <span className="truncate font-medium text-ink">
                            {d.repo_full_name || (d.delivery_kind === "test" ? "Test notification" : "—")}
                          </span>
                          {d.update_label && d.delivery_kind !== "digest" && (
                            <span className="shrink-0 font-mono text-[11px] text-muted">{d.update_label}</span>
                          )}
                        </div>
                        <span title={formatLocalDateTime(d.created_at)} className="shrink-0 text-[11px] text-muted tnum">
                          {formatRelativeTime(d.created_at, now)}
                        </span>
                        {d.error_message && (
                          <p className="w-full break-words text-[11px] text-down">{d.error_message}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
