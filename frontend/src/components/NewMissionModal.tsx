import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Compass,
  FileCode2,
  ListChecks,
  ShieldCheck,
  Sparkles,
  UserPlus,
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
  ManagerBot,
  MissionDetail,
} from "../types";
import {
  compileGuidedGoal,
  EMPTY_BRIEF,
  MISSION_TEMPLATES,
  parseGoalToBrief,
  type GuidedBrief,
  type MissionTemplate,
} from "../utils/missionTemplates";

const EFFORT_OPTIONS: EffortType[] = ["low", "medium", "high", "xhigh", "max"];

interface NewMissionModalProps {
  channels: Channel[];
  activeChannel: Channel | null;
  agents: Agent[];
  managerBots: ManagerBot[];
  initialManagerBotId?: string | null;
  initialTemplateId?: MissionTemplate["id"] | null;
  initialChannelId?: string | null;
  onClose: () => void;
  onCreated: (created: MissionDetail) => Promise<void>;
  onOpenNewManagerBot?: () => void;
}

export function NewMissionModal({
  channels,
  activeChannel,
  agents,
  managerBots,
  initialManagerBotId = null,
  initialTemplateId = null,
  initialChannelId = null,
  onClose,
  onCreated,
  onOpenNewManagerBot,
}: NewMissionModalProps) {
  const { isEn, tr } = useI18n();

  const groupChannels = useMemo(
    () => channels.filter((c) => c.type === "group" && !c.archived),
    [channels]
  );

  const defaultChiefId = useMemo(
    () =>
      agents.find((a) => /chief|总控|总经理助理|pm|统筹|策划|architect|架构/i.test(`${a.id} ${a.name} ${a.role_title}`))
        ?.id ||
      agents[0]?.id ||
      "pm",
    [agents]
  );

  const initialManagerBot = useMemo(() => {
    if (initialManagerBotId) {
      const explicit = managerBots.find((b) => b.id === initialManagerBotId);
      if (explicit) return explicit;
    }
    return managerBots[0] || null;
  }, [initialManagerBotId, managerBots]);

  const initialChannel = useMemo(() => {
    if (initialChannelId) {
      const explicit = groupChannels.find((c) => c.id === initialChannelId);
      if (explicit) return explicit;
    }
    if (initialManagerBot?.default_channel_id) {
      const mgrCh = groupChannels.find((c) => c.id === initialManagerBot.default_channel_id);
      if (mgrCh) return mgrCh;
    }
    if (
      activeChannel &&
      activeChannel.type === "group" &&
      !activeChannel.archived &&
      Boolean(activeChannel.workspace_path?.trim())
    ) {
      return activeChannel;
    }
    return (
      groupChannels.find((c) => Boolean(c.workspace_path?.trim())) ||
      (activeChannel && activeChannel.type === "group" && !activeChannel.archived
        ? activeChannel
        : groupChannels[0]) ||
      null
    );
  }, [activeChannel, groupChannels, initialChannelId, initialManagerBot]);

  const [inputMode, setInputMode] = useState<"guided" | "freeform">("guided");
  const [activeTemplateId, setActiveTemplateId] = useState<MissionTemplate["id"] | null>(null);
  const [mTitle, setMTitle] = useState("");
  const [brief, setBrief] = useState<GuidedBrief>({ ...EMPTY_BRIEF });
  const [freeformGoal, setFreeformGoal] = useState("");
  const [showPreview, setShowPreview] = useState(false);

  const [mManagerBotId, setMManagerBotId] = useState(initialManagerBot?.id || "");
  const [mChiefId, setMChiefId] = useState(defaultChiefId);
  const [mCreateNewChannel, setMCreateNewChannel] = useState(!initialChannel);
  const [mChannelId, setMChannelId] = useState(initialChannel?.id || "");
  const [mNewChannelName, setMNewChannelName] = useState("");
  const [mMemberIds, setMMemberIds] = useState<string[]>(() =>
    initialManagerBot?.subordinate_agent_ids?.length
      ? initialManagerBot.subordinate_agent_ids
      : agents.map((a) => a.id)
  );

  const [mAutonomy, setMAutonomy] = useState<AutonomyLevelType>(
    initialManagerBot?.default_autonomy_level || "balanced"
  );
  const [mEffortPolicy, setMEffortPolicy] = useState<EffortPolicyType>(
    initialManagerBot?.default_effort_policy || "auto"
  );
  const [mEffortCeiling, setMEffortCeiling] = useState<EffortType>(
    initialManagerBot?.default_effort_ceiling || "high"
  );
  const [mManualEffort, setMManualEffort] = useState<EffortType>(
    initialManagerBot?.default_manual_effort || "medium"
  );
  const [mMaxRejectInput, setMMaxRejectInput] = useState(
    String(initialManagerBot?.default_max_reject_per_task ?? 2)
  );
  const [mAutoHandoff, setMAutoHandoff] = useState(
    initialManagerBot ? initialManagerBot.default_auto_handoff : true
  );
  const [mTokenBudgetInput, setMTokenBudgetInput] = useState(
    String(initialManagerBot?.default_token_budget ?? 150000)
  );

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const prevManagerIdsRef = useRef<Set<string>>(new Set(managerBots.map((b) => b.id)));
  const pendingMgrCreateRef = useRef(false);
  const memberTouchedRef = useRef(false);

  const applyManagerBotDefaults = (bot: ManagerBot) => {
    setMManagerBotId(bot.id);
    setMAutonomy(bot.default_autonomy_level);
    setMEffortPolicy(bot.default_effort_policy);
    setMEffortCeiling(bot.default_effort_ceiling);
    setMManualEffort(bot.default_manual_effort);
    setMMaxRejectInput(String(bot.default_max_reject_per_task));
    setMAutoHandoff(bot.default_auto_handoff);
    setMTokenBudgetInput(String(bot.default_token_budget));
    if (bot.subordinate_agent_ids.length > 0) {
      setMMemberIds(bot.subordinate_agent_ids);
      memberTouchedRef.current = true;
    }
    if (bot.default_channel_id && groupChannels.some((c) => c.id === bot.default_channel_id)) {
      setMChannelId(bot.default_channel_id);
      setMCreateNewChannel(false);
    }
  };

  const applyTemplate = (tpl: MissionTemplate, forceApplyPolicy = false) => {
    const srcBrief = isEn ? tpl.briefEn : tpl.briefZh;
    setActiveTemplateId(tpl.id);
    setMTitle(isEn ? tpl.titleEn : tpl.titleZh);
    setBrief({ ...srcBrief });
    setFreeformGoal(compileGuidedGoal(srcBrief, isEn));
    // Preserve dedicated Manager Bot guardrails unless explicitly requested or no Manager Bot is bound
    const hasDedicatedMgr = Boolean(mManagerBotId && managerBots.some((b) => b.id === mManagerBotId));
    if (forceApplyPolicy || !hasDedicatedMgr) {
      setMAutonomy(tpl.recommended.autonomy_level);
      setMEffortPolicy(tpl.recommended.effort_policy);
      setMEffortCeiling(tpl.recommended.effort_ceiling);
      setMManualEffort(tpl.recommended.manual_effort);
      setMMaxRejectInput(String(tpl.recommended.max_reject_per_task));
      setMAutoHandoff(tpl.recommended.auto_handoff);
      setMTokenBudgetInput(String(tpl.recommended.token_budget));
    }
    if (tpl.recommended.prefer_new_channel && !initialChannelId) {
      setMCreateNewChannel(true);
    }
    setCreateError(null);
  };

  useEffect(() => {
    if (!initialTemplateId) return;
    const found = MISSION_TEMPLATES.find((t) => t.id === initialTemplateId);
    // When launched directly from Template Hub without an explicit Manager Bot click, apply template policy
    if (found) applyTemplate(found, !initialManagerBotId);
    // Only apply once when modal mounts with an explicit template
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTemplateId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const prevMgrIds = prevManagerIdsRef.current;
    const newlyAddedMgr = managerBots.filter((b) => !prevMgrIds.has(b.id));
    if (newlyAddedMgr.length > 0 && pendingMgrCreateRef.current) {
      applyManagerBotDefaults(newlyAddedMgr[newlyAddedMgr.length - 1]);
      pendingMgrCreateRef.current = false;
    } else if (mManagerBotId && !managerBots.some((b) => b.id === mManagerBotId)) {
      setMManagerBotId(managerBots[0]?.id || "");
    } else if (!mManagerBotId && managerBots[0]) {
      setMManagerBotId(managerBots[0].id);
    }
    prevManagerIdsRef.current = new Set(managerBots.map((b) => b.id));

    if ((!mChiefId || !agents.some((a) => a.id === mChiefId)) && defaultChiefId) {
      setMChiefId(defaultChiefId);
    }
    if (agents.length > 0 && mMemberIds.length === 0 && !memberTouchedRef.current) {
      setMMemberIds(agents.map((a) => a.id));
    }
    if (mChannelId && !groupChannels.some((c) => c.id === mChannelId)) {
      setMChannelId(groupChannels[0]?.id || "");
    } else if (!mChannelId && groupChannels[0]) {
      setMChannelId(groupChannels[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, defaultChiefId, groupChannels, managerBots, mChiefId, mChannelId, mManagerBotId, mMemberIds.length]);

  const switchInputMode = (next: "guided" | "freeform") => {
    if (next === inputMode) return;
    if (next === "freeform") {
      setFreeformGoal(compileGuidedGoal(brief, isEn));
    } else {
      setBrief(parseGoalToBrief(freeformGoal));
    }
    setInputMode(next);
  };

  const compiledGoal = useMemo(
    () => (inputMode === "guided" ? compileGuidedGoal(brief, isEn) : freeformGoal.trim()),
    [brief, freeformGoal, inputMode, isEn]
  );

  const selectedManagerBot = useMemo(
    () => managerBots.find((b) => b.id === mManagerBotId) || null,
    [managerBots, mManagerBotId]
  );

  const boundSubordinates = useMemo(() => {
    if (!selectedManagerBot || selectedManagerBot.subordinate_agent_ids.length === 0) return [];
    const subSet = new Set(selectedManagerBot.subordinate_agent_ids);
    return agents.filter((a) => subSet.has(a.id));
  }, [agents, selectedManagerBot]);

  const matchesManagerDefaults = useMemo(() => {
    if (!selectedManagerBot) return false;
    return (
      mAutonomy === selectedManagerBot.default_autonomy_level &&
      mEffortPolicy === selectedManagerBot.default_effort_policy &&
      mEffortCeiling === selectedManagerBot.default_effort_ceiling &&
      mManualEffort === selectedManagerBot.default_manual_effort &&
      mMaxRejectInput === String(selectedManagerBot.default_max_reject_per_task) &&
      mAutoHandoff === selectedManagerBot.default_auto_handoff &&
      mTokenBudgetInput === String(selectedManagerBot.default_token_budget)
    );
  }, [
    mAutonomy,
    mAutoHandoff,
    mEffortCeiling,
    mEffortPolicy,
    mManualEffort,
    mMaxRejectInput,
    mTokenBudgetInput,
    selectedManagerBot,
  ]);

  // Live pre-flight readiness checks so first-time users never hit avoidable 400s or blind spots
  const selectedChannel = useMemo(
    () => (!mCreateNewChannel ? groupChannels.find((c) => c.id === mChannelId) || null : null),
    [groupChannels, mChannelId, mCreateNewChannel]
  );

  const effectiveTeamAgents = useMemo(() => {
    if (boundSubordinates.length > 0) return boundSubordinates;
    const ids = mCreateNewChannel
      ? mMemberIds
      : selectedChannel?.member_agent_ids || [];
    if (ids.length === 0) return agents;
    const idSet = new Set(ids);
    return agents.filter((a) => idSet.has(a.id));
  }, [agents, boundSubordinates, mCreateNewChannel, mMemberIds, selectedChannel]);

  const codingAgentsCount = useMemo(
    () => effectiveTeamAgents.filter((a) => a.can_execute_code).length,
    [effectiveTeamAgents]
  );

  const missingWorkspace = Boolean(
    !mCreateNewChannel && selectedChannel && !selectedChannel.workspace_path?.trim()
  );

  const qualityGateCount =
    selectedChannel?.quality_gates?.filter((g) => Boolean(g.command?.trim())).length || 0;

  const canSubmit = Boolean(
    !creating && mTitle.trim() && compiledGoal.trim() && !missingWorkspace
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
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
        goal: compiledGoal,
        manager_bot_id: selectedManagerBot ? selectedManagerBot.id : null,
        chief_agent_id: selectedManagerBot ? selectedManagerBot.id : (mChiefId || defaultChiefId),
        channel_id: mCreateNewChannel ? null : mChannelId || null,
        create_new_channel: mCreateNewChannel || !mChannelId,
        new_channel_name: mNewChannelName.trim() || mTitle.trim(),
        member_agent_ids:
          boundSubordinates.length > 0
            ? boundSubordinates.map((a) => a.id)
            : mMemberIds,
        autonomy_level: mAutonomy,
        effort_policy: mEffortPolicy,
        effort_ceiling: mEffortCeiling,
        manual_effort: mManualEffort,
        max_reject_per_task: safeMaxReject,
        auto_handoff: mAutoHandoff,
        token_budget: safeBudget,
        auto_start: true,
      });
      await onCreated(created);
    } catch (err) {
      setCreateError(
        tr(`立项失败：${String(err)}`, `Failed to launch mission: ${String(err)}`)
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      data-testid="new-mission-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-3xl max-h-[92vh] overflow-y-auto bg-white border border-[#E5E6EB] rounded-2xl p-5 shadow-2xl space-y-4"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-semibold text-[#1F2329] flex items-center gap-1.5">
              <Compass className="w-4.5 h-4.5 text-[#3370FF]" />
              {tr("发起总控托管目标（引导式任务单）", "Launch Chief of Staff Mission")}
            </h3>
            <p className="text-[12px] text-[#646A73] mt-0.5">
              {tr(
                "选一个模板或按 4 栏填空，总控会自动拆解 DAG 并行派活、审查打回，只在关键节点找你拍板。",
                "Pick a scenario template or fill the 4 guided fields — your Chief plans a DAG, delegates, reviews & rejects code, and only interrupts at key checkpoints."
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8F959E] hover:text-[#1F2329] p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Compact 4-step Phase 2 workflow strip so new users know what happens after clicking Launch */}
        <div className="px-3 py-2 rounded-xl bg-[#F5F8FF] border border-[#3370FF]/15 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4E5969]">
          <span className="inline-flex items-center gap-1 font-medium text-[#3370FF]">
            <span className="w-4 h-4 rounded-full bg-[#3370FF] text-white text-[10px] inline-flex items-center justify-center">
              1
            </span>
            {tr("填目标任务单", "Fill Brief")}
          </span>
          <ArrowRight className="w-3 h-3 text-[#94A3B8] hidden sm:block" />
          <span className="inline-flex items-center gap-1">
            <span className="w-4 h-4 rounded-full bg-[#3370FF]/15 text-[#3370FF] text-[10px] inline-flex items-center justify-center font-semibold">
              2
            </span>
            {tr("自动拆 DAG 并行派活", "Auto-Plan DAG")}
          </span>
          <ArrowRight className="w-3 h-3 text-[#94A3B8] hidden sm:block" />
          <span className="inline-flex items-center gap-1">
            <span className="w-4 h-4 rounded-full bg-[#3370FF]/15 text-[#3370FF] text-[10px] inline-flex items-center justify-center font-semibold">
              3
            </span>
            {tr("跑门禁 & 审 Diff 打回/换将", "Review / Auto-Handoff")}
          </span>
          <ArrowRight className="w-3 h-3 text-[#94A3B8] hidden sm:block" />
          <span className="inline-flex items-center gap-1">
            <span className="w-4 h-4 rounded-full bg-[#059669]/15 text-[#059669] text-[10px] inline-flex items-center justify-center font-semibold">
              4
            </span>
            {tr("关键拍板 & 1 分钟高管简报", "Sign-off & Digest")}
          </span>
        </div>

        {/* Scenario Quick-Fill Templates */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold text-[#1F2329] inline-flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-[#3370FF]" />
              {tr("场景模板一键填充（推荐新手直接点选后微调）", "Quick-Fill Scenario Templates")}
            </span>
            {(mTitle || compiledGoal) && (
              <button
                type="button"
                onClick={() => {
                  setActiveTemplateId(null);
                  setMTitle("");
                  setBrief({ ...EMPTY_BRIEF });
                  setFreeformGoal("");
                }}
                className="text-[11px] text-[#8F959E] hover:text-[#1F2329]"
              >
                {tr("清空重写", "Clear")}
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {MISSION_TEMPLATES.map((tpl) => {
              const active = activeTemplateId === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={`mission-tpl-${tpl.id}`}
                  onClick={() => applyTemplate(tpl)}
                  className={`p-2 rounded-xl border text-left transition space-y-0.5 ${
                    active
                      ? "bg-[#EBF2FF] border-[#3370FF] ring-1 ring-[#3370FF]/25"
                      : "bg-[#FAFAFB] border-[#E5E6EB] hover:border-[#3370FF]/50 hover:bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12px] font-semibold text-[#1F2329] truncate">
                      {isEn ? tpl.nameEn : tpl.nameZh}
                    </span>
                    <span className="px-1.5 py-0.2 rounded bg-white border border-[#E5E6EB] text-[9.5px] text-[#3370FF] shrink-0">
                      {isEn ? tpl.badgeEn : tpl.badgeZh}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[#646A73] line-clamp-2 leading-snug">
                    {isEn ? tpl.taglineEn : tpl.taglineZh}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Title + Guided 4-Field Template vs Freeform */}
        <div className="space-y-2.5 text-[12.5px]">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#1F2329] text-[12px]">
                {tr("1. 目标标题与需求任务单", "1. Mission Title & Structured Brief")}
              </span>
              <div className="inline-flex rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => switchInputMode("guided")}
                  className={`px-2 py-0.5 rounded-md inline-flex items-center gap-1 ${
                    inputMode === "guided"
                      ? "bg-white text-[#3370FF] font-medium shadow-xs"
                      : "text-[#646A73]"
                  }`}
                >
                  <ListChecks className="w-3 h-3" />
                  {tr("引导式模板（推荐）", "Guided Form")}
                </button>
                <button
                  type="button"
                  onClick={() => switchInputMode("freeform")}
                  className={`px-2 py-0.5 rounded-md inline-flex items-center gap-1 ${
                    inputMode === "freeform"
                      ? "bg-white text-[#3370FF] font-medium shadow-xs"
                      : "text-[#646A73]"
                  }`}
                >
                  <FileCode2 className="w-3 h-3" />
                  {tr("自由文本", "Freeform MD")}
                </button>
              </div>
            </div>
            <input
              required
              data-testid="mission-title-input"
              value={mTitle}
              onChange={(e) => setMTitle(e.target.value)}
              placeholder={tr(
                "一句话目标标题，如：重构登录鉴权模块并补齐端到端单测",
                "Short mission title, e.g. Refactor auth middleware & add E2E tests"
              )}
              className="w-full px-3 py-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none font-medium"
            />
          </div>

          {inputMode === "guided" ? (
            <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] space-y-2.5">
              <label className="block space-y-1">
                <span className="text-[11.5px] font-medium text-[#1F2329]">
                  {tr("① 核心目标（必填）", "1) Core Objective (required)")}
                </span>
                <textarea
                  required
                  data-testid="mission-objective-input"
                  rows={2}
                  value={brief.objective}
                  onChange={(e) =>
                    setBrief((prev) => ({ ...prev, objective: e.target.value }))
                  }
                  placeholder={tr(
                    "你想最终做成什么？解决什么业务/技术问题？",
                    "What outcome should this mission achieve?"
                  )}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#DEE0E3] focus:border-[#3370FF] outline-none text-[12px]"
                />
              </label>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="text-[11.5px] font-medium text-[#1F2329]">
                    {tr("② 范围边界 / 不要动什么", "2) Scope & Guardrails (Do NOT touch)")}
                  </span>
                  <textarea
                    rows={2}
                    value={brief.boundaries}
                    onChange={(e) =>
                      setBrief((prev) => ({ ...prev, boundaries: e.target.value }))
                    }
                    placeholder={tr(
                      "明确哪些模块别改、不要引入什么重依赖，防 AI 改跑偏...",
                      "Which modules or dependencies must stay untouched?"
                    )}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#DEE0E3] focus:border-[#3370FF] outline-none text-[12px]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11.5px] font-medium text-[#1F2329]">
                    {tr("③ 期望交付物（代码 + 文档）", "3) Deliverables (Code + Docs)")}
                  </span>
                  <textarea
                    rows={2}
                    value={brief.deliverables}
                    onChange={(e) =>
                      setBrief((prev) => ({ ...prev, deliverables: e.target.value }))
                    }
                    placeholder={tr(
                      "例如：后端接口 + 单元测试 + 前端页面 + docs/API.md...",
                      "e.g. Backend API + unit tests + UI view + docs/API.md..."
                    )}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#DEE0E3] focus:border-[#3370FF] outline-none text-[12px]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11.5px] font-medium text-[#1F2329]">
                  {tr(
                    "④ 验收标准 & 必须找我拍板的红线",
                    "4) Acceptance Criteria & Boss Sign-Off Triggers"
                  )}
                </span>
                <textarea
                  rows={2}
                  value={brief.acceptance}
                  onChange={(e) =>
                    setBrief((prev) => ({ ...prev, acceptance: e.target.value }))
                  }
                  placeholder={tr(
                    "如：pytest 全过、npm run build 0 报错；改库表/API 路径必须标「需老板拍板」",
                    "e.g. pytest & build pass; flag schema/API breaking changes for Boss review"
                  )}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#DEE0E3] focus:border-[#3370FF] outline-none text-[12px]"
                />
              </label>

              {compiledGoal && (
                <div className="pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowPreview((v) => !v)}
                    className="text-[11px] text-[#3370FF] hover:underline"
                  >
                    {showPreview
                      ? tr("收起发送给总控的完整任务单预览", "Hide compiled brief preview")
                      : tr("预览将发送给总控的完整结构化任务单", "Preview compiled brief sent to Chief")}
                  </button>
                  {showPreview && (
                    <pre className="mt-1.5 p-2.5 rounded-lg bg-white border border-[#E5E6EB] text-[11px] text-[#4E5969] whitespace-pre-wrap max-h-36 overflow-y-auto font-mono">
                      {compiledGoal}
                    </pre>
                  )}
                </div>
              )}
            </div>
          ) : (
            <textarea
              required
              rows={5}
              value={freeformGoal}
              onChange={(e) => setFreeformGoal(e.target.value)}
              placeholder={tr(
                "直接粘贴你的 PRD / 详细目标、边界约束、期望交付物与验收标准...",
                "Paste your PRD, goal, guardrails, deliverables, and acceptance criteria..."
              )}
              className="w-full px-3 py-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none"
            />
          )}

          {/* Section 2: Chief Agent & Workspace Channel + Smart Pre-flight Readiness */}
          <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#1F2329] text-[12px]">
                {tr("2. 总控角色与工作群", "2. Chief Agent & Workspace Channel")}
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

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#646A73]">
                    {selectedManagerBot
                      ? tr("专职管理 Bot（总经理助理）", "Dedicated Manager Bot")
                      : tr("总控角色（建议创建专属管理 Bot）", "Chief Role (Manager Bot recommended)")}
                  </span>
                  {onOpenNewManagerBot && (
                    <button
                      type="button"
                      data-testid="new-chief-agent-btn"
                      onClick={() => {
                        pendingMgrCreateRef.current = true;
                        onOpenNewManagerBot();
                      }}
                      className="text-[11px] text-[#3370FF] hover:underline inline-flex items-center gap-0.5"
                    >
                      <UserPlus className="w-3 h-3" />
                      {tr("新建管理 Bot", "New Manager Bot")}
                    </button>
                  )}
                </div>
                {managerBots.length > 0 ? (
                  <select
                    data-testid="mission-manager-bot-select"
                    value={mManagerBotId}
                    onChange={(e) => {
                      const picked = managerBots.find((b) => b.id === e.target.value);
                      if (picked) applyManagerBotDefaults(picked);
                    }}
                    className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3]"
                  >
                    {managerBots.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.engine})
                      </option>
                    ))}
                  </select>
                ) : (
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
                )}
              </div>

              {!mCreateNewChannel ? (
                <label className="space-y-1">
                  <span className="text-[11px] text-[#646A73]">
                    {tr("目标项目群", "Target Channel")}
                  </span>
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
                  <span className="text-[11px] text-[#646A73]">
                    {tr("新建项目群名称（自动建 Git 工作区）", "New Channel Name (auto Git workspace)")}
                  </span>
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
              boundSubordinates.length > 0 && selectedManagerBot ? (
                <div
                  data-testid="locked-subordinates-notice"
                  className="space-y-1.5 pt-0.5 p-2.5 rounded-lg bg-white border border-[#E5E6EB]"
                >
                  <span className="text-[11px] text-[#646A73] block">
                    {tr(
                      `已锁定「${selectedManagerBot.name}」绑定的 ${boundSubordinates.length} 位固定下属入群执行（如需增减请到管理 Bot 面板调整）：`,
                      `Locked to "${selectedManagerBot.name}"'s ${boundSubordinates.length} bound direct reports (edit team in Manager Bot panel):`
                    )}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {boundSubordinates.map((a) => (
                      <span
                        key={a.id}
                        className="px-2 py-0.5 rounded-full text-[11px] border bg-[#EBF2FF] border-[#3370FF]/40 text-[#3370FF] font-medium inline-flex items-center gap-1"
                      >
                        <span>{a.name}</span>
                        {a.can_execute_code && (
                          <span className="px-1 rounded bg-[#059669]/12 text-[#047857] text-[9.5px]">
                            {tr("可写代码", "Code")}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-1 pt-0.5">
                  <span className="text-[11px] text-[#646A73]">
                    {tr(
                      "选择拉入干活的团队成员（带「可写代码」标记才能落地改文件）：",
                      "Pick team members (agents with 'Code' badge can edit files):"
                    )}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {agents.map((a) => {
                      const picked = mMemberIds.includes(a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => {
                            memberTouchedRef.current = true;
                            setMMemberIds((prev) =>
                              picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                            );
                          }}
                          className={`px-2 py-0.5 rounded-full text-[11px] border inline-flex items-center gap-1 ${
                            picked
                              ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF] font-medium"
                              : "bg-white border-[#DEE0E3] text-[#646A73]"
                          }`}
                        >
                          <span>{a.name}</span>
                          {a.can_execute_code && (
                            <span className="px-1 rounded bg-[#059669]/12 text-[#047857] text-[9.5px]">
                              {tr("可写代码", "Code")}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            )}

            {/* Smart Pre-flight Readiness Indicators */}
            <div className="space-y-1.5 pt-1 border-t border-[#E5E6EB]/80 text-[11.5px]">
              {selectedManagerBot && (
                <div
                  data-testid="manager-strategy-banner"
                  className={`px-2.5 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                    matchesManagerDefaults
                      ? "bg-[#EBF2FF]/70 border-[#3370FF]/20 text-[#1D4ED8]"
                      : "bg-[#FFF7E6] border-[#F59E0B]/35 text-[#B45309]"
                  }`}
                >
                  <span>
                    {matchesManagerDefaults
                      ? tr(
                          `✨ 当前沿用「${selectedManagerBot.name}」默认策略（${mAutonomy} · ${mEffortPolicy === "manual" ? `锁定 ${mManualEffort}` : `上限 ${mEffortCeiling}`} · 轮次 ${selectedManagerBot.default_max_cycles} · ${boundSubordinates.length ? `固定 ${boundSubordinates.length} 位下属` : "调度全员"}）`,
                          `✨ Using "${selectedManagerBot.name}" defaults (${mAutonomy} · ${mEffortPolicy === "manual" ? `fixed ${mManualEffort}` : `cap ${mEffortCeiling}`} · ${selectedManagerBot.default_max_cycles} cycles · ${boundSubordinates.length ? `${boundSubordinates.length} bound reports` : "all members"})`
                        )
                      : tr(
                          `⚙️ 当前策略已按本次任务自定义（${mAutonomy} · ${mEffortPolicy === "manual" ? `锁定 ${mManualEffort}` : `上限 ${mEffortCeiling}`}），已覆盖「${selectedManagerBot.name}」默认值`,
                          `⚙️ Custom override active (${mAutonomy} · ${mEffortPolicy === "manual" ? `fixed ${mManualEffort}` : `cap ${mEffortCeiling}`}), overriding "${selectedManagerBot.name}" defaults`
                        )}
                  </span>
                  {!matchesManagerDefaults && (
                    <button
                      type="button"
                      onClick={() => applyManagerBotDefaults(selectedManagerBot)}
                      className="px-2 py-0.5 rounded bg-white border border-[#F59E0B]/50 hover:border-[#3370FF] text-[#1F2329] hover:text-[#3370FF] font-medium shrink-0"
                    >
                      {tr("恢复管理 Bot 默认", "Restore Manager Defaults")}
                    </button>
                  )}
                </div>
              )}
              {missingWorkspace && (
                <div
                  data-testid="preflight-missing-workspace"
                  className="px-2.5 py-2 rounded-lg bg-[#FFF7E6] border border-[#F59E0B]/45 text-[#B45309] flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {tr(
                      "该群未绑定本地代码目录 (workspace_path)，无法启动代码托管。",
                      "This channel has no local workspace_path bound and cannot run code tasks."
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMCreateNewChannel(true)}
                    className="px-2 py-0.5 rounded-md bg-[#D97706] hover:bg-[#B45309] text-white text-[11px] font-medium shrink-0"
                  >
                    {tr("改用「一键拉新群」", "Switch to Spin Up New")}
                  </button>
                </div>
              )}

              {codingAgentsCount === 0 ? (
                <div className="px-2.5 py-1.5 rounded-lg bg-[#FEECEB] border border-[#F54A45]/30 text-[#D92D20] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {tr(
                      "当前群成员中无人开启「允许执行代码」，建议先勾选一位开发员工（如 Coder / QA）。",
                      "No selected agent has 'can_execute_code' enabled — pick a coding agent so code tasks can run."
                    )}
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E8F8F0] text-[#047857]">
                    <CheckCircle2 className="w-3 h-3" />
                    {tr(
                      `就绪：${codingAgentsCount} 位可写代码员工`,
                      `Ready: ${codingAgentsCount} coding agent(s)`
                    )}
                  </span>
                  {mAutoHandoff && codingAgentsCount < 2 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFF7E6] text-[#B45309]">
                      <AlertTriangle className="w-3 h-3" />
                      {tr(
                        "自动换将需 ≥2 位可写代码员工（当前 1 位，超限将直接熔断）",
                        "Auto-handoff needs ≥2 coders (1 now; will circuit-break directly)"
                      )}
                    </span>
                  )}
                  {!mCreateNewChannel && selectedChannel && (
                    qualityGateCount > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EBF2FF] text-[#3370FF]">
                        <ShieldCheck className="w-3 h-3" />
                        {tr(
                          `已配 ${qualityGateCount} 条质量门禁（失败 0 Token 自动打回）`,
                          `${qualityGateCount} quality gate(s) active (0-token auto-reject)`
                        )}
                      </span>
                    ) : (
                      <span className="text-[#8F959E]">
                        {tr(
                          "提示：可在群设置配测试门禁（如 pytest / npm run build），失败 0 Token 自动打回更省额度",
                          "Tip: configure Quality Gates in channel settings for 0-token auto-rejects"
                        )}
                      </span>
                    )
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Section 3: 3 Autonomy Tiers */}
          <div className="space-y-1.5">
            <div className="font-semibold text-[#1F2329] text-[12px]">
              {tr("3. 老板介入深度（3 档自主度，运行中可随时切换）", "3. Autonomy Tier (changeable live)")}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: "strict",
                    zh: "步步汇报",
                    en: "Strict",
                    descZh: "先审规划再开跑，每个子任务和合并都请你拍板（适合首次试水）",
                    descEn: "Approve plan first; sign off every task & merge",
                  },
                  {
                    id: "balanced",
                    zh: "里程碑拍板（推荐）",
                    en: "Balanced (Rec)",
                    descZh: "自动拆活审改打回，仅关键红线节点与终审合并找你",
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

          {/* Section 4: Effort Policy & Cost Guardrails */}
          <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] grid grid-cols-2 md:grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">
                {tr("强度调度模式", "Effort Policy")}
              </span>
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
                <span className="text-[11px] text-[#646A73]">
                  {tr("强度上限（Ceiling）", "Effort Ceiling")}
                </span>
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
                <span className="text-[11px] text-[#646A73]">
                  {tr("固定强度", "Fixed Effort")}
                </span>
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
              <span className="text-[11px] text-[#646A73]">
                {tr("单任务打回上限", "Max Rejects/Task")}
              </span>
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
              <span className="text-[11px] text-[#646A73]">
                {tr("净 Token 预算熔断", "Net Token Budget")}
              </span>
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
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-[#DEE0E3] text-[#646A73] text-[12.5px] hover:bg-[#F5F6F7]"
          >
            {tr("取消", "Cancel")}
          </button>
          <button
            type="submit"
            data-testid="launch-mission-submit"
            disabled={!canSubmit}
            className="px-4 py-1.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
          >
            <Compass className="w-3.5 h-3.5" />
            {creating
              ? tr("启动中...", "Launching...")
              : tr("交由总控立即启动", "Launch Chief Mission")}
          </button>
        </div>
      </form>
    </div>
  );
}
