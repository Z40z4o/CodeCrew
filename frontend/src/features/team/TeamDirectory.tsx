import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Download,
  FileCode2,
  MessageCircle,
  Pin,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { api } from "../../api";
import { useAppData } from "../../context/AppDataContext";
import { useTheme } from "../../context/ThemeContext";
import { useI18n } from "../../i18n";
import {
  EffortSelector,
  extractEmbeddedEffort,
  getDefaultModelForEngine,
  ModelSelector,
} from "../../components/ModelSelector";
import type {
  Agent,
  AutonomyLevelType,
  EffortPolicyType,
  EffortType,
  EngineType,
  ManagerBot,
  ManagerBotPromptDefaults,
  MemoryCategory,
  ReportStyleType,
} from "../../types";
import {
  MANAGER_BOT_PRESETS,
  type ManagerBotPreset,
} from "../../utils/missionTemplates";
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Modal,
  STUDIO_AVATAR_COLORS,
  STUDIO_EMOJI_PRESETS,
  StudioAvatar,
  studioInputCls,
  studioSelectCls,
  studioTextareaCls,
} from "../../ui/primitives";

const EFFORT_OPTIONS: EffortType[] = ["low", "medium", "high", "xhigh", "max"];

let _cachedPromptDefaults: ManagerBotPromptDefaults | null = null;
let _promptDefaultsPromise: Promise<ManagerBotPromptDefaults> | null = null;

function useManagerPromptDefaults(active: boolean): ManagerBotPromptDefaults | null {
  const [defaults, setDefaults] = useState<ManagerBotPromptDefaults | null>(_cachedPromptDefaults);
  useEffect(() => {
    if (!active || _cachedPromptDefaults) {
      if (_cachedPromptDefaults && !defaults) setDefaults(_cachedPromptDefaults);
      return;
    }
    let alive = true;
    if (!_promptDefaultsPromise) {
      _promptDefaultsPromise = api.getManagerPromptDefaults().then((d) => {
        _cachedPromptDefaults = d;
        return d;
      });
    }
    _promptDefaultsPromise
      .then((d) => {
        if (alive) setDefaults(d);
      })
      .catch(() => {
        _promptDefaultsPromise = null;
      });
    return () => {
      alive = false;
    };
  }, [active, defaults]);
  return defaults;
}

function normalizePromptOverride(draft: string, builtInDefault: string): string {
  const trimmed = draft.trim();
  const defTrimmed = builtInDefault.trim();
  if (!trimmed || (defTrimmed && trimmed === defTrimmed)) return "";
  return trimmed;
}

type ManagerPromptStage = "plan" | "review" | "pivot";

function ManagerStagePromptsEditor({
  defaults,
  planDraft,
  setPlanDraft,
  reviewDraft,
  setReviewDraft,
  pivotDraft,
  setPivotDraft,
  defaultExpanded = true,
  collapsible = false,
  testIdPrefix = "mgr-prompts",
}: {
  defaults: ManagerBotPromptDefaults | null;
  planDraft: string;
  setPlanDraft: (v: string) => void;
  reviewDraft: string;
  setReviewDraft: (v: string) => void;
  pivotDraft: string;
  setPivotDraft: (v: string) => void;
  defaultExpanded?: boolean;
  collapsible?: boolean;
  testIdPrefix?: string;
}) {
  const { tr } = useI18n();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [stage, setStage] = useState<ManagerPromptStage>("plan");

  const defPlan = defaults?.plan_prompt || "";
  const defReview = defaults?.review_prompt || "";
  const defPivot = defaults?.pivot_prompt || "";

  const planCustom = Boolean(normalizePromptOverride(planDraft, defPlan));
  const reviewCustom = Boolean(normalizePromptOverride(reviewDraft, defReview));
  const pivotCustom = Boolean(normalizePromptOverride(pivotDraft, defPivot));
  const customCount = (planCustom ? 1 : 0) + (reviewCustom ? 1 : 0) + (pivotCustom ? 1 : 0);

  const stages: Array<{
    id: ManagerPromptStage;
    label: string;
    hint: string;
    value: string;
    setValue: (v: string) => void;
    def: string;
    isCustom: boolean;
  }> = [
    {
      id: "plan",
      label: tr("任务拆解 (Plan)", "Planning (Plan)"),
      hint: tr(
        "控制大管家把大目标拆成 DAG 子任务、分派成员与设审核点的规则。",
        "Controls how the Manager Bot decomposes goals into DAG tasks, assignees & checkpoints."
      ),
      value: planDraft,
      setValue: setPlanDraft,
      def: defPlan,
      isCustom: planCustom,
    },
    {
      id: "review",
      label: tr("审查打回 (Review)", "Review & Reject"),
      hint: tr(
        "控制大管家审阅子任务 Git Diff 时何时通过、何时精准打回或升级给老板。",
        "Controls when the Manager Bot approves, rejects with line feedback, or escalates diffs."
      ),
      value: reviewDraft,
      setValue: setReviewDraft,
      def: defReview,
      isCustom: reviewCustom,
    },
    {
      id: "pivot",
      label: tr("中途改需求 (Pivot)", "Mid-flight Pivot"),
      hint: tr(
        "控制老板在执行中途追加/变更需求时，大管家如何评估影响并增改任务。",
        "Controls how the Manager Bot triages mid-flight requirement changes without breaking done work."
      ),
      value: pivotDraft,
      setValue: setPivotDraft,
      def: defPivot,
      isCustom: pivotCustom,
    },
  ];

  const activeStage = stages.find((s) => s.id === stage) || stages[0];

  return (
    <div
      data-testid={`${testIdPrefix}-section`}
      className="rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] overflow-hidden"
    >
      <div
        className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${
          collapsible ? "cursor-pointer hover:bg-[var(--bg-hover)] transition" : ""
        }`}
        onClick={collapsible ? () => setExpanded((v) => !v) : undefined}
        data-testid={`${testIdPrefix}-toggle`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {collapsible ? (
            expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
            )
          ) : (
            <FileCode2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          )}
          <span className="text-[12px] font-semibold text-[var(--ink-primary)] truncate">
            {tr("分阶段执行 Prompt（内置固定模板 · 支持随时改写）", "Stage Execution Prompts (Built-in + Editable)")}
          </span>
        </div>
        <Badge tone={customCount > 0 ? "accent" : "neutral"} data-testid={`${testIdPrefix}-summary-badge`}>
          {customCount > 0
            ? tr(`已自定义 ${customCount}/3`, `${customCount}/3 Custom`)
            : tr("全部使用内置默认", "All Built-in Defaults")}
        </Badge>
      </div>

      {expanded && (
        <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--border)] space-y-2.5">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)]">
            {stages.map((s) => {
              const selected = s.id === stage;
              return (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`${testIdPrefix}-tab-${s.id}`}
                  onClick={() => setStage(s.id)}
                  className={`h-7.5 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 transition ${
                    selected
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] border border-transparent"
                  }`}
                >
                  <span className="truncate">{s.label}</span>
                  {s.isCustom && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0"
                      title={tr("已自定义", "Customized")}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-[var(--ink-secondary)] leading-snug flex-1 min-w-[200px]">
              {activeStage.hint}
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              <Badge
                tone={activeStage.isCustom ? "accent" : "neutral"}
                data-testid={`${testIdPrefix}-status-${activeStage.id}`}
              >
                {activeStage.isCustom ? tr("已自定义覆盖", "Custom Override") : tr("内置固定默认", "Built-in Default")}
              </Badge>
              <button
                type="button"
                data-testid={`${testIdPrefix}-reset-${activeStage.id}`}
                disabled={!defaults || (!activeStage.isCustom && Boolean(activeStage.value.trim()))}
                onClick={() => activeStage.setValue(activeStage.def)}
                className="h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <RotateCcw className="w-3 h-3" />
                {tr("恢复默认", "Reset")}
              </button>
            </div>
          </div>

          <textarea
            rows={5}
            data-testid={`${testIdPrefix}-textarea-${activeStage.id}`}
            value={activeStage.value}
            onChange={(e) => activeStage.setValue(e.target.value)}
            placeholder={tr(
              "留空保存将自动回退到内置固定默认模板...",
              "Leave blank to automatically inherit the built-in default template..."
            )}
            className={`${studioTextareaCls} font-mono text-[12px] leading-relaxed`}
          />

          <p className="text-[10.5px] text-[var(--ink-muted)] leading-snug">
            {tr(
              "安全保护：团队成员名单、SPEC 契约、共同记忆与严格 JSON 输出格式由系统自动拼接，改写上方规则不会破坏自动解析；清空或点击「恢复默认」即无缝切回内置模板。",
              "Protected: team roster, SPEC, shared memory & strict JSON schema are appended automatically by backend, so editing rules here cannot break parsing."
            )}
          </p>
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   Main Team Directory View (Manager Bots | Specialists | Shared Memory)
   ========================================================================== */
export function TeamDirectory() {
  const { tr } = useI18n();
  const { nav, openTeam, managerBots, agents, memories, openNewManagerModal, openNewAgentModal } =
    useAppData();
  const tab = nav.teamTab;

  return (
    <div data-testid="team-directory" className="flex-1 overflow-y-auto">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-7 space-y-6 animate-studio-in">
        {/* Header + 3-Tab Switcher */}
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
              {tr("AI 团队与记忆中心", "AI Team & Shared Memory")}
            </h1>
            <p className="text-[13px] text-[var(--ink-secondary)]">
              {tr(
                "配置负责统筹的大管家、管理各位专职 AI 成员，并把你的个人习惯沉淀给整个团队。",
                "Configure dedicated Manager Bots, specialist teammates, and shared preferences across all projects."
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {tab === "managers" && (
              <Button
                variant="primary"
                data-testid="new-manager-bot-btn"
                onClick={() => openNewManagerModal("delivery")}
              >
                <Plus className="w-4 h-4" />
                {tr("新建大管家", "New Manager Bot")}
              </Button>
            )}
            {tab === "specialists" && (
              <Button
                variant="primary"
                data-testid="new-specialist-btn"
                onClick={() => openNewAgentModal(null)}
              >
                <Plus className="w-4 h-4" />
                {tr("招募新成员", "Add Specialist")}
              </Button>
            )}
          </div>
        </header>

        <div className="inline-flex p-1 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] text-[13px]">
          {[
            {
              id: "managers" as const,
              testId: "team-tab-managers",
              icon: Bot,
              zh: `专属大管家 (${managerBots.length})`,
              en: `Manager Bots (${managerBots.length})`,
            },
            {
              id: "specialists" as const,
              testId: "team-tab-specialists",
              icon: Users,
              zh: `专职成员 (${agents.length})`,
              en: `Specialists (${agents.length})`,
            },
            {
              id: "memory" as const,
              testId: "team-tab-memory",
              icon: Brain,
              zh: `共同记忆 (${memories.length})`,
              en: `Memory (${memories.length})`,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                onClick={() => openTeam(item.id)}
                className={`h-8 px-3.5 rounded-lg font-medium inline-flex items-center gap-1.5 transition ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tr(item.zh, item.en)}</span>
              </button>
            );
          })}
        </div>

        {tab === "managers" && <ManagerBotsSection />}
        {tab === "specialists" && <SpecialistsSection />}
        {tab === "memory" && <MemorySection />}
      </div>
    </div>
  );
}

