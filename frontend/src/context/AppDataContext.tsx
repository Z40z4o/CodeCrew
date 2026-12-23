import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useI18n } from "../i18n";
import type {
  Agent,
  Channel,
  EffortType,
  EngineType,
  IntegrationItem,
  ManagerBot,
  MemoryItem,
  Message,
  MissionSummary,
  OrchestratorConfig,
  SessionItem,
  StreamingPreview,
  SystemHealth,
  TaskItem,
  UsageSummary,
} from "../types";
import type { AgentPresetId, ManagerBotPresetId, MissionTemplate } from "../utils/missionTemplates";

export type TopSection = "home" | "project" | "dm" | "team" | "control";
export type ProjectTab = "discuss" | "flow" | "autopilot" | "deliverables";
export type TeamTab = "managers" | "specialists" | "memory";
export type ControlTab = "costs" | "engines" | "integrations" | "preferences";

export interface NavState {
  section: TopSection;
  projectId: string;
  projectTab: ProjectTab;
  dmAgentId: string;
  teamTab: TeamTab;
  controlTab: ControlTab;
  selectedTaskId: string;
  selectedMissionId: string;
  selectedManagerId: string;
  jumpToMsgId: number | null;
}

export interface StudioToast {
  id: string;
  text: string;
  tone: "info" | "success" | "warn" | "danger";
}

export interface LaunchMissionOpts {
  templateId?: MissionTemplate["id"] | null;
  channelId?: string | null;
  managerBotId?: string | null;
  initialGoal?: string;
  initialTitle?: string;
}

interface AppDataContextValue {
  // Core domain data
  channels: Channel[];
  groupChannels: Channel[];
  dmChannels: Channel[];
  agents: Agent[];
  managerBots: ManagerBot[];
  missions: MissionSummary[];
  missionVersion: number;
  memories: MemoryItem[];
  integrations: IntegrationItem[];
  usage: UsageSummary | null;
  health: SystemHealth | null;
  orchConfig: OrchestratorConfig;

  // Lookup maps
  agentMap: Map<string, Agent>;
  managerMap: Map<string, ManagerBot>;
  channelMap: Map<string, Channel>;

  // Active channel real-time state
  activeChannelId: string;
  activeChannel: Channel | null;
  messages: Message[];
  hasMoreMessages: boolean;
  tasks: TaskItem[];
  sessions: SessionItem[];
  liveLogs: Record<string, string[]>;
  isRunning: boolean;
  queuedCount: number;
  runningChannels: Record<string, boolean>;
  unreadCounts: Record<string, number>;
  typingInfo: string | null;
  streamingMsg: StreamingPreview | null;

  // Counters
  pendingCheckpointsCount: number;
  activeMissionsCount: number;

  // Navigation
  nav: NavState;
  goHome: () => void;
  openProject: (projectId: string, tab?: ProjectTab, extra?: { taskId?: string; missionId?: string; msgId?: number }) => void;
  openDm: (agentId: string, msgId?: number) => void;
  openTeam: (tab?: TeamTab, managerId?: string) => void;
  openControl: (tab?: ControlTab) => void;
  setProjectTab: (tab: ProjectTab) => void;
  setSelectedTaskId: (tid: string) => void;
  setSelectedMissionId: (mid: string) => void;
  setSelectedManagerId: (id: string) => void;
  clearJumpToMsg: () => void;

  // Actions
  refreshGlobals: () => Promise<void>;
  refreshAll: () => Promise<void>;
  loadOlderMessages: () => Promise<void>;
  loadAroundMessage: (msgId: number) => Promise<void>;
  sendMessage: (
    channelId: string,
    opts: {
      content: string;
      override_agent_id?: string | null;
      override_engine?: EngineType | null;
      override_model?: string | null;
      override_effort?: EffortType | null;
      max_rounds?: number | null;
      image_paths?: string[];
      interrupt?: boolean;
    }
  ) => Promise<void>;
  stopChannel: (channelId: string) => Promise<void>;
  archiveChannel: (id: string, archived: boolean) => Promise<void>;
  deleteChannel: (id: string) => Promise<boolean>;
  deleteAgent: (agentId: string) => Promise<boolean>;

