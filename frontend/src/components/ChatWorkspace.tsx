import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  BookmarkPlus,
  Check,
  Compass,
  Copy,
  Eraser,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  FolderUp,
  Gauge,
  GitMerge,
  Globe,
  Hash,
  ImagePlus,
  MessageCircle,
  PackageCheck,
  Paperclip,
  Pin,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  UserPlus,
  X,
  Zap,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { AgentAvatar } from "./AgentAvatar";
import type {
  Agent,
  Channel,
  EffortType,
  EngineType,
  ManagerBot,
  Message,
  SandboxModeType,
  SessionItem,
  StreamingPreview,
  TaskItem,
} from "../types";
import {
  EffortSelector,
  extractEmbeddedEffort,
  getAgySiblingTiers,
  getAllowedEfforts,
  getDefaultModelForEngine,
  ModelSelector,
  switchAgyModelTier,
} from "./ModelSelector";

interface ChatWorkspaceProps {
  channel: Channel | null;
  messages: Message[];
  hasMoreMessages?: boolean;
  onLoadOlderMessages?: () => Promise<void>;
  onLoadAroundMessage?: (msgId: number) => Promise<void>;
  agents: Agent[];
  managerBots?: ManagerBot[];
  tasks: TaskItem[];
  sessions: SessionItem[];
  agyModels: string[];
  codexModels: string[];
  claudeModels?: string[];
  installedEngines?: { agy: boolean; codex: boolean; claude: boolean };
  codexModelEfforts: Record<string, EffortType[]>;
  isRunning: boolean;
  queuedCount?: number;
  typingInfo: string | null;
  streamingMsg?: StreamingPreview | null;
  jumpToMsgId?: number | null;
  onClearJump?: () => void;
  onSend: (opts: {
    content: string;
    override_agent_id?: string | null;
    override_engine?: EngineType | null;
    override_model?: string | null;
    override_effort?: EffortType | null;
    max_rounds?: number | null;
    image_paths?: string[];
    interrupt?: boolean;
  }) => Promise<void>;
  onStop: () => Promise<void>;
  onUpdateRounds: (rounds: number) => Promise<void>;
  onArchiveChannel: (id: string, archived: boolean) => Promise<void>;
  onDeleteChannel: (id: string) => Promise<void>;
  onOpenTaskDetail: (taskId: string) => void;
  onOpenArtifacts: () => void;
  onOpenChiefMode?: (channelId: string) => void;
  onRefreshAll: () => Promise<void>;
}

const AGY_MODEL_PRESETS = [
  "gemini-4-neon-low",
  "gemini-4-neon-medium",
  "gemini-4-neon-high",
  "gemini-4-neon-xhigh",
  "gemini-4-carbon-medium",
  "claude-sonnet-5-5-low",
  "claude-sonnet-5-5-medium",
  "claude-sonnet-5-5-high",
  "claude-opus-5-5-low",
  "claude-opus-5-5-medium",
  "claude-opus-5-5-high",
];

const TASK_STATUS_LABEL: Record<string, { zh: string; en: string; cls: string }> = {
  todo: { zh: "待执行", en: "To Do", cls: "bg-[#F2F3F5] text-[#646A73]" },
  running: { zh: "CLI 执行中", en: "Running", cls: "bg-[#EBF2FF] text-[#3370FF]" },
  in_review: { zh: "待验收", en: "In Review", cls: "bg-[#FFF7E6] text-[#D97706]" },
  done: { zh: "已完成", en: "Done", cls: "bg-[#E8F8F0] text-[#059669]" },
  blocked: { zh: "受阻", en: "Blocked", cls: "bg-[#FEECEB] text-[#F54A45]" },
};