/* ==========================================================================
   Section 1: Manager Bots Cards + Slide-over Editor Drawer
   ========================================================================== */
function ManagerBotsSection() {
  const { isEn, tr } = useI18n();
  const { isPro } = useTheme();
  const {
    managerBots,
    agents,
    agentMap,
    groupChannels,
    missions,
    health,
    nav,
    setSelectedManagerId,
    openNewManagerModal,
    openLaunchMissionModal,
    openProject,
    refreshGlobals,
    pushToast,
  } = useAppData();

  const [editingId, setEditingId] = useState<string | null>(null);
  const editingBot = useMemo(
    () => managerBots.find((b) => b.id === editingId) || null,
    [editingId, managerBots]
  );

  // If navigated directly with a specific selectedManagerId (from Ctrl+K, Home, or Autopilot), open its drawer
  useEffect(() => {
    if (nav.selectedManagerId && managerBots.some((b) => b.id === nav.selectedManagerId)) {
      setEditingId(nav.selectedManagerId);
      setSelectedManagerId("");
    }
  }, [managerBots, nav.selectedManagerId, setSelectedManagerId]);

  if (managerBots.length === 0) {
    return (
      <Card className="p-6 space-y-5">
        <EmptyState
          icon={<Bot className="w-6 h-6" />}
          title={tr("还没有专属大管家", "No Manager Bots Yet")}
          description={tr(
            "大管家是专门帮你拆目标、管进度、审成果的「项目总监」。挑一个管理风格模板一键创建：",
            "Manager Bots turn high-level goals into structured plans, delegate work, and review results. Pick a preset:"
          )}
        />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {MANAGER_BOT_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => openNewManagerModal(p.id)}
              className="p-4 rounded-2xl bg-[var(--bg-inset)] hover:bg-[var(--accent-soft)] border border-[var(--border)] hover:border-[var(--accent-border)] text-left transition space-y-1.5"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-[var(--ink-primary)]">
                  {p.emoji} {isEn ? p.nameEn : p.nameZh}
                </span>
                <Badge tone="accent">{isEn ? p.badgeEn : p.badgeZh}</Badge>
              </div>
              <p className="text-[12px] text-[var(--ink-secondary)]">
                {isEn ? p.taglineEn : p.taglineZh}
              </p>
            </button>
          ))}
        </div>
      </Card>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {managerBots.map((mb) => {
          const subs = mb.subordinate_agent_ids
            .map((id) => agentMap.get(id))
            .filter((x): x is Agent => Boolean(x));
          const autonomyLabel =
            mb.default_autonomy_level === "strict"
              ? tr("每步确认", "Strict")
              : mb.default_autonomy_level === "autonomous"
              ? tr("全权推进", "Autonomous")
              : tr("关键拍板", "Balanced");

          const customPromptCount =
            (mb.plan_prompt_override?.trim() ? 1 : 0) +
            (mb.review_prompt_override?.trim() ? 1 : 0) +
            (mb.pivot_prompt_override?.trim() ? 1 : 0);

          return (
            <Card
              key={mb.id}
              data-testid={`mgr-card-${mb.id}`}
              className="overflow-hidden flex flex-col justify-between hover:border-[var(--border-strong)] hover:-translate-y-0.5 transition-all"
            >
              <div className="h-1 w-full" style={{ backgroundColor: mb.avatar_color || "#0D9488" }} />
              <div className="p-4 flex-1 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-start gap-3">
                  <StudioAvatar
                    entity={{ name: mb.name, avatar_color: mb.avatar_color, avatar_url: mb.avatar_url }}
                    size="lg"
                    onlineDot
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <h3 className="text-[15px] font-semibold text-[var(--ink-primary)] truncate">
                        {mb.name}
                      </h3>
                      {mb.pending_checkpoints_count > 0 && (
                        <Badge tone="warn">⏳ {mb.pending_checkpoints_count}</Badge>
                      )}
                    </div>
                    <p className="text-[12px] text-[var(--ink-secondary)] truncate">{mb.title}</p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      <Badge tone="accent">{autonomyLabel}</Badge>
                      <Badge tone="neutral">
                        {isPro
                          ? `${mb.engine} · cap:${mb.default_effort_ceiling}`
                          : tr(`深度上限 ${mb.default_effort_ceiling}`, `Cap ${mb.default_effort_ceiling}`)}
                      </Badge>
                      {customPromptCount > 0 && (
                        <Badge tone="active" data-testid={`mgr-custom-prompt-badge-${mb.id}`}>
                          {tr(`定制 Prompt ×${customPromptCount}`, `Custom Prompt ×${customPromptCount}`)}
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>

                {mb.persona_prompt && (
                  <p className="text-[12px] text-[var(--ink-secondary)] line-clamp-2 leading-relaxed">
                    {mb.persona_prompt}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--ink-muted)] pt-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <div className="flex -space-x-1.5">
                      {(subs.length > 0 ? subs : agents).slice(0, 4).map((a) => (
                        <StudioAvatar key={a.id} entity={a} size="xs" ring title={a.name} />
                      ))}
                    </div>
                    <span className="truncate">
                      {subs.length > 0
                        ? tr(`固定带 ${subs.length} 人`, `${subs.length} bound`)
                        : tr("统筹全员", "All members")}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums shrink-0">
                    {tr(`${mb.total_missions_count} 目标`, `${mb.total_missions_count} missions`)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-[var(--border)]">
                <Button
                  variant="primary"
                  size="sm"
                  data-testid={`mgr-launch-${mb.id}`}
                  className="flex-1"
                  onClick={() => openLaunchMissionModal({ managerBotId: mb.id })}
                >
                  <Rocket className="w-3.5 h-3.5" />
                  {tr("交给他一个目标", "Assign Goal")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid={`mgr-edit-${mb.id}`}
                  onClick={() => {
                    setSelectedManagerId(mb.id);
                    setEditingId(mb.id);
                  }}
                >
                  {tr("配置", "Edit")}
                </Button>
              </div>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Edit Manager Bot Slide-Over Drawer */}
      <ManagerBotEditDrawer
        bot={editingBot}
        onClose={() => setEditingId(null)}
        agents={agents}
        groupChannels={groupChannels.filter((c) => !c.archived)}
        missions={missions}
        agyModels={health?.agy_models || []}
        codexModels={health?.codex_models || []}
        claudeModels={health?.claude_models || []}
        codexModelEfforts={health?.codex_model_efforts || {}}
        onSaved={async () => {
          await refreshGlobals();
          pushToast(tr("大管家配置已保存", "Manager Bot settings saved"), "success");
        }}
        onDeleted={async () => {
          setEditingId(null);
          await refreshGlobals();
          pushToast(tr("已删除该大管家", "Manager Bot deleted"), "info");
        }}
        onOpenMission={(chId, mid) => {
          setEditingId(null);
          openProject(chId, "autopilot", { missionId: mid });
        }}
      />
    </>
  );
}

function ManagerBotEditDrawer({
  bot,
  onClose,
  agents,
  groupChannels,
  missions,
  agyModels,
  codexModels,
  claudeModels,
  codexModelEfforts,
  onSaved,
  onDeleted,
  onOpenMission,
}: {
  bot: ManagerBot | null;
  onClose: () => void;
  agents: Agent[];
  groupChannels: Array<{ id: string; name: string; workspace_path: string }>;
  missions: Array<{ id: string; channel_id: string; manager_bot_id?: string; title: string; status: string; tasks_done: number; tasks_total: number }>;
  agyModels: string[];
  codexModels: string[];
  claudeModels: string[];
  codexModelEfforts: Record<string, EffortType[]>;
  onSaved: () => Promise<void>;
  onDeleted: () => Promise<void>;
  onOpenMission: (channelId: string, missionId: string) => void;
}) {
  const { tr } = useI18n();
  const promptDefaults = useManagerPromptDefaults(Boolean(bot));
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [avatarColor, setAvatarColor] = useState("#C85A32");
  const [avatarUrl, setAvatarUrl] = useState("emoji:🧭");
  const [engine, setEngine] = useState<EngineType>("antigravity");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState<EffortType>("low");
  const [reportStyle, setReportStyle] = useState<ReportStyleType>("concise");
  const [personaPrompt, setPersonaPrompt] = useState("");
  const [planPromptDraft, setPlanPromptDraft] = useState("");
  const [reviewPromptDraft, setReviewPromptDraft] = useState("");
  const [pivotPromptDraft, setPivotPromptDraft] = useState("");
  const [autonomy, setAutonomy] = useState<AutonomyLevelType>("balanced");
  const [effortPolicy, setEffortPolicy] = useState<EffortPolicyType>("auto");
  const [effortCeiling, setEffortCeiling] = useState<EffortType>("high");
  const [manualEffort, setManualEffort] = useState<EffortType>("medium");
  const [maxRejectInput, setMaxRejectInput] = useState("2");
  const [maxCyclesInput, setMaxCyclesInput] = useState("12");
  const [tokenBudgetInput, setTokenBudgetInput] = useState("150000");
  const [autoHandoff, setAutoHandoff] = useState(true);
  const [subIds, setSubIds] = useState<string[]>([]);
  const [defaultChannelId, setDefaultChannelId] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const prevIdRef = useRef<string>("");

  useEffect(() => {
    if (!bot) return;
    setName(bot.name);
    setTitle(bot.title);
    setAvatarColor(bot.avatar_color || "#C85A32");
    setAvatarUrl(bot.avatar_url || "emoji:🧭");
    setEngine(bot.engine);
    setModel(bot.model);
    setEffort(bot.reasoning_effort || "low");
    setReportStyle(bot.report_style || "concise");
    setPersonaPrompt(bot.persona_prompt || promptDefaults?.persona_prompt || "");
    setPlanPromptDraft(bot.plan_prompt_override?.trim() || promptDefaults?.plan_prompt || "");
    setReviewPromptDraft(bot.review_prompt_override?.trim() || promptDefaults?.review_prompt || "");
    setPivotPromptDraft(bot.pivot_prompt_override?.trim() || promptDefaults?.pivot_prompt || "");
    setAutonomy(bot.default_autonomy_level);
    setEffortPolicy(bot.default_effort_policy);
    setEffortCeiling(bot.default_effort_ceiling);
    setManualEffort(bot.default_manual_effort);
    setMaxRejectInput(String(bot.default_max_reject_per_task));
    setMaxCyclesInput(String(bot.default_max_cycles));
    setTokenBudgetInput(String(bot.default_token_budget));
    setAutoHandoff(Boolean(bot.default_auto_handoff));
    setSubIds(bot.subordinate_agent_ids || []);
    setDefaultChannelId(bot.default_channel_id || "");
    if (prevIdRef.current !== bot.id) {
      prevIdRef.current = bot.id;
      setSavedBanner(null);
      setErr(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot?.id, bot?.updated_at]);

  // Populate default stage prompts once defaults finish loading on first drawer open
  useEffect(() => {
    if (!bot || !promptDefaults) return;
    if (!personaPrompt && !bot.persona_prompt?.trim()) {
      setPersonaPrompt(promptDefaults.persona_prompt);
    }
    if (!planPromptDraft && !bot.plan_prompt_override?.trim()) {
      setPlanPromptDraft(promptDefaults.plan_prompt);
    }
    if (!reviewPromptDraft && !bot.review_prompt_override?.trim()) {
      setReviewPromptDraft(promptDefaults.review_prompt);
    }
    if (!pivotPromptDraft && !bot.pivot_prompt_override?.trim()) {
      setPivotPromptDraft(promptDefaults.pivot_prompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptDefaults]);

  const linkedMissions = useMemo(
    () => (bot ? missions.filter((m) => m.manager_bot_id === bot.id) : []),
    [bot, missions]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bot || !name.trim() || saving) return;
    const safeRej = Number.isNaN(parseInt(maxRejectInput, 10)) ? 2 : Math.max(0, Math.min(6, parseInt(maxRejectInput, 10)));
    const safeCyc = Number.isNaN(parseInt(maxCyclesInput, 10)) ? 12 : Math.max(1, Math.min(50, parseInt(maxCyclesInput, 10)));
    const safeBud = Number.isNaN(parseInt(tokenBudgetInput, 10)) ? 150000 : Math.max(5000, Math.min(20000000, parseInt(tokenBudgetInput, 10)));
    setSaving(true);
    setErr(null);
    try {
      await api.updateManagerBot(bot.id, {
        name: name.trim(),
        title: title.trim(),
        avatar_color: avatarColor,
        avatar_url: avatarUrl,
        engine,
        model: model.trim(),
        reasoning_effort: (engine === "antigravity" && extractEmbeddedEffort(model)) || effort,
        persona_prompt: !bot.persona_prompt?.trim()
          ? normalizePromptOverride(personaPrompt, promptDefaults?.persona_prompt || "")
          : personaPrompt.trim(),
        plan_prompt_override: normalizePromptOverride(planPromptDraft, promptDefaults?.plan_prompt || ""),
        review_prompt_override: normalizePromptOverride(reviewPromptDraft, promptDefaults?.review_prompt || ""),
        pivot_prompt_override: normalizePromptOverride(pivotPromptDraft, promptDefaults?.pivot_prompt || ""),
        report_style: reportStyle,
        default_autonomy_level: autonomy,
        default_effort_policy: effortPolicy,
        default_effort_ceiling: effortCeiling,
        default_manual_effort: manualEffort,
        default_max_reject_per_task: safeRej,
        default_max_cycles: safeCyc,
        default_token_budget: safeBud,
        default_auto_handoff: autoHandoff,
        subordinate_agent_ids: subIds,
        default_channel_id: defaultChannelId,
      });
      setSavedBanner(tr("配置已保存，新立项将自动继承以上策略。", "Saved! New missions inherit these defaults."));
      await onSaved();
    } catch (e2) {
      setErr(String(e2));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={Boolean(bot)}
      onClose={onClose}
      testId="manager-edit-drawer"
      width="w-full max-w-[540px]"
      title={
        bot && (
          <>
            <StudioAvatar entity={{ name: name || bot.name, avatar_color: avatarColor, avatar_url: avatarUrl }} size="sm" />
            <span className="truncate">{name || bot.name}</span>
          </>
        )
      }
      subtitle={tr("专属大管家身份、直属下属团队与默认护栏配置", "Configure identity, bound subordinates & default guardrails")}
    >
      {bot && (
        <form onSubmit={handleSave} className="space-y-4">
          {savedBanner && (
            <div
              data-testid="manager-save-banner"
              className="px-3 py-2 rounded-xl bg-[var(--success-soft)] border border-[var(--success-border)] text-[var(--success)] text-[12.5px] flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedBanner}</span>
            </div>
          )}
          {err && (
            <div className="px-3 py-2 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-border)] text-[var(--danger)] text-[12px]">
              {err}
            </div>
          )}

          {/* Avatar & Color */}
          <div className="p-3 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] flex flex-wrap items-center gap-3">
            <StudioAvatar entity={{ name: name || bot.name, avatar_color: avatarColor, avatar_url: avatarUrl }} size="lg" />
            <div className="flex-1 min-w-[200px] space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {STUDIO_AVATAR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAvatarColor(c)}
                    className={`w-5 h-5 rounded-full ${avatarColor === c ? "ring-2 ring-offset-2 ring-[var(--accent)]" : ""}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-1">
                {STUDIO_EMOJI_PRESETS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setAvatarUrl(`emoji:${em}`)}
                    className={`w-7 h-7 rounded-lg text-[14px] border flex items-center justify-center ${
                      avatarUrl === `emoji:${em}`
                        ? "bg-[var(--accent-soft)] border-[var(--accent)]"
                        : "bg-[var(--bg-surface)] border-[var(--border)]"
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("名称", "Name")}</span>
              <input required value={name} onChange={(e) => setName(e.target.value)} className={studioInputCls} />
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("头衔 / 专长", "Role Title")}</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className={studioInputCls} />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("推理引擎", "Engine")}</span>
              <select
                value={engine}
                onChange={(e) => {
                  const next = e.target.value as EngineType;
                  setEngine(next);
                  setModel(getDefaultModelForEngine(next, agyModels, codexModels, claudeModels));
                }}
                className={studioSelectCls}
              >
                <option value="antigravity">antigravity (agy)</option>
                <option value="codex">codex CLI</option>
                <option value="workbuddy">WorkBuddy CLI · 中国大陆</option><option value="claude_code">Claude Code CLI</option>
                <option value="openai_compat">OpenAI API</option>
                <option value="mock">Mock</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("模型", "Model")}</span>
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
                className={studioSelectCls}
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("思考深度", "Effort")}</span>
              <EffortSelector
                engine={engine}
                model={model}
                value={effort}
                onChange={(v) => v && setEffort(v)}
                codexModelEfforts={codexModelEfforts}
                className={studioSelectCls}
              />
            </label>
          </div>

          {/* Subordinates & Default Project */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] space-y-2.5">
            <div className="text-[12px] font-semibold text-[var(--ink-primary)]">
              {tr("绑定直属执行团队（留空则调度项目全员）", "Bound Direct Reports (blank = all members)")}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {agents.map((a) => {
                const picked = subIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      setSubIds((prev) => (picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]))
                    }
                    className={`px-2.5 py-1 rounded-full text-[11.5px] border inline-flex items-center gap-1 transition ${
                      picked
                        ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                        : "bg-[var(--bg-surface)] border-[var(--border)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    <span>{a.name}</span>
                    {a.can_execute_code && <span className="text-[10px] opacity-75">💻</span>}
                  </button>
                );
              })}
            </div>
            <select
              value={defaultChannelId}
              onChange={(e) => setDefaultChannelId(e.target.value)}
              className={studioSelectCls}
            >
              <option value="">{tr("默认项目：不固定（按次选择）", "Default project: None")}</option>
              {groupChannels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {!c.workspace_path?.trim() ? tr("（未绑目录）", " (no folder)") : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Governance Defaults */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] space-y-3">
            <div className="text-[12px] font-semibold text-[var(--ink-primary)]">
              {tr("默认管控策略与预算护栏", "Default Governance & Guardrails")}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("老板参与度", "Autonomy")}</span>
                <select
                  value={autonomy}
                  onChange={(e) => setAutonomy(e.target.value as AutonomyLevelType)}
                  className={studioSelectCls}
                >
                  <option value="strict">{tr("每步确认", "Strict")}</option>
                  <option value="balanced">{tr("关键拍板", "Balanced")}</option>
                  <option value="autonomous">{tr("全权推进", "Autonomous")}</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("汇报风格", "Report Style")}</span>
                <select
                  value={reportStyle}
                  onChange={(e) => setReportStyle(e.target.value as ReportStyleType)}
                  className={studioSelectCls}
                >
                  <option value="concise">{tr("简洁务实", "Concise")}</option>
                  <option value="executive">{tr("高管极简", "Executive")}</option>
                  <option value="detailed">{tr("详尽审计", "Detailed")}</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("强度调度", "Effort Mode")}</span>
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
                  {(engine==="workbuddy" ? ["minimal",...EFFORT_OPTIONS] : EFFORT_OPTIONS).map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("打回上限", "Max Rejects")}</span>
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
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("轮次上限", "Max Cycles")}</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={maxCyclesInput}
                  onChange={(e) => setMaxCyclesInput(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(maxCyclesInput, 10);
                    setMaxCyclesInput(String(Number.isNaN(n) ? 12 : Math.max(1, Math.min(50, n))));
                  }}
                  className={`${studioInputCls} font-mono`}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="space-y-1 flex-1 min-w-[160px]">
                <span className="text-[11px] text-[var(--ink-secondary)]">{tr("净 Token 预算上限", "Net Token Budget")}</span>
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
              <label className="inline-flex items-center gap-2 text-[12px] text-[var(--ink-primary)] pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoHandoff}
                  onChange={(e) => setAutoHandoff(e.target.checked)}
                  className="rounded accent-[var(--accent)]"
                />
                {tr("超限自动换人接力", "Auto-handoff on cap")}
              </label>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">
                {tr("管理原则与审查偏好（总控人设 Prompt）", "Management Persona Prompt")}
              </span>
              {promptDefaults && (
                <button
                  type="button"
                  data-testid="mgr-reset-persona-btn"
                  onClick={() => setPersonaPrompt(promptDefaults.persona_prompt)}
                  className="text-[11px] text-[var(--ink-muted)] hover:text-[var(--accent)] inline-flex items-center gap-1 transition"
                >
                  <RotateCcw className="w-3 h-3" />
                  {tr("恢复内置人设", "Reset Persona")}
                </button>
              )}
            </div>
            <textarea
              rows={3}
              data-testid="mgr-persona-textarea"
              value={personaPrompt}
              onChange={(e) => setPersonaPrompt(e.target.value)}
              placeholder={tr("留空保存将自动使用内置默认总控人设...", "Leave blank to use built-in default persona...")}
              className={studioTextareaCls}
            />
          </div>

          <ManagerStagePromptsEditor
            defaults={promptDefaults}
            planDraft={planPromptDraft}
            setPlanDraft={setPlanPromptDraft}
            reviewDraft={reviewPromptDraft}
            setReviewDraft={setReviewPromptDraft}
            pivotDraft={pivotPromptDraft}
            setPivotDraft={setPivotPromptDraft}
            defaultExpanded={true}
            collapsible={false}
            testIdPrefix="mgr-edit-prompts"
          />

          {linkedMissions.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold text-[var(--ink-primary)]">
                {tr(`历史负责目标 (${linkedMissions.length})`, `Missions Led (${linkedMissions.length})`)}
              </div>
              <div className="space-y-1.5">
                {linkedMissions.slice(0, 5).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOpenMission(m.channel_id, m.id)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--bg-inset)] hover:bg-[var(--bg-hover)] flex items-center justify-between text-[12px] text-left transition"
                  >
                    <span className="font-medium text-[var(--ink-primary)] truncate">{m.title}</span>
                    <span className="font-mono text-[11px] text-[var(--ink-muted)] shrink-0 ml-2">
                      {m.tasks_done}/{m.tasks_total}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border)]">
            <Button
              variant="danger"
              size="sm"
              onClick={async () => {
                if (!window.confirm(tr(`确定删除大管家「${bot.name}」吗？`, `Delete "${bot.name}"?`))) return;
                try {
                  await api.deleteManagerBot(bot.id);
                  await onDeleted();
                } catch (err2) {
                  setErr(String(err2));
                }
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {tr("删除", "Delete")}
            </Button>
            <Button type="submit" variant="primary" data-testid="manager-save-btn" disabled={saving || !name.trim()}>
              <Save className="w-3.5 h-3.5" />
              {saving ? tr("保存中...", "Saving...") : tr("保存配置", "Save Changes")}
            </Button>
          </div>
        </form>
      )}
    </Drawer>
  );
}

/* ==========================================================================
   Global New Manager Bot Modal
   ========================================================================== */
export function NewManagerBotModal() {
  const { isEn, tr } = useI18n();
  const {
    newManagerModal,
    closeNewManagerModal,
    agents,
    groupChannels,
    health,
    refreshGlobals,
    pushToast,
  } = useAppData();

  const agyModels = health?.agy_models || [];
  const codexModels = health?.codex_models || [];
  const claudeModels = health?.claude_models || [];
  const codexModelEfforts = health?.codex_model_efforts || {};
  const activeChannels = useMemo(() => groupChannels.filter((c) => !c.archived), [groupChannels]);

  const [presetId, setPresetId] = useState("delivery");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [avatarColor, setAvatarColor] = useState("#C85A32");
  const [avatarUrl, setAvatarUrl] = useState("emoji:🧭");
  const [engine, setEngine] = useState<EngineType>(agyModels.length > 0 ? "antigravity" : "codex");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState<EffortType>("low");
  const [reportStyle, setReportStyle] = useState<ReportStyleType>("concise");
  const [personaPrompt, setPersonaPrompt] = useState("");
  const [planPromptDraft, setPlanPromptDraft] = useState("");
  const [reviewPromptDraft, setReviewPromptDraft] = useState("");
  const [pivotPromptDraft, setPivotPromptDraft] = useState("");
  const promptDefaults = useManagerPromptDefaults(newManagerModal.open);
  const [autonomy, setAutonomy] = useState<AutonomyLevelType>("balanced");
  const [effortPolicy, setEffortPolicy] = useState<EffortPolicyType>("auto");
  const [effortCeiling, setEffortCeiling] = useState<EffortType>("medium");
  const [manualEffort, setManualEffort] = useState<EffortType>("medium");
  const [maxRejectInput, setMaxRejectInput] = useState("2");
  const [maxCyclesInput, setMaxCyclesInput] = useState("12");
  const [tokenBudgetInput, setTokenBudgetInput] = useState("150000");
  const [autoHandoff, setAutoHandoff] = useState(true);
  const [subIds, setSubIds] = useState<string[]>([]);
  const [defaultChannelId, setDefaultChannelId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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
    if (!newManagerModal.open) return;
    const defaultEng: EngineType = agyModels.length > 0 ? "antigravity" : "codex";
    setEngine(defaultEng);
    setModel(getDefaultModelForEngine(defaultEng, agyModels, codexModels, claudeModels));
    setEffort("low");
    setSubIds(agents.filter((a) => a.can_execute_code || /arch|架构/i.test(a.role_title)).map((a) => a.id));
    setDefaultChannelId(activeChannels.find((c) => Boolean(c.workspace_path?.trim()))?.id || "");
    setErr(null);
    setPlanPromptDraft(promptDefaults?.plan_prompt || "");
    setReviewPromptDraft(promptDefaults?.review_prompt || "");
    setPivotPromptDraft(promptDefaults?.pivot_prompt || "");
    const p =
      MANAGER_BOT_PRESETS.find((x) => x.id === (newManagerModal.preset || "delivery")) ||
      MANAGER_BOT_PRESETS[0];
    applyPreset(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newManagerModal.open, newManagerModal.preset]);

  useEffect(() => {
    if (!newManagerModal.open || !promptDefaults) return;
    if (!planPromptDraft) setPlanPromptDraft(promptDefaults.plan_prompt);
    if (!reviewPromptDraft) setReviewPromptDraft(promptDefaults.review_prompt);
    if (!pivotPromptDraft) setPivotPromptDraft(promptDefaults.pivot_prompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptDefaults]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    const safeRej = Number.isNaN(parseInt(maxRejectInput, 10)) ? 2 : Math.max(0, Math.min(6, parseInt(maxRejectInput, 10)));
    const safeCyc = Number.isNaN(parseInt(maxCyclesInput, 10)) ? 12 : Math.max(1, Math.min(50, parseInt(maxCyclesInput, 10)));
    const safeBud = Number.isNaN(parseInt(tokenBudgetInput, 10)) ? 150000 : Math.max(5000, Math.min(20000000, parseInt(tokenBudgetInput, 10)));
    setSubmitting(true);
    setErr(null);
    try {
      const created = await api.createManagerBot({
        name: name.trim(),
        title: title.trim() || tr("项目大管家", "Chief of Staff"),
        avatar_color: avatarColor,
        avatar_url: avatarUrl,
        engine,
        model: model.trim(),
        reasoning_effort: (engine === "antigravity" && extractEmbeddedEffort(model)) || effort,
        persona_prompt: personaPrompt.trim(),
        plan_prompt_override: normalizePromptOverride(planPromptDraft, promptDefaults?.plan_prompt || ""),
        review_prompt_override: normalizePromptOverride(reviewPromptDraft, promptDefaults?.review_prompt || ""),
        pivot_prompt_override: normalizePromptOverride(pivotPromptDraft, promptDefaults?.pivot_prompt || ""),
        report_style: reportStyle,
        default_autonomy_level: autonomy,
        default_effort_policy: effortPolicy,
        default_effort_ceiling: effortCeiling,
        default_manual_effort: manualEffort,
        default_max_reject_per_task: safeRej,
        default_max_cycles: safeCyc,
        default_auto_handoff: autoHandoff,
        default_token_budget: safeBud,
        subordinate_agent_ids: subIds,
        default_channel_id: defaultChannelId,
      });
      await refreshGlobals();
      closeNewManagerModal();
      pushToast(tr(`大管家「${created.name}」已就位`, `Manager Bot "${created.name}" created`), "success");
    } catch (e2) {
      setErr(String(e2));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={newManagerModal.open}
      onClose={closeNewManagerModal}
      zIndex="z-[60]"
      testId="new-manager-bot-modal"
      title={
        <>
          <Bot className="w-4.5 h-4.5 text-[var(--accent)]" />
          {tr("创建专属大管家（管理 Bot）", "Create Dedicated Manager Bot")}
        </>
      }
      subtitle={tr(
        "一次配好管理风格、直属下属团队与预算护栏，之后随时一键下发目标。",
        "Configure management persona, bound team & guardrails once — assign goals in 1 click."
      )}
    >
      <form onSubmit={handleSubmit} className="p-4 space-y-3">
        <div className="space-y-1.5">
          <div className="text-[11.5px] font-medium text-[var(--ink-secondary)] inline-flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            {tr("选一个管理风格模板", "Pick a Manager Archetype")}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {MANAGER_BOT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`mgr-preset-${p.id}`}
                onClick={() => applyPreset(p)}
                className={`p-3 rounded-xl border text-left transition space-y-1 ${
                  presetId === p.id
                    ? "bg-[var(--accent-soft)] border-[var(--accent)]"
                    : "bg-[var(--bg-inset)] border-[var(--border)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-[12.5px] text-[var(--ink-primary)]">
                    {p.emoji} {isEn ? p.nameEn : p.nameZh}
                  </span>
                  <Badge tone="neutral">{isEn ? p.badgeEn : p.badgeZh}</Badge>
                </div>
                <div className="text-[11px] text-[var(--ink-secondary)] leading-snug">
                  {isEn ? p.taglineEn : p.taglineZh}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("名称", "Name")} *</span>
            <input
              required
              data-testid="new-mgr-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={studioInputCls}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("职责头衔", "Role Title")}</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className={studioInputCls} />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="space-y-1">
            <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("推理引擎", "Engine")}</span>
            <select
              data-testid="new-mgr-engine-select"
              value={engine}
              onChange={(e) => {
                const next = e.target.value as EngineType;
                setEngine(next);
                setModel(getDefaultModelForEngine(next, agyModels, codexModels, claudeModels));
              }}
              className={studioSelectCls}
            >
              <option value="antigravity">antigravity (agy)</option>
              <option value="codex">codex CLI</option>
              <option value="workbuddy">WorkBuddy CLI · 中国大陆</option><option value="claude_code">Claude Code CLI</option>
              <option value="openai_compat">OpenAI API</option>
              <option value="mock">Mock</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("模型", "Model")}</span>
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
              className={studioSelectCls}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("思考深度", "Effort")}</span>
            <EffortSelector
              engine={engine}
              model={model}
              value={effort}
              onChange={(v) => v && setEffort(v)}
              codexModelEfforts={codexModelEfforts}
              className={studioSelectCls}
            />
          </label>
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] space-y-2.5">
          <div className="text-[12px] font-semibold text-[var(--ink-primary)]">
            {tr("直属执行团队与默认项目", "Direct Subordinates & Default Project")}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {agents.map((a) => {
              const picked = subIds.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    setSubIds((prev) => (picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]))
                  }
                  className={`px-2.5 py-1 rounded-full text-[11.5px] border inline-flex items-center gap-1 transition ${
                    picked
                      ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                      : "bg-[var(--bg-surface)] border-[var(--border)] text-[var(--ink-secondary)]"
                  }`}
                >
                  <span>{a.name}</span>
                  {a.can_execute_code && <span className="text-[10px]">💻</span>}
                </button>
              );
            })}
          </div>
          <select
            value={defaultChannelId}
            onChange={(e) => setDefaultChannelId(e.target.value)}
            className={studioSelectCls}
          >
            <option value="">{tr("默认项目：不固定", "Default project: None")}</option>
            {activeChannels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--ink-secondary)]">{tr("默认参与度", "Autonomy")}</span>
            <select
              value={autonomy}
              onChange={(e) => setAutonomy(e.target.value as AutonomyLevelType)}
              className={studioSelectCls}
            >
              <option value="strict">{tr("每步确认", "Strict")}</option>
              <option value="balanced">{tr("关键拍板", "Balanced")}</option>
              <option value="autonomous">{tr("全权推进", "Autonomous")}</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--ink-secondary)]">{tr("强度模式", "Effort Policy")}</span>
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
              {(engine==="workbuddy" ? ["minimal",...EFFORT_OPTIONS] : EFFORT_OPTIONS).map((lv) => (
                <option key={lv} value={lv}>
                  {lv}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--ink-secondary)]">{tr("打回上限", "Max Rejects")}</span>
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
            <span className="text-[11px] text-[var(--ink-secondary)]">{tr("轮次上限", "Max Cycles")}</span>
            <input
              type="number"
              min={1}
              max={50}
              value={maxCyclesInput}
              onChange={(e) => setMaxCyclesInput(e.target.value)}
              onBlur={() => {
                const n = parseInt(maxCyclesInput, 10);
                setMaxCyclesInput(String(Number.isNaN(n) ? 12 : Math.max(1, Math.min(50, n))));
              }}
              className={`${studioInputCls} font-mono`}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--ink-secondary)]">{tr("默认预算", "Token Budget")}</span>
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
        </div>

        <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-primary)] cursor-pointer">
          <input
            type="checkbox"
            data-testid="new-mgr-autohandoff-checkbox"
            checked={autoHandoff}
            onChange={(e) => setAutoHandoff(e.target.checked)}
            className="rounded accent-[var(--accent)]"
          />
          {tr("单任务返工超限时自动换另一位成员接力重试一次", "Auto-handoff to another coder on reject cap")}
        </label>

        <label className="block space-y-1">
          <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("管理原则与审查标准", "Management Persona")}</span>
          <textarea
            rows={2}
            value={personaPrompt}
            onChange={(e) => setPersonaPrompt(e.target.value)}
            className={studioTextareaCls}
          />
        </label>

        <ManagerStagePromptsEditor
          defaults={promptDefaults}
          planDraft={planPromptDraft}
          setPlanDraft={setPlanPromptDraft}
          reviewDraft={reviewPromptDraft}
          setReviewDraft={setReviewPromptDraft}
          pivotDraft={pivotPromptDraft}
          setPivotDraft={setPivotPromptDraft}
          defaultExpanded={false}
          collapsible={true}
          testIdPrefix="new-mgr-prompts"
        />

        {err && (
          <div className="px-3 py-2 rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] text-[12px]">{err}</div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
          <Button variant="ghost" onClick={closeNewManagerModal}>
            {tr("取消", "Cancel")}
          </Button>
          <Button type="submit" variant="primary" data-testid="new-mgr-submit-btn" disabled={submitting || !name.trim()}>
            <Bot className="w-3.5 h-3.5" />
            {submitting ? tr("创建中...", "Creating...") : tr("创建大管家", "Create Manager Bot")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ==========================================================================
   Section 2: AI Specialists Grid + Team Preset Export/Import + Edit Drawer
   ========================================================================== */
function SpecialistsSection() {
  const { tr } = useI18n();
  const {
    agents,
    health,
    openDm,
    deleteAgent,
    refreshGlobals,
    pushToast,
  } = useAppData();

  const [editing, setEditing] = useState<Agent | null>(null);
  const [saving, setSaving] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const agyModels = health?.agy_models || [];
  const codexModels = health?.codex_models || [];
  const claudeModels = health?.claude_models || [];
  const codexModelEfforts = health?.codex_model_efforts || {};

  const handleExport = async () => {
    try {
      const preset = await api.exportTeamPreset();
      const blob = new Blob([JSON.stringify(preset, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "codecrew-team-preset.json";
      a.click();
      URL.revokeObjectURL(url);
      pushToast(tr("已导出团队角色预设 JSON", "Exported team preset JSON"), "success");
    } catch (e) {
      pushToast(String(e), "danger");
    }
  };

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.importTeamPreset(parsed);
      await refreshGlobals();
      pushToast(
        tr(`已导入团队预设：新增 ${res.created}，更新 ${res.updated}`, `Imported preset: +${res.created} / ~${res.updated}`),
        "success"
      );
    } catch (e) {
      pushToast(tr(`导入失败：${String(e)}`, `Import failed: ${String(e)}`), "danger");
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    try {
      await api.updateAgent(editing.id, {
        name: editing.name,
        role_title: editing.role_title,
        avatar_color: editing.avatar_color,
        avatar_url: editing.avatar_url ?? "",
        system_prompt: editing.system_prompt,
        engine: editing.engine,
        model: editing.model,
        reasoning_effort: editing.reasoning_effort,
        can_execute_code: editing.can_execute_code,
        allow_native_skills: editing.allow_native_skills,
      });
      await refreshGlobals();
      setEditing(null);
      pushToast(tr("成员配置已保存", "Specialist saved"), "success");
    } catch (err) {
      pushToast(String(err), "danger");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12.5px] text-[var(--ink-secondary)]">
          {tr("团队成员可在项目协作室并肩工作，也可随时发起 1v1 私聊。", "Teammates collaborate in projects and support private 1-on-1 chat.")}
        </span>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="secondary" onClick={handleExport}>
            <Download className="w-3.5 h-3.5" />
            {tr("导出团队配置", "Export Preset")}
          </Button>
          <Button size="xs" variant="secondary" onClick={() => importFileRef.current?.click()}>
            <Upload className="w-3.5 h-3.5" />
            {tr("导入配置", "Import")}
          </Button>
          <input
            ref={importFileRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImport(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {agents.map((ag) => (
          <Card key={ag.id} className="overflow-hidden flex flex-col justify-between hover:border-[var(--border-strong)] hover:-translate-y-0.5 transition-all">
            <div className="h-1 w-full" style={{ backgroundColor: ag.avatar_color || "#0D9488" }} />
            <div className="p-4 flex-1 flex flex-col justify-between gap-3.5">
            <div className="space-y-2.5">
              <div className="flex items-start gap-3">
                <StudioAvatar entity={ag} size="lg" onlineDot />
                <div className="min-w-0 flex-1">
                  <h3 className="text-[15px] font-semibold text-[var(--ink-primary)] truncate">
                    {ag.name}
                  </h3>
                  <p className="text-[12px] text-[var(--ink-secondary)] truncate">{ag.role_title}</p>
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    <Badge tone="neutral">{ag.engine}</Badge>
                    {ag.can_execute_code && <Badge tone="success">{tr("可写代码", "Code")}</Badge>}
                    {ag.allow_native_skills && <Badge tone="active">{tr("插件技能", "Skills")}</Badge>}
                  </div>
                </div>
              </div>
              <p className="text-[12px] text-[var(--ink-muted)] font-mono truncate">
                {ag.model || "default"} · {ag.reasoning_effort}
              </p>
            </div>

            <div className="flex items-center gap-2 pt-3 border-t border-[var(--border)]">
              <Button size="sm" variant="soft" className="flex-1" onClick={() => openDm(ag.id)}>
                <MessageCircle className="w-3.5 h-3.5" />
                {tr("1v1 私聊", "Direct Chat")}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setEditing({ ...ag })}>
                {tr("配置", "Edit")}
              </Button>
            </div>
            </div>
          </Card>
        ))}
      </div>

      <Drawer
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={
          editing && (
            <>
              <StudioAvatar entity={editing} size="sm" />
              <span>{editing.name}</span>
            </>
          )
        }
        subtitle={tr("调整模型、思考深度、角色提示词与头像", "Tune model, effort, prompt & avatar")}
      >
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <div className="p-3 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] flex flex-wrap items-center gap-3">
              <StudioAvatar entity={editing} size="lg" />
              <div className="flex-1 min-w-[200px] space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {STUDIO_AVATAR_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setEditing({ ...editing, avatar_color: c })}
                      className={`w-5 h-5 rounded-full ${editing.avatar_color === c ? "ring-2 ring-offset-2 ring-[var(--accent)]" : ""}`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {STUDIO_EMOJI_PRESETS.slice(0, 6).map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setEditing({ ...editing, avatar_url: `emoji:${em}` })}
                      className="w-6 h-6 rounded bg-[var(--bg-surface)] border border-[var(--border)] text-[13px]"
                    >
                      {em}
                    </button>
                  ))}
                  <Button size="xs" variant="secondary" onClick={() => avatarInputRef.current?.click()}>
                    {tr("上传图片", "Upload")}
                  </Button>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const reader = new FileReader();
                      reader.onload = async () => {
                        const updated = await api.uploadAgentAvatar(editing.id, String(reader.result || ""));
                        setEditing(updated);
                        await refreshGlobals();
                      };
                      reader.readAsDataURL(f);
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("名称", "Name")}</span>
                <input
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className={studioInputCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("职责", "Role")}</span>
                <input
                  value={editing.role_title}
                  onChange={(e) => setEditing({ ...editing, role_title: e.target.value })}
                  className={studioInputCls}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("引擎", "Engine")}</span>
                <select
                  value={editing.engine}
                  onChange={(e) => {
                    const eng = e.target.value as EngineType;
                    setEditing({
                      ...editing,
                      engine: eng,
                      model: getDefaultModelForEngine(eng, agyModels, codexModels, claudeModels),
                    });
                  }}
                  className={studioSelectCls}
                >
                  <option value="antigravity">antigravity (agy)</option>
                  <option value="codex">codex CLI</option>
                  <option value="workbuddy">WorkBuddy CLI · 中国大陆</option><option value="claude_code">Claude Code CLI</option>
                  <option value="openai_compat">OpenAI API</option>
                  <option value="mock">Mock</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("模型", "Model")}</span>
                <ModelSelector
                  engine={editing.engine}
                  value={editing.model}
                  onChange={(val) => {
                    const emb = editing.engine === "antigravity" ? extractEmbeddedEffort(val) : null;
                    setEditing({ ...editing, model: val, reasoning_effort: emb || editing.reasoning_effort });
                  }}
                  agyModels={agyModels}
                  codexModels={codexModels}
                  claudeModels={claudeModels}
                  className={studioSelectCls}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("思考深度", "Effort")}</span>
                <EffortSelector
                  engine={editing.engine}
                  model={editing.model}
                  value={editing.reasoning_effort}
                  onChange={(val) => val && setEditing({ ...editing, reasoning_effort: val })}
                  codexModelEfforts={codexModelEfforts}
                  className={studioSelectCls}
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("角色提示词", "System Prompt")}</span>
              <textarea
                rows={4}
                value={editing.system_prompt}
                onChange={(e) => setEditing({ ...editing, system_prompt: e.target.value })}
                className={studioTextareaCls}
              />
            </label>

            <div className="space-y-2 text-[12.5px]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.can_execute_code}
                  onChange={(e) => setEditing({ ...editing, can_execute_code: e.target.checked })}
                  className="rounded accent-[var(--accent)]"
                />
                {tr("允许通过 CLI 改代码文件", "Allow executing code tasks via CLI")}
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.allow_native_skills}
                  onChange={(e) => setEditing({ ...editing, allow_native_skills: e.target.checked })}
                  className="rounded accent-[var(--accent)]"
                />
                {tr("允许调用本机 Skills / 插件", "Allow native CLI skills & plugins")}
              </label>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-[var(--border)]">
              <Button
                variant="danger"
                size="sm"
                onClick={async () => {
                  const deleted = await deleteAgent(editing.id);
                  if (deleted) setEditing(null);
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {tr("移除成员", "Remove")}
              </Button>
              <Button type="submit" variant="primary" disabled={saving}>
                <Save className="w-3.5 h-3.5" />
                {saving ? tr("保存中...", "Saving...") : tr("保存配置", "Save")}
              </Button>
            </div>
          </form>
        )}
      </Drawer>
    </div>
  );
}

