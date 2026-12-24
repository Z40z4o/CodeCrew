import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowDown,
  BookmarkPlus,
  Check,
  Copy,
  ImagePlus,
  Paperclip,
  Pin,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { api } from "../../../api";
import { useAppData } from "../../../context/AppDataContext";
import { useTheme } from "../../../context/ThemeContext";
import { useI18n } from "../../../i18n";
import { EffortSelector, ModelSelector } from "../../../components/ModelSelector";
import type { Agent, Channel, EffortType, EngineType } from "../../../types";
import {
  Badge,
  Button,
  Modal,
  StudioAvatar,
  studioSelectCls,
} from "../../../ui/primitives";

function formatMsgTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function DiscussTab({ channel }: { channel: Channel }) {
  const { tr } = useI18n();
  const { isPro } = useTheme();
  const {
    messages,
    hasMoreMessages,
    loadOlderMessages,
    loadAroundMessage,
    agents,
    agentMap,
    managerMap,
    health,
    isRunning,
    queuedCount,
    typingInfo,
    streamingMsg,
    nav,
    clearJumpToMsg,
    sendMessage,
    stopChannel,
    openProject,
    refreshAll,
    pushToast,
  } = useAppData();

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [attachedImages, setAttachedImages] = useState<Array<{ id: string; url: string; path: string; filename: string }>>([]);
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const [uploading, setUploading] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [showOverridePanel, setShowOverridePanel] = useState(false);
  const [overrideAgentId, setOverrideAgentId] = useState("");
  const [overrideModel, setOverrideModel] = useState("");
  const [overrideEffort, setOverrideEffort] = useState<"" | EffortType>("");
  const [mentionIdx, setMentionIdx] = useState(0);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [rawErrOpen, setRawErrOpen] = useState<Record<number, boolean>>({});
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [showBottomBtn, setShowBottomBtn] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [localFilePreview, setLocalFilePreview] = useState<{ path: string; name: string; content: string } | null>(null);
  const [lightboxImg, setLightboxImg] = useState<{ src: string; alt: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const currentChannel = useRef(channel.id);
  currentChannel.current = channel.id;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const desktop = () => (window as Window & { pywebview?: { api?: {
    pick_paths: (folder: boolean) => Promise<string[]>;
    copied_paths: () => Promise<string[]>;
  } } }).pywebview?.api;
  const dropTime = useRef(0);
  const addRefs = (paths: string[]) => {
    if (currentChannel.current !== channel.id) return;
    setAttachedFiles(prev => Array.from(new Set([...prev, ...paths])));
    textareaRef.current?.focus();
  };
  const pickPaths = async (folder: boolean) => {
    try {
      const api = desktop();
      if (!api) throw new Error();
      addRefs(await api.pick_paths(folder));
    } catch {
      pushToast(tr("请复制完整路径后粘贴到输入框", "Paste the full path into the message box"), "warn");
    }
  };
  useEffect(() => {
    dropTime.current = 0;
    const dropped = (e: Event) => {
      if (!dropTime.current || Date.now() - dropTime.current > 4000) return;
      dropTime.current = 0;
      const paths = (e as CustomEvent<string[]>).detail;
      if (paths.length) addRefs(paths);
      else pushToast(tr("请点「文件」选择本地文件", "Choose a local file using Files"), "warn");
    };
    window.addEventListener("local-drop", dropped);
    return () => window.removeEventListener("local-drop", dropped);
  }, [channel.id]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const msgRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const attemptedJumpIdRef = useRef<number | null>(null);

  const agyModels = health?.agy_models || [];
  const codexModels = health?.codex_models || [];
  const claudeModels = health?.claude_models || [];
  const codexModelEfforts = health?.codex_model_efforts || {};

  const memberAgents = useMemo(() => {
    if (channel.type === "dm") {
      const dm = agents.find((a) => a.id === channel.dm_agent_id);
      return dm ? [dm] : [];
    }
    const list = (channel.member_agent_ids || [])
      .map((id) => agentMap.get(id))
      .filter((a): a is Agent => Boolean(a));
    return list.length > 0 ? list : agents;
  }, [agentMap, agents, channel]);

  // Reset per-channel composer state
  useEffect(() => {
    setOverrideAgentId("");
    setOverrideModel("");
    setOverrideEffort("");
    setAttachedImages([]);
    setAttachedFiles([]);
    setSearchQ("");
    setPinnedOnly(false);
    setShowSearch(false);
  }, [channel.id]);

  // Jump to highlighted message (fetch around target at most once to avoid loops)
  useEffect(() => {
    if (!nav.jumpToMsgId) {
      attemptedJumpIdRef.current = null;
      return;
    }
    const targetId = nav.jumpToMsgId;
    if (searchQ || pinnedOnly) {
      setSearchQ("");
      setPinnedOnly(false);
    }
    const el = msgRefs.current[targetId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightId(targetId);
      attemptedJumpIdRef.current = null;
      clearJumpToMsg();
      window.setTimeout(() => setHighlightId((cur) => (cur === targetId ? null : cur)), 2500);
      return;
    }
    if (attemptedJumpIdRef.current === targetId) return;
    attemptedJumpIdRef.current = targetId;
    let alive = true;
    loadAroundMessage(targetId)
      .then(() => {
        if (!alive) return;
        window.setTimeout(() => {
          if (!msgRefs.current[targetId]) {
            clearJumpToMsg();
          }
        }, 180);
      })
      .catch(() => {
        if (alive) clearJumpToMsg();
      });
    return () => {
      alive = false;
    };
  }, [clearJumpToMsg, loadAroundMessage, messages.length, nav.jumpToMsgId, pinnedOnly, searchQ]);

  // Auto-scroll on new messages when near bottom
  useEffect(() => {
    if (isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, streamingMsg?.content, typingInfo]);

  const visibleMessages = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return messages.filter((m) => {
      if (pinnedOnly && !m.is_pinned) return false;
      if (q && !m.content.toLowerCase().includes(q) && !m.sender_name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [messages, pinnedOnly, searchQ]);

  const mentionMatch = draft.match(/(?:^|\s)@([^\s@]*)$/);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionCandidates =
    mentionQuery !== null && channel.type === "group"
      ? memberAgents.filter(
          (a) => a.name.toLowerCase().includes(mentionQuery) || a.id.toLowerCase().includes(mentionQuery)
        )
      : [];

  const applyMention = (ag: Agent) => {
    setDraft((prev) => prev.replace(/(^|\s)@([^\s@]*)$/, `$1@${ag.name} `));
    setMentionIdx(0);
    textareaRef.current?.focus();
  };

  const handleUploadFile = async (file: File) => {
    setUploading(n => n + 1);
    try {
      if (file.type.startsWith("image/") && file.size <= 5 * 1024 * 1024) {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        const uploaded = await api.uploadAttachment(channel.id, data, file.name);
        if (currentChannel.current === channel.id) setAttachedImages(prev => [...prev, uploaded]);
      } else {
        pushToast(tr("截图限 5 MB，大图请用「文件」引用原图", "For images over 5 MB use Files"), "warn");
      }
    } catch (err) {
      pushToast(String(err), "danger");
    } finally {
      setUploading(n => n - 1);
    }
  };

  const submitMsg = async (interrupt = false) => {
    const text = draft.trim();
    if ((!text && attachedImages.length === 0 && attachedFiles.length === 0) || sending || uploading > 0) return;
    const imgMd = attachedImages.map((img) => `![${img.filename}](${img.url})`).join("\n");
    const refs = attachedFiles.map(path => "[本地引用] " + path).join("\n");
    const content = [text, refs, imgMd].filter(Boolean).join("\n\n");
    setSending(true);
    try {
      await sendMessage(channel.id, {
        content,
        override_agent_id: overrideAgentId || null,
        override_model: overrideModel.trim() || null,
        override_effort: overrideEffort || null,
        max_rounds: channel.type === "group" ? channel.max_rounds : 1,
        image_paths: attachedImages.map((i) => i.path),
        interrupt,
      });
      setDraft("");
      setAttachedImages([]);
      setAttachedFiles([]);
      setOverrideAgentId("");
      setOverrideModel("");
      setOverrideEffort("");
      isNearBottomRef.current = true;
    } catch (err) {
      pushToast(String(err), "danger");
    } finally {
      setSending(false);
    }
  };

  const isLocalHref = (href?: string) => {
    if (!href) return false;
    const h = href.trim();
    return (
      h.toLowerCase().startsWith("file://") ||
      /^[a-zA-Z]:[\\/]/.test(h) ||
      (!h.startsWith("http://") && !h.startsWith("https://") && !h.startsWith("#") && !h.startsWith("/api/") && /\.[a-zA-Z0-9]{1,8}$/.test(h))
    );
  };

  const insertText = (text: string) => {
    const box = textareaRef.current;
    if (!box || currentChannel.current !== channel.id) return;
    box.focus();
    box.setRangeText(text, box.selectionStart, box.selectionEnd, "end");
    setDraft(box.value);
    setMentionIdx(0);
  };

  const pasteClipboard = async () => {
    textareaRef.current?.focus();
    try {
      const paths = await desktop()?.copied_paths();
      if (paths?.length) { addRefs(paths); return; }
      if (navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          if (item.types.includes("text/plain")) {
            insertText(await (await item.getType("text/plain")).text());
            return;
          }
          const mime = item.types.find(t => t.startsWith("image/"));
          if (mime) {
            const blob = await item.getType(mime);
            if (currentChannel.current === channel.id)
              await handleUploadFile(new File([blob], "clipboard." + mime.split("/")[1], { type: mime }));
            return;
          }
        }
      } else {
        const text = await navigator.clipboard.readText();
        if (text) { insertText(text); return; }
      }
    } catch { /* Native paste remains available without clipboard read permission. */ }
    pushToast(tr("请在输入框按 Ctrl+V 粘贴", "Press Ctrl+V in the message box"), "warn");
  };

  const selectedOverrideAgent = agentMap.get(overrideAgentId) || memberAgents[0];

  return (
    <div
      data-testid="discuss-tab"
      onPaste={(e) => {
        const box = textareaRef.current;
        if (!box || !box.isConnected || box.disabled) return;
        const target = e.target as HTMLElement;
        if (target !== box && target.closest("input,textarea,[contenteditable=true]")) return;
        const files = Array.from(e.clipboardData.files);
        if (files.length) {
          e.preventDefault();
          void (async () => {
            const paths = await desktop()?.copied_paths().catch(() => []);
            if (paths?.length) addRefs(paths);
            else if (files.every(f => f.type.startsWith("image/") && /^image\./i.test(f.name)))
              files.forEach(handleUploadFile);
            else pushToast(tr("请点「文件」引用本地路径", "Use Files to reference a local path"), "warn");
          })();
          box.focus();
        } else if (target !== box) {
          const text = e.clipboardData.getData("text/plain");
          if (text) {
            e.preventDefault();
            insertText(text);
          }
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        dropTime.current = Date.now();
        if (!desktop()) pushToast(tr("请粘贴完整路径", "Paste the full path"), "warn");
      }}
      className="flex-1 flex flex-col min-h-0 relative"
    >
      {isDragging && (
        <div className="absolute inset-3 z-30 rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)] backdrop-blur-[1px] flex items-center justify-center text-[14px] font-medium text-[var(--accent)] pointer-events-none">
          {tr("松开鼠标引用本地路径", "Drop to reference local paths")}
        </div>
      )}

      {/* Compact In-Channel Search & Pinned Strip */}
      <div className="px-5 py-2 border-b border-[var(--border)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2 text-[12px] shrink-0">
        <div className="flex items-center gap-2">
          {showSearch ? (
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-2.5" />
              <input
                autoFocus
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder={tr("搜本频道消息...", "Filter messages...")}
                className="h-7 pl-8 pr-7 rounded-lg bg-[var(--bg-inset)] border border-[var(--border)] focus:border-[var(--accent)] text-[12px] outline-none w-52"
              />
              <button
                type="button"
                onClick={() => {
                  setSearchQ("");
                  setShowSearch(false);
                }}
                className="absolute right-2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowSearch(true)}
              className="h-7 px-2.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--ink-secondary)] inline-flex items-center gap-1.5 transition"
            >
              <Search className="w-3.5 h-3.5" />
              <span>{tr("搜索记录", "Search")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setPinnedOnly((v) => !v)}
            className={`h-7 px-2.5 rounded-lg border inline-flex items-center gap-1 transition ${
              pinnedOnly
                ? "bg-[var(--warn-soft)] border-[var(--warn-border)] text-[var(--warn)] font-medium"
                : "border-transparent hover:bg-[var(--bg-hover)] text-[var(--ink-secondary)]"
            }`}
          >
            <Pin className="w-3 h-3" />
            <span>
              {tr(`置顶 (${messages.filter((m) => m.is_pinned).length})`, `Pinned (${messages.filter((m) => m.is_pinned).length})`)}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {isRunning && (
            <Button size="xs" variant="danger" onClick={() => stopChannel(channel.id)}>
              <Square className="w-3 h-3 fill-current" />
              {tr("停止回复", "Stop")}
            </Button>
          )}
          <div className="hidden sm:flex -space-x-1.5">
            {memberAgents.slice(0, 5).map((a) => (
              <StudioAvatar key={a.id} entity={a} size="xs" ring title={`${a.name} (${a.engine})`} />
            ))}
          </div>
        </div>
      </div>

      {/* Message Stream */}
      <div
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
          isNearBottomRef.current = dist < 120;
          setShowBottomBtn(dist > 280);
        }}
        className="flex-1 overflow-y-auto px-4 sm:px-8 py-5"
      >
        <div className="max-w-3xl mx-auto space-y-4">
          {hasMoreMessages && !searchQ && !pinnedOnly && (
            <div className="flex justify-center">
              <Button
                size="xs"
                variant="secondary"
                disabled={loadingOlder}
                onClick={async () => {
                  setLoadingOlder(true);
                  try {
                    await loadOlderMessages();
                  } finally {
                    setLoadingOlder(false);
                  }
                }}
              >
                {loadingOlder ? tr("加载中...", "Loading...") : tr("加载更早消息", "Load earlier messages")}
              </Button>
            </div>
          )}

          {visibleMessages.length === 0 && !typingInfo && !streamingMsg && (
            <div className="py-16 text-center space-y-2">
              <div className="text-[15px] font-semibold text-[var(--ink-primary)]">
                {channel.type === "dm"
                  ? tr(`和 ${memberAgents[0]?.name || "成员"} 开始私聊`, `Start chatting with ${memberAgents[0]?.name || "your teammate"}`)
                  : tr(`欢迎来到「${channel.name}」协作室`, `Welcome to "${channel.name}"`)}
              </div>
              <p className="text-[12.5px] text-[var(--ink-secondary)]">
                {tr(
                  "直接发消息，或输入 @ 指定某位成员发言；也可以粘贴截图或拖拽文件进来。",
                  "Send a message, @mention a teammate, or drop images & files here."
                )}
              </p>
            </div>
          )}

          {visibleMessages.map((m) => {
            if (m.sender_type === "system") {
              const isFailure = Boolean(m.meta?.is_error || m.meta?.is_failure);
              const rawErr = String(m.meta?.raw_error || "");
              const failedAgentId = String(m.meta?.failed_agent_id || "");
              const failedAgent = failedAgentId ? agentMap.get(failedAgentId) : undefined;
              const fallbackEngine: EngineType | null = (() => {
                if (!isFailure || !failedAgent) return null;
                const cur = failedAgent.engine;
                const hasAgy = Boolean(health?.agy_bin || health?.agy_sdk);
                const hasCodex = Boolean(health?.codex_bin);
                const hasClaude = Boolean(health?.claude_bin);
                if (cur !== "antigravity" && hasAgy) return "antigravity";
                if (cur !== "codex" && hasCodex) return "codex";
                if (cur !== "claude_code" && hasClaude) return "claude_code";
                return null;
              })();
              const fallbackLabel =
                fallbackEngine === "antigravity"
                  ? "AGY"
                  : fallbackEngine === "codex"
                  ? "Codex"
                  : fallbackEngine === "claude_code"
                  ? "Claude"
                  : "";
              return (
                <div
                  key={m.id}
                  ref={(el) => {
                    msgRefs.current[m.id] = el;
                  }}
                  className={`flex justify-center rounded-xl transition ${
                    highlightId === m.id ? "ring-2 ring-[var(--accent)] p-1" : ""
                  }`}
                >
                  <div
                    data-testid={isFailure ? `error-msg-${m.id}` : undefined}
                    className={`max-w-xl px-3.5 py-2 rounded-xl border text-[12px] space-y-1.5 ${
                      isFailure
                        ? "bg-[var(--danger-soft)] border-[var(--danger-border)] text-[var(--danger)]"
                        : "bg-[var(--bg-inset)] border-[var(--border)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <span>{m.content}</span>
                      {isFailure && (
                        <>
                          <Button
                            size="xs"
                            variant="secondary"
                            data-testid={`retry-msg-${m.id}`}
                            disabled={retryingId === m.id}
                            onClick={async () => {
                              setRetryingId(m.id);
                              try {
                                await api.retryFailedMessage(channel.id, m.id);
                                pushToast(tr("已重新派发该成员重试", "Retrying failed agent..."), "info");
                              } catch (err) {
                                pushToast(String(err), "danger");
                              } finally {
                                setRetryingId(null);
                              }
                            }}
                          >
                            <RotateCcw className="w-3 h-3" />
                            {tr("重试", "Retry")}
                          </Button>
                          {fallbackEngine && (
                            <Button
                              size="xs"
                              variant="accent"
                              data-testid={`retry-fallback-msg-${m.id}`}
                              disabled={retryingId === m.id}
                              onClick={async () => {
                                setRetryingId(m.id);
                                try {
                                  await api.retryFailedMessage(channel.id, m.id, {
                                    override_engine: fallbackEngine,
                                  });
                                  pushToast(
                                    tr(`已切至 ${fallbackLabel} 引擎重试`, `Retrying on ${fallbackLabel}...`),
                                    "info"
                                  );
                                } catch (err) {
                                  pushToast(String(err), "danger");
                                } finally {
                                  setRetryingId(null);
                                }
                              }}
                            >
                              {tr(`切 ${fallbackLabel} 重试`, `Switch to ${fallbackLabel}`)}
                            </Button>
                          )}
                          {rawErr && (
                            <button
                              type="button"
                              onClick={() => setRawErrOpen((p) => ({ ...p, [m.id]: !p[m.id] }))}
                              className="underline text-[11px]"
                            >
                              {rawErrOpen[m.id] ? tr("收起", "Hide") : tr("详情", "Details")}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                    {isFailure && rawErr && rawErrOpen[m.id] && (
                      <pre className="p-2 rounded-lg bg-[var(--bg-surface)] text-[11px] font-mono overflow-x-auto max-h-36 whitespace-pre-wrap break-all">
                        {rawErr}
                      </pre>
                    )}
                  </div>
                </div>
              );
            }

            const isUser = m.sender_type === "user";
            const ag = !isUser ? agentMap.get(m.sender_id) : undefined;
            const mgr = !isUser && !ag ? managerMap.get(m.sender_id) : undefined;
            const avatarEntity =
              ag ||
              (mgr
                ? { name: mgr.name, avatar_color: mgr.avatar_color, avatar_url: mgr.avatar_url }
                : undefined);

            const cacheTok = m.cache_read_tokens || 0;
            const netTotal = Math.max(0, m.est_input_tokens - cacheTok) + m.est_output_tokens;

            return (
              <div
                key={m.id}
                ref={(el) => {
                  msgRefs.current[m.id] = el;
                }}
                className={`flex gap-3 rounded-2xl transition ${isUser ? "flex-row-reverse" : ""} ${
                  highlightId === m.id ? "ring-2 ring-[var(--accent)] bg-[var(--accent-soft)] p-2 -mx-2" : ""
                }`}
              >
                {isUser ? (
                  <div
                    className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold shadow-[var(--shadow-xs)] mt-0.5 bg-[var(--cta-bg)] text-[var(--cta-ink)]"
                  >
                    {tr("我", "Me")}
                  </div>
                ) : (
                  <StudioAvatar
                    entity={avatarEntity}
                    fallbackName={m.sender_name}
                    size="md"
                    className="mt-0.5"
                  />
                )}

                <div className={`max-w-[82%] space-y-1 ${isUser ? "items-end flex flex-col" : ""}`}>
                  <div className="flex items-center gap-2 text-[11.5px] text-[var(--ink-muted)] flex-wrap">
                    <span className="font-semibold text-[var(--ink-primary)]">{m.sender_name}</span>
                    {mgr && <Badge tone="accent">{tr("大管家", "Manager")}</Badge>}
                    {isPro && m.model_used && (
                      <span className="px-1.5 py-0.2 rounded bg-[var(--bg-inset)] font-mono text-[10.5px]">
                        {m.model_used}
                      </span>
                    )}
                    {isPro && m.effort_used && (
                      <span className="px-1.5 py-0.2 rounded bg-[var(--active-soft)] text-[var(--active)] text-[10.5px]">
                        {m.effort_used}
                      </span>
                    )}
                    {isPro && netTotal > 0 && (
                      <span className="font-mono text-[10.5px] tabular-nums">
                        ~{netTotal >= 1000 ? `${(netTotal / 1000).toFixed(1)}k` : netTotal} tok
                      </span>
                    )}
                    {m.is_pinned && <Badge tone="warn">📌 {tr("置顶", "Pinned")}</Badge>}
                    <span className="text-[10.5px] tabular-nums">{formatMsgTime(m.created_at)}</span>
                  </div>

                  <div
                    className={`group relative select-text rounded-2xl px-4 py-2.5 ${
                      isUser
                        ? "bg-[var(--cta-bg)] text-[var(--cta-ink)] rounded-tr-sm shadow-[var(--shadow-card)] studio-prose-inverse"
                        : "bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-primary)] rounded-tl-sm shadow-[var(--shadow-card)]"
                    }`}
                  >
                    {/* Hover Actions */}
                    <div className="hidden group-hover:flex items-center gap-1 absolute -top-3 right-2 px-1.5 py-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)] shadow-sm">
                      <button
                        type="button"
                        title={tr("复制", "Copy")}
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(m.content);
                          } catch {
                            const area = document.createElement("textarea");
                            area.value = m.content;
                            area.style.position = "fixed";
                            area.style.left = "-10000px";
                            document.body.appendChild(area);
                            area.select();
                            let ok = false;
                            try { ok = document.execCommand("copy"); }
                            finally { area.remove(); }
                            if (!ok) {
                              pushToast(tr("请选中文字后按 Ctrl+C", "Select text and press Ctrl+C"), "warn");
                              return;
                            }
                          }
                          setCopiedId(m.id);
                          window.setTimeout(() => setCopiedId((cur) => (cur === m.id ? null : cur)), 1400);
                        }}
                        className="p-1 text-[var(--ink-secondary)] hover:text-[var(--accent)]"
                      >
                        {copiedId === m.id ? <Check className="w-3 h-3 text-[var(--success)]" /> : <Copy className="w-3 h-3" />}
                      </button>
                      {channel.type === "group" && (
                        <button
                          type="button"
                          title={tr("写入项目方案 SPEC", "Append to SPEC")}
                          onClick={async () => {
                            try {
                              await api.appendSpec(channel.id, m.content, m.sender_name);
                              pushToast(tr("已沉淀到 .hub/SPEC.md", "Appended to SPEC.md"), "success");
                            } catch (err) {
                              pushToast(String(err), "danger");
                            }
                          }}
                          className="p-1 text-[var(--ink-secondary)] hover:text-[var(--accent)]"
                        >
                          <BookmarkPlus className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        title={m.is_pinned ? tr("取消置顶", "Unpin") : tr("置顶共识", "Pin")}
                        onClick={async () => {
                          try {
                            await api.togglePinMessage(channel.id, m.id);
                          } catch (err) {
                            pushToast(String(err), "danger");
                          }
                        }}
                        className={`p-1 ${m.is_pinned ? "text-[var(--warn)]" : "text-[var(--ink-secondary)] hover:text-[var(--warn)]"}`}
                      >
                        <Pin className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title={tr("删除", "Delete")}
                        onClick={async () => {
                          try {
                            await api.deleteMessage(channel.id, m.id);
                            await refreshAll();
                          } catch (err) {
                            pushToast(String(err), "danger");
                          }
                        }}
                        className="p-1 text-[var(--ink-secondary)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="studio-prose">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          img: ({ src, alt }) => (
                            <img
                              src={src}
                              alt={alt || "image"}
                              onClick={() => src && setLightboxImg({ src, alt: alt || "image" })}
                              className="max-h-72 rounded-xl border border-[var(--border)] my-1.5 cursor-zoom-in"
                            />
                          ),
                          a: ({ href, children }) =>
                            isLocalHref(href) ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!href) return;
                                  try {
                                    const res = await api.getLocalFilePreview(href, channel.id);
                                    setLocalFilePreview({ path: res.path, name: res.name, content: res.content });
                                  } catch {
                                    api.revealLocalFile(href, channel.id).catch(() => {});
                                  }
                                }}
                                className="text-[var(--accent)] underline font-medium"
                              >
                                {children}
                              </button>
                            ) : (
                              <a href={href} target="_blank" rel="noreferrer">
                                {children}
                              </a>
                            ),
                        }}
                      >
                        {m.content}
                      </ReactMarkdown>
                    </div>

                    {m.task_id && channel.type === "group" && (
                      <div className="mt-2 pt-2 border-t border-[var(--border)]">
                        <Button
                          size="xs"
                          variant="soft"
                          onClick={() => openProject(channel.id, "flow", { taskId: m.task_id || "" })}
                        >
                          {tr("去推进图查看代码 Diff →", "Inspect Diff in Flow →")}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Streaming & Typing indicators */}
          {streamingMsg && streamingMsg.channelId === channel.id && (
            <div className="flex gap-3 animate-studio-in">
              <StudioAvatar entity={agentMap.get(streamingMsg.agentId)} fallbackName={streamingMsg.agentName} size="md" />
              <div className="max-w-[82%] space-y-1">
                <div className="text-[11.5px] font-semibold text-[var(--active)] flex items-center gap-1.5">
                  <span>{streamingMsg.agentName}</span>
                  <Badge tone="active">{tr("生成中...", "Streaming...")}</Badge>
                </div>
                <div className="rounded-2xl rounded-tl-sm px-4 py-2.5 bg-[var(--bg-surface)] border border-[var(--active-border)] studio-prose">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamingMsg.content}</ReactMarkdown>
                </div>
              </div>
            </div>
          )}

          {typingInfo && !streamingMsg && (
            <div className="text-[12px] text-[var(--active)] flex items-center gap-2 pl-11">
              <span className="w-2 h-2 rounded-full bg-[var(--active)] animate-pulse" />
              <span>{typingInfo}</span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {showBottomBtn && (
        <button
          type="button"
          onClick={() => {
            isNearBottomRef.current = true;
            bottomRef.current?.scrollIntoView({ behavior: "smooth" });
          }}
          className="absolute right-6 bottom-36 z-20 h-8 px-3 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-md text-[12px] text-[var(--ink-primary)] inline-flex items-center gap-1 hover:border-[var(--accent)]"
        >
          <ArrowDown className="w-3.5 h-3.5" />
          {tr("回到底部", "Latest")}
        </button>
      )}

      {/* Floating Sculpted Composer */}
      <div className="px-4 sm:px-8 pb-4 pt-2 bg-[var(--bg-canvas)] shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitMsg(false);
          }}
          className="max-w-3xl mx-auto space-y-2 relative"
        >
          {/* @Mention Popover */}
          {mentionCandidates.length > 0 && (
            <div className="absolute bottom-full left-0 mb-2 w-64 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border)] shadow-[var(--shadow-float)] p-1.5 z-30">
              {mentionCandidates.map((ag, idx) => (
                <button
                  key={ag.id}
                  type="button"
                  onClick={() => applyMention(ag)}
                  className={`w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-left text-[12.5px] ${
                    idx === mentionIdx ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium" : "hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <StudioAvatar entity={ag} size="xs" />
                  <span className="truncate">{ag.name}</span>
                </button>
              ))}
            </div>
          )}

          {uploading > 0 && <div className="text-xs">{tr("正在添加图片…", "Attaching files…")}</div>}
          {attachedFiles.length > 0 && <div className="flex gap-2 flex-wrap">
            {attachedFiles.map(path => <span key={path} className="inline-flex items-center gap-2 text-xs p-2 rounded-lg bg-[var(--bg-inset)]">
              <Paperclip className="w-4 h-4" />
              <span className="truncate max-w-56" title={path}>{path.split(/[\\/]/).pop() || path}</span>
              <button type="button" title={tr("取消引用", "Remove from message, keep local file")}
                onClick={() => setAttachedFiles(prev => prev.filter(x => x !== path))}>×</button>
            </span>)}
          </div>}
          {attachedImages.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachedImages.map((img) => (
                <div key={img.id} className="relative group">
                  <img src={img.url} alt={img.filename} className="h-14 w-14 object-cover rounded-xl border border-[var(--border)]" />
                  <button
                    type="button"
                    onClick={() => setAttachedImages((p) => p.filter((x) => x.id !== img.id))}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--danger)] text-white flex items-center justify-center"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {(isPro || showOverridePanel) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)]">
              {channel.type === "group" && (
                <select
                  value={overrideAgentId}
                  onChange={(e) => setOverrideAgentId(e.target.value)}
                  className={`${studioSelectCls} !h-8 text-[12px]`}
                >
                  <option value="">{tr("自动路由 / 按 @提及", "Auto route / @mention")}</option>
                  {memberAgents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {tr(`指定：${a.name}`, `Direct: ${a.name}`)}
                    </option>
                  ))}
                </select>
              )}
              <ModelSelector
                engine={(selectedOverrideAgent?.engine || "antigravity") as EngineType}
                value={overrideModel}
                onChange={setOverrideModel}
                agyModels={agyModels}
                codexModels={codexModels}
                claudeModels={claudeModels}
                placeholder={tr("默认随成员模型", "Member default model")}
                className={`${studioSelectCls} !h-8 text-[12px]`}
              />
              <EffortSelector
                engine={selectedOverrideAgent?.engine}
                model={overrideModel || selectedOverrideAgent?.model || ""}
                value={overrideEffort}
                onChange={setOverrideEffort}
                codexModelEfforts={codexModelEfforts}
                allowEmpty
                className={`${studioSelectCls} !h-8 text-[12px]`}
              />
            </div>
          )}

          <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-[var(--shadow-card)] focus-within:border-[var(--accent)] transition-all p-2.5 space-y-2">
            <textarea
              ref={textareaRef}
              rows={2}
              data-testid="chat-composer-input"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setMentionIdx(0);
              }}
              onKeyDown={(e) => {
                if (mentionCandidates.length > 0) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setMentionIdx((i) => (i + 1) % mentionCandidates.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setMentionIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
                    return;
                  }
                  if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    applyMention(mentionCandidates[mentionIdx] || mentionCandidates[0]);
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submitMsg(false);
                }
              }}
              placeholder={
                channel.type === "dm"
                  ? tr("直接输入想法，Enter 发送...", "Message directly (Enter to send)...")
                  : tr("给团队发消息或 @某位成员，Enter 发送，Shift+Enter 换行...", "Message the team or @mention someone (Enter to send)...")
              }
              className="w-full px-2 py-1 bg-transparent text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none resize-none leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onMouseDown={e => e.preventDefault()}
                  onClick={pasteClipboard}
                  title={tr("粘贴文字或截图，文件请按 Ctrl+V", "Paste text or screenshot. Use Ctrl+V for files.")}
                  className="p-1.5 rounded-lg text-xs text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  {tr("粘贴", "Paste")}
                </button>
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  title={tr("贴图 / 上传图片", "Attach image")}
                  className="p-1.5 rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
                >
                  <ImagePlus className="w-4 h-4" />
                </button>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadFile(f);
                    e.target.value = "";
                  }}
                />
                {[false, true].map(folder => (
                  <button key={String(folder)} type="button" onClick={() => pickPaths(folder)}
                    title={tr("只引用本机路径，不上传文件", "Reference local paths only")}
                    className="inline-flex items-center gap-1 text-xs p-1.5 rounded-lg text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]">
                    {!folder && <Paperclip className="w-4 h-4" />}
                    {folder ? tr("文件夹", "Folder") : tr("文件", "Files")}
                  </button>
                ))}
                {!isPro && (
                  <button
                    type="button"
                    onClick={() => setShowOverridePanel((v) => !v)}
                    title={tr("临时指定模型/思考深度", "Override model/effort for this message")}
                    className={`h-7 px-2 rounded-lg text-[11.5px] inline-flex items-center gap-1 transition ${
                      showOverridePanel
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{tr("调节", "Tune")}</span>
                  </button>
                )}
                {channel.type === "group" && (
                  <div className="hidden sm:flex items-center gap-1 ml-1">
                    {memberAgents.slice(0, 4).map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setDraft((p) => (p ? `${p} @${a.name} ` : `@${a.name} `))}
                        className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border)] hover:border-[var(--accent)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--accent)] transition"
                      >
                        @{a.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {queuedCount > 0 && (
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    {tr(`排队 ${queuedCount}`, `${queuedCount} queued`)}
                  </span>
                )}
                {isRunning && (
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={(!draft.trim() && attachedImages.length === 0 && attachedFiles.length === 0) || sending || uploading > 0}
                    onClick={() => submitMsg(true)}
                  >
                    <Zap className="w-3 h-3 text-[var(--warn)]" />
                    {tr("打断插话", "Interrupt")}
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  data-testid="chat-send-btn"
                  disabled={(!draft.trim() && attachedImages.length === 0 && attachedFiles.length === 0) || sending || uploading > 0}
                >
                  <Send className="w-3.5 h-3.5" />
                  {tr("发送", "Send")}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </div>

      {/* Local File Preview Modal */}
      <Modal
        open={Boolean(localFilePreview)}
        onClose={() => setLocalFilePreview(null)}
        maxWidth="max-w-3xl"
        title={localFilePreview?.name}
        subtitle={localFilePreview?.path}
      >
        {localFilePreview && (
          <pre className="p-4 bg-[var(--code-bg)] text-[var(--code-ink)] text-[12px] font-mono overflow-x-auto whitespace-pre-wrap">
            {localFilePreview.content}
          </pre>
        )}
      </Modal>

      {/* Lightbox Image Preview */}
      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 z-[80] bg-black/80 flex items-center justify-center p-6 cursor-zoom-out"
        >
          <img src={lightboxImg.src} alt={lightboxImg.alt} className="max-w-full max-h-full rounded-xl shadow-2xl" />
        </div>
      )}
    </div>
  );
}
