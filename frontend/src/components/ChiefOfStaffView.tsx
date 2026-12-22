import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  ArrowRight,
  BookmarkCheck,
  CheckCircle2,
  Compass,
  Copy,
  FileText,
  Gauge,
  GitBranch,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import type {
  Agent,
  AutonomyLevelType,
  Channel,
  EffortPolicyType,
  EffortType,
  MissionCheckpoint,
  MissionDetail,
  MissionStatusType,
  MissionSummary,
} from "../types";
import { AgentAvatar } from "./AgentAvatar";
import { TaskDagFlow } from "./TaskDagFlow";

interface ChiefOfStaffViewProps {
  channels: Channel[];
  activeChannel: Channel | null;
  agents: Agent[];
  missions: MissionSummary[];
  missionVersion?: number;
  onRefreshAll: () => Promise<void>;
  onOpenChannelChat: (channelId: string) => void;
  onOpenTaskDetail: (taskId: string, channelId: string) => void;
}

const STATUS_META: Record<
  MissionStatusType,
  { zh: string; en: string; cls: string }
> = {
  planning: { zh: "拆解规划中", en: "Planning", cls: "bg-[#EBF2FF] text-[#3370FF]" },
  running: { zh: "总控运行中", en: "Running", cls: "bg-[#EBF2FF] text-[#1D4ED8]" },
  waiting_boss: { zh: "等待老板拍板", en: "Needs Boss", cls: "bg-[#FFF7E6] text-[#D97706]" },
  paused: { zh: "已暂停", en: "Paused", cls: "bg-[#F2F3F5] text-[#646A73]" },
  completed: { zh: "已验收完成", en: "Completed", cls: "bg-[#E8F8F0] text-[#059669]" },
  failed: { zh: "执行异常", en: "Failed", cls: "bg-[#FEECEB] text-[#F54A45]" },
  stopped: { zh: "已中止", en: "Stopped", cls: "bg-[#F2F3F5] text-[#646A73]" },
};

const CP_KIND_LABEL: Record<string, { zh: string; en: string; cls: string }> = {
  plan_approval: { zh: "规划审批", en: "Plan Approval", cls: "bg-[#EBF2FF] text-[#3370FF]" },
  task_checkpoint: { zh: "里程碑验收", en: "Milestone Review", cls: "bg-[#FFF7E6] text-[#B45309]" },
  decision: { zh: "方向定夺", en: "Decision", cls: "bg-[#F3E8FF] text-[#7E22CE]" },
  circuit_breaker: { zh: "熔断保护", en: "Circuit Breaker", cls: "bg-[#FEECEB] text-[#D92D20]" },
  final_delivery: { zh: "终审交付", en: "Final Delivery", cls: "bg-[#E8F8F0] text-[#047857]" },
};

const EFFORT_OPTIONS: EffortType[] = ["low", "medium", "high", "xhigh", "max"];