/* ==========================================================================
   Section 3: Shared Memory Library
   ========================================================================== */
function MemorySection() {
  const { tr } = useI18n();
  const { memories, agents, groupChannels, agentMap, refreshGlobals, pushToast } = useAppData();

  const [scope, setScope] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newCat, setNewCat] = useState<MemoryCategory>("workflow");
  const [newAgentId, setNewAgentId] = useState("");
  const [newPinned, setNewPinned] = useState(true);
  const [extractChannelId, setExtractChannelId] = useState(groupChannels[0]?.id || "");
  const [extracting, setExtracting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      if (scope === "global" && m.agent_id) return false;
      if (scope !== "all" && scope !== "global" && m.agent_id !== scope) return false;
      if (q && !m.content.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [memories, scope, search]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    try {
      await api.createMemory({
        category: newCat,
        content: newContent.trim(),
        agent_id: newAgentId,
        pinned: newPinned,
      });
      setNewContent("");
      await refreshGlobals();
      pushToast(tr("已写入长期记忆", "Memory saved"), "success");
    } catch (err) {
      pushToast(String(err), "danger");
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <form onSubmit={handleAdd} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <input
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder={tr("教团队记住一条习惯或红线，例如：回复一律简洁中文、前端统一使用暖纸风格...", "Add a preference or guardrail for your AI team...")}
            className={`${studioInputCls} md:col-span-6`}
          />
          <select
            value={newCat}
            onChange={(e) => setNewCat(e.target.value as MemoryCategory)}
            className={`${studioSelectCls} md:col-span-2`}
          >
            <option value="workflow">{tr("工作流", "Workflow")}</option>
            <option value="style">{tr("风格偏好", "Style")}</option>
            <option value="tech">{tr("技术栈", "Tech")}</option>
            <option value="taboo">{tr("避坑红线", "Taboo")}</option>
            <option value="general">{tr("通用", "General")}</option>
          </select>
          <select
            value={newAgentId}
            onChange={(e) => setNewAgentId(e.target.value)}
            className={`${studioSelectCls} md:col-span-2`}
          >
            <option value="">{tr("全员共享", "All Team")}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {tr(`仅 ${a.name}`, `Only ${a.name}`)}
              </option>
            ))}
          </select>
          <Button type="submit" variant="primary" size="md" className="md:col-span-2" disabled={!newContent.trim()}>
            <Plus className="w-4 h-4" />
            {tr("记住", "Save")}
          </Button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)] text-[12px]">
          <label className="inline-flex items-center gap-1.5 text-[var(--ink-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={newPinned}
              onChange={(e) => setNewPinned(e.target.checked)}
              className="rounded accent-[var(--accent)]"
            />
            {tr("置顶为高优先级规则（每次自动携带）", "Pin as high-priority rule")}
          </label>

          {groupChannels.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={extractChannelId}
                onChange={(e) => setExtractChannelId(e.target.value)}
                className={`${studioSelectCls} !w-auto !h-7.5 text-[11.5px]`}
              >
                {groupChannels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <Button
                size="xs"
                variant="secondary"
                disabled={extracting || !extractChannelId}
                onClick={async () => {
                  setExtracting(true);
                  try {
                    const res = await api.extractMemories(extractChannelId);
                    await refreshGlobals();
                    pushToast(
                      tr(`已从聊天中提炼 ${res.extracted_count} 条记忆`, `Extracted ${res.extracted_count} memories`),
                      "success"
                    );
                  } catch (err) {
                    pushToast(String(err), "danger");
                  } finally {
                    setExtracting(false);
                  }
                }}
              >
                <Compass className="w-3.5 h-3.5" />
                {extracting ? tr("提炼中...", "Extracting...") : tr("自动提炼记忆", "Extract")}
              </Button>
            </div>
          )}
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "all", label: tr("全部", "All") },
            { id: "global", label: tr("全员共享", "Global") },
            ...agents.map((a) => ({ id: a.id, label: a.name })),
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setScope(f.id)}
              className={`px-3 py-1 rounded-full text-[12px] border transition ${
                scope === f.id
                  ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                  : "bg-[var(--bg-surface)] border-[var(--border)] text-[var(--ink-secondary)]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative w-56">
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr("搜索记忆关键词...", "Filter memories...")}
            className={`${studioInputCls} !h-8 pl-8 text-[12px]`}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filtered.map((m) => (
          <Card key={m.id} className="p-3.5 flex flex-col justify-between gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="neutral">{m.category}</Badge>
                <Badge tone={m.agent_id ? "active" : "accent"}>
                  {m.agent_id ? agentMap.get(m.agent_id)?.name || m.agent_id : tr("全员共享", "Global")}
                </Badge>
                {m.pinned && <Badge tone="warn">📌 {tr("置顶", "Pinned")}</Badge>}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  title={m.pinned ? tr("取消置顶", "Unpin") : tr("置顶", "Pin")}
                  onClick={async () => {
                    try {
                      await api.updateMemory(m.id, { pinned: !m.pinned });
                      await refreshGlobals();
                    } catch (err) {
                      pushToast(String(err), "danger");
                    }
                  }}
                  className={`p-1 rounded-lg hover:bg-[var(--bg-hover)] ${
                    m.pinned ? "text-[var(--warn)]" : "text-[var(--ink-muted)]"
                  }`}
                >
                  <Pin className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title={tr("删除", "Delete")}
                  onClick={async () => {
                    try {
                      await api.deleteMemory(m.id);
                      await refreshGlobals();
                    } catch (err) {
                      pushToast(String(err), "danger");
                    }
                  }}
                  className="p-1 rounded-lg hover:bg-[var(--danger-soft)] text-[var(--ink-muted)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <p className="text-[13px] text-[var(--ink-primary)] leading-relaxed whitespace-pre-wrap">
              {m.content}
            </p>
          </Card>
        ))}
      </div>
    </div>
  );
}