  // Global overlays & toasts
  toasts: StudioToast[];
  pushToast: (text: string, tone?: StudioToast["tone"]) => void;
  dismissToast: (id: string) => void;

  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;

  newGroupOpen: boolean;
  setNewGroupOpen: (open: boolean) => void;

  newAgentModal: { open: boolean; preset: AgentPresetId | null };
  openNewAgentModal: (preset?: AgentPresetId | null) => void;
  closeNewAgentModal: () => void;

  newManagerModal: { open: boolean; preset: ManagerBotPresetId | null };
  openNewManagerModal: (preset?: ManagerBotPresetId | null) => void;
  closeNewManagerModal: () => void;

  launchMissionModal: { open: boolean; opts: LaunchMissionOpts };
  openLaunchMissionModal: (opts?: LaunchMissionOpts) => void;
  closeLaunchMissionModal: () => void;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const { tr } = useI18n();
  const trRef = useRef(tr);
  trRef.current = tr;

  const [channels, setChannels] = useState<Channel[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [managerBots, setManagerBots] = useState<ManagerBot[]>([]);
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [missionVersion, setMissionVersion] = useState(0);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [orchConfig, setOrchConfig] = useState<OrchestratorConfig>({
    mode: "rule_based",
    engine: "antigravity",
    model: "gemini-pro-orchestrator-neon",
    reasoning_effort: "low",
  });

  const [nav, setNav] = useState<NavState>({
    section: "home",
    projectId: "",
    projectTab: "discuss",
    dmAgentId: "",
    teamTab: "managers",
    controlTab: "costs",
    selectedTaskId: "",
    selectedMissionId: "",
    selectedManagerId: "",
    jumpToMsgId: null,
  });

  // Channel-scoped state
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [liveLogs, setLiveLogs] = useState<Record<string, string[]>>({});
  const [isRunning, setIsRunning] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [runningChannels, setRunningChannels] = useState<Record<string, boolean>>({});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [typingInfo, setTypingInfo] = useState<string | null>(null);
  const [streamingMsg, setStreamingMsg] = useState<StreamingPreview | null>(null);

  // Overlays & Toasts
  const [toasts, setToasts] = useState<StudioToast[]>([]);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newAgentModal, setNewAgentModal] = useState<{ open: boolean; preset: AgentPresetId | null }>({
    open: false,
    preset: null,
  });
  const [newManagerModal, setNewManagerModal] = useState<{ open: boolean; preset: ManagerBotPresetId | null }>({
    open: false,
    preset: null,
  });
  const [launchMissionModal, setLaunchMissionModal] = useState<{ open: boolean; opts: LaunchMissionOpts }>({
    open: false,
    opts: {},
  });

