import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Compass,
  Gauge,
  Plus,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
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
  EngineType,
  ManagerBot,
  MissionSummary,
  ReportStyleType,
} from "../types";
import {
  MANAGER_BOT_PRESETS,
  type ManagerBotPreset,
  type ManagerBotPresetId,
} from "../utils/missionTemplates";
import { AgentAvatar, AVATAR_COLOR_PALETTE, AVATAR_EMOJI_PRESETS } from "./AgentAvatar";
import {
  EffortSelector,
  extractEmbeddedEffort,
  getDefaultModelForEngine,
  ModelSelector,
} from "./ModelSelector";

const EFFORT_OPTIONS: EffortType[] = ["low", "medium", "high", "xhigh", "max"];

interface ManagerBotWorkspaceProps {
  bot: ManagerBot;
  agents: Agent[];
  channels: Channel[];
  missions: MissionSummary[];
  agyModels: string[];
  codexModels: string[];
  claudeModels?: string[];
  codexModelEfforts: Record<string, EffortType[]>;
  onSaved: (updated: ManagerBot) => Promise<void>;
  onDeleted: (botId: string) => Promise<void>;
  onLaunchMission: (bot: ManagerBot) => void;
  onSelectMission: (missionId: string) => void;
}

export function ManagerBotWorkspace({
  bot,
  agents,
  channels,
  missions,
  agyModels,
  codexModels,
  claudeModels = [],
  codexModelEfforts,
  onSaved,
  onDeleted,
  onLaunchMission,
  onSelectMission,
}: ManagerBotWorkspaceProps) {
  const { isEn, tr } = useI18n();
  const groupChannels = useMemo(
    () => channels.filter((c) => c.type === "group" && !c.archived),
    [channels]
  );

  const [name, setName] = useState(bot.name);
  const [title, setTitle] = useState(bot.title);
  const [avatarColor, setAvatarColor] = useState(bot.avatar_color);
  const [avatarUrl, setAvatarUrl] = useState(bot.avatar_url);
  const [engine, setEngine] = useState<EngineType>(bot.engine);
  const [model, setModel] = useState(bot.model);
  const [effort, setEffort] = useState<EffortType>(bot.reasoning_effort);
  const [reportStyle, setReportStyle] = useState<ReportStyleType>(bot.report_style);
  const [personaPrompt, setPersonaPrompt] = useState(bot.persona_prompt);

  const [subIds, setSubIds] = useState<string[]>(bot.subordinate_agent_ids);
  const [defaultChannelId, setDefaultChannelId] = useState(bot.default_channel_id);

  const [autonomy, setAutonomy] = useState<AutonomyLevelType>(bot.default_autonomy_level);
  const [effortPolicy, setEffortPolicy] = useState<EffortPolicyType>(bot.default_effort_policy);
  const [effortCeiling, setEffortCeiling] = useState<EffortType>(bot.default_effort_ceiling);
  const [manualEffort, setManualEffort] = useState<EffortType>(bot.default_manual_effort);
  const [maxRejectInput, setMaxRejectInput] = useState(String(bot.default_max_reject_per_task));
  const [autoHandoff, setAutoHandoff] = useState(bot.default_auto_handoff);
  const [tokenBudgetInput, setTokenBudgetInput] = useState(String(bot.default_token_budget));
  const [maxCyclesInput, setMaxCyclesInput] = useState(String(bot.default_max_cycles));

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const prevBotIdRef = useRef(bot.id);

  useEffect(() => {
    setName(bot.name);
    setTitle(bot.title);
    setAvatarColor(bot.avatar_color);
    setAvatarUrl(bot.avatar_url);
    setEngine(bot.engine);
    setModel(bot.model);
    setEffort(bot.reasoning_effort);
    setReportStyle(bot.report_style);
    setPersonaPrompt(bot.persona_prompt);
    setSubIds(bot.subordinate_agent_ids);
    setDefaultChannelId(bot.default_channel_id);
    setAutonomy(bot.default_autonomy_level);
    setEffortPolicy(bot.default_effort_policy);
    setEffortCeiling(bot.default_effort_ceiling);
    setManualEffort(bot.default_manual_effort);
    setMaxRejectInput(String(bot.default_max_reject_per_task));
    setAutoHandoff(bot.default_auto_handoff);
    setTokenBudgetInput(String(bot.default_token_budget));
    setMaxCyclesInput(String(bot.default_max_cycles));
    if (prevBotIdRef.current !== bot.id) {
      prevBotIdRef.current = bot.id;
      setFeedback(null);
    }
    // Sync form only when switching bots or after an actual bot config save (never clobber unsaved edits on mission count WS ticks)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.id, bot.updated_at]);

  const boundCoders = useMemo(() => {
    const idSet = new Set(subIds);
    const list = subIds.length > 0 ? agents.filter((a) => idSet.has(a.id)) : agents;
    return list.filter((a) => a.can_execute_code).length;
  }, [agents, subIds]);

  const botMissions = useMemo(
    () => missions.filter((m) => m.manager_bot_id === bot.id),
    [bot.id, missions]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    const safeMaxReject = Number.isNaN(Number.parseInt(maxRejectInput, 10))
      ? 2
      : Math.max(0, Math.min(6, Number.parseInt(maxRejectInput, 10)));
    const safeBudget = Number.isNaN(Number.parseInt(tokenBudgetInput, 10))
      ? 150000
      : Math.max(5000, Math.min(20000000, Number.parseInt(tokenBudgetInput, 10)));
    const safeCycles = Number.isNaN(Number.parseInt(maxCyclesInput, 10))
      ? 12
      : Math.max(1, Math.min(50, Number.parseInt(maxCyclesInput, 10)));

    setSaving(true);
    setFeedback(null);
    try {
      const updated = await api.updateManagerBot(bot.id, {
        name: name.trim(),
        title: title.trim() || tr("总经理助理 · 总控", "Chief of Staff"),
        avatar_color: avatarColor,
        avatar_url: avatarUrl,
        engine,
        model: model.trim(),
        reasoning_effort: (engine === "antigravity" && extractEmbeddedEffort(model)) || effort,
        report_style: reportStyle,
        persona_prompt: personaPrompt.trim(),
        subordinate_agent_ids: subIds,
        default_channel_id: defaultChannelId,
        default_autonomy_level: autonomy,
        default_effort_policy: effortPolicy,
        default_effort_ceiling: effortCeiling,
        default_manual_effort: manualEffort,
        default_max_reject_per_task: safeMaxReject,
        default_auto_handoff: autoHandoff,
        default_token_budget: safeBudget,
        default_max_cycles: safeCycles,
      });
      setFeedback({
        kind: "ok",
        text: tr("管理 Bot 配置已保存，新立项将自动继承以上策略与下属团队", "Manager Bot saved — new missions will inherit these defaults"),
      });
      await onSaved(updated);
    } catch (err) {
      setFeedback({
        kind: "err",
        text: tr(`保存失败：${String(err)}`, `Failed to save: ${String(err)}`),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (deleting) return;
    if (
      !window.confirm(
        tr(
          `确定删除管理 Bot「${bot.name}」吗？\n其正在运行的托管任务会被自动暂停，历史任务记录保留。`,
          `Delete Manager Bot "${bot.name}"?\nActive missions led by it will be paused; history is preserved.`
        )
      )
    ) {
      return;
    }
    setDeleting(true);
    try {
      await api.deleteManagerBot(bot.id);
      await onDeleted(bot.id);
    } catch (err) {
      setFeedback({
        kind: "err",
        text: tr(`删除失败：${String(err)}`, `Delete failed: ${String(err)}`),
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      data-testid="manager-bot-workspace"
      className="max-w-5xl mx-auto space-y-4"
    >
      {/* Hero Header Card */}
      <section className="p-5 rounded-2xl bg-white border border-[#E5E6EB] shadow-[0_1px_2px_rgba(31,35,41,0.03)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <AgentAvatar
              agent={{ name: name || bot.name, avatar_color: avatarColor, avatar_url: avatarUrl }}
              size="lg"
            />
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[18px] font-semibold text-[#1F2329] truncate">{name || bot.name}</h1>
                <span className="px-2 py-0.5 rounded-full bg-[#EBF2FF] text-[#3370FF] text-[11px] font-medium">
                  {tr("专职管理 Bot", "Manager Bot")}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#F5F6F7] text-[#646A73] text-[11px] font-mono">
                  {engine} · {model || tr("默认模型", "default")} ({effort})
                </span>
              </div>
              <p className="text-[12.5px] text-[#646A73]">{title || tr("总经理助理 · 总控", "Chief of Staff")}</p>
              <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#646A73] pt-0.5">
                <span>
                  {tr(`绑定下属：${subIds.length || agents.length} 人（${boundCoders} 可写代码）`, `Subordinates: ${subIds.length || agents.length} (${boundCoders} coders)`)}
                </span>
                <span>·</span>
                <span>
                  {tr(`托管记录：${bot.total_missions_count} 项（${bot.active_missions_count} 进行中）`, `Missions: ${bot.total_missions_count} (${bot.active_missions_count} active)`)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="manager-launch-mission-btn"
              onClick={() => onLaunchMission(bot)}
              className="h-9 px-4 rounded-xl bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 shadow-xs"
            >
              <Rocket className="w-3.5 h-3.5" />
              {tr("给它下发大目标", "Launch Mission")}
            </button>
            <button
              type="submit"
              data-testid="manager-save-btn"
              disabled={saving || !name.trim()}
              className="h-9 px-3.5 rounded-xl bg-[#1F2329] hover:bg-[#374151] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? tr("保存中...", "Saving...") : tr("保存配置", "Save")}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleDelete}
              title={tr("删除该管理 Bot", "Delete Manager Bot")}
              className="h-9 px-2.5 rounded-xl bg-[#FEECEB] hover:bg-[#FDD8D6] disabled:opacity-40 text-[#F54A45] text-[12px] inline-flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-3 py-2 rounded-xl text-[12px] flex items-center justify-between gap-2 ${
              feedback.kind === "ok"
                ? "bg-[#E8F8F0] border border-[#059669]/25 text-[#047857]"
                : "bg-[#FEECEB] border border-[#F54A45]/25 text-[#D92D20]"
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* 2-Column Config Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Identity, Brain Model & Persona */}
        <section className="xl:col-span-6 p-4 rounded-2xl bg-white border border-[#E5E6EB] space-y-3 text-[12.5px]">
          <div className="flex items-center gap-1.5 font-semibold text-[#1F2329] text-[13.5px] pb-2 border-b border-[#F0F1F5]">
            <Bot className="w-4 h-4 text-[#3370FF]" />
            {tr("1. 专属身份、模型大脑与管理人格", "1. Identity, Brain & Management Persona")}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("管理 Bot 名称", "Manager Name")}</span>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("岗位头衔 / 专长", "Role Title")}</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none"
              />
            </label>
          </div>

          {/* Avatar Color & Emoji */}
          <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB]">
            <div className="flex items-center gap-1.5">
              {AVATAR_COLOR_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAvatarColor(c)}
                  className={`w-4 h-4 rounded-full border-2 ${
                    avatarColor === c ? "border-[#1F2329] scale-110" : "border-transparent"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <span className="text-[#DEE0E3]">|</span>
            <div className="flex items-center gap-1 flex-wrap">
              {["🧭", "🛡️", "⚡", "👑", ...AVATAR_EMOJI_PRESETS.slice(0, 6)].map((em) => {
                const val = `emoji:${em}`;
                return (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setAvatarUrl(val)}
                    className={`w-6 h-6 rounded border text-[13px] flex items-center justify-center ${
                      avatarUrl === val
                        ? "bg-[#EBF2FF] border-[#3370FF]"
                        : "bg-white border-[#DEE0E3]"
                    }`}
                  >
                    {em}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("推理引擎", "Engine")}</span>
              <select
                value={engine}
                onChange={(e) => {
                  const next = e.target.value as EngineType;
                  setEngine(next);
                  setModel(getDefaultModelForEngine(next, agyModels, codexModels, claudeModels));
                }}
                className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
              >
                <option value="antigravity">antigravity (agy)</option>
                <option value="codex">codex CLI</option>
                <option value="claude_code">Claude Code CLI</option>
                <option value="openai_compat">OpenAI API</option>
                <option value="mock">{tr("Mock 测试", "Mock")}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("模型", "Model")}</span>
              <ModelSelector
                engine={engine}
                value={model}
                onChange={(m) => {
                  setModel(m);
                  const emb = engine === "antigravity" ? extractEmbeddedEffort(m) : null;
                  if (emb) setEffort(emb);
                }}
                agyModels={agyModels}
                codexModels={codexModels}
                claudeModels={claudeModels}
                className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("管理思考强度", "Chief Effort")}</span>
              <EffortSelector
                engine={engine}
                model={model}
                value={effort}
                onChange={(v) => v && setEffort(v)}
                codexModelEfforts={codexModelEfforts}
                className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#646A73]">{tr("汇报与审查风格", "Reporting & Review Style")}</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "concise", zh: "精简务实", en: "Concise" },
                  { id: "detailed", zh: "详尽审计", en: "Detailed Audit" },
                  { id: "executive", zh: "高管极简", en: "Executive" },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setReportStyle(s.id)}
                  className={`h-8 rounded-lg border text-[11.5px] font-medium transition ${
                    reportStyle === s.id
                      ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF]"
                      : "bg-[#FAFAFB] border-[#DEE0E3] text-[#646A73] hover:bg-white"
                  }`}
                >
                  {isEn ? s.en : s.zh}
                </button>
              ))}
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#646A73]">
              {tr("专属管理人格与审查红线（每次拆任务、审 Diff 与变更分诊自动生效）", "Management Persona & Review Principles")}
            </span>
            <textarea
              rows={5}
              value={personaPrompt}
              onChange={(e) => setPersonaPrompt(e.target.value)}
              placeholder={tr(
                "定义它的拆任务偏好、审查严格程度、打回标准和哪些红线必须找你拍板...",
                "Define planning style, diff review strictness, rejection criteria & escalation triggers..."
              )}
              className="w-full p-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none text-[12px] leading-relaxed"
            />
          </label>
        </section>

        {/* Right: Bound Subordinate Team + Default Governance Policy */}
        <section className="xl:col-span-6 p-4 rounded-2xl bg-white border border-[#E5E6EB] space-y-3.5 text-[12.5px]">
          <div className="flex items-center gap-1.5 font-semibold text-[#1F2329] text-[13.5px] pb-2 border-b border-[#F0F1F5]">
            <Users className="w-4 h-4 text-[#3370FF]" />
            {tr("2. 绑定下属执行团队与默认工作群", "2. Direct Reports & Default Channel")}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#646A73]">
              <span>
                {tr(
                  "勾选由该管理 Bot 调度的下属员工（不选则默认调度目标群全体成员）",
                  "Select subordinate agents managed by this bot (blank = all channel members)"
                )}
              </span>
              {subIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSubIds([])}
                  className="text-[#3370FF] hover:underline"
                >
                  {tr("恢复全员", "Use all")}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {agents.map((a) => {
                const picked = subIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    data-testid={`mgr-sub-${a.id}`}
                    onClick={() =>
                      setSubIds((prev) =>
                        picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                      )
                    }
                    className={`px-2.5 py-1 rounded-full text-[11.5px] border inline-flex items-center gap-1 transition ${
                      picked
                        ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF] font-medium"
                        : "bg-[#FAFAFB] border-[#DEE0E3] text-[#646A73] hover:bg-white"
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
            <div className="flex flex-wrap items-center gap-2 text-[11px] pt-0.5">
              {boundCoders === 0 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FEECEB] text-[#D92D20]">
                  <AlertTriangle className="w-3 h-3" />
                  {tr("下属中暂无可写代码员工，建议至少绑定 1 位开发", "No coding agents bound yet")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E8F8F0] text-[#047857]">
                  <CheckCircle2 className="w-3 h-3" />
                  {tr(`就绪：${boundCoders} 位可写代码下属`, `${boundCoders} coding subordinate(s) ready`)}
                </span>
              )}
              {autoHandoff && boundCoders >= 2 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EBF2FF] text-[#3370FF]">
                  <ShieldCheck className="w-3 h-3" />
                  {tr("超限自动换将已就绪", "Auto-handoff ready")}
                </span>
              )}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#646A73]">
              {tr("默认绑定项目群（可选，下发大目标时自动预选）", "Default Workspace Channel (optional)")}
            </span>
            <select
              value={defaultChannelId}
              onChange={(e) => setDefaultChannelId(e.target.value)}
              className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
            >
              <option value="">{tr("不固定（每次下发目标时按需选群或拉新群）", "None (choose or spin up per mission)")}</option>
              {groupChannels.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.name}
                  {!c.workspace_path?.trim() ? tr("（未绑工作区）", " (no workspace)") : ""}
                </option>
              ))}
            </select>
          </label>

          {/* Default Governance & Guardrails */}
          <div className="pt-2 border-t border-[#F0F1F5] space-y-2.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#1F2329] text-[13px]">
              <Gauge className="w-4 h-4 text-[#3370FF]" />
              {tr("3. 默认治理策略与防烧额度护栏", "3. Default Governance & Cost Guardrails")}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "strict", zh: "步步汇报", en: "Strict" },
                  { id: "balanced", zh: "里程碑拍板", en: "Balanced" },
                  { id: "autonomous", zh: "全自动冲刺", en: "Autonomous" },
                ] as const
              ).map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => setAutonomy(tier.id)}
                  className={`h-8 rounded-lg border text-[11.5px] font-medium transition ${
                    autonomy === tier.id
                      ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF]"
                      : "bg-[#FAFAFB] border-[#DEE0E3] text-[#646A73] hover:bg-white"
                  }`}
                >
                  {isEn ? tier.en : tier.zh}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-[#646A73]">{tr("强度模式", "Effort Policy")}</span>
                <select
                  value={effortPolicy}
                  onChange={(e) => setEffortPolicy(e.target.value as EffortPolicyType)}
                  className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
                >
                  <option value="auto">{tr("智能动态", "Smart Auto")}</option>
                  <option value="manual">{tr("手动锁定", "Manual Fixed")}</option>
                </select>
              </label>
              {effortPolicy === "auto" ? (
                <label className="space-y-1">
                  <span className="text-[11px] text-[#646A73]">{tr("强度上限", "Ceiling")}</span>
                  <select
                    value={effortCeiling}
                    onChange={(e) => setEffortCeiling(e.target.value as EffortType)}
                    className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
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
                  <span className="text-[11px] text-[#646A73]">{tr("固定强度", "Fixed")}</span>
                  <select
                    value={manualEffort}
                    onChange={(e) => setManualEffort(e.target.value as EffortType)}
                    className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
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
                <span className="text-[11px] text-[#646A73]">{tr("打回上限", "Max Rejects")}</span>
                <input
                  type="number"
                  min={0}
                  max={6}
                  value={maxRejectInput}
                  onChange={(e) => setMaxRejectInput(e.target.value)}
                  onBlur={() => {
                    const n = Number.parseInt(maxRejectInput, 10);
                    setMaxRejectInput(String(Number.isNaN(n) ? 2 : Math.max(0, Math.min(6, n))));
                  }}
                  className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[#646A73]">{tr("轮次上限", "Max Cycles")}</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={maxCyclesInput}
                  onChange={(e) => setMaxCyclesInput(e.target.value)}
                  onBlur={() => {
                    const n = Number.parseInt(maxCyclesInput, 10);
                    setMaxCyclesInput(String(Number.isNaN(n) ? 12 : Math.max(1, Math.min(50, n))));
                  }}
                  className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="space-y-1 flex-1 min-w-[180px]">
                <span className="text-[11px] text-[#646A73]">
                  {tr("默认净 Token 预算熔断", "Default Net Token Budget")}
                </span>
                <input
                  type="number"
                  min={5000}
                  max={20000000}
                  step={1}
                  value={tokenBudgetInput}
                  onChange={(e) => setTokenBudgetInput(e.target.value)}
                  onBlur={() => {
                    const n = Number.parseInt(tokenBudgetInput, 10);
                    setTokenBudgetInput(
                      String(Number.isNaN(n) ? 150000 : Math.max(5000, Math.min(20000000, n)))
                    );
                  }}
                  className="w-full h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
                />
              </label>
              <label className="flex items-center gap-2 text-[12px] text-[#1F2329] pt-4">
                <input
                  type="checkbox"
                  checked={autoHandoff}
                  onChange={(e) => setAutoHandoff(e.target.checked)}
                  className="rounded accent-[#3370FF]"
                />
                {tr("超限自动换将接力", "Auto-handoff on reject cap")}
              </label>
            </div>
          </div>
        </section>
      </div>

      {/* Linked Missions Led by This Manager Bot */}
      <section className="p-4 rounded-2xl bg-white border border-[#E5E6EB] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[13.5px] font-semibold text-[#1F2329] inline-flex items-center gap-1.5">
            <Compass className="w-4 h-4 text-[#3370FF]" />
            {tr(`该管理 Bot 负责的托管目标 (${botMissions.length})`, `Missions Led by This Manager (${botMissions.length})`)}
          </span>
          <button
            type="button"
            onClick={() => onLaunchMission(bot)}
            className="text-[12px] text-[#3370FF] hover:underline inline-flex items-center gap-1 font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            {tr("下发新目标", "Launch New Mission")}
          </button>
        </div>
        {botMissions.length === 0 ? (
          <div className="py-5 text-center text-[12px] text-[#8F959E]">
            {tr("还没有由它主持的托管目标，点击右上角「给它下发大目标」即可一键开跑。", "No missions yet — click 'Launch Mission' above to start.")}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {botMissions.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onSelectMission(m.id)}
                className="p-3 rounded-xl bg-[#FAFAFB] hover:bg-[#EBF2FF]/60 border border-[#E5E6EB] hover:border-[#3370FF]/50 text-left transition flex items-center justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[13px] font-semibold text-[#1F2329] truncate">{m.title}</div>
                  <div className="text-[11px] text-[#646A73] font-mono">
                    {m.status} · {m.tasks_done}/{m.tasks_total} tasks · {(m.tokens_used / 1000).toFixed(1)}k tok
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#3370FF] shrink-0" />
              </button>
            ))}
          </div>
        )}
      </section>
    </form>
  );
}

