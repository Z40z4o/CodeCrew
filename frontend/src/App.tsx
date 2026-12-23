import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { AppRail, type AppView } from "./components/AppRail";
import { ArtifactsSandboxView } from "./components/ArtifactsSandboxView";
import { ChannelList } from "./components/ChannelList";
import { ChatWorkspace } from "./components/ChatWorkspace";
import { ChiefOfStaffView } from "./components/ChiefOfStaffView";
import { MemoryView } from "./components/MemoryView";
import { NewAgentModal, NewGroupModal } from "./components/Modals";
import { SettingsUsageView } from "./components/SettingsUsageView";
import { TaskBoardView } from "./components/TaskBoardView";
import { useI18n } from "./i18n";
import type { AgentPresetId } from "./utils/missionTemplates";
import type {
  Agent,
  Channel,
  EffortType,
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
} from "./types";

export default function App() {
  const { tr } = useI18n();
  const trRef = useRef(tr);
  trRef.current = tr;
  const [activeView, setActiveView] = useState<AppView>("messages");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [managerBots, setManagerBots] = useState<ManagerBot[]>([]);
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [missionVersion, setMissionVersion] = useState(0);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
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

  const [selectedTaskId, setSelectedTaskId] = useState<string>("");
  const [isRunning, setIsRunning] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [runningChannels, setRunningChannels] = useState<Record<string, boolean>>({});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [typingInfo, setTypingInfo] = useState<string | null>(null);
  const [streamingMsg, setStreamingMsg] = useState<StreamingPreview | null>(null);
  const [jumpToMsgId, setJumpToMsgId] = useState<number | null>(null);
  const activeChannelIdRef = useRef<string>("");
  activeChannelIdRef.current = activeChannelId;
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const pendingJumpRef = useRef<{ cid: string; msgId: number } | null>(null);
  const [liveLogs, setLiveLogs] = useState<Record<string, string[]>>({});
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [showNewAgent, setShowNewAgent] = useState(false);
  const [newAgentPreset, setNewAgentPreset] = useState<AgentPresetId | null>(null);
  const [chiefLaunchChannelId, setChiefLaunchChannelId] = useState<string | null>(null);

  const openNewAgentModal = useCallback((preset?: AgentPresetId) => {
    setNewAgentPreset(preset || null);
    setShowNewAgent(true);
  }, []);

  const loadGlobals = useCallback(async () => {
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
    setActiveChannelId((prev) => prev || chs[0]?.id || "");
  }, []);

  const loadChannelData = useCallback(async (cid: string, aroundId?: number) => {
    if (!cid) return;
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
  }, []);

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
    loadGlobals();
  }, [loadGlobals]);

  useEffect(() => {
    if (!activeChannelId) return;
    setIsRunning(Boolean(runningChannels[activeChannelId]));
    setQueuedCount(0);
    setTypingInfo(null);
    setStreamingMsg(null);
    setMessages([]);
    setUnreadCounts((prev) => {
      if (!prev[activeChannelId]) return prev;
      const next = { ...prev };
      delete next[activeChannelId];
      return next;
    });
    const pending = pendingJumpRef.current;
    const targetAround = pending && pending.cid === activeChannelId ? pending.msgId : undefined;
    if (pending && pending.cid === activeChannelId) {
      pendingJumpRef.current = null;
    }
    loadChannelData(activeChannelId, targetAround);
  }, [activeChannelId, loadChannelData]);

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
        if (hasConnectedOnce && activeChannelIdRef.current) {
          loadChannelData(activeChannelIdRef.current).catch(() => {});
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
              if (typeof data.queued_count === "number") {
                setQueuedCount(data.queued_count);
              }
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
            } else if (evCid && data.message.sender_type === "agent") {
              setUnreadCounts((prev) => ({ ...prev, [evCid]: (prev[evCid] || 0) + 1 }));
            }
          } else if (data.type === "message_updated" && data.message && evCid === curCid) {
            setMessages((prev) =>
              prev.map((m) => (m.id === data.message.id ? data.message : m))
            );
          } else if (data.type === "message_deleted" && data.message_id && evCid === curCid) {
            setMessages((prev) => prev.filter((m) => m.id !== data.message_id));
          } else if (data.type === "typing" && evCid === curCid) {
            setStreamingMsg(null);
            setTypingInfo(trRef.current(`${data.agent_name} 正在输入...`, `${data.agent_name} is typing...`));
          } else if (data.type === "stream_chunk" && evCid === curCid && data.content) {
            setStreamingMsg({
              channelId: evCid,
              agentId: String(data.agent_id || ""),
              agentName: String(data.agent_name || "Agent"),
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
            setSelectedTaskId((prev) => (prev === data.task_id ? "" : prev));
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

  const activeChannel = channels.find((c) => c.id === activeChannelId) || null;
  const pendingTasksCount = tasks.filter(
    (t) => t.status === "todo" || t.status === "in_review" || t.status === "running"
  ).length;
  const pendingCheckpointsCount = missions.reduce(
    (sum, m) => sum + (m.pending_checkpoints || 0),
    0
  );

  const refreshAll = async () => {
    await loadGlobals();
    if (activeChannelId) await loadChannelData(activeChannelId);
  };

  const handleSend = async (opts: {
    content: string;
    override_agent_id?: string | null;
    override_engine?: import("./types").EngineType | null;
    override_model?: string | null;
    override_effort?: EffortType | null;
    max_rounds?: number | null;
    image_paths?: string[];
    interrupt?: boolean;
  }) => {
    if (!activeChannelId) return;
    await api.sendMessage(activeChannelId, opts);
  };

  const handleArchiveChannel = async (id: string, archived: boolean) => {
    await api.updateChannel(id, { archived });
    await loadGlobals();
  };

  const handleDeleteChannel = async (id: string) => {
    const ch = channels.find((c) => c.id === id);
    const ok = window.confirm(
      tr(
        `确定删除群聊「${ch?.name || id}」吗？\n\n将清空该群消息与任务记录；本地工作区代码文件会保留，不会被删除。`,
        `Delete channel "${ch?.name || id}"?\n\nChannel messages and task records will be cleared; local workspace code files will NOT be deleted.`
      )
    );
    if (!ok) return;
    await api.deleteChannel(id);
    const [nextList, nextMsns, nextMgrs] = await Promise.all([
      api.listChannels(),
      api.listMissions().catch(() => [] as MissionSummary[]),
      api.listManagerBots().catch(() => [] as ManagerBot[]),
    ]);
    setChannels(nextList);
    setMissions(nextMsns);
    setManagerBots(nextMgrs);
    if (activeChannelId === id) {
      setActiveChannelId(nextList[0]?.id || "");
    }
  };

  const handleDeleteAgent = async (agentId: string): Promise<boolean> => {
    const ag = agents.find((a) => a.id === agentId);
    const ok = window.confirm(
      tr(
        `确定删除员工角色「${ag?.name || agentId}」吗？\n\n将移除其私聊频道、专属记忆、长会话并退出各项目群；本地项目代码不会被删除。`,
        `Delete AI agent "${ag?.name || agentId}"?\n\nIts DM channel, dedicated memories, and sessions will be removed; local project code will NOT be deleted.`
      )
    );
    if (!ok) return false;
    await api.deleteAgent(agentId);
    const [nextChs, nextAgs, nextMems, nextMsns, nextMgrs] = await Promise.all([
      api.listChannels(),
      api.listAgents(),
      api.listMemories(),
      api.listMissions().catch(() => [] as MissionSummary[]),
      api.listManagerBots().catch(() => [] as ManagerBot[]),
    ]);
    setChannels(nextChs);
    setAgents(nextAgs);
    setMemories(nextMems);
    setMissions(nextMsns);
    setManagerBots(nextMgrs);
    if (activeChannelId === `dm-${agentId}`) {
      setActiveChannelId(nextChs[0]?.id || "");
    }
    return true;
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-white text-[#1F2329]">
      <AppRail
        activeView={activeView}
        setActiveView={setActiveView}
        pendingTasksCount={pendingTasksCount}
        pendingCheckpointsCount={pendingCheckpointsCount}
      />

      {(activeView === "messages" || activeView === "tasks" || activeView === "artifacts") && (
        <ChannelList
          channels={channels}
          agents={agents}
          activeChannelId={activeChannelId}
          runningChannels={runningChannels}
          unreadCounts={unreadCounts}
          onSelectChannel={(cid, msgId) => {
            if (msgId && cid !== activeChannelId) {
              pendingJumpRef.current = { cid, msgId };
            }
            setActiveChannelId(cid);
            setActiveView("messages");
            if (msgId) setJumpToMsgId(msgId);
          }}
          onArchiveChannel={handleArchiveChannel}
          onDeleteChannel={handleDeleteChannel}
          onOpenNewGroup={() => setShowNewGroup(true)}
          onOpenNewAgent={() => openNewAgentModal()}
          onDeleteAgent={handleDeleteAgent}
        />
      )}

      {activeView === "messages" && (
        <ChatWorkspace
          channel={activeChannel}
          messages={messages}
          hasMoreMessages={hasMoreMessages}
          onLoadOlderMessages={loadOlderMessages}
          onLoadAroundMessage={loadAroundMessage}
          agents={agents}
          managerBots={managerBots}
          tasks={tasks}
          sessions={sessions}
          agyModels={health?.agy_models || []}
          codexModels={health?.codex_models || []}
          claudeModels={health?.claude_models || []}
          installedEngines={{
            agy: Boolean(health?.agy_bin || health?.agy_sdk),
            codex: Boolean(health?.codex_bin),
            claude: Boolean(health?.claude_bin),
          }}
          codexModelEfforts={health?.codex_model_efforts || {}}
          isRunning={isRunning}
          queuedCount={queuedCount}
          typingInfo={typingInfo}
          streamingMsg={streamingMsg}
          jumpToMsgId={jumpToMsgId}
          onClearJump={() => setJumpToMsgId(null)}
          onSend={handleSend}
          onStop={async () => {
            if (activeChannelId) await api.stopChannel(activeChannelId);
          }}
          onUpdateRounds={async (rounds) => {
            if (!activeChannelId) return;
            await api.updateChannel(activeChannelId, { max_rounds: rounds });
            await loadGlobals();
          }}
          onArchiveChannel={handleArchiveChannel}
          onDeleteChannel={handleDeleteChannel}
          onOpenTaskDetail={(tid) => {
            setSelectedTaskId(tid);
            setActiveView("tasks");
          }}
          onOpenArtifacts={() => setActiveView("artifacts")}
          onOpenChiefMode={(cid) => {
            setChiefLaunchChannelId(cid);
            setActiveView("chief");
          }}
          onRefreshAll={refreshAll}
        />
      )}

      {activeView === "tasks" && (
        <TaskBoardView
          channel={activeChannel}
          agents={agents}
          tasks={tasks}
          sessions={sessions}
          agyModels={health?.agy_models || []}
          codexModels={health?.codex_models || []}
          claudeModels={health?.claude_models || []}
          codexModelEfforts={health?.codex_model_efforts || {}}
          liveLogs={liveLogs}
          selectedTaskId={selectedTaskId}
          setSelectedTaskId={setSelectedTaskId}
          onRefreshAll={refreshAll}
          onBackToChat={() => setActiveView("messages")}
        />
      )}

      {activeView === "chief" && (
        <ChiefOfStaffView
          channels={channels}
          activeChannel={activeChannel}
          agents={agents}
          managerBots={managerBots}
          missions={missions}
          agyModels={health?.agy_models || []}
          codexModels={health?.codex_models || []}
          claudeModels={health?.claude_models || []}
          codexModelEfforts={health?.codex_model_efforts || {}}
          missionVersion={missionVersion}
          pendingLaunchChannelId={chiefLaunchChannelId}
          onConsumeLaunchChannel={() => setChiefLaunchChannelId(null)}
          onRefreshAll={refreshAll}
          onOpenChannelChat={(cid) => {
            setActiveChannelId(cid);
            setActiveView("messages");
          }}
          onOpenTaskDetail={(tid, cid) => {
            if (cid && cid !== activeChannelId) {
              setActiveChannelId(cid);
            }
            setSelectedTaskId(tid);
            setActiveView("tasks");
          }}
        />
      )}

      {activeView === "memories" && (
        <MemoryView
          channel={activeChannel}
          agents={agents}
          memories={memories}
          onRefreshAll={refreshAll}
        />
      )}

      {activeView === "artifacts" && (
        <ArtifactsSandboxView
          channel={activeChannel}
          health={health}
          onRefreshAll={refreshAll}
          onBackToChat={() => setActiveView("messages")}
        />
      )}

      {activeView === "settings" && (
        <SettingsUsageView
          agents={agents}
          managerBots={managerBots}
          channels={channels}
          integrations={integrations}
          usage={usage}
          health={health}
          orchestratorConfig={orchConfig}
          onRefreshAll={refreshAll}
          onOpenNewAgent={() => openNewAgentModal()}
          onDeleteAgent={handleDeleteAgent}
        />
      )}

      {showNewGroup && (
        <NewGroupModal
          agents={agents}
          defaultProjectsRoot={health?.default_projects_root}
          defaultDriveRoot={health?.default_drive_root}
          onClose={() => setShowNewGroup(false)}
          onCreate={async (payload) => {
            const ch = await api.createChannel(payload);
            await loadGlobals();
            setActiveChannelId(ch.id);
          }}
        />
      )}

      {showNewAgent && (
        <NewAgentModal
          agyModels={health?.agy_models || []}
          codexModels={health?.codex_models || []}
          claudeModels={health?.claude_models || []}
          codexModelEfforts={health?.codex_model_efforts || {}}
          initialPreset={newAgentPreset}
          onClose={() => {
            setShowNewAgent(false);
            setNewAgentPreset(null);
          }}
          onCreate={async (payload) => {
            await api.createAgent(payload);
            await loadGlobals();
          }}
        />
      )}
    </div>
  );
}
