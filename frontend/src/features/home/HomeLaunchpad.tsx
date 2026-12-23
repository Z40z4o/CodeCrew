import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookmarkCheck,
  Bot,
  CheckCircle2,
  Compass,
  FolderKanban,
  GitBranch,
  MessageSquare,
  Plus,
  Rocket,
  Send,
  ShieldAlert,
  Sparkles,
  Zap,
} from "lucide-react";
import { api } from "../../api";
import { useAppData } from "../../context/AppDataContext";
import { useTheme } from "../../context/ThemeContext";
import { useI18n } from "../../i18n";
import type { MissionCheckpoint, MissionDetail } from "../../types";
import { MISSION_TEMPLATES } from "../../utils/missionTemplates";
import { Badge, Button, Card, EmptyState, StudioAvatar, studioSelectCls } from "../../ui/primitives";

function greetingByHour(tr: (zh: string, en: string) => string): string {
  const h = new Date().getHours();
  if (h < 12) return tr("早上好，今天想让团队推进什么？", "Good morning — what shall your team build today?");
  if (h < 18) return tr("下午好，今天想让团队推进什么？", "Good afternoon — what shall your team ship next?");
  return tr("晚上好，给团队交代一个目标吧", "Good evening — hand off a goal to your team");
}

export function HomeLaunchpad() {
  const { isEn, tr } = useI18n();
  const { isPro } = useTheme();
  const {
    groupChannels,
    agents,
    managerBots,
    missions,
    missionVersion,
    usage,
    agentMap,
    channelMap,
    runningChannels,
    openProject,
    openTeam,
    setNewGroupOpen,
    openLaunchMissionModal,
    refreshGlobals,
    pushToast,
  } = useAppData();

  const activeProjects = useMemo(() => groupChannels.filter((c) => !c.archived), [groupChannels]);
  const [heroMode, setHeroMode] = useState<"autopilot" | "discuss">("autopilot");
  const [heroInput, setHeroInput] = useState("");
  const [heroProjectId, setHeroProjectId] = useState<string>("");
  const [heroManagerId, setHeroManagerId] = useState<string>("");
  const [launching, setLaunching] = useState(false);

  // Pending checkpoints fetched across all missions with pending_checkpoints > 0
  const [pendingDetails, setPendingDetails] = useState<MissionDetail[]>([]);
  const [cpSelectedOpt, setCpSelectedOpt] = useState<Record<string, string>>({});
  const [cpNote, setCpNote] = useState<Record<string, string>>({});
  const [cpRemember, setCpRemember] = useState<Record<string, boolean>>({});
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  useEffect(() => {
    if (!heroProjectId && activeProjects.length > 0) {
      setHeroProjectId(activeProjects[0].id);
    }
  }, [activeProjects, heroProjectId]);

  useEffect(() => {
    if (!heroManagerId && managerBots.length > 0) {
      setHeroManagerId(managerBots[0].id);
    }
  }, [heroManagerId, managerBots]);

  const missionsWithPending = useMemo(
    () => missions.filter((m) => m.pending_checkpoints > 0),
    [missions]
  );

  useEffect(() => {
    let cancelled = false;
    if (missionsWithPending.length === 0) {
      setPendingDetails([]);
      return;
    }
    Promise.all(missionsWithPending.slice(0, 6).map((m) => api.getMission(m.id).catch(() => null)))
      .then((res) => {
        if (!cancelled) {
          setPendingDetails(res.filter((d): d is MissionDetail => Boolean(d)));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [missionsWithPending, missionVersion]);

  const flatPendingCheckpoints = useMemo(() => {
    const out: Array<{ mission: MissionDetail; cp: MissionCheckpoint }> = [];
    for (const m of pendingDetails) {
      for (const cp of m.checkpoints) {
        if (cp.status === "pending") out.push({ mission: m, cp });
      }
    }
    return out;
  }, [pendingDetails]);

  const totalIn = usage?.totals.est_input_tokens ?? 0;
  const totalCache = usage?.totals.cache_read_tokens ?? 0;
  const cachePct = totalIn > 0 ? Math.min(99, Math.round((totalCache / totalIn) * 100)) : 0;
  const runningAutopilotCount = missions.filter(
    (m) => m.status === "planning" || m.status === "running"
  ).length;

  const handleHeroSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = heroInput.trim();
    if (!text || launching) return;

    if (heroMode === "discuss") {
      const targetId = heroProjectId || activeProjects[0]?.id;
      if (!targetId) {
        setNewGroupOpen(true);
        return;
      }
      setLaunching(true);
      try {
        await api.sendMessage(targetId, { content: text });
        setHeroInput("");
        openProject(targetId, "discuss");
      } catch (err) {
        pushToast(tr(`发送失败：${String(err)}`, `Send failed: ${String(err)}`), "danger");
      } finally {
        setLaunching(false);
      }
      return;
    }

    // Autopilot mode: open LaunchMissionModal prefilled with user's exact goal & title
    const shortTitle = text.split(/\r?\n/)[0].slice(0, 40);
    openLaunchMissionModal({
      channelId: heroProjectId === "__new__" ? null : heroProjectId || null,
      managerBotId: heroManagerId || managerBots[0]?.id || null,
      initialTitle: shortTitle,
      initialGoal: text,
    });
    setHeroInput("");
  };

  const handleResolveCheckpoint = async (mission: MissionDetail, cp: MissionCheckpoint) => {
    if (resolvingId) return;
    const defaultOpt = cp.options.find((o) => o.recommended)?.id || cp.options[0]?.id || "approve";
    const chosen = cpSelectedOpt[cp.id] || defaultOpt;
    setResolvingId(cp.id);
    try {
      await api.resolveCheckpoint(mission.id, cp.id, {
        selected_option_id: chosen,
        boss_note: (cpNote[cp.id] || "").trim(),
        remember_preference: Boolean(cpRemember[cp.id]),
      });
      pushToast(
        cpRemember[cp.id]
          ? tr("已拍板推进，并记住你的偏好到团队记忆库", "Decision applied & preference saved to Memory")
          : tr("已拍板，大管家正在继续推进", "Decision applied — Manager Bot resuming"),
        "success"
      );
      await refreshGlobals();
    } catch (err) {
      pushToast(tr(`拍板失败：${String(err)}`, `Failed: ${String(err)}`), "danger");
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div data-testid="home-launchpad" className="flex-1 overflow-y-auto">
      <div className="max-w-5xl mx-auto px-5 sm:px-8 py-8 sm:py-10 space-y-8 animate-studio-in">
        {/* Hero Greeting & Live Studio Pulse */}
        <header className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <Badge tone="accent">
              <Sparkles className="w-3 h-3" />
              {tr("AI 协作工作台", "AI Studio Desk")}
            </Badge>
            {flatPendingCheckpoints.length > 0 && (
              <Badge tone="warn">
                <ShieldAlert className="w-3 h-3" />
                {tr(`${flatPendingCheckpoints.length} 项等你拍板`, `${flatPendingCheckpoints.length} awaiting sign-off`)}
              </Badge>
            )}
            {runningAutopilotCount > 0 && (
              <Badge tone="active">
                <Compass className="w-3 h-3" />
                {tr(`${runningAutopilotCount} 个大目标推进中`, `${runningAutopilotCount} autopilot active`)}
              </Badge>
            )}
            {cachePct > 0 && (
              <Badge tone="success">
                {tr(`缓存已省 ${cachePct}% 额度`, `${cachePct}% saved via cache`)}
              </Badge>
            )}
          </div>
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.025em] text-[var(--ink-primary)] leading-tight">
            {greetingByHour(tr)}
          </h1>
          <p className="text-[13.5px] text-[var(--ink-secondary)] max-w-2xl">
            {tr(
              "不用懂复杂工程流程：写下你的想法，交给专属大管家自动拆任务、写代码、自检交付，只在关键节点找你拍板。",
              "Describe what you want in plain words. Hand it to a Manager Bot to plan, build, verify, and pause only for key decisions."
            )}
          </p>
        </header>

        {/* Command Hero Composer */}
        <Card className="p-4 sm:p-5 border-[var(--border-strong)]">
          <form onSubmit={handleHeroSubmit} data-testid="home-hero-composer" className="space-y-3.5">
            {/* Mode Switch */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex p-0.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] text-[12px]">
                <button
                  type="button"
                  data-testid="hero-mode-autopilot"
                  onClick={() => setHeroMode("autopilot")}
                  className={`h-7.5 px-3 py-1 rounded-lg font-medium inline-flex items-center gap-1.5 transition ${
                    heroMode === "autopilot"
                      ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  <Compass className="w-3.5 h-3.5" />
                  {tr("交给大管家全权推进", "Hand Off to Manager Bot")}
                </button>
                <button
                  type="button"
                  data-testid="hero-mode-discuss"
                  onClick={() => setHeroMode("discuss")}
                  className={`h-7.5 px-3 py-1 rounded-lg font-medium inline-flex items-center gap-1.5 transition ${
                    heroMode === "discuss"
                      ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                      : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  {tr("拉团队一起讨论", "Discuss with Team")}
                </button>
              </div>

              <span className="text-[11.5px] text-[var(--ink-muted)]">
                {heroMode === "autopilot"
                  ? tr("自动拆步骤 · 改副本保安全 · 1 分钟简报", "Auto-plans steps · Safe copy edits · 1-min digest")
                  : tr("直接发到项目协作室与 AI 成员自由头脑风暴", "Sends directly to the project discussion room")}
              </span>
            </div>

            <textarea
              rows={3}
              data-testid="home-hero-input"
              value={heroInput}
              onChange={(e) => setHeroInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  handleHeroSubmit(e);
                }
              }}
              placeholder={
                heroMode === "autopilot"
                  ? tr(
                      "例如：帮我在这个项目里新增「导出 Excel 报表」功能，补齐测试并写好使用说明...",
                      "e.g. Add Excel report export to this project with unit tests and a quick usage guide..."
                    )
                  : tr(
                      "例如：大家先一起聊聊首页交互怎么改更清爽，别急着写代码...",
                      "e.g. Let's brainstorm how to simplify the onboarding flow before coding..."
                    )
              }
              className="w-full p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none resize-none leading-relaxed transition-colors"
            />

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {heroMode === "autopilot" && managerBots.length > 0 && (
                  <select
                    value={heroManagerId}
                    onChange={(e) => setHeroManagerId(e.target.value)}
                    aria-label={tr("选择负责的大管家", "Select Manager Bot")}
                    className={`${studioSelectCls} !w-auto max-w-[200px] !h-8 text-[12px]`}
                  >
                    {managerBots.map((mb) => (
                      <option key={mb.id} value={mb.id}>
                        🧭 {mb.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={heroProjectId}
                  onChange={(e) => setHeroProjectId(e.target.value)}
                  aria-label={tr("选择目标项目", "Select Target Project")}
                  className={`${studioSelectCls} !w-auto max-w-[220px] !h-8 text-[12px]`}
                >
                  {activeProjects.map((c) => (
                    <option key={c.id} value={c.id}>
                      {tr(`项目：${c.name}`, `Project: ${c.name}`)}
                    </option>
                  ))}
                  {heroMode === "autopilot" && (
                    <option value="__new__">{tr("+ 自动拉个新项目", "+ Spin up new project")}</option>
                  )}
                </select>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="md"
                data-testid="home-hero-submit"
                disabled={!heroInput.trim() || launching}
              >
                {heroMode === "autopilot" ? (
                  <>
                    <Rocket className="w-4 h-4" />
                    {tr("确认细节并开工", "Review & Launch")}
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    {tr("发送并进入协作室", "Send to Discuss")}
                  </>
                )}
              </Button>
            </div>
          </form>

          {/* 4 Scenario Starter Pills */}
          <div className="mt-4 pt-3.5 border-t border-[var(--border)]">
            <div className="text-[11.5px] font-medium text-[var(--ink-muted)] mb-2">
              {tr("不知道怎么描述需求？挑一个常见场景一键填好模板：", "Not sure how to phrase it? Start from a ready scenario:")}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {MISSION_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={`home-tpl-${tpl.id}`}
                  onClick={() =>
                    openLaunchMissionModal({
                      templateId: tpl.id,
                      channelId: heroProjectId === "__new__" ? null : heroProjectId || null,
                      managerBotId: heroManagerId || managerBots[0]?.id || null,
                    })
                  }
                  className="group p-3 rounded-xl bg-[var(--bg-inset)] hover:bg-[var(--accent-soft)] border border-[var(--border)] hover:border-[var(--accent-border)] text-left transition space-y-1"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12.5px] font-semibold text-[var(--ink-primary)] group-hover:text-[var(--accent)] truncate">
                      {isEn ? tpl.nameEn : tpl.nameZh}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)] group-hover:text-[var(--accent)] shrink-0 transition-transform group-hover:translate-x-0.5" />
                  </div>
                  <p className="text-[11px] text-[var(--ink-secondary)] line-clamp-2 leading-snug">
                    {isEn ? tpl.taglineEn : tpl.taglineZh}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </Card>

        {/* Cross-Project Pending Decision Inbox */}
        {flatPendingCheckpoints.length > 0 && (
          <section data-testid="home-decision-inbox" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15.5px] font-semibold tracking-[-0.01em] text-[var(--ink-primary)] flex items-center gap-2">
                <ShieldAlert className="w-4.5 h-4.5 text-[var(--warn)]" />
                {tr(`待我拍板（${flatPendingCheckpoints.length}）`, `Awaiting Your Decision (${flatPendingCheckpoints.length})`)}
              </h2>
              <span className="text-[12px] text-[var(--ink-muted)]">
                {tr("拍板后大管家会自动继续跑，无需切换页面", "Approve right here — your Manager Bot resumes automatically")}
              </span>
            </div>

            <div className="space-y-3">
              {flatPendingCheckpoints.map(({ mission, cp }) => {
                const defaultOpt = cp.options.find((o) => o.recommended)?.id || cp.options[0]?.id || "approve";
                const picked = cpSelectedOpt[cp.id] || defaultOpt;
                const ch = channelMap.get(mission.channel_id);
                return (
                  <Card
                    key={cp.id}
                    className="p-4 border-[var(--warn-border)] bg-[var(--warn-soft)] space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="warn">{ch?.name || mission.channel_id}</Badge>
                          <h3 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                            {cp.title}
                          </h3>
                        </div>
                        {cp.summary && (
                          <p className="text-[12.5px] text-[var(--ink-secondary)] whitespace-pre-wrap leading-relaxed">
                            {cp.summary}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {cp.task_id && (
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => openProject(mission.channel_id, "flow", { taskId: cp.task_id })}
                          >
                            <GitBranch className="w-3.5 h-3.5" />
                            {tr("看改动对比", "Inspect Diff")}
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => openProject(mission.channel_id, "autopilot", { missionId: mission.id })}
                        >
                          {tr("详情", "Details")}
                        </Button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {cp.options.map((opt) => {
                        const active = picked === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setCpSelectedOpt((prev) => ({ ...prev, [cp.id]: opt.id }))}
                            className={`p-2.5 rounded-xl border text-left transition space-y-0.5 ${
                              active
                                ? "bg-[var(--bg-surface)] border-[var(--accent)] ring-1 ring-[var(--accent)] shadow-xs"
                                : "bg-[var(--bg-surface)] border-[var(--border)] hover:border-[var(--border-strong)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                                {opt.label}
                              </span>
                              {opt.recommended && <Badge tone="accent">{tr("推荐", "Rec")}</Badge>}
                            </div>
                            {opt.description && (
                              <p className="text-[11px] text-[var(--ink-secondary)] leading-snug">
                                {opt.description}
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                      <input
                        value={cpNote[cp.id] || ""}
                        onChange={(e) => setCpNote((prev) => ({ ...prev, [cp.id]: e.target.value }))}
                        placeholder={tr("补充一句话要求（可选）...", "Optional note or guidance...")}
                        className="flex-1 min-w-[200px] h-8 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] focus:border-[var(--accent)] text-[12.5px] outline-none"
                      />
                      <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={Boolean(cpRemember[cp.id])}
                          onChange={(e) =>
                            setCpRemember((prev) => ({ ...prev, [cp.id]: e.target.checked }))
                          }
                          className="rounded accent-[var(--accent)]"
                        />
                        <BookmarkCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
                        {tr("记住偏好", "Remember")}
                      </label>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={resolvingId === cp.id}
                        onClick={() => handleResolveCheckpoint(mission, cp)}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {resolvingId === cp.id ? tr("提交中...", "Applying...") : tr("确认拍板", "Approve")}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        )}

        {/* Active Projects Gallery */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15.5px] font-semibold tracking-[-0.01em] text-[var(--ink-primary)] flex items-center gap-2">
              <FolderKanban className="w-4.5 h-4.5 text-[var(--accent)]" />
              {tr(`我的项目空间 (${activeProjects.length})`, `Your Projects (${activeProjects.length})`)}
            </h2>
            <div className="flex items-center gap-2">
              <Button size="xs" variant="ghost" onClick={() => openTeam("managers")}>
                <Bot className="w-3.5 h-3.5" />
                {tr(`大管家 (${managerBots.length})`, `Managers (${managerBots.length})`)}
              </Button>
              <Button size="xs" variant="secondary" onClick={() => setNewGroupOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                {tr("新建项目", "New Project")}
              </Button>
            </div>
          </div>

          {activeProjects.length === 0 ? (
            <Card>
              <EmptyState
                icon={<FolderKanban className="w-6 h-6" />}
                title={tr("还没有项目空间", "No Projects Yet")}
                description={tr(
                  "创建一个项目空间来存放你的创意、代码目录与 AI 团队协作记录。",
                  "Create a project space to organize goals, code folders, and AI teamwork."
                )}
                action={
                  <Button variant="primary" onClick={() => setNewGroupOpen(true)}>
                    <Plus className="w-4 h-4" />
                    {tr("创建首个项目", "Create First Project")}
                  </Button>
                }
              />
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {activeProjects.map((ch) => {
                const projMissions = missions.filter((m) => m.channel_id === ch.id);
                const latestMsn = projMissions[0];
                const pendingCnt = projMissions.reduce((s, m) => s + (m.pending_checkpoints || 0), 0);
                const busy = Boolean(
                  runningChannels[ch.id] ||
                    projMissions.some((m) => m.status === "planning" || m.status === "running")
                );
                const members = ch.member_agent_ids
                  .map((id) => agentMap.get(id))
                  .filter((x): x is NonNullable<typeof x> => Boolean(x));

                return (
                  <Card
                    key={ch.id}
                    className="p-4 hover:border-[var(--accent-border)] transition-colors flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openProject(ch.id, "discuss")}
                          className="text-left group min-w-0"
                        >
                          <h3 className="text-[15px] font-semibold text-[var(--ink-primary)] group-hover:text-[var(--accent)] truncate transition">
                            {ch.name}
                          </h3>
                          {ch.description && (
                            <p className="text-[12px] text-[var(--ink-secondary)] line-clamp-1 mt-0.5">
                              {ch.description}
                            </p>
                          )}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {busy && <Badge tone="active">{tr("运行中", "Active")}</Badge>}
                          {pendingCnt > 0 && (
                            <Badge tone="warn">
                              {tr(`${pendingCnt} 待拍板`, `${pendingCnt} pending`)}
                            </Badge>
                          )}
                        </div>
                      </div>

                      {latestMsn && (
                        <button
                          type="button"
                          onClick={() => openProject(ch.id, "autopilot", { missionId: latestMsn.id })}
                          className="w-full p-2.5 rounded-xl bg-[var(--bg-inset)] hover:bg-[var(--bg-hover)] text-left transition space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-[12px]">
                            <span className="font-medium text-[var(--ink-primary)] truncate inline-flex items-center gap-1.5">
                              <Compass className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                              {latestMsn.title}
                            </span>
                            <span className="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums shrink-0">
                              {latestMsn.tasks_done}/{latestMsn.tasks_total}
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
                            <div
                              className="h-full bg-[var(--accent)] transition-all"
                              style={{
                                width: `${
                                  latestMsn.tasks_total > 0
                                    ? Math.round((latestMsn.tasks_done / latestMsn.tasks_total) * 100)
                                    : 0
                                }%`,
                              }}
                            />
                          </div>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="flex -space-x-1.5">
                          {(members.length ? members : agents).slice(0, 4).map((a) => (
                            <StudioAvatar key={a.id} entity={a} size="xs" ring title={a.name} />
                          ))}
                        </div>
                        {isPro && ch.workspace_path && (
                          <span className="text-[11px] font-mono text-[var(--ink-muted)] truncate max-w-[140px]">
                            {ch.workspace_path.split(/[\\/]/).slice(-1)[0]}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button size="xs" variant="ghost" onClick={() => openProject(ch.id, "discuss")}>
                          {tr("协作室", "Discuss")}
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => openProject(ch.id, "flow")}>
                          {tr("推进图", "Flow")}
                        </Button>
                        <Button
                          size="xs"
                          variant="soft"
                          onClick={() => openProject(ch.id, "autopilot")}
                        >
                          <Zap className="w-3 h-3" />
                          {tr("大管家", "Autopilot")}
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
