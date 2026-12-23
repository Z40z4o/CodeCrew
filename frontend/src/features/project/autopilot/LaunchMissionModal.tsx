import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Plus,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { api } from "../../../api";
import { useAppData } from "../../../context/AppDataContext";
import { useTheme } from "../../../context/ThemeContext";
import { useI18n } from "../../../i18n";
import type { AutonomyLevelType, EffortPolicyType, EffortType, ManagerBot } from "../../../types";
import {
  compileGuidedGoal,
  EMPTY_BRIEF,
  MISSION_TEMPLATES,
  parseGoalToBrief,
  type GuidedBrief,
  type MissionTemplate,
} from "../../../utils/missionTemplates";
import {
  Button,
  Modal,
  studioInputCls,
  studioSelectCls,
  studioTextareaCls,
} from "../../../ui/primitives";

const EFFORT_OPTIONS: EffortType[] = ["low", "medium", "high", "xhigh", "max"];

export function LaunchMissionModal() {
  const { isEn, tr } = useI18n();
  const { isPro } = useTheme();
  const {
    launchMissionModal,
    closeLaunchMissionModal,
    groupChannels,
    agents,
    managerBots,
    openNewManagerModal,
    openProject,
    refreshGlobals,
    pushToast,
  } = useAppData();

  const { open, opts } = launchMissionModal;
  const activeChannels = useMemo(() => groupChannels.filter((c) => !c.archived), [groupChannels]);
  const defaultChiefId = useMemo(
    () =>
      agents.find((a) => a.id === "pm")?.id ||
      agents.find((a) => /pm|经理|总控/i.test(a.role_title))?.id ||
      agents[0]?.id ||
      "pm",
    [agents]
  );

  const [inputMode, setInputMode] = useState<"guided" | "freeform">("guided");
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState<GuidedBrief>(EMPTY_BRIEF);
  const [freeformGoal, setFreeformGoal] = useState("");

  const [managerBotId, setManagerBotId] = useState("");
  const [chiefId, setChiefId] = useState(defaultChiefId);
  const [createNewChannel, setCreateNewChannel] = useState(false);
  const [channelId, setChannelId] = useState("");
  const [newChannelName, setNewChannelName] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const memberTouchedRef = useRef(false);

  const [autonomy, setAutonomy] = useState<AutonomyLevelType>("balanced");
  const [effortPolicy, setEffortPolicy] = useState<EffortPolicyType>("auto");
  const [effortCeiling, setEffortCeiling] = useState<EffortType>("high");
  const [manualEffort, setManualEffort] = useState<EffortType>("medium");
  const [maxRejectInput, setMaxRejectInput] = useState("2");
  const [autoHandoff, setAutoHandoff] = useState(true);
  const [tokenBudgetInput, setTokenBudgetInput] = useState("150000");

  const [showGuardrails, setShowGuardrails] = useState(false);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const prevMgrIdsRef = useRef<Set<string>>(new Set());
  const pendingMgrCreateRef = useRef(false);

  const applyManagerDefaults = (bot: ManagerBot, overrideChannel = true) => {
    setManagerBotId(bot.id);
    setAutonomy(bot.default_autonomy_level);
    setEffortPolicy(bot.default_effort_policy);
    setEffortCeiling(bot.default_effort_ceiling);
    setManualEffort(bot.default_manual_effort);
    setMaxRejectInput(String(bot.default_max_reject_per_task));
    setAutoHandoff(Boolean(bot.default_auto_handoff));
    setTokenBudgetInput(String(bot.default_token_budget));
    if (bot.subordinate_agent_ids.length > 0) {
      setMemberIds(bot.subordinate_agent_ids);
      memberTouchedRef.current = true;
    } else {
      setMemberIds(agents.map((a) => a.id));
      memberTouchedRef.current = false;
    }
    if (overrideChannel && bot.default_channel_id && activeChannels.some((c) => c.id === bot.default_channel_id)) {
      setChannelId(bot.default_channel_id);
      setCreateNewChannel(false);
    }
  };

  const applyTemplate = (tpl: MissionTemplate, forcePolicy = false) => {
    const src = isEn ? tpl.briefEn : tpl.briefZh;
    setActiveTemplateId(tpl.id);
    setTitle(isEn ? tpl.titleEn : tpl.titleZh);
    setBrief({ ...src });
    setFreeformGoal(compileGuidedGoal(src, isEn));
    const hasMgr = Boolean(managerBotId && managerBots.some((b) => b.id === managerBotId));
    if (forcePolicy || !hasMgr) {
      setAutonomy(tpl.recommended.autonomy_level);
      setEffortPolicy(tpl.recommended.effort_policy);
      setEffortCeiling(tpl.recommended.effort_ceiling);
      setManualEffort(tpl.recommended.manual_effort);
      setMaxRejectInput(String(tpl.recommended.max_reject_per_task));
      setAutoHandoff(tpl.recommended.auto_handoff);
      setTokenBudgetInput(String(tpl.recommended.token_budget));
    }
    if (tpl.recommended.prefer_new_channel && !opts.channelId) {
      setCreateNewChannel(true);
    }
    setErr(null);
  };

  // Initialize form whenever modal opens
  useEffect(() => {
    if (!open) return;
    setErr(null);
    setShowGuardrails(isPro);
    memberTouchedRef.current = false;
    prevMgrIdsRef.current = new Set(managerBots.map((b) => b.id));

    const initMgr =
      (opts.managerBotId && managerBots.find((b) => b.id === opts.managerBotId)) ||
      managerBots[0] ||
      null;

    const preferredChId =
      (opts.channelId && activeChannels.find((c) => c.id === opts.channelId)?.id) ||
      (initMgr?.default_channel_id && activeChannels.find((c) => c.id === initMgr.default_channel_id)?.id) ||
      activeChannels.find((c) => Boolean(c.workspace_path?.trim()))?.id ||
      activeChannels[0]?.id ||
      "";

    setChannelId(preferredChId);
    setCreateNewChannel(!preferredChId);
    setNewChannelName("");
    setChiefId(defaultChiefId);
    setMemberIds(agents.map((a) => a.id));

    if (initMgr) {
      applyManagerDefaults(initMgr, !opts.channelId);
    } else {
      setManagerBotId("");
      setAutonomy("balanced");
      setEffortPolicy("auto");
      setEffortCeiling("high");
      setManualEffort("medium");
      setMaxRejectInput("2");
      setAutoHandoff(true);
      setTokenBudgetInput("150000");
    }

    if (opts.templateId) {
      const tpl = MISSION_TEMPLATES.find((t) => t.id === opts.templateId);
      if (tpl) {
        const src = isEn ? tpl.briefEn : tpl.briefZh;
        setInputMode("guided");
        setActiveTemplateId(tpl.id);
        setTitle(isEn ? tpl.titleEn : tpl.titleZh);
        setBrief({ ...src });
        setFreeformGoal(compileGuidedGoal(src, isEn));
        if (!opts.managerBotId && !initMgr) {
          setAutonomy(tpl.recommended.autonomy_level);
          setEffortPolicy(tpl.recommended.effort_policy);
          setEffortCeiling(tpl.recommended.effort_ceiling);
          setManualEffort(tpl.recommended.manual_effort);
          setMaxRejectInput(String(tpl.recommended.max_reject_per_task));
          setAutoHandoff(tpl.recommended.auto_handoff);
          setTokenBudgetInput(String(tpl.recommended.token_budget));
        }
        if (tpl.recommended.prefer_new_channel && !opts.channelId) {
          setCreateNewChannel(true);
        }
        return;
      }
    }

    setActiveTemplateId(null);
    setTitle(opts.initialTitle || "");
    if (opts.initialGoal) {
      setInputMode("guided");
      const parsed = parseGoalToBrief(opts.initialGoal);
      setBrief(parsed);
      setFreeformGoal(opts.initialGoal);
    } else {
      setInputMode("guided");
      setBrief(EMPTY_BRIEF);
      setFreeformGoal("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Auto-select newly created manager bot if user clicked "+ New Manager Bot" from inside this modal
  useEffect(() => {
    if (!open) return;
    const prev = prevMgrIdsRef.current;
    const added = managerBots.filter((b) => !prev.has(b.id));
    if (added.length > 0 && pendingMgrCreateRef.current) {
      applyManagerDefaults(added[added.length - 1], !opts.channelId);
      pendingMgrCreateRef.current = false;
    }
    prevMgrIdsRef.current = new Set(managerBots.map((b) => b.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managerBots, open]);

  const selectedManagerBot = useMemo(
    () => managerBots.find((b) => b.id === managerBotId) || null,
    [managerBotId, managerBots]
  );

  const boundSubordinates = useMemo(() => {
    if (!selectedManagerBot || selectedManagerBot.subordinate_agent_ids.length === 0) return [];
    const set = new Set(selectedManagerBot.subordinate_agent_ids);
    return agents.filter((a) => set.has(a.id));
  }, [agents, selectedManagerBot]);

  const matchesManagerDefaults = useMemo(() => {
    if (!selectedManagerBot) return false;
    return (
      autonomy === selectedManagerBot.default_autonomy_level &&
      effortPolicy === selectedManagerBot.default_effort_policy &&
      effortCeiling === selectedManagerBot.default_effort_ceiling &&
      manualEffort === selectedManagerBot.default_manual_effort &&
      maxRejectInput === String(selectedManagerBot.default_max_reject_per_task) &&
      autoHandoff === Boolean(selectedManagerBot.default_auto_handoff) &&
      tokenBudgetInput === String(selectedManagerBot.default_token_budget)
    );
  }, [
    autoHandoff,
    autonomy,
    effortCeiling,
    effortPolicy,
    manualEffort,
    maxRejectInput,
    selectedManagerBot,
    tokenBudgetInput,
  ]);

  const selectedChannel = useMemo(
    () => (!createNewChannel ? activeChannels.find((c) => c.id === channelId) || null : null),
    [activeChannels, channelId, createNewChannel]
  );

  const effectiveTeamAgents = useMemo(() => {
    if (boundSubordinates.length > 0) return boundSubordinates;
    const ids = createNewChannel ? memberIds : selectedChannel?.member_agent_ids || [];
    if (ids.length === 0) return agents;
    const set = new Set(ids);
    return agents.filter((a) => set.has(a.id));
  }, [agents, boundSubordinates, createNewChannel, memberIds, selectedChannel]);

  const codingCount = useMemo(
    () => effectiveTeamAgents.filter((a) => a.can_execute_code).length,
    [effectiveTeamAgents]
  );
  const missingWorkspace = Boolean(
    !createNewChannel && selectedChannel && !selectedChannel.workspace_path?.trim()
  );
  const qualityGateCount =
    selectedChannel?.quality_gates?.filter((g) => Boolean(g.command?.trim())).length || 0;

  const compiledGoal = useMemo(
    () => (inputMode === "guided" ? compileGuidedGoal(brief, isEn) : freeformGoal.trim()),
    [brief, freeformGoal, inputMode, isEn]
  );

  const canSubmit = Boolean(!creating && title.trim() && compiledGoal.trim() && !missingWorkspace);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const safeRej = Number.isNaN(parseInt(maxRejectInput, 10)) ? 2 : Math.max(0, Math.min(6, parseInt(maxRejectInput, 10)));
    const safeBud = Number.isNaN(parseInt(tokenBudgetInput, 10)) ? 150000 : Math.max(5000, Math.min(20000000, parseInt(tokenBudgetInput, 10)));
    setCreating(true);
    setErr(null);
    try {
      const created = await api.createMission({
        title: title.trim(),
        goal: compiledGoal,
        manager_bot_id: selectedManagerBot ? selectedManagerBot.id : null,
        chief_agent_id: selectedManagerBot ? selectedManagerBot.id : chiefId || defaultChiefId,
        channel_id: createNewChannel ? null : channelId || null,
        create_new_channel: createNewChannel || !channelId,
        new_channel_name: newChannelName.trim() || title.trim(),
        member_agent_ids: boundSubordinates.length > 0 ? boundSubordinates.map((a) => a.id) : memberIds,
        autonomy_level: autonomy,
        effort_policy: effortPolicy,
        effort_ceiling: effortCeiling,
        manual_effort: manualEffort,
        max_reject_per_task: safeRej,
        auto_handoff: autoHandoff,
        token_budget: safeBud,
        auto_start: true,
      });
      await refreshGlobals();
      closeLaunchMissionModal();
      openProject(created.channel_id, "autopilot", { missionId: created.id });
      pushToast(
        tr(`大目标「${created.title}」已交由大管家启动推进`, `Mission "${created.title}" launched`),
        "success"
      );
    } catch (e2) {
      setErr(String(e2));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={closeLaunchMissionModal}
      maxWidth="max-w-3xl"
      testId="new-mission-modal"
      title={
        <>
          <Compass className="w-5 h-5 text-[var(--accent)]" />
          {tr("交给大管家全权推进一个大目标", "Launch Autopilot Mission")}
        </>
      }
      subtitle={tr(
        "写清想做什么、不该动什么，大管家会自动拆解步骤、调度开发写代码与自检，关键节点请你拍板。",
        "Define the goal and boundaries — your Manager Bot plans tasks, delegates coding, reviews diffs, and pauses only when needed."
      )}
    >
      <form onSubmit={handleSubmit} className="p-5 space-y-5 text-[13px]">
        {/* Quick Scenario Templates */}
        <div className="space-y-1.5">
          <div className="text-[11.5px] font-medium text-[var(--ink-secondary)] inline-flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            {tr("一键套用常见场景模板（可选）", "Start from a scenario template (optional)")}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {MISSION_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                data-testid={`mission-tpl-${tpl.id}`}
                onClick={() => applyTemplate(tpl)}
                className={`p-2.5 rounded-xl border text-left transition space-y-0.5 ${
                  activeTemplateId === tpl.id
                    ? "bg-[var(--accent-soft)] border-[var(--accent)]"
                    : "bg-[var(--bg-inset)] border-[var(--border)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <div className="font-semibold text-[12px] text-[var(--ink-primary)] truncate">
                  {isEn ? tpl.nameEn : tpl.nameZh}
                </div>
                <div className="text-[10.5px] text-[var(--ink-muted)] line-clamp-1">
                  {isEn ? tpl.taglineEn : tpl.taglineZh}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Step 1: Goal Definition */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--ink-primary)]">
              {tr("1. 想完成什么目标", "1. Define Your Goal")}
            </span>
            <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--border)] text-[11px]">
              <button
                type="button"
                onClick={() => {
                  if (inputMode !== "guided") {
                    setBrief(parseGoalToBrief(freeformGoal));
                    setInputMode("guided");
                  }
                }}
                className={`px-2.5 py-0.5 rounded-md font-medium ${
                  inputMode === "guided" ? "bg-[var(--bg-surface)] text-[var(--accent)]" : "text-[var(--ink-muted)]"
                }`}
              >
                {tr("分栏引导", "Guided")}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (inputMode !== "freeform") {
                    setFreeformGoal(compileGuidedGoal(brief, isEn));
                    setInputMode("freeform");
                  }
                }}
                className={`px-2.5 py-0.5 rounded-md font-medium ${
                  inputMode === "freeform" ? "bg-[var(--bg-surface)] text-[var(--accent)]" : "text-[var(--ink-muted)]"
                }`}
              >
                {tr("自由写作", "Freeform")}
              </button>
            </div>
          </div>

          <input
            required
            data-testid="mission-title-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr("给这个大目标起个简洁的名字，例如：新增报表导出与单元测试", "Give this mission a concise title...")}
            className={studioInputCls}
          />

          {inputMode === "guided" ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  {tr("核心要做什么 *", "Core Objective *")}
                </span>
                <textarea
                  rows={2}
                  value={brief.objective}
                  onChange={(e) => setBrief((b) => ({ ...b, objective: e.target.value }))}
                  placeholder={tr("用大白话写清你想要的最终效果...", "Describe what you want built or fixed...")}
                  className={studioTextareaCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  {tr("哪些地方不能乱动", "Boundaries / Do Not Touch")}
                </span>
                <textarea
                  rows={2}
                  value={brief.boundaries}
                  onChange={(e) => setBrief((b) => ({ ...b, boundaries: e.target.value }))}
                  placeholder={tr("例如：不动原有登录逻辑、不引入重框架...", "e.g. Keep existing auth untouched...")}
                  className={studioTextareaCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  {tr("期望拿到什么成果", "Expected Deliverables")}
                </span>
                <textarea
                  rows={2}
                  value={brief.deliverables}
                  onChange={(e) => setBrief((b) => ({ ...b, deliverables: e.target.value }))}
                  placeholder={tr("例如：可运行功能 + 测试 + 简明说明文档", "e.g. Working feature + tests + docs")}
                  className={studioTextareaCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                  {tr("什么情况要停下来找我拍板", "When to Ask for Sign-Off")}
                </span>
                <textarea
                  rows={2}
                  value={brief.acceptance}
                  onChange={(e) => setBrief((b) => ({ ...b, acceptance: e.target.value }))}
                  placeholder={tr("例如：改数据库结构或大改 UI 前先问我", "e.g. Schema changes or major UI shifts")}
                  className={studioTextareaCls}
                />
              </label>
            </div>
          ) : (
            <textarea
              rows={5}
              value={freeformGoal}
              onChange={(e) => setFreeformGoal(e.target.value)}
              placeholder={tr("自由输入完整需求描述（支持 Markdown）...", "Write full mission instructions in Markdown...")}
              className={studioTextareaCls}
            />
          )}
        </div>

        {/* Step 2: Manager Bot & Target Project */}
        <div className="p-4 rounded-2xl bg-[var(--bg-inset)] border border-[var(--border)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--ink-primary)]">
              {tr("2. 负责的大管家与项目空间", "2. Manager Bot & Project Space")}
            </span>
            <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[11.5px]">
              <button
                type="button"
                onClick={() => setCreateNewChannel(false)}
                className={`px-2.5 py-0.5 rounded-md font-medium ${
                  !createNewChannel ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--ink-muted)]"
                }`}
              >
                {tr("在已有项目推进", "Existing Project")}
              </button>
              <button
                type="button"
                data-testid="mission-new-channel-toggle"
                onClick={() => setCreateNewChannel(true)}
                className={`px-2.5 py-0.5 rounded-md font-medium ${
                  createNewChannel ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--ink-muted)]"
                }`}
              >
                {tr("一键拉新项目", "Spin Up New")}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">
                  {tr("大管家（总控负责）", "Manager Bot")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    pendingMgrCreateRef.current = true;
                    openNewManagerModal("delivery");
                  }}
                  className="text-[11px] text-[var(--accent)] hover:underline inline-flex items-center gap-0.5 font-medium"
                >
                  <Plus className="w-3 h-3" />
                  {tr("新建大管家", "New Manager")}
                </button>
              </div>
              {managerBots.length > 0 ? (
                <select
                  data-testid="mission-manager-select"
                  value={managerBotId}
                  onChange={(e) => {
                    const found = managerBots.find((b) => b.id === e.target.value);
                    if (found) applyManagerDefaults(found, !opts.channelId);
                  }}
                  className={studioSelectCls}
                >
                  {managerBots.map((mb) => (
                    <option key={mb.id} value={mb.id}>
                      🧭 {mb.name} ({mb.engine})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={chiefId}
                  onChange={(e) => setChiefId(e.target.value)}
                  className={studioSelectCls}
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.engine})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {!createNewChannel ? (
              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("目标项目", "Target Project")}</span>
                <select
                  value={channelId}
                  onChange={(e) => setChannelId(e.target.value)}
                  className={studioSelectCls}
                >
                  {activeChannels.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {!c.workspace_path?.trim() ? tr("（未绑目录）", " (no folder)") : ""}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">
                  {tr("新项目名称（自动建安全代码目录）", "New Project Name (auto folder)")}
                </span>
                <input
                  value={newChannelName}
                  onChange={(e) => setNewChannelName(e.target.value)}
                  placeholder={title.trim() || tr("留空默认同目标名称", "Defaults to mission title")}
                  className={studioInputCls}
                />
              </label>
            )}
          </div>

          {createNewChannel &&
            (boundSubordinates.length > 0 && selectedManagerBot ? (
              <div
                data-testid="locked-subordinates-notice"
                className="p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] space-y-1.5"
              >
                <span className="text-[11.5px] text-[var(--ink-secondary)] block">
                  {tr(
                    `已锁定「${selectedManagerBot.name}」绑定的 ${boundSubordinates.length} 位固定下属（可在 AI 团队中调整）：`,
                    `Locked to "${selectedManagerBot.name}"'s ${boundSubordinates.length} bound teammates:`
                  )}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {boundSubordinates.map((a) => (
                    <span
                      key={a.id}
                      className="px-2.5 py-0.5 rounded-full text-[11.5px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] font-medium"
                    >
                      {a.name} {a.can_execute_code ? "💻" : ""}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">
                  {tr("选择拉入新项目的执行成员：", "Select team members:")}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {agents.map((a) => {
                    const picked = memberIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          memberTouchedRef.current = true;
                          setMemberIds((prev) =>
                            picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                          );
                        }}
                        className={`px-2.5 py-0.5 rounded-full text-[11.5px] border transition ${
                          picked
                            ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                            : "bg-[var(--bg-surface)] border-[var(--border)] text-[var(--ink-secondary)]"
                        }`}
                      >
                        {a.name} {a.can_execute_code ? "💻" : ""}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

          {/* Live Preflight Indicators */}
          <div className="space-y-1.5 pt-2 border-t border-[var(--border)] text-[11.5px]">
            {selectedManagerBot && (
              <div
                data-testid="manager-strategy-banner"
                className={`px-3 py-1.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                  matchesManagerDefaults
                    ? "bg-[var(--active-soft)] border-[var(--active-border)] text-[var(--active)]"
                    : "bg-[var(--warn-soft)] border-[var(--warn-border)] text-[var(--warn)]"
                }`}
              >
                <span>
                  {matchesManagerDefaults
                    ? tr(
                        `✨ 当前沿用「${selectedManagerBot.name}」默认策略（${autonomy} · 上限 ${effortCeiling} · 轮次 ${selectedManagerBot.default_max_cycles}）`,
                        `✨ Using "${selectedManagerBot.name}" defaults (${autonomy} · cap ${effortCeiling} · ${selectedManagerBot.default_max_cycles} cycles)`
                      )
                    : tr(
                        `⚙️ 当前已按本次目标自定义策略（${autonomy} · 上限 ${effortCeiling}），覆盖了「${selectedManagerBot.name}」默认值`,
                        `⚙️ Custom override (${autonomy} · cap ${effortCeiling}) — overriding "${selectedManagerBot.name}" defaults`
                      )}
                </span>
                {!matchesManagerDefaults && (
                  <button
                    type="button"
                    onClick={() => applyManagerDefaults(selectedManagerBot, false)}
                    className="px-2 py-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--warn-border)] text-[var(--ink-primary)] font-medium shrink-0"
                  >
                    {tr("恢复大管家默认", "Restore Defaults")}
                  </button>
                )}
              </div>
            )}

            {missingWorkspace && (
              <div className="px-3 py-2 rounded-xl bg-[var(--warn-soft)] border border-[var(--warn-border)] text-[var(--warn)] flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  {tr("该项目未绑定本地文件夹，无法写代码。", "This project has no local folder bound.")}
                </span>
                <Button size="xs" variant="primary" onClick={() => setCreateNewChannel(true)}>
                  {tr("改用一键拉新项目", "Spin Up New")}
                </Button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {codingCount > 0 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--success-soft)] text-[var(--success)]">
                  <CheckCircle2 className="w-3 h-3" />
                  {tr(`就绪：${codingCount} 位可写代码成员`, `Ready: ${codingCount} coding teammate(s)`)}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
                  <AlertTriangle className="w-3 h-3" />
                  {tr("注意：当前团队暂无可写代码成员", "No coding teammate selected")}
                </span>
              )}
              {qualityGateCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--active-soft)] text-[var(--active)]">
                  <ShieldCheck className="w-3 h-3" />
                  {tr(`${qualityGateCount} 条自动质检门禁生效`, `${qualityGateCount} quality gates active`)}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Step 3: Autonomy Tier */}
        <div className="space-y-2">
          <div className="font-semibold text-[var(--ink-primary)]">
            {tr("3. 你想参与多少（运行中随时可切换）", "3. How Involved Do You Want to Be?")}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {(
              [
                {
                  id: "strict",
                  zh: "每步都找我确认",
                  en: "Confirm Every Step",
                  dZh: "先审计划再动手，每项成果和合并都等你点头",
                  dEn: "Approve plan first, sign off each task & merge",
                },
                {
                  id: "balanced",
                  zh: "关键节点拍板（推荐）",
                  en: "Key Milestones (Rec)",
                  dZh: "自动拆活开发自查，只在重要分叉和终审合并找你",
                  dEn: "Auto-build & self-review; pause only on key gates",
                },
                {
                  id: "autonomous",
                  zh: "全权冲刺交付",
                  en: "Full Autopilot",
                  dZh: "一路跑到出 1 分钟简报，只有超预算/熔断才提醒",
                  dEn: "Run end-to-end to Executive Digest; alert on caps",
                },
              ] as const
            ).map((tier) => (
              <button
                key={tier.id}
                type="button"
                onClick={() => setAutonomy(tier.id)}
                className={`p-3 rounded-xl border text-left transition space-y-1 ${
                  autonomy === tier.id
                    ? "bg-[var(--accent-soft)] border-[var(--accent)]"
                    : "bg-[var(--bg-inset)] border-[var(--border)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <div className="font-semibold text-[13px] text-[var(--ink-primary)]">
                  {isEn ? tier.en : tier.zh}
                </div>
                <div className="text-[11.5px] text-[var(--ink-secondary)] leading-snug">
                  {isEn ? tier.dEn : tier.dZh}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Collapsible Cost & Effort Guardrails (collapsed in Simple mode, expanded in Pro) */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowGuardrails((v) => !v)}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--accent)] transition"
          >
            {showGuardrails ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            {tr(
              `防烧钱护栏与思考深度上限（当前：${effortPolicy === "auto" ? `上限 ${effortCeiling}` : `固定 ${manualEffort}`} · 预算 ${Number(tokenBudgetInput || 150000).toLocaleString()}）`,
              `Cost & Effort Guardrails (${effortPolicy === "auto" ? `cap ${effortCeiling}` : `fixed ${manualEffort}`} · budget ${Number(tokenBudgetInput || 150000).toLocaleString()})`
            )}
          </button>

          {showGuardrails && (
            <div className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("思考深度调度", "Effort Policy")}</span>
                <select
                  value={effortPolicy}
                  onChange={(e) => setEffortPolicy(e.target.value as EffortPolicyType)}
                  className={studioSelectCls}
                >
                  <option value="auto">{tr("智能动态", "Smart Auto")}</option>
                  <option value="manual">{tr("固定锁定", "Manual Fixed")}</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--ink-secondary)]">
                  {effortPolicy === "auto" ? tr("深度上限", "Effort Cap") : tr("固定深度", "Fixed Effort")}
                </span>
                <select
                  value={effortPolicy === "auto" ? effortCeiling : manualEffort}
                  onChange={(e) =>
                    effortPolicy === "auto"
                      ? setEffortCeiling(e.target.value as EffortType)
                      : setManualEffort(e.target.value as EffortType)
                  }
                  className={studioSelectCls}
                >
                  {EFFORT_OPTIONS.map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("最多返工次数", "Max Rejects")}</span>
                <input
                  type="number"
                  min={0}
                  max={6}
                  value={maxRejectInput}
                  onChange={(e) => setMaxRejectInput(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(maxRejectInput, 10);
                    setMaxRejectInput(String(Number.isNaN(n) ? 2 : Math.max(0, Math.min(6, n))));
                  }}
                  className={`${studioInputCls} font-mono`}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("净 Token 预算", "Net Budget")}</span>
                <input
                  type="number"
                  min={5000}
                  max={20000000}
                  step={1}
                  value={tokenBudgetInput}
                  onChange={(e) => setTokenBudgetInput(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(tokenBudgetInput, 10);
                    setTokenBudgetInput(
                      String(Number.isNaN(n) ? 150000 : Math.max(5000, Math.min(20000000, n)))
                    );
                  }}
                  className={`${studioInputCls} font-mono`}
                />
              </label>
              <label className="col-span-2 md:col-span-4 flex items-center gap-2 text-[12px] text-[var(--ink-primary)] pt-0.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoHandoff}
                  onChange={(e) => setAutoHandoff(e.target.checked)}
                  className="rounded accent-[var(--accent)]"
                />
                {tr("同一任务返工超限时，自动换另一位成员接力重试一次再熔断", "Auto-handoff to another coder once on reject cap")}
              </label>
            </div>
          )}
        </div>

        {err && (
          <div className="px-3 py-2 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-border)] text-[var(--danger)] text-[12px]">
            {err}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border)]">
          <Button variant="ghost" onClick={closeLaunchMissionModal}>
            {tr("取消", "Cancel")}
          </Button>
          <Button type="submit" variant="primary" size="md" data-testid="launch-mission-submit" disabled={!canSubmit}>
            <Bot className="w-4 h-4" />
            {creating ? tr("启动中...", "Launching...") : tr("立即交由大管家开工", "Launch Mission")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