  const pushToast = useCallback((text: string, tone: StudioToast["tone"] = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const groupChannels = useMemo(
    () => channels.filter((c) => c.type === "group"),
    [channels]
  );
  const dmChannels = useMemo(
    () => channels.filter((c) => c.type === "dm"),
    [channels]
  );

  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const managerMap = useMemo(() => new Map(managerBots.map((b) => [b.id, b])), [managerBots]);
  const channelMap = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);

  const activeChannelId = useMemo(() => {
    if (nav.section === "dm" && nav.dmAgentId) {
      return `dm-${nav.dmAgentId}`;
    }
    return nav.projectId || groupChannels[0]?.id || channels[0]?.id || "";
  }, [channels, groupChannels, nav.dmAgentId, nav.projectId, nav.section]);

  const activeChannel = useMemo(
    () => (activeChannelId ? channelMap.get(activeChannelId) || null : null),
    [activeChannelId, channelMap]
  );

  const activeChannelIdRef = useRef("");
  activeChannelIdRef.current = activeChannelId;
  const isViewingChannelChatRef = useRef(false);
  isViewingChannelChatRef.current =
    (nav.section === "dm" && Boolean(nav.dmAgentId)) ||
    (nav.section === "project" && nav.projectTab === "discuss");
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const pendingJumpRef = useRef<{ cid: string; msgId: number } | null>(null);
  const refreshGlobalsRef = useRef<() => Promise<void>>(async () => {});

  const refreshGlobals = useCallback(async () => {
    api.getHealth().then(setHealth).catch(() => {});
    const [chs, ags, mems, ints, usg, orc, msns, mgrs] = await Promise.all([
      api.listChannels(),
      api.listAgents(),
      api.listMemories(),
      api.listIntegrations(),
      api.getUsage(),
      api.getOrchestratorConfig(),
      api.listMissions().catch(() => [] as MissionSummary[]),
      api.listManagerBots().catch(() => [] as ManagerBot[]),
    ]);
    setChannels(chs);
    setAgents(ags);
    setMemories(mems);
    setIntegrations(ints);
    setUsage(usg);
    setOrchConfig(orc);
    setMissions(msns);
    setManagerBots(mgrs);
    setNav((prev) => {
      const firstGroup = chs.find((c) => c.type === "group" && !c.archived) || chs.find((c) => c.type === "group");
      const nextProjId =
        prev.projectId && chs.some((c) => c.id === prev.projectId)
          ? prev.projectId
          : firstGroup?.id || "";
      const nextMgrId =
        prev.selectedManagerId && mgrs.some((m) => m.id === prev.selectedManagerId)
          ? prev.selectedManagerId
          : "";
      if (nextProjId === prev.projectId && nextMgrId === prev.selectedManagerId) return prev;
      return { ...prev, projectId: nextProjId, selectedManagerId: nextMgrId };
    });
  }, []);
  refreshGlobalsRef.current = refreshGlobals;

  const loadChannelData = useCallback(async (cid: string, aroundId?: number) => {
    if (!cid) return;
    try {
      const [latestMsgs, aroundMsgs, tks, sess] = await Promise.all([
        api.listMessages(cid, { limit: 100 }),
        aroundId ? api.listMessages(cid, { limit: 160, aroundId }) : Promise.resolve<Message[]>([]),
        api.listTasks(cid),
        api.listSessions(cid),
      ]);
      if (activeChannelIdRef.current !== cid) return;
      let merged = latestMsgs;
      if (aroundMsgs.length > 0) {
        const map = new Map<number, Message>();
        for (const m of aroundMsgs) map.set(m.id, m);
        for (const m of latestMsgs) map.set(m.id, m);
        merged = Array.from(map.values()).sort((a, b) => a.id - b.id);
      }
      setMessages(merged);
      setHasMoreMessages(latestMsgs.length >= 100);
      setTasks(tks);
      setSessions(sess);
    } catch {
      // channel may have been deleted or server restarting
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await refreshGlobals();
    if (activeChannelIdRef.current) {
      await loadChannelData(activeChannelIdRef.current);
    }
  }, [loadChannelData, refreshGlobals]);

  const loadOlderMessages = useCallback(async () => {
    const cid = activeChannelIdRef.current;
    const curMsgs = messagesRef.current;
    if (!cid || curMsgs.length === 0) return;
    const oldestId = curMsgs[0].id;
    const older = await api.listMessages(cid, { limit: 100, beforeId: oldestId });
    if (activeChannelIdRef.current !== cid) return;
    setHasMoreMessages(older.length >= 100);
    if (older.length > 0) {
      setMessages((prev) => {
        const existing = new Set(prev.map((m) => m.id));
        const uniqueOlder = older.filter((m) => !existing.has(m.id));
        return [...uniqueOlder, ...prev];
      });
    }
  }, []);

  const loadAroundMessage = useCallback(async (msgId: number) => {
    const cid = activeChannelIdRef.current;
    if (!cid) return;
    const batch = await api.listMessages(cid, { limit: 160, aroundId: msgId });
    if (activeChannelIdRef.current !== cid) return;
    if (batch.length > 0) {
      setMessages((prev) => {
        const map = new Map<number, Message>();
        for (const m of batch) map.set(m.id, m);
        for (const m of prev) map.set(m.id, m);
        return Array.from(map.values()).sort((a, b) => a.id - b.id);
      });
    }
  }, []);

  useEffect(() => {
    refreshGlobals();
  }, [refreshGlobals]);

  useEffect(() => {
    if (!activeChannelId) return;
    setIsRunning(Boolean(runningChannels[activeChannelId]));
    setQueuedCount(0);
    setTypingInfo(null);
    setStreamingMsg(null);
    setMessages([]);
    setTasks([]);
    setSessions([]);
    const pending = pendingJumpRef.current;
    const targetAround = pending && pending.cid === activeChannelId ? pending.msgId : undefined;
    if (pending && pending.cid === activeChannelId) {
      pendingJumpRef.current = null;
    }
    loadChannelData(activeChannelId, targetAround);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChannelId, loadChannelData]);

  // Clear unread badge whenever user is actually viewing that channel's chat/DM
  useEffect(() => {
    const viewingChat =
      (nav.section === "dm" && Boolean(nav.dmAgentId)) ||
      (nav.section === "project" && nav.projectTab === "discuss");
    if (!viewingChat || !activeChannelId) return;
    setUnreadCounts((prev) => {
      if (!prev[activeChannelId]) return prev;
      const next = { ...prev };
      delete next[activeChannelId];
      return next;
    });
  }, [activeChannelId, nav.dmAgentId, nav.projectTab, nav.section]);

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Global WebSocket stream
  useEffect(() => {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    let closedByCleanup = false;
    let hasConnectedOnce = false;
    let retryTimer: number | undefined;
    let ws: WebSocket | null = null;
    let backoffMs = 1000;

    const connect = () => {
      if (closedByCleanup) return;
      ws = new WebSocket(`${proto}://${window.location.host}/ws/__all__`);
      ws.onopen = () => {
        backoffMs = 1000;
        if (hasConnectedOnce) {
          refreshGlobalsRef.current().catch(() => {});
          if (activeChannelIdRef.current) {
            loadChannelData(activeChannelIdRef.current).catch(() => {});
          }
        }
        hasConnectedOnce = true;
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          const curCid = activeChannelIdRef.current;
          const evCid = String(data.channel_id || "");

          if (data.type === "status" && evCid) {
            setRunningChannels((prev) => ({ ...prev, [evCid]: Boolean(data.running) }));
            if (evCid === curCid) {
              setIsRunning(Boolean(data.running));
              if (typeof data.queued_count === "number") setQueuedCount(data.queued_count);
              if (!data.running) {
                setQueuedCount(0);
                setTypingInfo(null);
                setStreamingMsg(null);
              }
            }
          } else if (data.type === "message" && data.message) {
            if (evCid === curCid) {
              setTypingInfo(null);
              setStreamingMsg(null);
              setMessages((prev) =>
                prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
              );
              api.getUsage().then(setUsage).catch(() => {});
            }
            if (
              evCid &&
              data.message.sender_type === "agent" &&
              (evCid !== curCid || !isViewingChannelChatRef.current)
            ) {
              setUnreadCounts((prev) => ({ ...prev, [evCid]: (prev[evCid] || 0) + 1 }));
            }
          } else if (data.type === "message_updated" && data.message && evCid === curCid) {
            setMessages((prev) => prev.map((m) => (m.id === data.message.id ? data.message : m)));
          } else if (data.type === "message_deleted" && data.message_id && evCid === curCid) {
            setMessages((prev) => prev.filter((m) => m.id !== data.message_id));
          } else if (data.type === "typing" && evCid === curCid) {
            setStreamingMsg(null);
            setTypingInfo(trRef.current(`${data.agent_name} 正在思考...`, `${data.agent_name} is thinking...`));
          } else if (data.type === "stream_chunk" && evCid === curCid && data.content) {
            setStreamingMsg({
              channelId: evCid,
              agentId: String(data.agent_id || ""),
              agentName: String(data.agent_name || "AI"),
              content: String(data.content),
            });
          } else if (data.type === "task_created" && data.task && evCid === curCid) {
            setTasks((prev) => [data.task, ...prev.filter((t) => t.id !== data.task.id)]);
          } else if (data.type === "task_updated" && data.task && evCid === curCid) {
            setTasks((prev) => {
              const exists = prev.some((t) => t.id === data.task.id);
              return exists
                ? prev.map((t) => (t.id === data.task.id ? data.task : t))
                : [data.task, ...prev];
            });
          } else if (data.type === "task_deleted" && data.task_id && evCid === curCid) {
            setTasks((prev) => prev.filter((t) => t.id !== data.task_id));
            setNav((prev) => (prev.selectedTaskId === data.task_id ? { ...prev, selectedTaskId: "" } : prev));
          } else if (data.type === "task_log" && data.task_id) {
            setLiveLogs((prev) => ({
              ...prev,
              [data.task_id]: [...(prev[data.task_id] || []).slice(-150), data.line],
            }));
          } else if (data.type === "memory_updated") {
            api.listMemories().then(setMemories).catch(() => {});
          } else if ((data.type === "mission_created" || data.type === "mission_updated") && data.mission) {
            setMissions((prev) => {
              const exists = prev.some((m) => m.id === data.mission.id);
              return exists
                ? prev.map((m) => (m.id === data.mission.id ? data.mission : m))
                : [data.mission, ...prev];
            });
            setMissionVersion((v) => v + 1);
            api.listManagerBots().then(setManagerBots).catch(() => {});
            api.getUsage().then(setUsage).catch(() => {});
          } else if (data.type === "mission_deleted" && data.mission_id) {
            setMissions((prev) => prev.filter((m) => m.id !== data.mission_id));
            setMissionVersion((v) => v + 1);
            api.listManagerBots().then(setManagerBots).catch(() => {});
          } else if (data.type === "manager_bot_updated" && data.manager_bot) {
            setManagerBots((prev) => {
              const exists = prev.some((b) => b.id === data.manager_bot.id);
              return exists
                ? prev.map((b) => (b.id === data.manager_bot.id ? data.manager_bot : b))
                : [...prev, data.manager_bot];
            });
          } else if (data.type === "manager_bot_deleted" && data.manager_bot_id) {
            setManagerBots((prev) => prev.filter((b) => b.id !== data.manager_bot_id));
          } else if (data.type === "session_updated" && evCid === curCid && curCid) {
            api.listSessions(curCid).then(setSessions).catch(() => {});
          }
        } catch {
          // ignore malformed ws frames
        }
      };
      ws.onclose = () => {
        if (!closedByCleanup) {
          retryTimer = window.setTimeout(() => {
            backoffMs = Math.min(backoffMs * 2, 10000);
            connect();
          }, backoffMs);
        }
      };
    };

    connect();
    return () => {
      closedByCleanup = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, [loadChannelData]);

  // Navigation helpers
  const goHome = useCallback(() => {
    setNav((prev) => ({ ...prev, section: "home", jumpToMsgId: null }));
  }, []);

  const openProject = useCallback(
    (
      projectId: string,
      tab: ProjectTab = "discuss",
      extra?: { taskId?: string; missionId?: string; msgId?: number }
    ) => {
      if (extra?.msgId && projectId !== activeChannelIdRef.current) {
        pendingJumpRef.current = { cid: projectId, msgId: extra.msgId };
      }
      setNav((prev) => ({
        ...prev,
        section: "project",
        projectId,
        projectTab: tab,
        selectedTaskId: extra?.taskId !== undefined ? extra.taskId : prev.projectId === projectId ? prev.selectedTaskId : "",
        selectedMissionId:
          extra?.missionId !== undefined
            ? extra.missionId
            : prev.projectId === projectId
            ? prev.selectedMissionId
            : "",
        jumpToMsgId: extra?.msgId ?? null,
      }));
    },
    []
  );

  const openDm = useCallback((agentId: string, msgId?: number) => {
    const cid = `dm-${agentId}`;
    if (msgId && cid !== activeChannelIdRef.current) {
      pendingJumpRef.current = { cid, msgId };
    }
    setNav((prev) => ({
      ...prev,
      section: "dm",
      dmAgentId: agentId,
      jumpToMsgId: msgId ?? null,
    }));
  }, []);

  const openTeam = useCallback((tab: TeamTab = "managers", managerId?: string) => {
    setNav((prev) => ({
      ...prev,
      section: "team",
      teamTab: tab,
      selectedManagerId: managerId ?? "",
    }));
  }, []);

  const openControl = useCallback((tab: ControlTab = "costs") => {
    setNav((prev) => ({ ...prev, section: "control", controlTab: tab }));
  }, []);

  const setProjectTab = useCallback((tab: ProjectTab) => {
    setNav((prev) => ({ ...prev, projectTab: tab }));
  }, []);

  const setSelectedTaskId = useCallback((tid: string) => {
    setNav((prev) => ({ ...prev, selectedTaskId: tid }));
  }, []);

  const setSelectedMissionId = useCallback((mid: string) => {
    setNav((prev) => ({ ...prev, selectedMissionId: mid }));
  }, []);

  const setSelectedManagerId = useCallback((id: string) => {
    setNav((prev) => ({ ...prev, selectedManagerId: id }));
  }, []);

  const clearJumpToMsg = useCallback(() => {
    setNav((prev) => ({ ...prev, jumpToMsgId: null }));
  }, []);

  // Domain actions
  const sendMessage = useCallback(
    async (
      channelId: string,
      opts: {
        content: string;
        override_agent_id?: string | null;
        override_engine?: EngineType | null;
        override_model?: string | null;
        override_effort?: EffortType | null;
        max_rounds?: number | null;
        image_paths?: string[];
        interrupt?: boolean;
      }
    ) => {
      if (!channelId) return;
      await api.sendMessage(channelId, opts);
    },
    []
  );

  const stopChannel = useCallback(async (channelId: string) => {
    if (!channelId) return;
    await api.stopChannel(channelId);
  }, []);

  const archiveChannel = useCallback(
    async (id: string, archived: boolean) => {
      await api.updateChannel(id, { archived });
      await refreshGlobals();
      pushToast(
        archived
          ? trRef.current("项目已归档", "Project archived")
          : trRef.current("项目已恢复", "Project restored"),
        "info"
      );
    },
    [pushToast, refreshGlobals]
  );

  const deleteChannel = useCallback(
    async (id: string): Promise<boolean> => {
      const ch = channelMap.get(id);
      const ok = window.confirm(
        trRef.current(
          `确定删除项目「${ch?.name || id}」吗？\n\n将清空聊天与任务记录；本地工作区代码文件会保留，不会被删除。`,
          `Delete project "${ch?.name || id}"?\n\nMessages & task records will be removed; local workspace files stay safe.`
        )
      );
      if (!ok) return false;
      await api.deleteChannel(id);
      await refreshGlobals();
      setNav((prev) =>
        prev.section === "project" && prev.projectId === id
          ? { ...prev, section: "home", projectId: "" }
          : prev
      );
      pushToast(trRef.current(`已删除项目「${ch?.name || id}」`, `Deleted project "${ch?.name || id}"`), "info");
      return true;
    },
    [channelMap, pushToast, refreshGlobals]
  );

  const deleteAgent = useCallback(
    async (agentId: string): Promise<boolean> => {
      const ag = agentMap.get(agentId);
      const ok = window.confirm(
        trRef.current(
          `确定移除成员「${ag?.name || agentId}」吗？\n\n将清理其私聊记录、专属记忆与会话；本地代码文件不受影响。`,
          `Remove specialist "${ag?.name || agentId}"?\n\nIts DM history, dedicated memories, and sessions will be cleared; local code stays intact.`
        )
      );
      if (!ok) return false;
      await api.deleteAgent(agentId);
      await refreshGlobals();
      setNav((prev) =>
        prev.section === "dm" && prev.dmAgentId === agentId
          ? { ...prev, section: "team", teamTab: "specialists", dmAgentId: "" }
          : prev
      );
      pushToast(trRef.current(`已移除成员「${ag?.name || agentId}」`, `Removed "${ag?.name || agentId}"`), "info");
      return true;
    },
    [agentMap, pushToast, refreshGlobals]
  );

  const pendingCheckpointsCount = useMemo(
    () => missions.reduce((sum, m) => sum + (m.pending_checkpoints || 0), 0),
    [missions]
  );

  const activeMissionsCount = useMemo(
    () =>
      missions.filter(
        (m) => m.status === "planning" || m.status === "running" || m.status === "waiting_boss"
      ).length,
    [missions]
  );

  const openNewAgentModal = useCallback((preset: AgentPresetId | null = null) => {
    setNewAgentModal({ open: true, preset });
  }, []);
  const closeNewAgentModal = useCallback(() => {
    setNewAgentModal({ open: false, preset: null });
  }, []);

  const openNewManagerModal = useCallback((preset: ManagerBotPresetId | null = "delivery") => {
    setNewManagerModal({ open: true, preset });
  }, []);
  const closeNewManagerModal = useCallback(() => {
    setNewManagerModal({ open: false, preset: null });
  }, []);

  const openLaunchMissionModal = useCallback((opts: LaunchMissionOpts = {}) => {
    setLaunchMissionModal({ open: true, opts });
  }, []);
  const closeLaunchMissionModal = useCallback(() => {
    setLaunchMissionModal({ open: false, opts: {} });
  }, []);

  const value: AppDataContextValue = {
    channels,
    groupChannels,
    dmChannels,
    agents,
    managerBots,
    missions,
    missionVersion,
    memories,
    integrations,
    usage,
    health,
    orchConfig,
    agentMap,
    managerMap,
    channelMap,
    activeChannelId,
    activeChannel,
    messages,
    hasMoreMessages,
    tasks,
    sessions,
    liveLogs,
    isRunning,
    queuedCount,
    runningChannels,
    unreadCounts,
    typingInfo,
    streamingMsg,
    pendingCheckpointsCount,
    activeMissionsCount,
    nav,
    goHome,
    openProject,
    openDm,
    openTeam,
    openControl,
    setProjectTab,
    setSelectedTaskId,
    setSelectedMissionId,
    setSelectedManagerId,
    clearJumpToMsg,
    refreshGlobals,
    refreshAll,
    loadOlderMessages,
    loadAroundMessage,
    sendMessage,
    stopChannel,
    archiveChannel,
    deleteChannel,
    deleteAgent,
    toasts,
    pushToast,
    dismissToast,
    commandPaletteOpen,
    setCommandPaletteOpen,
    newGroupOpen,
    setNewGroupOpen,
    newAgentModal,
    openNewAgentModal,
    closeNewAgentModal,
    newManagerModal,
    openNewManagerModal,
    closeNewManagerModal,
    launchMissionModal,
    openLaunchMissionModal,
    closeLaunchMissionModal,
  };

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData() {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error("useAppData must be used inside AppDataProvider");
  return ctx;
}