interface NewManagerBotModalProps {
  agents: Agent[];
  channels: Channel[];
  agyModels: string[];
  codexModels: string[];
  claudeModels?: string[];
  codexModelEfforts: Record<string, EffortType[]>;
  initialPresetId?: ManagerBotPresetId | null;
  onClose: () => void;
  onCreated: (bot: ManagerBot) => Promise<void>;
}

export function NewManagerBotModal({
  agents,
  channels,
  agyModels,
  codexModels,
  claudeModels = [],
  codexModelEfforts,
  initialPresetId = "delivery",
  onClose,
  onCreated,
}: NewManagerBotModalProps) {
  const { isEn, tr } = useI18n();
  const groupChannels = useMemo(
    () => channels.filter((c) => c.type === "group" && !c.archived),
    [channels]
  );

  const defaultEngine: EngineType = agyModels.length > 0 ? "antigravity" : "codex";
  const [presetId, setPresetId] = useState<ManagerBotPresetId>(initialPresetId || "delivery");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [avatarColor, setAvatarColor] = useState("#3370FF");
  const [avatarUrl, setAvatarUrl] = useState("emoji:🧭");
  const [engine, setEngine] = useState<EngineType>(defaultEngine);
  const [model, setModel] = useState(
    getDefaultModelForEngine(defaultEngine, agyModels, codexModels, claudeModels)
  );
  const [effort, setEffort] = useState<EffortType>("low");
  const [reportStyle, setReportStyle] = useState<ReportStyleType>("concise");
  const [personaPrompt, setPersonaPrompt] = useState("");
  const [autonomy, setAutonomy] = useState<AutonomyLevelType>("balanced");
  const [effortPolicy, setEffortPolicy] = useState<EffortPolicyType>("auto");
  const [effortCeiling, setEffortCeiling] = useState<EffortType>("medium");
  const [manualEffort, setManualEffort] = useState<EffortType>("medium");
  const [maxRejectInput, setMaxRejectInput] = useState("2");
  const [maxCyclesInput, setMaxCyclesInput] = useState("12");
  const [autoHandoff, setAutoHandoff] = useState(true);
  const [tokenBudgetInput, setTokenBudgetInput] = useState("150000");
  const [subIds, setSubIds] = useState<string[]>(() =>
    agents.filter((a) => a.can_execute_code || /arch|架构/i.test(a.role_title)).map((a) => a.id)
  );
  const [defaultChannelId, setDefaultChannelId] = useState(
    groupChannels.find((c) => Boolean(c.workspace_path?.trim()))?.id || ""
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = (p: ManagerBotPreset) => {
    setPresetId(p.id);
    setName(isEn ? p.nameEn : p.nameZh);
    setTitle(isEn ? p.titleEn : p.titleZh);
    setAvatarColor(p.color);
    setAvatarUrl(`emoji:${p.emoji}`);
    setPersonaPrompt(isEn ? p.personaEn : p.personaZh);
    setReportStyle(p.report_style);
    setAutonomy(p.default_autonomy_level);
    setEffortPolicy("auto");
    setEffortCeiling(p.default_effort_ceiling);
    setManualEffort("medium");
    setMaxRejectInput(String(p.default_max_reject_per_task));
    setMaxCyclesInput("12");
    setAutoHandoff(p.default_auto_handoff);
    setTokenBudgetInput(String(p.default_token_budget));
  };

  useEffect(() => {
    const found =
      MANAGER_BOT_PRESETS.find((x) => x.id === (initialPresetId || "delivery")) ||
      MANAGER_BOT_PRESETS[0];
    applyPreset(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPresetId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    const safeMaxReject = Number.isNaN(Number.parseInt(maxRejectInput, 10))
      ? 2
      : Math.max(0, Math.min(6, Number.parseInt(maxRejectInput, 10)));
    const safeMaxCycles = Number.isNaN(Number.parseInt(maxCyclesInput, 10))
      ? 12
      : Math.max(1, Math.min(50, Number.parseInt(maxCyclesInput, 10)));
    const safeBudget = Number.isNaN(Number.parseInt(tokenBudgetInput, 10))
      ? 150000
      : Math.max(5000, Math.min(20000000, Number.parseInt(tokenBudgetInput, 10)));

    setSubmitting(true);
    setError(null);
    try {
      const created = await api.createManagerBot({
        name: name.trim(),
        title: title.trim() || tr("总经理助理 · 总控", "Chief of Staff"),
        avatar_color: avatarColor,
        avatar_url: avatarUrl,
        engine,
        model: model.trim(),
        reasoning_effort: (engine === "antigravity" && extractEmbeddedEffort(model)) || effort,
        persona_prompt: personaPrompt.trim(),
        report_style: reportStyle,
        default_autonomy_level: autonomy,
        default_effort_policy: effortPolicy,
        default_effort_ceiling: effortCeiling,
        default_manual_effort: manualEffort,
        default_max_reject_per_task: safeMaxReject,
        default_auto_handoff: autoHandoff,
        default_token_budget: safeBudget,
        default_max_cycles: safeMaxCycles,
        subordinate_agent_ids: subIds,
        default_channel_id: defaultChannelId,
      });
      await onCreated(created);
    } catch (err) {
      setError(tr(`创建失败：${String(err)}`, `Create failed: ${String(err)}`));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="new-manager-bot-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-white border border-[#E5E6EB] rounded-2xl p-5 shadow-2xl space-y-4 text-[12.5px]"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[16px] font-semibold text-[#1F2329] flex items-center gap-1.5">
              <Bot className="w-4.5 h-4.5 text-[#3370FF]" />
              {tr("创建专属管理 Bot（总经理助理）", "Create Dedicated Manager Bot")}
            </h3>
            <p className="text-[12px] text-[#646A73] mt-0.5">
              {tr(
                "一次配好管理风格、下属执行团队与预算上限；之后随时一键给它下发大目标，免重复填参数。",
                "Configure management persona, bound coding subordinates & default guardrails once — launch missions in 1 click."
              )}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-[#8F959E] hover:text-[#1F2329] p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3 Specialized Manager Bot Presets */}
        <div className="space-y-1.5">
          <div className="text-[11.5px] font-semibold text-[#1F2329] inline-flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-[#3370FF]" />
            {tr("选一个管理风格模板（一键填好人格、自主度与护栏）", "Choose a Manager Archetype Preset")}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {MANAGER_BOT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`mgr-preset-${p.id}`}
                onClick={() => applyPreset(p)}
                className={`p-2.5 rounded-xl border text-left transition space-y-1 ${
                  presetId === p.id
                    ? "bg-[#EBF2FF] border-[#3370FF] ring-1 ring-[#3370FF]/20"
                    : "bg-[#FAFAFB] border-[#E5E6EB] hover:bg-white"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-[#1F2329] text-[12px]">
                    {p.emoji} {isEn ? p.nameEn : p.nameZh}
                  </span>
                  <span className="px-1.5 py-0.2 rounded bg-white border border-[#E5E6EB] text-[9.5px] text-[#3370FF] shrink-0">
                    {isEn ? p.badgeEn : p.badgeZh}
                  </span>
                </div>
                <div className="text-[10.5px] text-[#646A73] leading-snug">
                  {isEn ? p.taglineEn : p.taglineZh}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Identity & Model Brain */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <label className="space-y-1">
            <span className="text-[11px] text-[#646A73]">{tr("名称", "Name")}</span>
            <input
              required
              data-testid="new-mgr-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[#646A73]">{tr("职责头衔", "Role Title")}</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-[#646A73]">{tr("推理引擎", "Engine")}</span>
            <select
              data-testid="new-mgr-engine-select"
              value={engine}
              onChange={(e) => {
                const next = e.target.value as EngineType;
                setEngine(next);
                setModel(getDefaultModelForEngine(next, agyModels, codexModels, claudeModels));
              }}
              className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
            >
              <option value="antigravity">antigravity (agy)</option>
              <option value="codex">codex CLI</option>
              <option value="claude_code">Claude Code CLI</option>
              <option value="openai_compat">OpenAI API</option>
              <option value="mock">{tr("Mock 测试", "Mock")}</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[#646A73]">{tr("模型", "Model")}</span>
            <ModelSelector
              engine={engine}
              value={model}
              onChange={(m) => {
                setModel(m);
                const emb = engine === "antigravity" ? extractEmbeddedEffort(m) : null;
                if (emb) setEffort(emb);
              }}
              agyModels={agyModels}
              codexModels={codexModels}
              claudeModels={claudeModels}
              className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[#646A73]">{tr("思考强度", "Effort")}</span>
            <EffortSelector
              engine={engine}
              model={model}
              value={effort}
              onChange={(v) => v && setEffort(v)}
              codexModelEfforts={codexModelEfforts}
              className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
            />
          </label>
        </div>

        {/* Subordinates & Default Channel */}
        <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] space-y-2">
          <div className="text-[11.5px] font-semibold text-[#1F2329]">
            {tr("绑定下属执行团队与默认项目群", "Direct Subordinate Team & Default Channel")}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {agents.map((a) => {
              const picked = subIds.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    setSubIds((prev) =>
                      picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                    )
                  }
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
          <select
            value={defaultChannelId}
            onChange={(e) => setDefaultChannelId(e.target.value)}
            className="w-full h-8 px-2 rounded-lg bg-white border border-[#DEE0E3] text-[12px]"
          >
            <option value="">{tr("默认工作群：不固定（按次选择或一键拉新群）", "Default channel: None (choose per mission)")}</option>
            {groupChannels.map((c) => (
              <option key={c.id} value={c.id}>
                #{c.name}
                {!c.workspace_path?.trim() ? tr("（未绑工作区）", " (no workspace)") : ""}
              </option>
            ))}
          </select>
        </div>

        {/* Default Policy Row */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("默认自主度", "Default Autonomy")}</span>
              <select
                value={autonomy}
                onChange={(e) => setAutonomy(e.target.value as AutonomyLevelType)}
                className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
              >
                <option value="strict">{tr("步步汇报", "Strict")}</option>
                <option value="balanced">{tr("里程碑拍板", "Balanced")}</option>
                <option value="autonomous">{tr("全自动冲刺", "Autonomous")}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("强度模式", "Effort Policy")}</span>
              <select
                value={effortPolicy}
                onChange={(e) => setEffortPolicy(e.target.value as EffortPolicyType)}
                className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
              >
                <option value="auto">{tr("智能动态", "Smart Auto")}</option>
                <option value="manual">{tr("手动锁定", "Manual Fixed")}</option>
              </select>
            </label>
            {effortPolicy === "auto" ? (
              <label className="space-y-1">
                <span className="text-[11px] text-[#646A73]">{tr("强度上限", "Effort Cap")}</span>
                <select
                  value={effortCeiling}
                  onChange={(e) => setEffortCeiling(e.target.value as EffortType)}
                  className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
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
                  value={manualEffort}
                  onChange={(e) => setManualEffort(e.target.value as EffortType)}
                  className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
                >
                  {EFFORT_OPTIONS.map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("打回上限", "Max Rejects")}</span>
              <input
                type="number"
                min={0}
                max={6}
                value={maxRejectInput}
                onChange={(e) => setMaxRejectInput(e.target.value)}
                onBlur={() => {
                  const n = Number.parseInt(maxRejectInput, 10);
                  setMaxRejectInput(String(Number.isNaN(n) ? 2 : Math.max(0, Math.min(6, n))));
                }}
                className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("轮次上限", "Max Cycles")}</span>
              <input
                type="number"
                min={1}
                max={50}
                value={maxCyclesInput}
                onChange={(e) => setMaxCyclesInput(e.target.value)}
                onBlur={() => {
                  const n = Number.parseInt(maxCyclesInput, 10);
                  setMaxCyclesInput(String(Number.isNaN(n) ? 12 : Math.max(1, Math.min(50, n))));
                }}
                className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#646A73]">{tr("默认预算", "Token Budget")}</span>
              <input
                type="number"
                min={5000}
                max={20000000}
                step={1}
                value={tokenBudgetInput}
                onChange={(e) => setTokenBudgetInput(e.target.value)}
                onBlur={() => {
                  const n = Number.parseInt(tokenBudgetInput, 10);
                  setTokenBudgetInput(
                    String(Number.isNaN(n) ? 150000 : Math.max(5000, Math.min(20000000, n)))
                  );
                }}
                className="w-full h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-[12px] text-[#1F2329] pt-0.5">
            <input
              type="checkbox"
              data-testid="new-mgr-autohandoff-checkbox"
              checked={autoHandoff}
              onChange={(e) => setAutoHandoff(e.target.checked)}
              className="rounded accent-[#3370FF]"
            />
            {tr(
              "单任务连续打回超上限时，自动换另一位可写代码的下属接力重试一次再熔断",
              "Auto-handoff to another coding subordinate once when a task exceeds max rejections"
            )}
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] text-[#646A73]">{tr("专属管理人格与审查原则", "Management Persona Prompt")}</span>
          <textarea
            rows={3}
            value={personaPrompt}
            onChange={(e) => setPersonaPrompt(e.target.value)}
            className="w-full p-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white outline-none text-[12px]"
          />
        </label>

        {error && (
          <div className="px-3 py-2 rounded-lg bg-[#FEECEB] border border-[#F54A45]/30 text-[#D92D20] text-[12px] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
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
            data-testid="new-mgr-submit-btn"
            disabled={submitting || !name.trim()}
            className="px-4 py-1.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
          >
            <Bot className="w-3.5 h-3.5" />
            {submitting ? tr("创建中...", "Creating...") : tr("创建管理 Bot", "Create Manager Bot")}
          </button>
        </div>
      </form>
    </div>
  );
}