export function ChiefOfStaffView({
  channels,
  activeChannel,
  agents,
  missions,
  missionVersion = 0,
  onRefreshAll,
  onOpenChannelChat,
  onOpenTaskDetail,
}: ChiefOfStaffViewProps) {
  const { isEn, tr } = useI18n();
  const [selectedId, setSelectedId] = useState<string>("");
  const [detail, setDetail] = useState<MissionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Mid-flight pivot composer
  const [pivotText, setPivotText] = useState("");
  const [pivoting, setPivoting] = useState(false);

  // Per-checkpoint resolution state
  const [cpSelectedOpt, setCpSelectedOpt] = useState<Record<string, string>>({});
  const [cpNote, setCpNote] = useState<Record<string, string>>({});
  const [cpRemember, setCpRemember] = useState<Record<string, boolean>>({});
  const [resolvingCpId, setResolvingCpId] = useState<string | null>(null);
  const [copiedDigest, setCopiedDigest] = useState(false);

  // New Mission Modal form state
  const groupChannels = useMemo(
    () => channels.filter((c) => c.type === "group" && !c.archived),
    [channels]
  );
  const defaultChiefId = useMemo(
    () =>
      agents.find((a) => /pm|统筹|策划|architect|架构/i.test(`${a.id} ${a.name} ${a.role_title}`))
        ?.id ||
      agents[0]?.id ||
      "pm",
    [agents]
  );

  const [mTitle, setMTitle] = useState("");
  const [mGoal, setMGoal] = useState("");
  const [mChiefId, setMChiefId] = useState(defaultChiefId);
  const [mCreateNewChannel, setMCreateNewChannel] = useState(false);
  const [mChannelId, setMChannelId] = useState(
    activeChannel?.type === "group" ? activeChannel.id : groupChannels[0]?.id || ""
  );
  const [mNewChannelName, setMNewChannelName] = useState("");
  const [mMemberIds, setMMemberIds] = useState<string[]>(() => agents.map((a) => a.id));
  const [mAutonomy, setMAutonomy] = useState<AutonomyLevelType>("balanced");
  const [mEffortPolicy, setMEffortPolicy] = useState<EffortPolicyType>("auto");
  const [mEffortCeiling, setMEffortCeiling] = useState<EffortType>("high");
  const [mManualEffort, setMManualEffort] = useState<EffortType>("medium");
  const [mMaxRejectInput, setMMaxRejectInput] = useState("2");
  const [mAutoHandoff, setMAutoHandoff] = useState(true);
  const [mTokenBudgetInput, setMTokenBudgetInput] = useState("150000");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const detailReqSeqRef = useRef(0);

  const openCreateModal = useCallback(() => {
    const preferredCh =
      activeChannel &&
      activeChannel.type === "group" &&
      !activeChannel.archived &&
      Boolean(activeChannel.workspace_path?.trim())
        ? activeChannel
        : groupChannels.find((c) => Boolean(c.workspace_path?.trim())) ||
          (activeChannel && activeChannel.type === "group" && !activeChannel.archived
            ? activeChannel
            : groupChannels[0]) ||
          null;
    if (preferredCh) {
      setMChannelId(preferredCh.id);
      setMCreateNewChannel(false);
    } else {
      setMChannelId("");
      setMCreateNewChannel(true);
    }
    if (!mChiefId && defaultChiefId) setMChiefId(defaultChiefId);
    if (mMemberIds.length === 0 && agents.length > 0) setMMemberIds(agents.map((a) => a.id));
    setCreateError(null);
    setShowCreate(true);
  }, [activeChannel, agents, defaultChiefId, groupChannels, mChiefId, mMemberIds.length]);

  useEffect(() => {
    if (!showCreate) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowCreate(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showCreate]);

  // Keep default modal fields fresh when agents/channels load or get deleted
  useEffect(() => {
    if ((!mChiefId || !agents.some((a) => a.id === mChiefId)) && defaultChiefId) {
      setMChiefId(defaultChiefId);
    }
    if (mMemberIds.length === 0 && agents.length > 0) setMMemberIds(agents.map((a) => a.id));
    if (mChannelId && !groupChannels.some((c) => c.id === mChannelId)) {
      setMChannelId(groupChannels[0]?.id || "");
    } else if (!mChannelId && groupChannels[0]) {
      setMChannelId(groupChannels[0].id);
    }
  }, [agents, defaultChiefId, groupChannels, mChiefId, mChannelId, mMemberIds.length]);

  useEffect(() => {
    if (!selectedId && missions.length > 0) {
      setSelectedId(missions[0].id);
    } else if (selectedId && missions.length > 0 && !missions.some((m) => m.id === selectedId)) {
      setSelectedId(missions[0].id);
    } else if (missions.length === 0) {
      setSelectedId("");
      setDetail(null);
    }
  }, [missions, selectedId]);

  const loadDetail = useCallback(async (mid: string) => {
    const seq = ++detailReqSeqRef.current;
    if (!mid) {
      setDetail(null);
      setLoadingDetail(false);
      return;
    }
    setLoadingDetail(true);
    try {
      const d = await api.getMission(mid);
      if (detailReqSeqRef.current === seq) {
        setDetail(d);
      }
    } catch {
      // ignore if deleted or superseded
    } finally {
      if (detailReqSeqRef.current === seq) {
        setLoadingDetail(false);
      }
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      loadDetail(selectedId);
    }
  }, [selectedId, missionVersion, loadDetail]);

  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const channelMap = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);

  const handleCreateMission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mTitle.trim() || !mGoal.trim() || creating) return;
    const parsedMaxReject = Number.parseInt(mMaxRejectInput, 10);
    const safeMaxReject = Number.isNaN(parsedMaxReject)
      ? 2
      : Math.max(0, Math.min(6, parsedMaxReject));
    const parsedBudget = Number.parseInt(mTokenBudgetInput, 10);
    const safeBudget = Number.isNaN(parsedBudget)
      ? 150000
      : Math.max(5000, Math.min(20000000, parsedBudget));
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api.createMission({
        title: mTitle.trim(),
        goal: mGoal.trim(),
        chief_agent_id: mChiefId || defaultChiefId,
        channel_id: mCreateNewChannel ? null : mChannelId || null,
        create_new_channel: mCreateNewChannel || !mChannelId,
        new_channel_name: mNewChannelName.trim() || mTitle.trim(),
        member_agent_ids: mMemberIds,
        autonomy_level: mAutonomy,
        effort_policy: mEffortPolicy,
        effort_ceiling: mEffortCeiling,
        manual_effort: mManualEffort,
        max_reject_per_task: safeMaxReject,
        auto_handoff: mAutoHandoff,
        token_budget: safeBudget,
        auto_start: true,
      });
      setShowCreate(false);
      setMTitle("");
      setMGoal("");
      setMNewChannelName("");
      setSelectedId(created.id);
      setDetail(created);
      setNotice(
        tr(
          `总控托管目标「${created.title}」已立项启动，总控正在拆解 DAG 任务...`,
          `Chief of Staff mission "${created.title}" launched — decomposing tasks...`
        )
      );
      await onRefreshAll();
    } catch (err) {
      const msg = tr(`立项失败：${String(err)}`, `Failed to launch mission: ${String(err)}`);
      setCreateError(msg);
      setNotice(msg);
    } finally {
      setCreating(false);
    }
  };

  const handleResolveCp = async (cp: MissionCheckpoint) => {
    if (!detail || resolvingCpId) return;
    const defaultOpt =
      cp.options.find((o) => o.recommended)?.id || cp.options[0]?.id || "approve";
    const chosenId = cpSelectedOpt[cp.id] || defaultOpt;
    setResolvingCpId(cp.id);
    try {
      const updated = await api.resolveCheckpoint(detail.id, cp.id, {
        selected_option_id: chosenId,
        boss_note: (cpNote[cp.id] || "").trim(),
        remember_preference: Boolean(cpRemember[cp.id]),
      });
      setDetail(updated);
      setNotice(
        Boolean(cpRemember[cp.id])
          ? tr("已拍板推进，并将该决策偏好沉淀到长期记忆库", "Decision applied and saved to long-term Memory")
          : tr("已拍板，总控继续自动推进后续流程", "Decision applied — Chief of Staff resuming")
      );
      await onRefreshAll();
    } catch (err) {
      setNotice(tr(`拍板失败：${String(err)}`, `Failed to resolve checkpoint: ${String(err)}`));
      await loadDetail(detail.id);
    } finally {
      setResolvingCpId(null);
    }
  };

  const handlePivot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !pivotText.trim() || pivoting) return;
    setPivoting(true);
    try {
      const updated = await api.pivotMission(detail.id, pivotText.trim(), true);
      setDetail(updated);
      setPivotText("");
      setNotice(
        tr(
          "中途需求变更已由总控分诊并更新到任务清单（不影响已完成任务）",
          "Mid-flight change triaged and applied without disrupting completed tasks"
        )
      );
      await onRefreshAll();
    } catch (err) {
      setNotice(tr(`变更分诊失败：${String(err)}`, `Pivot failed: ${String(err)}`));
    } finally {
      setPivoting(false);
    }
  };

  const pendingCheckpoints = useMemo(
    () => (detail?.checkpoints || []).filter((c) => c.status === "pending"),
    [detail?.checkpoints]
  );
  const hasBlockingMissionCp = useMemo(
    () => pendingCheckpoints.some((c) => c.blocking && !c.task_id),
    [pendingCheckpoints]
  );

  const handleGovernanceUpdate = async (
    patch: Parameters<typeof api.updateMission>[1],
    successMsg?: string
  ) => {
    if (!detail || busyAction) return;
    setBusyAction(true);
    try {
      const upd = await api.updateMission(detail.id, patch);
      setDetail(upd);
      if (successMsg) setNotice(successMsg);
    } catch (err) {
      setNotice(tr(`更新治理策略失败：${String(err)}`, `Failed to update governance: ${String(err)}`));
    } finally {
      setBusyAction(false);
    }
  };

  const tokenPct = detail
    ? Math.min(100, Math.round((detail.tokens_used / Math.max(1, detail.token_budget)) * 100))
    : 0;

  return (
    <div data-testid="chief-of-staff-view" className="flex-1 flex h-full min-w-0 bg-white">
      {/* Left Mission List */}
      <aside className="w-[310px] shrink-0 border-r border-[#E5E6EB] bg-[#FAFAFB] flex flex-col">
        <div className="p-4 border-b border-[#E5E6EB] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-[#EBF2FF] text-[#3370FF] flex items-center justify-center shrink-0">
                <Compass className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[14.5px] font-semibold text-[#1F2329] truncate">
                  {tr("总控助理托管", "Chief of Staff")}
                </h2>
                <p className="text-[11px] text-[#8F959E] truncate">
                  {tr("自主派活 · 审改打回 · 关键拍板", "Delegate · Review · Human Checkpoints")}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="new-mission-btn"
              onClick={openCreateModal}
              className="h-7 px-2.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12px] font-medium inline-flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> {tr("新目标", "New")}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {missions.length === 0 ? (
            <div className="p-5 rounded-xl border border-dashed border-[#DEE0E3] bg-white text-center space-y-2.5 my-4">
              <Sparkles className="w-7 h-7 text-[#3370FF] mx-auto" />
              <div className="text-[13px] font-medium text-[#1F2329]">
                {tr("还没有托管目标", "No Autonomous Missions Yet")}
              </div>
              <p className="text-[11.5px] text-[#646A73] leading-relaxed">
                {tr(
                  "交一个大目标给总经理助理：自动拉群拆 DAG、智能调模型强度、审 Diff 打回或换将，只在关键节点请你拍板。",
                  "Hand off a high-level goal to your Chief of Staff: auto-plan a task DAG, tune effort within caps, review & reject code, and escalate only key decisions."
                )}
              </p>
              <button
                type="button"
                onClick={openCreateModal}
                className="h-8 px-3.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12px] font-medium inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> {tr("发起首个托管目标", "Launch First Mission")}
              </button>
            </div>
          ) : (
            missions.map((m) => {
              const st = STATUS_META[m.status] || STATUS_META.paused;
              const active = m.id === selectedId;
              const ch = channelMap.get(m.channel_id);
              const pct =
                m.tasks_total > 0 ? Math.round((m.tasks_done / m.tasks_total) * 100) : 0;
              return (
                <div
                  key={m.id}
                  onClick={() => setSelectedId(m.id)}
                  className={`group p-3 rounded-xl border cursor-pointer transition space-y-2 ${
                    active
                      ? "bg-[#EBF2FF] border-[#3370FF]/50"
                      : "bg-white border-[#E5E6EB] hover:border-[#C9CDD4]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[#1F2329] line-clamp-1">
                      {m.title}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium ${st.cls}`}>
                        {isEn ? st.en : st.zh}
                      </span>
                      <button
                        type="button"
                        title={tr("删除托管记录", "Delete mission")}
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (
                            !window.confirm(
                              tr(`确定删除托管目标「${m.title}」吗？`, `Delete mission "${m.title}"?`)
                            )
                          )
                            return;
                          try {
                            await api.deleteMission(m.id);
                            await onRefreshAll();
                          } catch (err) {
                            setNotice(tr(`删除失败：${String(err)}`, `Delete failed: ${String(err)}`));
                          }
                        }}
                        className="hidden group-hover:inline-flex p-0.5 text-[#8F959E] hover:text-[#F54A45]"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#646A73]">
                    <span className="truncate">#{ch?.name || m.channel_id}</span>
                    <span className="font-mono shrink-0">
                      {m.tasks_done}/{m.tasks_total} ({pct}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#E5E6EB] overflow-hidden">
                    <div
                      className="h-full bg-[#3370FF] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-[#8F959E] font-mono">
                      {(m.tokens_used / 1000).toFixed(1)}k / {(m.token_budget / 1000).toFixed(0)}k tok
                    </span>
                    {m.pending_checkpoints > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] font-semibold">
                        ⏳ {tr(`${m.pending_checkpoints} 待拍板`, `${m.pending_checkpoints} pending`)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Mission Detail Workspace */}
      <main className="flex-1 overflow-y-auto p-6 space-y-5 bg-[#FCFDFE]">
        {notice && (
          <div className="px-3.5 py-2 rounded-xl bg-[#EBF2FF] border border-[#3370FF]/20 text-[#3370FF] text-[12.5px] flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {!detail ? (
          <div className="h-full flex flex-col items-center justify-center text-[#8F959E] text-sm gap-2">
            {loadingDetail ? (
              <Loader2 className="w-6 h-6 animate-spin text-[#3370FF]" />
            ) : (
              <>
                <Compass className="w-8 h-8 text-[#C9CDD4]" />
                <div>
                  {tr(
                    "选择左侧托管目标查看实时 DAG、拍板卡片与 1 分钟高管简报",
                    "Select a mission on the left to monitor DAG progress, checkpoints & Executive Digest"
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Top Mission Control Card */}
            <section className="p-4 rounded-2xl bg-white border border-[#E5E6EB] space-y-3.5 shadow-[0_1px_2px_rgba(31,35,41,0.03)]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-[18px] font-semibold text-[#1F2329]">{detail.title}</h1>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11.5px] font-medium ${
                        (STATUS_META[detail.status] || STATUS_META.paused).cls
                      }`}
                    >
                      {isEn
                        ? (STATUS_META[detail.status] || STATUS_META.paused).en
                        : (STATUS_META[detail.status] || STATUS_META.paused).zh}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-[#F5F6F7] text-[#646A73] text-[11px] font-mono">
                      {detail.id}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-[#646A73] whitespace-pre-wrap line-clamp-3">
                    {detail.goal}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#646A73] pt-0.5">
                    <span className="inline-flex items-center gap-1.5">
                      <AgentAvatar agent={agentMap.get(detail.chief_agent_id)} size="xs" />
                      {tr("总控助理：", "Chief: ")}
                      <strong className="text-[#1F2329]">
                        {agentMap.get(detail.chief_agent_id)?.name || detail.chief_agent_id}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenChannelChat(detail.channel_id)}
                      className="inline-flex items-center gap-1 text-[#3370FF] hover:underline"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      #{channelMap.get(detail.channel_id)?.name || detail.channel_id}
                    </button>
                    <span className="font-mono">
                      {tr(`调度轮次 ${detail.cycles_done}/${detail.max_cycles}`, `Cycles ${detail.cycles_done}/${detail.max_cycles}`)}
                    </span>
                  </div>
                </div>

                {/* Live Control Buttons */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {hasBlockingMissionCp && detail.status === "waiting_boss" && (
                    <span className="h-8 px-2.5 rounded-lg bg-[#FFF7E6] border border-[#F59E0B]/40 text-[#B45309] text-[11.5px] font-medium inline-flex items-center gap-1">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      {tr("请先在下方确认拍板", "Resolve checkpoint below")}
                    </span>
                  )}
                  {(detail.status === "paused" ||
                    (detail.status === "waiting_boss" && !hasBlockingMissionCp) ||
                    detail.status === "failed" ||
                    detail.status === "stopped") && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={async () => {
                        setBusyAction(true);
                        try {
                          const upd = await api.resumeMission(detail.id);
                          setDetail(upd);
                          await onRefreshAll();
                        } catch (err) {
                          setNotice(tr(`恢复执行失败：${String(err)}`, `Resume failed: ${String(err)}`));
                        } finally {
                          setBusyAction(false);
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[12px] font-medium inline-flex items-center gap-1"
                    >
                      <Play className="w-3.5 h-3.5" /> {tr("继续推进", "Resume")}
                    </button>
                  )}
                  {(detail.status === "running" || detail.status === "planning") && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={async () => {
                        setBusyAction(true);
                        try {
                          const upd = await api.pauseMission(detail.id);
                          setDetail(upd);
                          await onRefreshAll();
                        } catch (err) {
                          setNotice(tr(`暂停失败：${String(err)}`, `Pause failed: ${String(err)}`));
                        } finally {
                          setBusyAction(false);
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-[#FFF7E6] hover:bg-[#FEF3C7] disabled:opacity-40 text-[#B45309] text-[12px] font-medium inline-flex items-center gap-1"
                    >
                      <Pause className="w-3.5 h-3.5" /> {tr("暂停", "Pause")}
                    </button>
                  )}
                  {detail.status !== "completed" && detail.status !== "stopped" && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={async () => {
                        setBusyAction(true);
                        try {
                          const upd = await api.stopMission(detail.id);
                          setDetail(upd);
                          await onRefreshAll();
                        } catch (err) {
                          setNotice(tr(`中止失败：${String(err)}`, `Stop failed: ${String(err)}`));
                        } finally {
                          setBusyAction(false);
                        }
                      }}
                      className="h-8 px-2.5 rounded-lg bg-[#FEECEB] hover:bg-[#FDD8D6] disabled:opacity-40 text-[#F54A45] text-[12px] font-medium inline-flex items-center gap-1"
                    >
                      <Square className="w-3 h-3 fill-current" /> {tr("中止", "Stop")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={async () => {
                      setBusyAction(true);
                      try {
                        const upd = await api.refreshMissionDigest(detail.id);
                        setDetail(upd);
                        setNotice(tr("1 分钟高管简报已刷新", "Executive Digest refreshed"));
                      } catch (err) {
                        setNotice(tr(`刷新简报失败：${String(err)}`, `Digest refresh failed: ${String(err)}`));
                      } finally {
                        setBusyAction(false);
                      }
                    }}
                    className="h-8 px-2.5 rounded-lg bg-[#F5F6F7] hover:bg-[#EBEDF0] disabled:opacity-40 text-[#1F2329] text-[12px] inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> {tr("刷新简报", "Digest")}
                  </button>
                </div>
              </div>

              {detail.last_error && (
                <div className="px-3 py-2 rounded-lg bg-[#FEECEB] text-[#D92D20] text-[12px] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{detail.last_error}</span>
                </div>
              )}

              {/* Live Governance & Token Guardrail Bar */}
              <div className="pt-2.5 border-t border-[#F0F1F5] flex flex-wrap items-center justify-between gap-3 text-[12px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[#646A73] font-medium">
                    <Gauge className="w-3.5 h-3.5 text-[#3370FF]" />
                    {tr("治理策略：", "Governance:")}
                  </span>
                  <select
                    disabled={busyAction}
                    value={detail.autonomy_level}
                    onChange={(e) =>
                      handleGovernanceUpdate(
                        { autonomy_level: e.target.value as AutonomyLevelType },
                        tr("已更新自主度等级", "Autonomy tier updated")
                      )
                    }
                    className="h-7 px-2 rounded-md bg-[#F5F6F7] border border-[#DEE0E3] disabled:opacity-50 text-[11.5px]"
                  >
                    <option value="strict">{tr("步步汇报 (Strict)", "Strict (Approve Every Step)")}</option>
                    <option value="balanced">{tr("里程碑拍板 (Balanced)", "Balanced (Milestones)")}</option>
                    <option value="autonomous">{tr("全自动冲刺 (Autonomous)", "Autonomous Sprint")}</option>
                  </select>
                  <select
                    disabled={busyAction}
                    value={detail.effort_policy}
                    onChange={(e) =>
                      handleGovernanceUpdate({
                        effort_policy: e.target.value as EffortPolicyType,
                      })
                    }
                    className="h-7 px-2 rounded-md bg-[#F5F6F7] border border-[#DEE0E3] disabled:opacity-50 text-[11.5px]"
                  >
                    <option value="auto">{tr("智能调强度", "Smart Effort")}</option>
                    <option value="manual">{tr("手动锁强度", "Manual Fixed")}</option>
                  </select>
                  {detail.effort_policy === "auto" ? (
                    <select
                      disabled={busyAction}
                      value={detail.effort_ceiling}
                      onChange={(e) =>
                        handleGovernanceUpdate({
                          effort_ceiling: e.target.value as EffortType,
                        })
                      }
                      title={tr("自动调强度上限（防烧额度）", "Smart effort ceiling")}
                      className="h-7 px-2 rounded-md bg-[#EBF2FF] border border-[#3370FF]/30 disabled:opacity-50 text-[#3370FF] text-[11.5px] font-medium"
                    >
                      {EFFORT_OPTIONS.map((lv) => (
                        <option key={lv} value={lv}>
                          {tr(`上限: ${lv}`, `Cap: ${lv}`)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      disabled={busyAction}
                      value={detail.manual_effort}
                      onChange={(e) =>
                        handleGovernanceUpdate({
                          manual_effort: e.target.value as EffortType,
                        })
                      }
                      className="h-7 px-2 rounded-md bg-[#EBF2FF] border border-[#3370FF]/30 disabled:opacity-50 text-[#3370FF] text-[11.5px] font-medium"
                    >
                      {EFFORT_OPTIONS.map((lv) => (
                        <option key={lv} value={lv}>
                          {tr(`锁定: ${lv}`, `Fixed: ${lv}`)}
                        </option>
                      ))}
                    </select>
                  )}
                  <span className="px-2 py-0.5 rounded bg-[#F5F6F7] text-[#646A73] text-[11px]">
                    {tr(
                      `打回熔断 ${detail.max_reject_per_task} 次${detail.auto_handoff ? " · 超限自动换将" : ""}`,
                      `Max reject ${detail.max_reject_per_task}x${detail.auto_handoff ? " · Auto-handoff" : ""}`
                    )}
                  </span>
                </div>

                {/* Token Budget Meter */}
                <div className="flex items-center gap-2 text-[11.5px]">
                  <span className="text-[#646A73]">{tr("预算熔断", "Budget")}</span>
                  <div className="w-28 h-2 rounded-full bg-[#E5E6EB] overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        tokenPct >= 90
                          ? "bg-[#F54A45]"
                          : tokenPct >= 70
                          ? "bg-[#D97706]"
                          : "bg-[#059669]"
                      }`}
                      style={{ width: `${tokenPct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[#1F2329]">
                    {detail.tokens_used.toLocaleString()} / {detail.token_budget.toLocaleString()}
                  </span>
                </div>
              </div>

              {/* Mid-Flight Pivot / Follow-Up Change Triage Input */}
              <form
                onSubmit={handlePivot}
                className="pt-2 border-t border-[#F0F1F5] flex items-center gap-2"
              >
                <input
                  value={pivotText}
                  onChange={(e) => setPivotText(e.target.value)}
                  placeholder={
                    detail.status === "completed"
                      ? tr(
                          "追加后续需求：例如「在现有成果基础上再补一个 Excel 导出和深色主题」...",
                          "Add follow-up scope: e.g. 'Also export Excel reports and add a dark-mode toggle'..."
                        )
                      : tr(
                          "中途改需求 / 加要求：例如「把导出的报表改成支持 Excel，并补一个深色主题切换」...",
                          "Mid-flight change / pivot: e.g. 'Also export Excel reports and add a dark-mode toggle'..."
                        )
                  }
                  className="flex-1 h-8 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white text-[12px] outline-none"
                />
                <button
                  type="submit"
                  disabled={!pivotText.trim() || pivoting}
                  className="h-8 px-3 rounded-lg bg-[#1F2329] hover:bg-[#374151] disabled:opacity-40 text-white text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-3 h-3" />
                  {pivoting
                    ? tr("总控评估中...", "Triaging...")
                    : detail.status === "completed"
                    ? tr("追加后续需求", "Add Follow-up")
                    : tr("中途改需求", "Apply Pivot")}
                </button>
              </form>
            </section>

            {/* Pending Boss Checkpoints (Option-based Action Cards with Preference Memory) */}
            {pendingCheckpoints.length > 0 && (
              <section data-testid="checkpoint-cards" className="space-y-3">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#B45309]">
                  <ShieldAlert className="w-4 h-4" />
                  <span>
                    {tr(
                      `待老板拍板事项 (${pendingCheckpoints.length})`,
                      `Human Checkpoints Awaiting Your Decision (${pendingCheckpoints.length})`
                    )}
                  </span>
                </div>
                {pendingCheckpoints.map((cp) => {
                  const kindMeta = CP_KIND_LABEL[cp.kind] || CP_KIND_LABEL.decision;
                  const defaultOptId =
                    cp.options.find((o) => o.recommended)?.id || cp.options[0]?.id || "approve";
                  const selectedOpt = cpSelectedOpt[cp.id] || defaultOptId;
                  return (
                    <div
                      key={cp.id}
                      data-testid={`checkpoint-card-${cp.kind}`}
                      className="p-4 rounded-2xl bg-[#FFFBEB] border border-[#F59E0B]/45 space-y-3 shadow-sm"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${kindMeta.cls}`}>
                              {isEn ? kindMeta.en : kindMeta.zh}
                            </span>
                            {!cp.blocking && (
                              <span className="px-2 py-0.5 rounded-full bg-white border border-[#FCD34D] text-[#B45309] text-[10.5px]">
                                {tr("非阻塞 · 其余并行任务照常推进", "Non-blocking · Parallel work continues")}
                              </span>
                            )}
                            <h3 className="text-[14px] font-semibold text-[#1F2329]">{cp.title}</h3>
                          </div>
                          {cp.summary && (
                            <p className="text-[12px] text-[#4E5969] whitespace-pre-wrap">
                              {cp.summary}
                            </p>
                          )}
                        </div>
                        {cp.task_id && (
                          <button
                            type="button"
                            onClick={() => onOpenTaskDetail(cp.task_id, cp.channel_id)}
                            className="h-7 px-2.5 rounded-lg bg-white border border-[#F59E0B]/50 hover:border-[#3370FF] text-[#1F2329] hover:text-[#3370FF] text-[11.5px] font-medium inline-flex items-center gap-1 shrink-0"
                          >
                            <GitBranch className="w-3.5 h-3.5" />
                            {tr("查看代码 Diff", "Inspect Diff")}
                          </button>
                        )}
                      </div>

                      {/* Option Cards */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        {cp.options.map((opt) => {
                          const picked = selectedOpt === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setCpSelectedOpt((prev) => ({ ...prev, [cp.id]: opt.id }))
                              }
                              className={`p-2.5 rounded-xl border text-left transition space-y-1 ${
                                picked
                                  ? "bg-white border-[#3370FF] ring-2 ring-[#3370FF]/20"
                                  : "bg-white/75 border-[#FCD34D]/60 hover:bg-white"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[12.5px] font-semibold text-[#1F2329]">
                                  {opt.label}
                                </span>
                                {opt.recommended && (
                                  <span className="px-1.5 py-0.2 rounded bg-[#EBF2FF] text-[#3370FF] text-[10px] font-medium shrink-0">
                                    {tr("推荐", "Rec")}
                                  </span>
                                )}
                              </div>
                              {opt.description && (
                                <p className="text-[11px] text-[#646A73] leading-snug">
                                  {opt.description}
                                </p>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {/* Note + Remember Preference + Submit */}
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <input
                          value={cpNote[cp.id] || ""}
                          onChange={(e) =>
                            setCpNote((prev) => ({ ...prev, [cp.id]: e.target.value }))
                          }
                          placeholder={tr(
                            "补充批示或修改说明（可选）...",
                            "Optional boss note or revision guidance..."
                          )}
                          className="flex-1 min-w-[200px] h-8 px-3 rounded-lg bg-white border border-[#FCD34D] text-[12px] outline-none focus:border-[#D97706]"
                        />
                        <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#4E5969] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(cpRemember[cp.id])}
                            onChange={(e) =>
                              setCpRemember((prev) => ({ ...prev, [cp.id]: e.target.checked }))
                            }
                            className="rounded accent-[#3370FF]"
                          />
                          <BookmarkCheck className="w-3.5 h-3.5 text-[#3370FF]" />
                          {tr("记住偏好写入记忆库", "Remember preference")}
                        </label>
                        <button
                          type="button"
                          disabled={resolvingCpId === cp.id}
                          onClick={() => handleResolveCp(cp)}
                          className="h-8 px-3.5 rounded-lg bg-[#D97706] hover:bg-[#B45309] disabled:opacity-40 text-white text-[12px] font-medium inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {resolvingCpId === cp.id
                            ? tr("提交中...", "Applying...")
                            : tr("确认拍板", "Confirm Decision")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>
            )}

            {/* Embedded Visual Task DAG Flowchart (Reusing Phase 1 TaskDagFlow) */}
            {detail.tasks.length > 0 && (
              <TaskDagFlow
                tasks={detail.tasks}
                agents={agents}
                selectedTaskId=""
                onSelectTask={(tid) => onOpenTaskDetail(tid, detail.channel_id)}
              />
            )}

            {/* Lower Split: Transparent Chief Activity Timeline + 1-Minute Executive Digest */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              {/* Chief Activity Log */}
              <section className="xl:col-span-6 p-4 rounded-2xl bg-white border border-[#E5E6EB] flex flex-col max-h-[480px]">
                <div className="flex items-center justify-between pb-2.5 border-b border-[#F0F1F5]">
                  <span className="text-[13.5px] font-semibold text-[#1F2329]">
                    {tr("总控行为与调度轨迹", "Chief Activity & Delegation Log")}
                  </span>
                  <span className="text-[11px] font-mono text-[#8F959E]">
                    {tr(`${detail.events.length} 条记录`, `${detail.events.length} events`)}
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto pt-3 space-y-2.5 pr-1">
                  {detail.events.length === 0 ? (
                    <div className="text-[12px] text-[#8F959E] text-center py-8">
                      {tr("暂无调度事件", "No events recorded yet")}
                    </div>
                  ) : (
                    detail.events.map((ev) => {
                      const dotCls =
                        ev.event_type.includes("rejected") || ev.event_type.includes("failed")
                          ? "bg-[#F54A45]"
                          : ev.event_type.includes("checkpoint") || ev.event_type.includes("handoff")
                          ? "bg-[#D97706]"
                          : ev.event_type.includes("pass") || ev.event_type.includes("completed")
                          ? "bg-[#059669]"
                          : "bg-[#3370FF]";
                      return (
                        <div
                          key={ev.id}
                          className="pl-3 border-l-2 border-[#E5E6EB] relative space-y-0.5 text-[12px]"
                        >
                          <span
                            className={`w-2 h-2 rounded-full absolute -left-[5px] top-1.5 ${dotCls}`}
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#1F2329]">{ev.title}</span>
                            <span className="text-[10.5px] text-[#8F959E] font-mono shrink-0">
                              {ev.created_at ? ev.created_at.slice(11, 19) : ""}
                            </span>
                          </div>
                          {ev.detail && (
                            <p className="text-[11.5px] text-[#646A73] whitespace-pre-wrap break-words">
                              {ev.detail}
                            </p>
                          )}
                          {ev.task_id && (
                            <button
                              type="button"
                              onClick={() => onOpenTaskDetail(ev.task_id, ev.channel_id)}
                              className="text-[11px] text-[#3370FF] hover:underline inline-flex items-center gap-0.5"
                            >
                              {tr("查看任务 Diff", "Inspect task")} ({ev.task_id})
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              {/* 1-Minute Executive Digest */}
              <section className="xl:col-span-6 p-4 rounded-2xl bg-white border border-[#E5E6EB] flex flex-col max-h-[480px]">
                <div className="flex items-center justify-between pb-2.5 border-b border-[#F0F1F5]">
                  <span className="text-[13.5px] font-semibold text-[#1F2329] flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-[#3370FF]" />
                    {tr("1 分钟高管简报（代码 + 文档双交付）", "1-Minute Executive Digest")}
                  </span>
                  {detail.digest_md && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(detail.digest_md).catch(() => {});
                        setCopiedDigest(true);
                        window.setTimeout(() => setCopiedDigest(false), 1500);
                      }}
                      className="h-7 px-2 rounded-md bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#646A73] text-[11px] inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedDigest ? tr("已复制", "Copied") : tr("复制 Markdown", "Copy MD")}
                    </button>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto pt-3 pr-1">
                  {detail.digest_md ? (
                    <div className="feishu-md text-[12.5px]">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{detail.digest_md}</ReactMarkdown>
                    </div>
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-center text-[12px] text-[#8F959E] gap-2 py-8">
                      <FileText className="w-7 h-7 text-[#C9CDD4]" />
                      <span>
                        {tr(
                          "任务推进完毕后将自动生成结构化高管简报并同步落盘到 `.hub/MISSION-*-DIGEST.md`；你也可随时点击右上角「刷新简报」即时生成。",
                          "An Executive Digest is auto-generated on completion (and saved to `.hub/MISSION-*-DIGEST.md`). Click 'Digest' anytime to preview."
                        )}
                      </span>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </>
        )}
      </main>

      {/* New Chief of Staff Mission Modal */}
      {showCreate && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCreate(false);
          }}
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreateMission}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white border border-[#E5E6EB] rounded-2xl p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[16px] font-semibold text-[#1F2329]">
                  {tr("发起总控托管目标（总经理助理模式）", "Launch Chief of Staff Mission")}
                </h3>
                <p className="text-[12px] text-[#646A73]">
                  {tr(
                    "交一个总目标，总控自动拉群拆任务、按策略派活并审 Diff 打回，只在关键点找你拍板。",
                    "Provide a high-level goal; your Chief decomposes a DAG, delegates with effort caps, reviews/rejects code, and only interrupts for key checkpoints."
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-[#8F959E] hover:text-[#1F2329]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-[12.5px]">
              <input
                required
                value={mTitle}
                onChange={(e) => setMTitle(e.target.value)}
                placeholder={tr("目标标题，如：重构登录鉴权模块并补齐端到端单测", "Mission title, e.g. Refactor auth middleware & add E2E tests")}
                className="w-full px-3 py-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none"
              />
              <textarea
                required
                rows={3}
                value={mGoal}
                onChange={(e) => setMGoal(e.target.value)}
                placeholder={tr(
                  "详细目标、边界约束、期望交付物（代码 + 文档）...",
                  "Detailed goal, constraints, and expected deliverables (code + docs)..."
                )}
                className="w-full px-3 py-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none"
              />

              {/* Channel Binding vs Spin Up New Channel */}
              <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#1F2329] text-[12px]">
                    {tr("1. 总控角色与工作群", "1. Chief Agent & Workspace Channel")}
                  </span>
                  <div className="inline-flex rounded-lg bg-white border border-[#DEE0E3] p-0.5 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => setMCreateNewChannel(false)}
                      className={`px-2 py-0.5 rounded-md ${
                        !mCreateNewChannel ? "bg-[#3370FF] text-white font-medium" : "text-[#646A73]"
                      }`}
                    >
                      {tr("在现有群托管", "Existing Channel")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMCreateNewChannel(true)}
                      className={`px-2 py-0.5 rounded-md ${
                        mCreateNewChannel ? "bg-[#3370FF] text-white font-medium" : "text-[#646A73]"
                      }`}
                    >
                      {tr("一键拉新群", "Spin Up New Channel")}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#646A73]">{tr("总控 Bot（总经理助理）", "Chief Agent")}</span>
                    <select
                      value={mChiefId}
                      onChange={(e) => setMChiefId(e.target.value)}
                      className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3]"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.engine})
                        </option>
                      ))}
                    </select>
                  </label>
                  {!mCreateNewChannel ? (
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#646A73]">{tr("目标项目群", "Target Channel")}</span>
                      {groupChannels.length > 0 ? (
                        <select
                          value={mChannelId}
                          onChange={(e) => setMChannelId(e.target.value)}
                          className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3]"
                        >
                          {groupChannels.map((c) => (
                            <option key={c.id} value={c.id}>
                              #{c.name}
                              {!c.workspace_path?.trim()
                                ? tr("（未绑工作区）", " (no workspace)")
                                : ""}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="h-8 px-2.5 rounded-lg bg-white border border-[#DEE0E3] text-[#8F959E] text-[11.5px] flex items-center">
                          {tr("暂无可用群，提交时将自动拉新群", "No existing channels — will spin up a new one")}
                        </div>
                      )}
                    </label>
                  ) : (
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#646A73]">{tr("新建项目群名称", "New Channel Name")}</span>
                      <input
                        value={mNewChannelName}
                        onChange={(e) => setMNewChannelName(e.target.value)}
                        placeholder={mTitle.trim() || tr("留空默认同目标标题", "Defaults to mission title")}
                        className="w-full h-8 px-2.5 rounded-lg bg-white border border-[#DEE0E3] outline-none focus:border-[#3370FF]"
                      />
                    </label>
                  )}
                </div>
                {mCreateNewChannel && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {agents.map((a) => {
                      const picked = mMemberIds.includes(a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() =>
                            setMMemberIds((prev) =>
                              picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                            )
                          }
                          className={`px-2 py-0.5 rounded-full text-[11px] border ${
                            picked
                              ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF] font-medium"
                              : "bg-white border-[#DEE0E3] text-[#646A73]"
                          }`}
                        >
                          {a.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 3 Autonomy Tiers */}
              <div className="space-y-1.5">
                <div className="font-semibold text-[#1F2329] text-[12px]">
                  {tr("2. 老板介入深度（3 档自主度）", "2. Autonomy Tier")}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: "strict",
                        zh: "步步汇报",
                        en: "Strict",
                        descZh: "先审规划再开跑，每个子任务和合并都请你拍板",
                        descEn: "Approve plan first; sign off every task & merge",
                      },
                      {
                        id: "balanced",
                        zh: "里程碑拍板（推荐）",
                        en: "Balanced (Rec)",
                        descZh: "自动拆活审改打回，仅关键节点与终审合并找你",
                        descEn: "Auto-delegate & review; pause only at key checkpoints",
                      },
                      {
                        id: "autonomous",
                        zh: "全自动冲刺",
                        en: "Autonomous",
                        descZh: "一路跑到出 1 分钟高管简报，超限熔断才提醒",
                        descEn: "Run end-to-end to Executive Digest; alert on breakers",
                      },
                    ] as const
                  ).map((tier) => (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => setMAutonomy(tier.id)}
                      className={`p-2.5 rounded-xl border text-left transition space-y-1 ${
                        mAutonomy === tier.id
                          ? "bg-[#EBF2FF]/70 border-[#3370FF]"
                          : "bg-white border-[#E5E6EB] hover:border-[#C9CDD4]"
                      }`}
                    >
                      <div className="font-semibold text-[#1F2329]">
                        {isEn ? tier.en : tier.zh}
                      </div>
                      <div className="text-[11px] text-[#646A73] leading-snug">
                        {isEn ? tier.descEn : tier.descZh}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Effort Policy + Guardrails */}
              <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] grid grid-cols-2 md:grid-cols-4 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#646A73]">{tr("强度调度模式", "Effort Policy")}</span>
                  <select
                    value={mEffortPolicy}
                    onChange={(e) => setMEffortPolicy(e.target.value as EffortPolicyType)}
                    className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3] text-[12px]"
                  >
                    <option value="auto">{tr("智能动态调强度", "Smart Auto")}</option>
                    <option value="manual">{tr("手动锁定强度", "Manual Fixed")}</option>
                  </select>
                </label>
                {mEffortPolicy === "auto" ? (
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#646A73]">{tr("强度上限（Ceiling）", "Effort Ceiling")}</span>
                    <select
                      value={mEffortCeiling}
                      onChange={(e) => setMEffortCeiling(e.target.value as EffortType)}
                      className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3] text-[12px]"
                    >
                      {EFFORT_OPTIONS.map((lv) => (
                        <option key={lv} value={lv}>
                          {lv}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#646A73]">{tr("固定强度", "Fixed Effort")}</span>
                    <select
                      value={mManualEffort}
                      onChange={(e) => setMManualEffort(e.target.value as EffortType)}
                      className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3] text-[12px]"
                    >
                      {EFFORT_OPTIONS.map((lv) => (
                        <option key={lv} value={lv}>
                          {lv}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="space-y-1">
                  <span className="text-[11px] text-[#646A73]">{tr("单任务打回上限", "Max Rejects/Task")}</span>
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={mMaxRejectInput}
                    onChange={(e) => setMMaxRejectInput(e.target.value)}
                    onBlur={() => {
                      const n = Number.parseInt(mMaxRejectInput, 10);
                      setMMaxRejectInput(String(Number.isNaN(n) ? 2 : Math.max(0, Math.min(6, n))));
                    }}
                    className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3] font-mono text-[12px]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#646A73]">{tr("净 Token 预算熔断", "Net Token Budget")}</span>
                  <input
                    type="number"
                    min={5000}
                    max={20000000}
                    step={1}
                    value={mTokenBudgetInput}
                    onChange={(e) => setMTokenBudgetInput(e.target.value)}
                    onBlur={() => {
                      const n = Number.parseInt(mTokenBudgetInput, 10);
                      setMTokenBudgetInput(
                        String(Number.isNaN(n) ? 150000 : Math.max(5000, Math.min(20000000, n)))
                      );
                    }}
                    className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3] font-mono text-[12px]"
                  />
                </label>
                <label className="col-span-2 md:col-span-4 flex items-center gap-2 text-[12px] text-[#1F2329] pt-0.5">
                  <input
                    type="checkbox"
                    checked={mAutoHandoff}
                    onChange={(e) => setMAutoHandoff(e.target.checked)}
                    className="rounded accent-[#3370FF]"
                  />
                  {tr(
                    "单任务连续打回超上限时，自动换另一位可写代码的 AI 员工接力重试一次再熔断",
                    "Auto-handoff to another coding agent once when a task exceeds max rejections"
                  )}
                </label>
              </div>
            </div>

            {createError && (
              <div className="px-3 py-2 rounded-lg bg-[#FEECEB] border border-[#F54A45]/30 text-[#D92D20] text-[12px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="break-words">{createError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#F0F1F5]">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-3.5 py-1.5 rounded-lg border border-[#DEE0E3] text-[#646A73] text-[12.5px] hover:bg-[#F5F6F7]"
              >
                {tr("取消", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={creating || !mTitle.trim() || !mGoal.trim()}
                className="px-4 py-1.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
              >
                <Compass className="w-3.5 h-3.5" />
                {creating ? tr("启动中...", "Launching...") : tr("交由总控立即启动", "Launch Chief Mission")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