export function ChatWorkspace({
  channel,
  messages,
  hasMoreMessages = false,
  onLoadOlderMessages,
  onLoadAroundMessage,
  agents,
  managerBots = [],
  tasks,
  sessions,
  agyModels,
  codexModels,
  claudeModels = [],
  installedEngines,
  codexModelEfforts,
  isRunning,
  queuedCount = 0,
  typingInfo,
  streamingMsg,
  jumpToMsgId = null,
  onClearJump,
  onSend,
  onStop,
  onUpdateRounds,
  onArchiveChannel,
  onDeleteChannel,
  onOpenTaskDetail,
  onOpenArtifacts,
  onOpenChiefMode,
  onRefreshAll,
}: ChatWorkspaceProps) {
  const { isEn, tr } = useI18n();
  const [draft, setDraft] = useState("");
  const [overrideAgentId, setOverrideAgentId] = useState("");
  const [overrideModel, setOverrideModel] = useState("");
  const [overrideEffort, setOverrideEffort] = useState<"" | EffortType>("");
  const [roundsInput, setRoundsInput] = useState(channel?.max_rounds ?? 4);
  const [editName, setEditName] = useState(channel?.name ?? "");
  const [editDesc, setEditDesc] = useState(channel?.description ?? "");
  const [sending, setSending] = useState(false);
  const [showChannelMeta, setShowChannelMeta] = useState(false);
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [draftMemberIds, setDraftMemberIds] = useState<string[]>([]);
  const [savingMembers, setSavingMembers] = useState(false);
  const [attachedImages, setAttachedImages] = useState<
    Array<{ id: string; url: string; path: string; filename: string }>
  >([]);
  const [copiedMsgId, setCopiedMsgId] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [showSpecModal, setShowSpecModal] = useState(false);
  const [specContent, setSpecContent] = useState("");
  const [specPath, setSpecPath] = useState("");
  const [specSaving, setSpecSaving] = useState(false);
  const [specTip, setSpecTip] = useState<string | null>(null);
  const [pinnedSpecMsgId, setPinnedSpecMsgId] = useState<number | null>(null);
  const [showEffortPanel, setShowEffortPanel] = useState(false);
  const [savingAgentId, setSavingAgentId] = useState<string | null>(null);
  const [showSessionPopover, setShowSessionPopover] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [showPinnedOnly, setShowPinnedOnly] = useState(false);
  const [highlightMsgId, setHighlightMsgId] = useState<number | null>(null);
  const [retryingMsgId, setRetryingMsgId] = useState<number | null>(null);
  const [expandedRawErrIds, setExpandedRawErrIds] = useState<Record<number, boolean>>({});
  const [localFileModal, setLocalFileModal] = useState<{
    path: string;
    name: string;
    content: string;
    size: number;
  } | null>(null);
  const [lightboxImg, setLightboxImg] = useState<{ src: string; alt: string; path?: string } | null>(null);
  const [previewModal, setPreviewModal] = useState<{
    open: boolean;
    loading: boolean;
    mode: "dev_server" | "static" | "none";
    url: string;
    error: string;
  }>({ open: false, loading: false, mode: "none", url: "", error: "" });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadingFileNote, setUploadingFileNote] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const loadedAroundRef = useRef<number | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const msgRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const managerMap = new Map(managerBots.map((b) => [b.id, b]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  useEffect(() => {
    if (channel) {
      setRoundsInput(channel.max_rounds);
      setEditName(channel.name);
      setEditDesc(channel.description || "");
    }
  }, [channel?.id, channel?.max_rounds, channel?.name, channel?.description]);

  // Reset per-channel composer overrides when switching groups/DMs
  useEffect(() => {
    setOverrideAgentId("");
    setOverrideModel("");
    setOverrideEffort("");
    setAttachedImages([]);
    setMentionIndex(0);
    setShowSpecModal(false);
    setSpecTip(null);
    setShowEffortPanel(false);
    setShowSessionPopover(false);
    setShowSearchBar(false);
    setChatSearchQuery("");
    setShowPinnedOnly(false);
    setShowScrollBottomBtn(false);
    isNearBottomRef.current = true;
    loadedAroundRef.current = null;
    setPreviewModal({ open: false, loading: false, mode: "none", url: "", error: "" });
  }, [channel?.id]);

  // Global Esc shortcut to close popovers, search bar & modals cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (lightboxImg) return setLightboxImg(null);
      if (localFileModal) return setLocalFileModal(null);
      if (previewModal.open) return setPreviewModal((prev) => ({ ...prev, open: false }));
      if (showSpecModal) return setShowSpecModal(false);
      if (showMemberModal) return setShowMemberModal(false);
      if (showSessionPopover) return setShowSessionPopover(false);
      if (showEffortPanel) return setShowEffortPanel(false);
      if (showSearchBar) {
        setShowSearchBar(false);
        setChatSearchQuery("");
        setShowPinnedOnly(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    lightboxImg,
    localFileModal,
    previewModal.open,
    showSpecModal,
    showMemberModal,
    showSessionPopover,
    showEffortPanel,
    showSearchBar,
  ]);

  // Auto-grow textarea height smoothly from 2 rows up to ~9 rows (200px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextH = Math.min(200, Math.max(44, el.scrollHeight));
    el.style.height = `${nextH}px`;
    el.style.overflowY = el.scrollHeight > 200 ? "auto" : "hidden";
  }, [draft, channel?.id]);

  useEffect(() => {
    if (!jumpToMsgId || !channel?.id) return;
    // Wait until messages for the target channel have finished loading to avoid racing with loadChannelData
    if (messages.length === 0 || messages[0].channel_id !== channel.id) return;
    const el = msgRefs.current[jumpToMsgId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightMsgId(jumpToMsgId);
      onClearJump?.();
      const t = window.setTimeout(() => setHighlightMsgId(null), 2400);
      return () => window.clearTimeout(t);
    }
    if (onLoadAroundMessage && loadedAroundRef.current !== jumpToMsgId) {
      loadedAroundRef.current = jumpToMsgId;
      onLoadAroundMessage(jumpToMsgId).catch(() => {});
    }
  }, [jumpToMsgId, channel?.id, messages, onClearJump, onLoadAroundMessage]);

  useEffect(() => {
    if (!typingInfo) {
      setElapsedSec(0);
      return;
    }
    setElapsedSec(0);
    const t = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [typingInfo]);

  // Smart auto-scroll: follow live streaming only when user is already near bottom; never yank when reading history
  useEffect(() => {
    if (isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: streamingMsg ? "auto" : "smooth" });
    }
  }, [messages.length, typingInfo, streamingMsg?.content]);

  if (!channel) {
    return (
      <div className="flex-1 flex items-center justify-center bg-white text-[#8F959E] text-sm">
        {tr("请选择或创建一个项目群", "Select or create a project channel")}
      </div>
    );
  }

  const memberAgents = agents.filter((a) => channel.member_agent_ids.includes(a.id));
  const pickedAgent = overrideAgentId
    ? agentMap.get(overrideAgentId)
    : channel.type === "dm" && channel.dm_agent_id
    ? agentMap.get(channel.dm_agent_id)
    : undefined;
  const agyList = agyModels.length ? agyModels : AGY_MODEL_PRESETS;
  const claudeList = claudeModels.length
    ? claudeModels
    : ["sonnet", "opus", "haiku", "claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5"];
  const dmAgent = channel.type === "dm" ? memberAgents[0] : undefined;
  const handleQuickUpdateAgent = async (agent: Agent, patch: Partial<Agent>) => {
    setSavingAgentId(agent.id);
    try {
      await api.updateAgent(agent.id, patch);
      await onRefreshAll();
    } finally {
      setSavingAgentId(null);
    }
  };
  const modelSuggestions =
    pickedAgent?.engine === "antigravity"
      ? agyList
      : pickedAgent?.engine === "codex"
      ? codexModels
      : pickedAgent?.engine === "claude_code"
      ? claudeList
      : Array.from(new Set([...agyList, ...codexModels, ...claudeList]));

  const SUPPORTED_INLINE_IMG_TYPES = new Set([
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
  ]);

  const showTempNote = (msg: string, ms = 3000) => {
    setUploadingFileNote(msg);
    window.setTimeout(() => {
      setUploadingFileNote((cur) => (cur === msg ? null : cur));
    }, ms);
  };

  const handleUploadImageFile = (file: File) => {
    if (!SUPPORTED_INLINE_IMG_TYPES.has(file.type.toLowerCase())) {
      showTempNote(tr("附图仅支持 PNG / JPG / WebP / GIF 格式", "Inline images support PNG / JPG / WebP / GIF only"));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showTempNote(
        tr(
          "单张附图不能超过 5MB（可作为工作区文件上传）",
          "Inline image must be ≤5MB (larger files can be uploaded to workspace)"
        )
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = String(reader.result || "");
        if (!dataUrl) return;
        const uploaded = await api.uploadAttachment(channel.id, dataUrl, file.name || "image.png");
        setAttachedImages((prev) => [...prev, uploaded]);
      } catch (err) {
        showTempNote(
          tr(
            `图片上传失败：${err instanceof Error ? err.message : "未知错误"}`,
            `Image upload failed: ${err instanceof Error ? err.message : "Unknown error"}`
          ),
          3500
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUploadWorkspaceFile = async (file: File) => {
    if (SUPPORTED_INLINE_IMG_TYPES.has(file.type.toLowerCase()) && file.size <= 5 * 1024 * 1024) {
      handleUploadImageFile(file);
      return;
    }
    if (channel.type !== "group") {
      showTempNote(tr("仅项目群支持上传文件到工作区", "Workspace file uploads are only available in group channels"));
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      showTempNote(tr("单文件不能超过 50MB", "File size must be ≤50MB"));
      return;
    }
    setUploadingFileNote(tr(`正在上传 ${file.name} 到工作区...`, `Uploading ${file.name} to workspace...`));
    try {
      const res = await api.uploadWorkspaceFile(channel.id, file);
      const fileUri = `file:///${res.abs_path.replace(/\\/g, "/")}`;
      const refText = `[${res.filename}](${fileUri})`;
      setDraft((prev) =>
        prev
          ? `${prev}\n${tr("已上传到工作区：", "Uploaded to workspace: ")}${refText}`
          : `${tr("请查看工作区文件：", "Please inspect workspace file: ")}${refText} `
      );
      showTempNote(tr(`已存入工作区 ${res.rel_path}`, `Saved to workspace ${res.rel_path}`), 2500);
    } catch (err) {
      showTempNote(
        tr(
          `上传失败：${err instanceof Error ? err.message : "未知错误"}`,
          `Upload failed: ${err instanceof Error ? err.message : "Unknown error"}`
        ),
        3500
      );
    }
  };

  const formatMsgTime = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    ) {
      return `${hh}:${mm}`;
    }
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    const da = String(d.getDate()).padStart(2, "0");
    return `${mo}-${da} ${hh}:${mm}`;
  };

  // Detect `@query` at the end of draft for autocomplete popover in group chats
  const mentionMatch = channel.type === "group" ? draft.match(/(?:^|\s)@([^\s@]*)$/) : null;
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionCandidates =
    mentionQuery !== null
      ? memberAgents.filter(
          (a) =>
            a.name.toLowerCase().includes(mentionQuery) ||
            a.id.toLowerCase().includes(mentionQuery) ||
            a.role_title.toLowerCase().includes(mentionQuery)
        )
      : [];

  const applyMentionCandidate = (ag: Agent) => {
    setDraft((prev) => prev.replace(/(^|\s)@([^\s@]*)$/, `$1@${ag.name} `));
    setMentionIndex(0);
    textareaRef.current?.focus();
  };

  const submitMessage = async (interrupt = false) => {
    const text = draft.trim();
    if ((!text && attachedImages.length === 0) || sending) return;
    const imageMd = attachedImages.map((img) => `![${img.filename}](${img.url})`).join("\n");
    const content = [text, imageMd].filter(Boolean).join("\n\n");
    const imagePaths = attachedImages.map((img) => img.path);
    setSending(true);
    try {
      await onSend({
        content,
        override_agent_id: overrideAgentId || null,
        override_model: overrideModel.trim() || null,
        override_effort: overrideEffort || null,
        max_rounds: channel.type === "group" ? roundsInput : 1,
        image_paths: imagePaths,
        interrupt,
      });
      setDraft("");
      setAttachedImages([]);
      // Auto-reset one-shot per-message overrides so a forgotten dropdown never hijacks future @mentions
      setOverrideAgentId("");
      setOverrideModel("");
      setOverrideEffort("");
      isNearBottomRef.current = true;
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitMessage(false);
  };

  const formatTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`);

  const isLocalFileHref = (href?: string) => {
    if (!href) return false;
    const h = href.trim();
    return (
      h.toLowerCase().startsWith("file://") ||
      /^[a-zA-Z]:[\\/]/.test(h) ||
      (!h.startsWith("http://") &&
        !h.startsWith("https://") &&
        !h.startsWith("mailto:") &&
        !h.startsWith("#") &&
        !h.startsWith("/api/") &&
        /\.[a-zA-Z0-9]{1,8}(#.*)?$/.test(h))
    );
  };

  const isImagePath = (p?: string) =>
    Boolean(p && /\.(png|jpe?g|webp|gif|svg|bmp)(#.*|\?.*)?$/i.test(p.trim()));

  const localFileRawUrl = (p: string) =>
    `/api/system/local-file?path=${encodeURIComponent(p)}&channel_id=${encodeURIComponent(
      channel.id
    )}&raw=true`;

  const handleOpenLocalLink = async (href: string) => {
    if (isImagePath(href)) {
      setLightboxImg({ src: localFileRawUrl(href), alt: href, path: href });
      return;
    }
    try {
      const res = await api.getLocalFilePreview(href, channel.id);
      setLocalFileModal({
        path: res.path,
        name: res.name,
        content: res.content,
        size: res.size,
      });
    } catch {
      api.revealLocalFile(href, channel.id).catch(() => {});
    }
  };

  const handleOpenWebPreview = async () => {
    setPreviewModal({ open: true, loading: true, mode: "none", url: "", error: "" });
    try {
      const res = await api.startPreviewServer(channel.id);
      setPreviewModal({ open: true, loading: false, mode: res.mode, url: res.url, error: "" });
    } catch (err) {
      setPreviewModal({
        open: true,
        loading: false,
        mode: "none",
        url: "",
        error: err instanceof Error ? err.message : tr("无法启动本地预览", "Failed to start local preview"),
      });
    }
  };

  const quickMention = (tag: string) => {
    setDraft((prev) => (prev ? `${prev} ${tag} ` : `${tag} `));
  };

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingFile) setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const files = Array.from(e.dataTransfer?.files || []);
        for (const f of files) {
          handleUploadWorkspaceFile(f);
        }
      }}
      className="flex-1 flex flex-col h-full min-w-0 bg-white relative"
    >
      {isDraggingFile && (
        <div className="absolute inset-0 z-40 bg-[#EBF2FF]/85 backdrop-blur-[1px] border-2 border-dashed border-[#3370FF] m-3 rounded-2xl flex items-center justify-center text-[14px] font-medium text-[#3370FF] pointer-events-none">
          {tr(
            "松开鼠标上传：常见图片（≤5MB）作为附图发送，其他文件自动存入项目工作区 uploads/",
            "Drop to upload: images (≤5MB) attach inline; other files save to workspace uploads/"
          )}
        </div>
      )}
      {/* Feishu Top Bar */}
      <header className="min-h-[58px] px-4 py-1.5 border-b border-[#E5E6EB] flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1 basis-[260px]">
          <div className="w-8 h-8 rounded-lg bg-[#EBF2FF] text-[#3370FF] flex items-center justify-center shrink-0">
            {channel.type === "group" ? (
              <Hash className="w-4 h-4" />
            ) : (
              <MessageCircle className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-[15px] font-semibold text-[#1F2329] truncate">{channel.name}</h1>
              {channel.type === "group" && (
                <select
                  value={channel.sandbox_mode || "local_worktree"}
                  onChange={async (e) => {
                    await api.updateChannel(channel.id, {
                      sandbox_mode: e.target.value as SandboxModeType,
                    });
                    await onRefreshAll();
                  }}
                  title={tr(
                    "切换项目任务执行环境：本地目录 / Docker 容器 / 云端工作",
                    "Switch task execution environment: Local Worktree / Docker / Remote"
                  )}
                  className="h-6 px-2 rounded-full bg-[#F5F6F7] hover:bg-[#EBEDF0] border border-[#E5E6EB] text-[#646A73] text-[11px] outline-none cursor-pointer shrink-0 max-w-[160px]"
                >
                  <option value="local_worktree">{tr("本地工作 · Git Worktree", "Local · Git Worktree")}</option>
                  <option value="docker_sandbox">{tr("Docker 容器沙箱", "Docker Sandbox")}</option>
                  <option value="remote_sandbox">{tr("云端工作 · Remote Agent", "Cloud · Remote Agent")}</option>
                </select>
              )}
            </div>
            {channel.type === "group" ? (
              <div className="flex items-center gap-1.5 text-[11.5px] mt-0.5 overflow-x-auto whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => api.openFolder(channel.id, "workspace")}
                  title={tr(
                    `Agent 工作目录（点击打开）：${channel.workspace_path}`,
                    `Open agent workspace folder: ${channel.workspace_path}`
                  )}
                  className="inline-flex items-center gap-1 text-[#646A73] hover:text-[#3370FF] transition shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[#3370FF]" />
                  <span>{tr("打开工作区", "Workspace")}</span>
                </button>
                <span className="text-[#DEE0E3] shrink-0">|</span>
                <button
                  type="button"
                  onClick={onOpenArtifacts}
                  title={tr(
                    `成果交付（GitHub / Google Drive）：${channel.drive_sync_path || "点击配置"}`,
                    `Deliverables (GitHub / Drive): ${channel.drive_sync_path || "Click to configure"}`
                  )}
                  className="inline-flex items-center gap-1 text-[#646A73] hover:text-[#3370FF] transition shrink-0"
                >
                  <PackageCheck className="w-3.5 h-3.5 shrink-0 text-[#059669]" />
                  <span>
                    {tr("成果交付", "Artifacts")}
                    {channel.github_url && <span className="hidden 2xl:inline"> · GitHub</span>}
                    {channel.drive_sync_path && <span className="hidden 2xl:inline"> · Drive</span>}
                  </span>
                </button>
                <span className="text-[#DEE0E3] shrink-0">|</span>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await api.getSpec(channel.id);
                    setSpecContent(res.content);
                    setSpecPath(res.path);
                    setSpecTip(null);
                    setShowSpecModal(true);
                  }}
                  title={tr(
                    "查看并编辑项目活契约 (.hub/SPEC.md)，编码任务自动引用此契约",
                    "View & edit living project contract (.hub/SPEC.md)"
                  )}
                  className="inline-flex items-center gap-1 text-[#646A73] hover:text-[#3370FF] transition shrink-0"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0 text-[#7c3aed]" />
                  <span>{tr("SPEC", "SPEC")}</span>
                </button>
                <span className="text-[#DEE0E3] shrink-0">|</span>
                <button
                  type="button"
                  onClick={handleOpenWebPreview}
                  title={tr("一键启动/打开当前工作区的本地网页或 3D 预览", "Start / open local web or 3D preview")}
                  className="inline-flex items-center gap-1 text-[#646A73] hover:text-[#3370FF] transition shrink-0"
                >
                  <Globe className="w-3.5 h-3.5 shrink-0 text-[#0284c7]" />
                  <span>{tr("预览", "Preview")}</span>
                </button>
                {onOpenChiefMode && (
                  <>
                    <span className="text-[#DEE0E3] shrink-0">|</span>
                    <button
                      type="button"
                      data-testid="chat-open-chief-btn"
                      onClick={() => onOpenChiefMode(channel.id)}
                      title={tr(
                        "交由总经理助理（总控 Bot）自动拆任务、派活、审 Diff 打回并汇报",
                        "Hand off a high-level goal in this channel to Chief of Staff autonomous mode"
                      )}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#EBF2FF]/80 hover:bg-[#DCE8FF] text-[#3370FF] font-medium transition shrink-0"
                    >
                      <Compass className="w-3.5 h-3.5 shrink-0" />
                      <span>{tr("总控托管", "Chief Mode")}</span>
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="text-[12px] text-[#8F959E] truncate">{channel.description}</div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 relative">
          {sessions.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSessionPopover((v) => !v)}
                title={tr(
                  "查看各角色长会话上下文体积，支持单角色重置或全部重置",
                  "Inspect persistent CLI sessions & reset individually or all"
                )}
                className={`h-8 px-2.5 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1 transition ${
                  showSessionPopover
                    ? "bg-[#059669] text-white"
                    : "bg-[#E8F8F0] hover:bg-[#D1F2E2] text-[#059669]"
                }`}
              >
                <RefreshCw className="w-3 h-3" />
                {tr(`长会话 (${sessions.length})`, `Sessions (${sessions.length})`)}
              </button>
              {showSessionPopover && (
                <>
                  <div
                    onClick={() => setShowSessionPopover(false)}
                    className="fixed inset-0 z-30"
                  />
                  <div className="absolute right-0 top-full mt-1.5 w-80 bg-white border border-[#E5E6EB] rounded-xl shadow-xl p-3 z-40 space-y-2 text-[12px]">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#1F2329]">
                      {tr("长会话管理（保留记忆与 SPEC）", "Active CLI Sessions (Keeps Memory & SPEC)")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSessionPopover(false)}
                      className="text-[#8F959E] hover:text-[#1F2329]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {sessions.map((s) => {
                      const ag = agentMap.get(s.agent_id);
                      const turnIn = s.last_turn_input_tokens || 0;
                      const cumIn = s.last_cum_input_tokens || 0;
                      const heavy = turnIn > 0 ? turnIn >= 120000 : cumIn >= 150000;
                      return (
                        <div
                          key={`${s.agent_id}-${s.engine}-${s.scope || "chat"}`}
                          className="p-2 rounded-lg bg-[#F7F8FA] border border-[#E5E6EB] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-[#1F2329] truncate">
                              {ag?.name || s.agent_id}
                              <span className="ml-1 text-[10.5px] text-[#8F959E] font-mono">
                                ({s.scope || "chat"})
                              </span>
                            </div>
                            <div className={`text-[11px] ${heavy ? "text-[#D97706] font-medium" : "text-[#646A73]"}`}>
                              {s.engine} ·{" "}
                              {turnIn > 0
                                ? tr(
                                    `上下文 ~${formatTok(turnIn)} tok${heavy ? "（建议轻装重置）" : ""}`,
                                    `Ctx ~${formatTok(turnIn)} tok${heavy ? " (reset advised)" : ""}`
                                  )
                                : cumIn > 0
                                ? tr(
                                    `累计 ~${formatTok(cumIn)} tok${heavy ? "（建议轻装重置）" : ""}`,
                                    `Total ~${formatTok(cumIn)} tok${heavy ? " (reset advised)" : ""}`
                                  )
                                : tr("已连接长会话", "Session active")}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.resetSessions(channel.id, s.agent_id);
                              await onRefreshAll();
                            }}
                            className="px-2 py-1 rounded-md bg-white border border-[#DEE0E3] hover:border-[#F54A45] hover:text-[#F54A45] text-[#646A73] text-[11px] shrink-0"
                          >
                            {tr("重置", "Reset")}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="pt-1.5 border-t border-[#E5E6EB] flex justify-end">
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          !window.confirm(
                            tr(
                              `确定重置当前频道的全部 ${sessions.length} 条长会话吗？`,
                              `Reset all ${sessions.length} active sessions in this channel?`
                            )
                          )
                        )
                          return;
                        await api.resetSessions(channel.id);
                        setShowSessionPopover(false);
                        await onRefreshAll();
                      }}
                      className="px-2.5 py-1 rounded-md bg-[#FEECEB] hover:bg-[#FDD8D6] text-[#F54A45] text-[11.5px] font-medium"
                    >
                      {tr("全部重置", "Reset All")}
                    </button>
                  </div>
                </div>
                </>
              )}
            </div>
          )}

          {/* Member Avatar Stack & Mid-Group Invite */}
          <div className="flex items-center gap-1.5 mr-1">
            <button
              type="button"
              onClick={() => {
                setDraftMemberIds(channel.member_agent_ids);
                setShowMemberModal(true);
              }}
              disabled={channel.type !== "group"}
              title={
                channel.type === "group"
                  ? tr("点击管理群成员（拉 Bot 进群 / 移出）", "Manage channel agents (invite / remove)")
                  : undefined
              }
              className={`hidden md:flex -space-x-1.5 ${
                channel.type === "group" ? "cursor-pointer hover:opacity-85" : "cursor-default"
              }`}
            >
              {memberAgents.slice(0, 5).map((a) => (
                <AgentAvatar
                  key={a.id}
                  agent={a}
                  size="sm"
                  className="ring-2 ring-white"
                  title={`${a.name} (${a.engine} · ${a.model || "default"})`}
                />
              ))}
            </button>
            {channel.type === "group" && (
              <button
                type="button"
                onClick={() => {
                  setDraftMemberIds(channel.member_agent_ids);
                  setShowMemberModal(true);
                }}
                title={tr("中途拉 Bot 进群或调整群成员", "Invite or remove agents in this channel")}
                className="h-7 px-2 rounded-lg bg-[#EBF2FF] hover:bg-[#DCE7FF] text-[#3370FF] text-[11.5px] font-medium inline-flex items-center gap-1 transition whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">{tr("拉人", "Invite")}</span>
              </button>
            )}
            {dmAgent && (() => {
              const dmSiblings =
                dmAgent.engine === "antigravity" ? getAgySiblingTiers(dmAgent.model, agyList) : [];
              const dmOptions =
                dmSiblings.length > 0
                  ? dmSiblings
                  : getAllowedEfforts(dmAgent.engine, dmAgent.model, codexModelEfforts);
              const dmCurTier =
                (dmAgent.engine === "antigravity" && extractEmbeddedEffort(dmAgent.model)) ||
                dmAgent.reasoning_effort;
              const safeDmTier = dmOptions.includes(dmCurTier) ? dmCurTier : dmOptions[0];
              return (
                <select
                  value={safeDmTier}
                  disabled={savingAgentId === dmAgent.id}
                  onChange={(e) => {
                    const nextTier = e.target.value as EffortType;
                    const switchedModel =
                      dmAgent.engine === "antigravity"
                        ? switchAgyModelTier(dmAgent.model, nextTier, agyList)
                        : null;
                    handleQuickUpdateAgent(dmAgent, {
                      ...(switchedModel ? { model: switchedModel } : {}),
                      reasoning_effort: nextTier,
                    });
                  }}
                  title={tr("随时切换当前 Bot 思考强度", "Switch agent reasoning effort")}
                  className="h-7 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] hover:border-[#3370FF] text-[11.5px] text-[#1F2329] font-medium outline-none"
                >
                  {dmOptions.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {tr(`强度: ${lvl}`, `Effort: ${lvl}`)}
                    </option>
                  ))}
                </select>
              );
            })()}
            <button
              type="button"
              onClick={() => setShowEffortPanel((v) => !v)}
              title={tr("随时调整当前频道内各 Bot 的模型与思考强度", "Tune models & reasoning effort for channel agents")}
              className={`h-7 px-2 rounded-lg border text-[11.5px] font-medium inline-flex items-center gap-1 transition whitespace-nowrap shrink-0 ${
                showEffortPanel
                  ? "bg-[#3370FF] border-[#3370FF] text-white"
                  : "bg-white border-[#DEE0E3] hover:border-[#3370FF] text-[#1F2329]"
              }`}
            >
              <Gauge className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">
                {channel.type === "dm" ? tr("切换模型", "Model") : tr("调强度", "Models")}
              </span>
            </button>
          </div>

          {isRunning && (
            <button
              onClick={onStop}
              className="h-8 px-3 rounded-lg bg-[#FEECEB] hover:bg-[#FDD8D6] text-[#F54A45] text-[12px] font-medium inline-flex items-center gap-1.5"
            >
              <Square className="w-3 h-3 fill-current" /> {tr("停止", "Stop")}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowSearchBar((v) => !v)}
            className={`h-8 w-8 rounded-lg border flex items-center justify-center transition ${
              showSearchBar || chatSearchQuery || showPinnedOnly
                ? "bg-[#EBF2FF] border-[#3370FF]/40 text-[#3370FF]"
                : "bg-white border-[#E5E6EB] text-[#646A73] hover:bg-[#F5F6F7]"
            }`}
            title={tr("搜索本群聊天记录 / 查看置顶消息", "Search messages / filter pinned")}
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            onClick={() => setShowChannelMeta((v) => !v)}
            className={`h-8 w-8 rounded-lg border flex items-center justify-center transition ${
              showChannelMeta
                ? "bg-[#EBF2FF] border-[#3370FF]/40 text-[#3370FF]"
                : "bg-white border-[#E5E6EB] text-[#646A73] hover:bg-[#F5F6F7]"
            }`}
            title={tr("频道设置、归档与清理", "Channel settings, archive & clear")}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Quick Bot Effort & Model Switcher Drawer */}
      {showEffortPanel && (
        <div className="px-5 py-3 bg-[#FAFAFB] border-b border-[#E5E6EB] space-y-2 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#1F2329] flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-[#3370FF]" />
              {tr("Bot 模型与思考强度快捷调节（即时保存，无需重启会话）", "Quick Model & Effort Controls (Instant save, preserves sessions)")}
            </span>
            <button
              type="button"
              onClick={() => setShowEffortPanel(false)}
              className="text-[#8F959E] hover:text-[#1F2329]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
            {memberAgents.map((a) => {
              const siblings =
                a.engine === "antigravity" ? getAgySiblingTiers(a.model, agyList) : [];
              const embedded =
                a.engine === "antigravity" ? extractEmbeddedEffort(a.model) : null;
              const effortOptions =
                siblings.length > 0
                  ? siblings
                  : getAllowedEfforts(a.engine, a.model, codexModelEfforts);
              const curEffort = embedded || a.reasoning_effort;
              const safeEffort = effortOptions.includes(curEffort)
                ? curEffort
                : effortOptions[0];
              const isBusy = savingAgentId === a.id;

              return (
                <div
                  key={a.id}
                  className="p-2 rounded-xl bg-white border border-[#E5E6EB] flex flex-wrap items-center gap-2"
                >
                  <div className="flex items-center gap-1.5 min-w-[110px] mr-auto">
                    <AgentAvatar agent={a} size="xs" />
                    <span className="font-medium text-[#1F2329] truncate max-w-[110px]">
                      {a.name}
                    </span>
                    {isBusy && <span className="text-[10.5px] text-[#3370FF]">{tr("保存中...", "Saving...")}</span>}
                  </div>
                  <select
                    value={a.engine}
                    disabled={isBusy}
                    onChange={(e) => {
                      const nextEng = e.target.value as EngineType;
                      const nextModel = getDefaultModelForEngine(nextEng, agyList, codexModels, claudeModels);
                      const nextEff =
                        (nextEng === "antigravity" && extractEmbeddedEffort(nextModel)) ||
                        getAllowedEfforts(nextEng, nextModel, codexModelEfforts)[0] ||
                        "low";
                      handleQuickUpdateAgent(a, {
                        engine: nextEng,
                        model: nextModel,
                        reasoning_effort: nextEff,
                      });
                    }}
                    className="h-7 px-1.5 rounded-md bg-[#F5F6F7] border border-[#DEE0E3] text-[11.5px]"
                  >
                    <option value="antigravity">agy</option>
                    <option value="codex">codex</option>
                    <option value="claude_code">claude</option>
                    <option value="openai_compat">api</option>
                    <option value="mock">mock</option>
                  </select>
                  <ModelSelector
                    engine={a.engine}
                    value={a.model}
                    onChange={(nextModel) => {
                      const emb =
                        a.engine === "antigravity" ? extractEmbeddedEffort(nextModel) : null;
                      const allowed = getAllowedEfforts(a.engine, nextModel, codexModelEfforts);
                      const nextEff = emb || (allowed.includes(a.reasoning_effort) ? a.reasoning_effort : allowed[0]);
                      handleQuickUpdateAgent(a, { model: nextModel, reasoning_effort: nextEff });
                    }}
                    agyModels={agyList}
                    codexModels={codexModels}
                    claudeModels={claudeModels}
                    className="h-7 w-40 px-1.5 rounded-md bg-[#F5F6F7] border border-[#DEE0E3] text-[11.5px]"
                  />
                  {embedded && siblings.length === 0 ? (
                    <span className="h-7 px-2 rounded-md bg-[#F2F3F5] border border-[#DEE0E3] text-[11px] text-[#8F959E] inline-flex items-center">
                      {tr(`自带(${embedded})`, `Built-in(${embedded})`)}
                    </span>
                  ) : (
                    <select
                      value={safeEffort}
                      disabled={isBusy}
                      onChange={(e) => {
                        const nextTier = e.target.value as EffortType;
                        const switchedModel =
                          a.engine === "antigravity"
                            ? switchAgyModelTier(a.model, nextTier, agyList)
                            : null;
                        handleQuickUpdateAgent(a, {
                          ...(switchedModel ? { model: switchedModel } : {}),
                          reasoning_effort: nextTier,
                        });
                      }}
                      className="h-7 px-1.5 rounded-md bg-[#EBF2FF] border border-[#3370FF]/30 text-[#3370FF] font-medium text-[11.5px]"
                    >
                      {effortOptions.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* In-channel Search & Pinned Filter Bar */}
      {(showSearchBar || showPinnedOnly) && (
        <div className="px-5 py-2 bg-[#FAFAFB] border-b border-[#E5E6EB] flex flex-wrap items-center gap-2 text-[12px]">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="w-3.5 h-3.5 text-[#8F959E] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={chatSearchQuery}
              onChange={(e) => setChatSearchQuery(e.target.value)}
              placeholder={tr("在当前频道消息中搜索关键词...", "Search keywords in this channel...")}
              className="w-full h-7 pl-8 pr-2.5 rounded-lg bg-white border border-[#DEE0E3] focus:border-[#3370FF] text-[12px] outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowPinnedOnly((v) => !v)}
            className={`h-7 px-2.5 rounded-lg border inline-flex items-center gap-1 transition ${
              showPinnedOnly
                ? "bg-[#FFF7E6] border-[#D97706] text-[#D97706] font-medium"
                : "bg-white border-[#DEE0E3] text-[#646A73] hover:border-[#3370FF]"
            }`}
          >
            <Pin className="w-3 h-3" />{" "}
            {tr(
              `仅看置顶 (${messages.filter((m) => m.is_pinned).length})`,
              `Pinned Only (${messages.filter((m) => m.is_pinned).length})`
            )}
          </button>
          {(chatSearchQuery || showPinnedOnly) && (
            <button
              type="button"
              onClick={() => {
                setChatSearchQuery("");
                setShowPinnedOnly(false);
              }}
              className="text-[#8F959E] hover:text-[#1F2329]"
            >
              {tr("清除筛选", "Clear")}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowSearchBar(false);
              setChatSearchQuery("");
              setShowPinnedOnly(false);
            }}
            className="ml-auto text-[#8F959E] hover:text-[#1F2329]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Optional compact info drawer */}
      {showChannelMeta && (
        <div className="px-5 py-3 bg-[#F7F8FA] border-b border-[#E5E6EB] text-[12px] text-[#646A73] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {channel.type === "group" ? (
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder={tr("群名称", "Channel name")}
                  className="h-7 px-2.5 rounded-md bg-white border border-[#DEE0E3] text-[#1F2329] font-medium w-44 outline-none focus:border-[#3370FF]"
                />
                <input
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  placeholder={tr("项目说明", "Description")}
                  className="h-7 px-2.5 rounded-md bg-white border border-[#DEE0E3] text-[#1F2329] flex-1 min-w-[180px] outline-none focus:border-[#3370FF]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!editName.trim()) return;
                    await api.updateChannel(channel.id, {
                      name: editName.trim(),
                      description: editDesc.trim(),
                    });
                    await onRefreshAll();
                  }}
                  className="h-7 px-2.5 rounded-md bg-[#3370FF] hover:bg-[#245BDB] text-white inline-flex items-center gap-1"
                >
                  <Save className="w-3 h-3" /> {tr("保存群信息", "Save")}
                </button>
              </div>
            ) : (
              <div>
                <span className="font-medium text-[#1F2329]">{tr("频道说明：", "Description: ")}</span>
                {channel.description || tr("无", "None")}
              </div>
            )}
            <div className="flex items-center gap-2">
              {channel.type === "group" && (
                <label className="flex items-center gap-2 text-[12px] text-[#646A73]">
                  <span>{tr("互相讨论最多轮次", "Max discussion turns")}</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={roundsInput}
                    onChange={(e) =>
                      setRoundsInput(Math.max(1, Math.min(20, Number(e.target.value) || 1)))
                    }
                    onBlur={() => {
                      if (roundsInput !== channel.max_rounds) onUpdateRounds(roundsInput);
                    }}
                    className="w-12 h-7 bg-white border border-[#DEE0E3] rounded text-center text-[#1F2329] font-medium outline-none"
                  />
                </label>
              )}
              <button
                type="button"
                onClick={async () => {
                  if (
                    !window.confirm(
                      tr(
                        `确定清空「${channel.name}」的全部聊天记录吗？`,
                        `Clear all chat messages in "${channel.name}"?`
                      )
                    )
                  )
                    return;
                  await api.clearMessages(channel.id);
                  await onRefreshAll();
                }}
                className="h-7 px-2.5 rounded-md bg-white border border-[#DEE0E3] hover:border-[#F54A45] hover:text-[#F54A45] text-[#646A73] inline-flex items-center gap-1"
              >
                <Eraser className="w-3 h-3" /> {tr("清空聊天记录", "Clear Chat")}
              </button>
              {channel.type === "group" && (
                <>
                  <button
                    type="button"
                    onClick={() => onArchiveChannel(channel.id, !channel.archived)}
                    className="h-7 px-2.5 rounded-md bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[#646A73] inline-flex items-center gap-1"
                  >
                    {channel.archived ? (
                      <>
                        <ArchiveRestore className="w-3 h-3" /> {tr("恢复出归档", "Unarchive")}
                      </>
                    ) : (
                      <>
                        <Archive className="w-3 h-3" /> {tr("归档群聊", "Archive")}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteChannel(channel.id)}
                    className="h-7 px-2.5 rounded-md bg-white border border-[#FECDCA] hover:bg-[#FEECEB] text-[#D92D20] inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" /> {tr("删除群聊", "Delete")}
                  </button>
                </>
              )}
            </div>
          </div>
          {channel.rolling_summary && (
            <div>
              <span className="font-medium text-[#1F2329]">
                {tr("历史滚动纪要（省流压缩）：", "Rolling Summary (Compressed History):")}
              </span>
              <div className="mt-1 p-2 rounded-lg bg-white border border-[#E5E6EB] text-[#646A73] whitespace-pre-wrap max-h-28 overflow-y-auto">
                {channel.rolling_summary}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Feishu Message Stream */}
      <div
        ref={scrollContainerRef}
        onScroll={() => {
          const el = scrollContainerRef.current;
          if (!el) return;
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
          const near = dist < 120;
          isNearBottomRef.current = near;
          setShowScrollBottomBtn(!near && el.scrollHeight > el.clientHeight + 200);
        }}
        className="flex-1 overflow-y-auto px-6 py-5 space-y-4 relative"
      >
        {hasMoreMessages && onLoadOlderMessages && (
          <div className="flex justify-center pb-1">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={async () => {
                const el = scrollContainerRef.current;
                const prevHeight = el?.scrollHeight ?? 0;
                setLoadingOlder(true);
                try {
                  await onLoadOlderMessages();
                  if (el) {
                    window.requestAnimationFrame(() => {
                      el.scrollTop = el.scrollHeight - prevHeight;
                    });
                  }
                } finally {
                  setLoadingOlder(false);
                }
              }}
              className="px-3 py-1 rounded-full bg-[#F5F6F7] hover:bg-[#EBEDF0] border border-[#E5E6EB] text-[11.5px] text-[#646A73] disabled:opacity-50"
            >
              {loadingOlder ? tr("正在加载更早记录...", "Loading earlier messages...") : tr("加载更早的聊天记录", "Load earlier messages")}
            </button>
          </div>
        )}
        {messages
          .filter(
            (m) =>
              !(
                m.sender_type === "system" &&
                (m.content.includes("[PASS]") || m.content.includes("本轮讨论上限"))
              )
          )
          .filter((m) => (!showPinnedOnly ? true : Boolean(m.is_pinned)))
          .filter((m) =>
            !chatSearchQuery.trim()
              ? true
              : m.content.toLowerCase().includes(chatSearchQuery.trim().toLowerCase()) ||
                m.sender_name.toLowerCase().includes(chatSearchQuery.trim().toLowerCase())
          )
          .map((m, idx, arr) => {
          if (m.sender_type === "system") {
            const meta = m.meta || {};
            const isFailure = Boolean(meta.is_error) || m.content.includes("调用失败");
            const failedEngine = String(meta.failed_engine || "");
            const rawError = String(meta.raw_error || "");
            const isRawOpen = Boolean(expandedRawErrIds[m.id]);
            const fallbackCandidates: EngineType[] =
              failedEngine === "antigravity"
                ? ["codex", "claude_code"]
                : failedEngine === "claude_code"
                ? ["codex", "antigravity"]
                : ["antigravity", "claude_code"];
            const isInstalled = (eng: EngineType) =>
              eng === "antigravity"
                ? Boolean(installedEngines?.agy)
                : eng === "codex"
                ? Boolean(installedEngines?.codex)
                : eng === "claude_code"
                ? Boolean(installedEngines?.claude)
                : false;
            const fallbackEngine: EngineType =
              fallbackCandidates.find(isInstalled) || fallbackCandidates[0];
            const fallbackLabel =
              fallbackEngine === "antigravity"
                ? tr("切 AGY 重试", "Retry on AGY")
                : fallbackEngine === "claude_code"
                ? tr("切 Claude 重试", "Retry on Claude")
                : tr("切 Codex 重试", "Retry on Codex");
            return (
              <div
                key={m.id}
                ref={(el) => {
                  msgRefs.current[m.id] = el;
                }}
                className="group flex flex-col items-center gap-1.5"
              >
                <div
                  className={`max-w-2xl px-3.5 py-2 rounded-xl text-[12px] text-center flex flex-col items-center gap-1.5 ${
                    isFailure
                      ? "bg-[#FEECEB] text-[#D92D20] border border-[#FECDCA]"
                      : "bg-[#F5F6F7] text-[#646A73]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <span className="break-all font-medium">{m.content}</span>
                    {isFailure && (
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isRunning || retryingMsgId === m.id}
                          onClick={async () => {
                            setRetryingMsgId(m.id);
                            try {
                              await api.retryFailedMessage(channel.id, m.id);
                            } catch (err) {
                              showTempNote(
                                tr(
                                  `无法重试：${err instanceof Error ? err.message : "当前频道正在执行中"}`,
                                  `Cannot retry: ${err instanceof Error ? err.message : "Channel busy"}`
                                ),
                                3500
                              );
                            } finally {
                              setRetryingMsgId(null);
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-white border border-[#FECDCA] hover:bg-[#FEF3F2] disabled:opacity-50 text-[#D92D20] font-medium"
                        >
                          {retryingMsgId === m.id ? tr("提交中...", "Retrying...") : tr("仅重试此角色", "Retry Agent")}
                        </button>
                        <button
                          type="button"
                          disabled={isRunning || retryingMsgId === m.id}
                          onClick={async () => {
                            setRetryingMsgId(m.id);
                            try {
                              await api.retryFailedMessage(channel.id, m.id, {
                                override_engine: fallbackEngine,
                                override_model:
                                  fallbackEngine === "antigravity"
                                    ? agyList[0] || "gemini-4-neon-medium"
                                    : fallbackEngine === "claude_code"
                                    ? claudeList[0] || "sonnet"
                                    : codexModels[0] || "gpt-6.3-astra",
                                override_effort: "medium",
                              });
                            } catch (err) {
                              showTempNote(
                                tr(
                                  `无法切换重试：${err instanceof Error ? err.message : "当前频道正在执行中"}`,
                                  `Fallback failed: ${err instanceof Error ? err.message : "Channel busy"}`
                                ),
                                3500
                              );
                            } finally {
                              setRetryingMsgId(null);
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-50 text-white font-medium"
                        >
                          {fallbackLabel}
                        </button>
                        {rawError && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRawErrIds((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                            }
                            className="px-1.5 py-0.5 rounded text-[11px] text-[#9A3412] underline"
                          >
                            {isRawOpen ? tr("收起详情", "Hide Raw") : tr("原始报错", "Raw Error")}
                          </button>
                        )}
                      </span>
                    )}
                    <button
                      type="button"
                      title={tr("删除该提示", "Delete notice")}
                      onClick={async () => {
                        await api.deleteMessage(channel.id, m.id);
                        await onRefreshAll();
                      }}
                      className="hidden group-hover:inline-flex p-0.5 text-[#8F959E] hover:text-[#F54A45]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  {isFailure && rawError && isRawOpen && (
                    <pre className="w-full text-left text-[11px] font-mono bg-white/80 text-[#7F1D1D] p-2 rounded-lg border border-[#FECDCA] overflow-x-auto max-h-36 whitespace-pre-wrap break-all">
                      {rawError}
                    </pre>
                  )}
                </div>
              </div>
            );
          }

          const isUser = m.sender_type === "user";
          const prev = idx > 0 ? arr[idx - 1] : null;
          const prevMs = prev?.created_at ? Date.parse(prev.created_at) : 0;
          const curMs = m.created_at ? Date.parse(m.created_at) : 0;
          const closeInTime =
            prevMs > 0 && curMs > 0 ? Math.abs(curMs - prevMs) < 5 * 60 * 1000 : false;
          // Never hide Agent headers (so model, net tokens, cache %, timestamp & pin stay visible);
          // only compact consecutive user bubbles sent within 5 minutes when unpinned.
          const sameSender = Boolean(
            isUser &&
              prev &&
              prev.sender_type === "user" &&
              prev.sender_id === m.sender_id &&
              !m.is_pinned &&
              closeInTime
          );
          const ag = !isUser ? agentMap.get(m.sender_id) : undefined;
          const mgr = !isUser && !ag ? managerMap.get(m.sender_id) : undefined;
          const avatarEntity =
            ag ||
            (mgr
              ? {
                  name: mgr.name,
                  avatar_color: mgr.avatar_color,
                  avatar_url: mgr.avatar_url,
                }
              : undefined);
          const linkedTask = m.task_id ? taskMap.get(m.task_id) : undefined;
          const preferredReviewer =
            agents.find((a) => a.id === "qa") ||
            agents.find((a) => /qa|测试|审查|review/i.test(a.name)) ||
            (linkedTask ? agents.find((a) => a.id !== linkedTask.assigned_to_agent_id) : undefined) ||
            agents[0];

          return (
            <div
              key={m.id}
              ref={(el) => {
                msgRefs.current[m.id] = el;
              }}
              className={`flex gap-3 rounded-xl transition ${isUser ? "flex-row-reverse" : ""} ${
                sameSender ? "-mt-2" : ""
              } ${highlightMsgId === m.id ? "ring-2 ring-[#3370FF]/50 bg-[#EBF2FF]/30 p-1.5 -mx-1.5" : ""}`}
            >
              {!sameSender ? (
                isUser ? (
                  <div
                    className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold text-white mt-0.5 shadow-sm"
                    style={{ backgroundColor: "#2B7062" }}
                  >
                    {tr("老板", "You")}
                  </div>
                ) : (
                  <AgentAvatar
                    agent={avatarEntity}
                    fallbackName={m.sender_name}
                    size="md"
                    className="mt-0.5 shadow-sm"
                  />
                )
              ) : (
                <div className="w-8 shrink-0" />
              )}

              <div className={`max-w-[76%] space-y-1 ${isUser ? "items-end flex flex-col" : ""}`}>
                {!sameSender && (
                  <div className="flex items-center gap-2 text-[12px] text-[#8F959E] flex-wrap">
                    <span className="font-medium text-[#1F2329]">{m.sender_name}</span>
                    {m.model_used && (
                      <span className="px-1.5 py-0.5 rounded bg-[#F5F6F7] text-[#646A73] font-mono text-[10.5px]">
                        {m.model_used}
                      </span>
                    )}
                    {m.effort_used && (
                      <span className="px-1.5 py-0.5 rounded bg-[#EBF2FF] text-[#3370FF] text-[10.5px]">
                        {m.effort_used}
                      </span>
                    )}
                    {(m.est_input_tokens > 0 || m.est_output_tokens > 0) && (() => {
                      const cacheTok = m.cache_read_tokens || 0;
                      const netIn = Math.max(0, m.est_input_tokens - cacheTok);
                      const netTotal = netIn + m.est_output_tokens;
                      const rawTotal = m.est_input_tokens + m.est_output_tokens;
                      const cachePct =
                        m.est_input_tokens > 0 && cacheTok > 0
                          ? Math.min(99, Math.round((cacheTok / m.est_input_tokens) * 100))
                          : 0;
                      return (
                        <span
                          className="text-[10.5px] text-[#8F959E]"
                          title={tr(
                            `总输入: ${m.est_input_tokens} | 缓存命中: ${cacheTok} | 净输入: ${netIn} | 输出: ${m.est_output_tokens}`,
                            `Raw in: ${m.est_input_tokens} | Cache read: ${cacheTok} | Net in: ${netIn} | Out: ${m.est_output_tokens}`
                          )}
                        >
                          {cachePct > 0
                            ? tr(
                                `净 ~${formatTok(netTotal)} tok (缓存 ${cachePct}%)`,
                                `net ~${formatTok(netTotal)} tok (${cachePct}% cached)`
                              )
                            : `~${formatTok(rawTotal)} tok`}
                        </span>
                      );
                    })()}
                    {m.is_pinned && (
                      <span className="px-1.5 py-0.5 rounded bg-[#FFF7E6] text-[#D97706] text-[10px] inline-flex items-center gap-0.5">
                        <Pin className="w-2.5 h-2.5" /> {tr("置顶", "Pinned")}
                      </span>
                    )}
                    {m.created_at && (
                      <span className="text-[10.5px] text-[#A6ABB3]" title={m.created_at}>
                        {formatMsgTime(m.created_at)}
                      </span>
                    )}
                  </div>
                )}

                <div
                  className={`group relative rounded-2xl px-4 py-2.5 ${
                    isUser
                      ? "bg-[#EBF2FF] text-[#1F2329] rounded-tr-sm"
                      : "bg-[#F7F8FA] border border-[#E5E6EB] text-[#1F2329] rounded-tl-sm"
                  }`}
                >
                  <div className="hidden group-hover:flex items-center gap-1 absolute -top-3 right-2 px-1.5 py-0.5 rounded-md bg-white border border-[#E5E6EB] shadow-sm">
                    <button
                      type="button"
                      title={tr("复制内容", "Copy message")}
                      onClick={() => {
                        navigator.clipboard?.writeText(m.content).catch(() => {});
                        setCopiedMsgId(m.id);
                        window.setTimeout(() => setCopiedMsgId((id) => (id === m.id ? null : id)), 1500);
                      }}
                      className="p-0.5 text-[#646A73] hover:text-[#3370FF] text-[10.5px] inline-flex items-center gap-0.5"
                    >
                      {copiedMsgId === m.id ? (
                        <Check className="w-3 h-3 text-[#059669]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                    {channel.type === "group" && (
                      <button
                        type="button"
                        title={tr("沉淀到项目 SPEC.md", "Append to .hub/SPEC.md")}
                        onClick={async () => {
                          await api.appendSpec(channel.id, m.content, m.sender_name);
                          setPinnedSpecMsgId(m.id);
                          window.setTimeout(
                            () => setPinnedSpecMsgId((id) => (id === m.id ? null : id)),
                            1500
                          );
                        }}
                        className="p-0.5 text-[#646A73] hover:text-[#7c3aed]"
                      >
                        {pinnedSpecMsgId === m.id ? (
                          <Check className="w-3 h-3 text-[#059669]" />
                        ) : (
                          <BookmarkPlus className="w-3 h-3" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      title={m.is_pinned ? tr("取消置顶", "Unpin") : tr("置顶关键消息", "Pin key message")}
                      onClick={async () => {
                        await api.togglePinMessage(channel.id, m.id);
                      }}
                      className={`p-0.5 ${
                        m.is_pinned ? "text-[#D97706]" : "text-[#646A73] hover:text-[#D97706]"
                      }`}
                    >
                      <Pin className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title={tr("删除消息", "Delete message")}
                      onClick={async () => {
                        await api.deleteMessage(channel.id, m.id);
                        await onRefreshAll();
                      }}
                      className="p-0.5 text-[#646A73] hover:text-[#F54A45]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="feishu-md">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a: ({ href, children }) => {
                          if (isLocalFileHref(href)) {
                            const targetHref = href || "";
                            if (isImagePath(targetHref)) {
                              const rawUrl = localFileRawUrl(targetHref);
                              return (
                                <span className="inline-flex flex-col gap-1 my-1 align-middle">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenLocalLink(targetHref)}
                                    className="inline-flex items-center gap-1 text-[#3370FF] hover:underline font-medium"
                                  >
                                    {children}
                                  </button>
                                  <img
                                    src={rawUrl}
                                    alt={String(children || tr("图片", "Image"))}
                                    onClick={() =>
                                      setLightboxImg({
                                        src: rawUrl,
                                        alt: String(children || tr("图片", "Image")),
                                        path: targetHref,
                                      })
                                    }
                                    className="max-h-52 max-w-xs rounded-lg border border-[#E5E6EB] object-contain cursor-zoom-in bg-white"
                                  />
                                </span>
                              );
                            }
                            return (
                              <button
                                type="button"
                                onClick={() => handleOpenLocalLink(targetHref)}
                                title={tr(`点击预览本地文件：${targetHref}`, `Preview local file: ${targetHref}`)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EBF2FF] hover:bg-[#DCE7FF] text-[#3370FF] text-[12px] font-medium align-baseline"
                              >
                                <FileText className="w-3 h-3 shrink-0" />
                                <span>{children}</span>
                              </button>
                            );
                          }
                          return (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#3370FF] hover:underline"
                            >
                              {children}
                            </a>
                          );
                        },
                        img: ({ src, alt }) => {
                          const resolvedSrc =
                            src && isLocalFileHref(src) ? localFileRawUrl(src) : src;
                          return (
                            <img
                              src={resolvedSrc}
                              alt={alt || tr("图片", "Image")}
                              onClick={() =>
                                resolvedSrc &&
                                setLightboxImg({
                                  src: resolvedSrc,
                                  alt: alt || tr("图片", "Image"),
                                  path: src && isLocalFileHref(src) ? src : undefined,
                                })
                              }
                              className="max-h-64 rounded-lg border border-[#E5E6EB] my-1.5 object-contain cursor-zoom-in"
                            />
                          );
                        },
                      }}
                    >
                      {m.content}
                    </ReactMarkdown>
                  </div>

                  {/* Signature Feishu Interactive Task Card */}
                  {linkedTask && (
                    <div className="mt-3 rounded-xl bg-white border border-[#DEE0E3] border-l-[3px] border-l-[#3370FF] p-3 space-y-2 shadow-[0_1px_2px_rgba(31,35,41,0.04)]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <FileCode2 className="w-4 h-4 text-[#3370FF] shrink-0" />
                          <span className="text-[13px] font-semibold text-[#1F2329] truncate">
                            {linkedTask.title}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                            (TASK_STATUS_LABEL[linkedTask.status] || TASK_STATUS_LABEL.todo).cls
                          }`}
                        >
                          {isEn
                            ? (TASK_STATUS_LABEL[linkedTask.status] || TASK_STATUS_LABEL.todo).en
                            : (TASK_STATUS_LABEL[linkedTask.status] || TASK_STATUS_LABEL.todo).zh}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#646A73] flex flex-wrap gap-x-3 gap-y-1">
                        <span>
                          {tr("执行人：", "Assignee: ")}
                          {agentMap.get(linkedTask.assigned_to_agent_id)?.name || linkedTask.assigned_to_agent_id}
                        </span>
                        {linkedTask.branch_name && (
                          <span className="font-mono text-[#3370FF]">{linkedTask.branch_name}</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {linkedTask.status === "todo" && (
                          <button
                            onClick={async () => {
                              await api.runTask(linkedTask.id);
                              await onRefreshAll();
                            }}
                            className="h-7 px-2.5 rounded-md bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12px] font-medium inline-flex items-center gap-1"
                          >
                            <Play className="w-3 h-3" /> {tr("执行 CLI", "Run CLI")}
                          </button>
                        )}
                        {linkedTask.status === "in_review" && (
                          <>
                            {preferredReviewer && (
                              <button
                                onClick={async () => {
                                  await api.crossReviewTask(linkedTask.id, preferredReviewer.id);
                                  await onRefreshAll();
                                }}
                                className="h-7 px-2.5 rounded-md bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#1F2329] text-[12px] inline-flex items-center gap-1"
                              >
                                <ShieldCheck className="w-3.5 h-3.5 text-[#3370FF]" />{" "}
                                {tr(`${preferredReviewer.name} 审查`, `Review (${preferredReviewer.name})`)}
                              </button>
                            )}
                            <button
                              onClick={async () => {
                                await api.reviewTask(linkedTask.id, "approve_merge", tr("合并主分支", "Merged to main"));
                                await onRefreshAll();
                              }}
                              className="h-7 px-2.5 rounded-md bg-[#059669] hover:bg-[#047857] text-white text-[12px] font-medium inline-flex items-center gap-1"
                            >
                              <GitMerge className="w-3.5 h-3.5" /> {tr("批准并合并", "Approve & Merge")}
                            </button>
                            <button
                              onClick={async () => {
                                await api.reviewTask(linkedTask.id, "approve", tr("验收通过", "Approved"));
                                await onRefreshAll();
                              }}
                              className="h-7 px-2.5 rounded-md bg-[#EBF2FF] text-[#3370FF] hover:bg-[#DCE8FF] text-[12px] inline-flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" /> {tr("仅标记完成", "Mark Done")}
                            </button>
                            <button
                              onClick={async () => {
                                await api.reviewTask(linkedTask.id, "reject", tr("打回修改", "Changes requested"));
                                await onRefreshAll();
                              }}
                              className="h-7 px-2.5 rounded-md bg-[#FEECEB] text-[#F54A45] text-[12px] inline-flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" /> {tr("打回", "Reject")}
                            </button>
                          </>
                        )}
                        {(linkedTask.status === "in_review" || linkedTask.status === "done") && (
                          <button
                            onClick={async () => {
                              await api.archiveTaskToDrive(linkedTask.id);
                              await onRefreshAll();
                            }}
                            className="h-7 px-2.5 rounded-md bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#646A73] text-[12px] inline-flex items-center gap-1"
                          >
                            <FolderUp className="w-3.5 h-3.5" /> {tr("归档 Drive", "Archive")}
                          </button>
                        )}
                        <button
                          onClick={() => onOpenTaskDetail(linkedTask.id)}
                          className="h-7 px-2.5 rounded-md border border-[#DEE0E3] hover:bg-[#F5F6F7] text-[#646A73] text-[12px] ml-auto"
                        >
                          {tr("查看日志 / Diff", "Logs / Diff")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {streamingMsg && streamingMsg.channelId === channel.id && streamingMsg.content && (
          <div className="flex gap-3">
            <AgentAvatar
              agent={agentMap.get(streamingMsg.agentId)}
              fallbackName={streamingMsg.agentName}
              size="md"
            />
            <div className="max-w-[74%]">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-[12px] font-medium text-[#1F2329]">
                  {streamingMsg.agentName}
                </span>
                <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#EBF2FF] text-[#3370FF] animate-pulse">
                  {tr(`实时流式生成中 · ${elapsedSec}s`, `Streaming · ${elapsedSec}s`)}
                </span>
              </div>
              <div className="rounded-2xl rounded-tl-md bg-[#F7F8FA] border border-[#3370FF]/30 px-4 py-2.5 text-[13.5px] leading-relaxed text-[#1F2329] whitespace-pre-wrap">
                {streamingMsg.content}
              </div>
            </div>
          </div>
        )}

        {typingInfo && !streamingMsg && (
          <div className="flex items-center gap-2 text-[12px] text-[#3370FF] px-2">
            <span className="w-2 h-2 rounded-full bg-[#3370FF] animate-ping" />
            <span>
              {typingInfo} · {elapsedSec}s
            </span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Minimalist Feishu Composer */}
      <div className="px-6 pb-4 pt-2 shrink-0 relative">
        {showScrollBottomBtn && (
          <button
            type="button"
            onClick={() => {
              isNearBottomRef.current = true;
              setShowScrollBottomBtn(false);
              bottomRef.current?.scrollIntoView({ behavior: "smooth" });
            }}
            className="absolute right-8 -top-9 z-20 h-7 px-3 rounded-full bg-white/95 hover:bg-[#EBF2FF] border border-[#DEE0E3] shadow-md text-[11.5px] text-[#3370FF] font-medium inline-flex items-center gap-1"
          >
            <ArrowDown className="w-3.5 h-3.5" /> {tr("回到底部", "Jump to latest")}
          </button>
        )}
        {uploadingFileNote && (
          <div className="mb-1.5 px-3 py-1 rounded-lg bg-[#EBF2FF] text-[#3370FF] text-[11.5px] inline-block">
            {uploadingFileNote}
          </div>
        )}
        {mentionCandidates.length > 0 && (
          <div className="absolute left-6 bottom-full mb-1 w-72 max-h-56 overflow-y-auto bg-white border border-[#E5E6EB] rounded-xl shadow-lg p-1.5 z-30">
            <div className="px-2 py-1 text-[11px] text-[#8F959E]">
              {tr("选择要 @ 的成员", "Select agent to @mention")}
            </div>
            {mentionCandidates.map((ag, idx) => (
              <button
                key={ag.id}
                type="button"
                onClick={() => applyMentionCandidate(ag)}
                className={`w-full px-2 py-1.5 rounded-lg flex items-center gap-2 text-left text-[12.5px] transition ${
                  idx === mentionIndex % mentionCandidates.length
                    ? "bg-[#EBF2FF] text-[#3370FF]"
                    : "hover:bg-[#F5F6F7] text-[#1F2329]"
                }`}
              >
                <AgentAvatar agent={ag} size="xs" />
                <span className="font-medium truncate">{ag.name}</span>
                <span className="text-[11px] text-[#8F959E] truncate ml-auto">{ag.role_title}</span>
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-[#DEE0E3] focus-within:border-[#3370FF] bg-white shadow-[0_2px_8px_rgba(31,35,41,0.04)] transition overflow-hidden relative"
        >
          {attachedImages.length > 0 && (
            <div className="px-4 pt-3 flex flex-wrap gap-2">
              {attachedImages.map((img) => (
                <div key={img.id} className="relative group">
                  <img
                    src={img.url}
                    alt={img.filename}
                    className="w-16 h-16 rounded-lg object-cover border border-[#E5E6EB]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedImages((prev) => prev.filter((x) => x.id !== img.id))
                    }
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#1F2329]/80 text-white flex items-center justify-center text-[10px] hover:bg-[#F54A45]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={2}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setMentionIndex(0);
            }}
            onPaste={(e) => {
              const items = e.clipboardData?.items;
              if (!items) return;
              for (const item of items) {
                if (item.type.startsWith("image/")) {
                  const file = item.getAsFile();
                  if (file) {
                    e.preventDefault();
                    handleUploadImageFile(file);
                  }
                }
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (mentionCandidates.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMentionIndex((i) => (i + 1) % mentionCandidates.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  applyMentionCandidate(mentionCandidates[mentionIndex % mentionCandidates.length]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setDraft((prev) => prev.replace(/@([^\s@]*)$/, ""));
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            placeholder={
              channel.type === "group"
                ? tr(
                    `给 ${channel.name} 下发指令，输入 @ 选成员，支持拖拽文件进工作区 / Ctrl+V 贴图（Enter 发送，Shift+Enter 换行）`,
                    `Message #${channel.name} — type @ to mention agents, drag files to workspace or Ctrl+V images (Enter to send)`
                  )
                : tr(
                    "私聊当前成员，直接交代偏好或工作要求（支持 Ctrl+V 贴图）...",
                    "Direct message this agent with instructions or preferences (supports Ctrl+V images)..."
                  )
            }
            className="w-full px-4 pt-3 pb-1 text-[13.5px] leading-relaxed text-[#1F2329] placeholder:text-[#8F959E] outline-none resize-none min-h-[44px] max-h-[200px]"
          />

          <div className="px-3 py-2 bg-[#FAFAFB] border-t border-[#F0F1F5] flex flex-wrap items-center gap-2 text-[12px]">
            <label
              title={tr("上传本地图片（也可直接在输入框 Ctrl+V 粘贴截图）", "Attach image (or Ctrl+V screenshot)")}
              className="h-7 w-7 rounded-md bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[#646A73] hover:text-[#3370FF] flex items-center justify-center cursor-pointer shrink-0"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadImageFile(file);
                  e.target.value = "";
                }}
              />
            </label>
            {channel.type === "group" && (
              <label
                title={tr(
                  "上传任意文件（视频/PDF/Excel/代码等）到当前项目工作区 uploads/（也可直接拖入输入框）",
                  "Upload any file to workspace uploads/ (or drag & drop)"
                )}
                className="h-7 w-7 rounded-md bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[#646A73] hover:text-[#3370FF] flex items-center justify-center cursor-pointer shrink-0"
              >
                <Paperclip className="w-3.5 h-3.5" />
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleUploadWorkspaceFile(file);
                    e.target.value = "";
                  }}
                />
              </label>
            )}

          {channel.type === "group" && (
              <select
                value={overrideAgentId}
                onChange={(e) => setOverrideAgentId(e.target.value)}
                title={tr(
                  "仅对本条消息生效（发送后自动复位）；消息里若显式 @ 了其他成员，以 @ 优先",
                  "One-shot speaker override (auto-resets after send); explicit @mentions take priority"
                )}
                className={`h-7 px-2 rounded-md border outline-none ${
                  overrideAgentId
                    ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF] font-medium"
                    : "bg-white border-[#DEE0E3] text-[#1F2329]"
                }`}
              >
                <option value="">{tr("自动路由 / @提及", "Auto Route / @mention")}</option>
                {memberAgents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {tr(`仅本条指定: ${a.name}`, `Only once: ${a.name}`)}
                  </option>
                ))}
              </select>
            )}

            <input
              list="model-presets"
              value={overrideModel}
              onChange={(e) => setOverrideModel(e.target.value)}
              placeholder={tr("模型 (默认跟角色)", "Model (agent default)")}
              title={tr("临时模型覆盖（发送后自动复位）", "One-shot model override (auto-resets)")}
              className={`h-7 w-40 px-2 rounded-md border placeholder:text-[#8F959E] font-mono outline-none ${
                overrideModel
                  ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF]"
                  : "bg-white border-[#DEE0E3] text-[#1F2329]"
              }`}
            />
            <datalist id="model-presets">
              {modelSuggestions.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>

            <EffortSelector
              engine={pickedAgent?.engine}
              model={overrideModel || pickedAgent?.model || ""}
              value={overrideEffort}
              onChange={setOverrideEffort}
              codexModelEfforts={codexModelEfforts}
              allowEmpty
              emptyLabel={tr("强度 (默认)", "Effort (default)")}
              className={`h-7 px-2 rounded-md border outline-none text-[12px] ${
                overrideEffort
                  ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF] font-medium"
                  : "bg-white border-[#DEE0E3] text-[#1F2329]"
              }`}
            />

            <div className="hidden sm:flex items-center gap-1 ml-1">
              {memberAgents.slice(0, 4).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => quickMention(`@${a.name}`)}
                  className="h-6 px-2 rounded-full bg-white border border-[#E5E6EB] hover:border-[#3370FF] hover:text-[#3370FF] text-[#646A73] text-[11px] max-w-[110px] truncate"
                >
                  @{a.name}
                </button>
              ))}
            </div>

            <div className="ml-auto flex items-center gap-1.5">
              {queuedCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#FFF7E6] text-[#D97706] text-[11px] font-medium">
                  {tr(`已排队 ${queuedCount} 条`, `${queuedCount} queued`)}
                </span>
              )}
              {isRunning && (
                <button
                  type="button"
                  disabled={sending || (!draft.trim() && attachedImages.length === 0)}
                  onClick={() => submitMessage(true)}
                  title={tr("立即中止当前正在生成的回复，并发送此消息", "Interrupt current generation and send immediately")}
                  className="h-8 px-2.5 rounded-lg bg-[#FEECEB] hover:bg-[#FDD8D6] disabled:opacity-40 text-[#D92D20] text-[12px] font-medium inline-flex items-center gap-1 transition"
                >
                  <Zap className="w-3.5 h-3.5" /> {tr("打断重发", "Interrupt")}
                </button>
              )}
              <button
                type="submit"
                disabled={sending || (!draft.trim() && attachedImages.length === 0)}
                title={
                  isRunning
                    ? tr("等当前角色说完后自动接上处理，不打断正在进行的工作", "Queue follow-up after current reply finishes")
                    : tr("发送消息", "Send message")
                }
                className="h-8 px-4 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition"
              >
                <Send className="w-3.5 h-3.5" /> {isRunning ? tr("排队发送", "Queue") : tr("发送", "Send")}
              </button>
            </div>
          </div>
        </form>
      </div>

      {showMemberModal && channel.type === "group" && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E5E6EB] rounded-2xl p-5 shadow-xl space-y-3.5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[#1F2329]">
                  {tr(`群成员管理 · ${channel.name}`, `Channel Members · ${channel.name}`)}
                </h3>
                <p className="text-[12px] text-[#646A73]">
                  {tr(
                    "勾选要拉入本群的 AI 员工（支持建群后随时中途拉入或移出）",
                    "Select AI agents for this channel (add or remove anytime)"
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMemberModal(false)}
                className="text-[#8F959E] hover:text-[#1F2329]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {agents.map((a) => {
                const inGroup = draftMemberIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      setDraftMemberIds((prev) =>
                        prev.includes(a.id) ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                      )
                    }
                    className={`w-full p-2.5 rounded-xl border flex items-center justify-between gap-2.5 text-left transition ${
                      inGroup
                        ? "bg-[#EBF2FF]/60 border-[#3370FF]"
                        : "bg-[#FAFAFB] border-[#E5E6EB] hover:bg-white"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AgentAvatar agent={a} size="md" />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#1F2329] truncate">{a.name}</div>
                        <div className="text-[11px] text-[#646A73] truncate">
                          {a.role_title} · {a.engine} ({a.model || "default"})
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11.5px] font-medium shrink-0 ${
                        inGroup ? "bg-[#3370FF] text-white" : "bg-white border border-[#DEE0E3] text-[#646A73]"
                      }`}
                    >
                      {inGroup ? tr("已在群", "In Channel") : tr("+ 拉进群", "+ Invite")}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#E5E6EB]">
              <span className="text-[12px] text-[#8F959E]">
                {tr(`已选 ${draftMemberIds.length} 位成员`, `${draftMemberIds.length} selected`)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowMemberModal(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-[#DEE0E3] text-[#646A73] text-[12.5px] hover:bg-[#F5F6F7]"
                >
                  {tr("取消", "Cancel")}
                </button>
                <button
                  type="button"
                  disabled={savingMembers || draftMemberIds.length === 0}
                  onClick={async () => {
                    setSavingMembers(true);
                    try {
                      await api.updateChannel(channel.id, { member_agent_ids: draftMemberIds });
                      await onRefreshAll();
                      setShowMemberModal(false);
                    } finally {
                      setSavingMembers(false);
                    }
                  }}
                  className="px-4 py-1.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[12.5px] font-medium"
                >
                  {savingMembers ? tr("保存中...", "Saving...") : tr("保存群成员", "Save Members")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showSpecModal && channel.type === "group" && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-white border border-[#E5E6EB] rounded-2xl p-5 shadow-xl space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[#1F2329]">
                  {tr(`项目活契约 SPEC.md · ${channel.name}`, `Living Project SPEC.md · ${channel.name}`)}
                </h3>
                <p className="text-[11.5px] text-[#646A73] font-mono truncate">
                  {specPath ||
                    tr(
                      "工作区 .hub/SPEC.md（任务执行时将直接注入此契约与最近变更 Diff，省流且不走偏）",
                      "Workspace .hub/SPEC.md (automatically referenced by engineering tasks)"
                    )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSpecModal(false)}
                className="text-[#8F959E] hover:text-[#1F2329]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              rows={16}
              value={specContent}
              onChange={(e) => setSpecContent(e.target.value)}
              className="w-full p-3 rounded-xl bg-[#F7F8FA] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white font-mono text-[12.5px] text-[#1F2329] outline-none"
            />

            <div className="flex items-center justify-between">
              <span className="text-[12px] text-[#059669]">{specTip || ""}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSpecModal(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-[#DEE0E3] text-[#646A73] text-[12.5px] hover:bg-[#F5F6F7]"
                >
                  {tr("关闭", "Close")}
                </button>
                <button
                  type="button"
                  disabled={specSaving}
                  onClick={async () => {
                    setSpecSaving(true);
                    try {
                      const saved = await api.saveSpec(channel.id, specContent);
                      setSpecPath(saved.path);
                      setSpecTip(
                        tr(
                          "已保存到 .hub/SPEC.md，后续任务将自动同步最新契约",
                          "Saved to .hub/SPEC.md; future tasks will sync automatically"
                        )
                      );
                    } finally {
                      setSpecSaving(false);
                    }
                  }}
                  className="px-4 py-1.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" /> {specSaving ? tr("保存中...", "Saving...") : tr("保存 SPEC", "Save SPEC")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {localFileModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[85vh] bg-white border border-[#E5E6EB] rounded-2xl p-5 shadow-xl flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-[#1F2329] truncate">
                  {localFileModal.name}
                </h3>
                <p className="text-[11.5px] text-[#646A73] font-mono truncate">
                  {localFileModal.path} · {(localFileModal.size / 1024).toFixed(1)} KB
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => api.revealLocalFile(localFileModal.path, channel.id).catch(() => {})}
                  className="h-7 px-2.5 rounded-lg bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#1F2329] text-[12px] inline-flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#3370FF]" /> {tr("资源管理器定位", "Reveal in Explorer")}
                </button>
                <button
                  type="button"
                  onClick={() => setLocalFileModal(null)}
                  className="text-[#8F959E] hover:text-[#1F2329]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] font-mono text-[12px] text-[#1F2329] whitespace-pre-wrap break-words">
              {localFileModal.content}
            </pre>
          </div>
        </div>
      )}

      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 z-50 bg-black/75 flex flex-col items-center justify-center p-6 gap-3"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-2 bg-white/95 px-3 py-1.5 rounded-full shadow text-[12px]"
          >
            <span className="max-w-md truncate text-[#1F2329] font-medium">{lightboxImg.alt}</span>
            {lightboxImg.path && (
              <button
                type="button"
                onClick={() => api.revealLocalFile(lightboxImg.path!, channel.id).catch(() => {})}
                className="px-2 py-0.5 rounded-full bg-[#EBF2FF] text-[#3370FF] hover:bg-[#DCE7FF] inline-flex items-center gap-1"
              >
                <FolderOpen className="w-3 h-3" /> {tr("定位文件", "Reveal File")}
              </button>
            )}
            <button
              type="button"
              onClick={() => setLightboxImg(null)}
              className="p-0.5 text-[#646A73] hover:text-[#1F2329]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <img
            src={lightboxImg.src}
            alt={lightboxImg.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-[90vw] rounded-xl shadow-2xl object-contain bg-white"
          />
        </div>
      )}

      {previewModal.open && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-6xl h-[86vh] bg-white border border-[#E5E6EB] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#E5E6EB] bg-[#FAFAFB] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="w-4 h-4 text-[#0284c7] shrink-0" />
                <span className="text-[13.5px] font-semibold text-[#1F2329] truncate">
                  {tr(`本地项目预览 · ${channel.name}`, `Local Project Preview · ${channel.name}`)}
                </span>
                {previewModal.url && (
                  <span className="px-2 py-0.5 rounded bg-white border border-[#E5E6EB] font-mono text-[11px] text-[#646A73] truncate max-w-xs">
                    {previewModal.url}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[12px]">
                {previewModal.url && (
                  <a
                    href={previewModal.url}
                    target="_blank"
                    rel="noreferrer"
                    className="h-7 px-2.5 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[#1F2329] inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> {tr("外部打开", "Open External")}
                  </a>
                )}
                {(previewModal.mode === "dev_server" || previewModal.mode === "static") && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.stopPreviewServer(channel.id).catch(() => {});
                      setPreviewModal({ open: false, loading: false, mode: "none", url: "", error: "" });
                    }}
                    className="h-7 px-2.5 rounded-lg bg-[#FEECEB] hover:bg-[#FDD8D6] text-[#F54A45] font-medium inline-flex items-center gap-1"
                  >
                    <Square className="w-3 h-3 fill-current" /> {tr("停止预览服务", "Stop Preview")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewModal((prev) => ({ ...prev, open: false }))}
                  className="p-1 text-[#8F959E] hover:text-[#1F2329]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-[#F7F8FA] flex items-center justify-center">
              {previewModal.loading ? (
                <div className="text-[13px] text-[#646A73]">
                  {tr("正在检测并启动本地预览服务...", "Detecting & starting local preview server...")}
                </div>
              ) : previewModal.error ? (
                <div className="max-w-md text-center space-y-2 p-6">
                  <div className="text-[13.5px] font-medium text-[#D92D20]">
                    {tr("无法启动本地预览", "Cannot Start Local Preview")}
                  </div>
                  <div className="text-[12px] text-[#646A73]">{previewModal.error}</div>
                </div>
              ) : (
                <iframe
                  src={previewModal.url}
                  title={`preview-${channel.id}`}
                  className="w-full h-full border-0 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
