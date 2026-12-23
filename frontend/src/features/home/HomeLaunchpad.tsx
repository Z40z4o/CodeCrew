import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookmarkCheck,
  Bot,
  Bug,
  CheckCircle2,
  Compass,
  FolderKanban,
  GitBranch,
  Layers,
  MessageCircle,
  MessageSquare,
  Plus,
  Rocket,
  Send,
  ShieldAlert,
  Sparkles,
  Wrench,
} from "lucide-react";
import { api } from "../../api";
import { useAppData } from "../../context/AppDataContext";
import { useTheme } from "../../context/ThemeContext";
import { useI18n } from "../../i18n";
import type { MissionCheckpoint, MissionDetail } from "../../types";
import { MISSION_TEMPLATES, type MissionTemplate } from "../../utils/missionTemplates";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ProgressRing,
  StudioAvatar,
} from "../../ui/primitives";

const TEMPLATE_VISUALS: Record<
  MissionTemplate["id"],
  { icon: typeof Sparkles; color: string; soft: string }
> = {
  feature: { icon: Sparkles, color: "#0D9488", soft: "rgba(13,148,136,0.12)" },
  refactor: { icon: Layers, color: "#2563EB", soft: "rgba(37,99,235,0.12)" },
  bugfix: { icon: Bug, color: "#D97706", soft: "rgba(217,119,6,0.12)" },
  mvp: { icon: Rocket, color: "#E15A39", soft: "rgba(225,90,57,0.12)" },
};

function greetingByHour(tr: (zh: string, en: string) => string): string {
  const h = new Date().getHours();
  if (h < 12) return tr("早上好，把今天的目标交给团队", "Good morning — what shall we ship today?");
  if (h < 18) return tr("下午好，准备启动下一件事？", "Good afternoon — what are we building next?");
  return tr("晚上好，交代给 AI 团队自动推进", "Good evening — hand off a goal to your team");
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
    openDm,
    openTeam,
    openControl,
    setNewGroupOpen,
    openNewAgentModal,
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

  const [pendingDetails, setPendingDetails] = useState<MissionDetail[]>([]);
  const [cpSelectedOpt, setCpSelectedOpt] = useState<Record<string, string>>({});
  const [cpNote, setCpNote] = useState<Record<string, string>>({});
  const [cpRemember, setCpRemember] = useState<Record<string, boolean>>({});
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  useEffect(() => {
    const validProj = activeProjects.some((c) => c.id === heroProjectId);
    if (heroMode === "discuss") {
      if (!validProj) setHeroProjectId(activeProjects[0]?.id || "");
    } else if (heroProjectId !== "__new__" && !validProj) {
      setHeroProjectId(activeProjects[0]?.id || "__new__");
    }
  }, [activeProjects, heroMode, heroProjectId]);

  useEffect(() => {
    if (!managerBots.some((b) => b.id === heroManagerId)) {
      setHeroManagerId(managerBots[0]?.id || "");
    }
  }, [heroManagerId, managerBots]);

  const [visibleLimit, setVisibleLimit] = useState(6);
  const [inboxRetry, setInboxRetry] = useState(0);
  const [inboxFailed, setInboxFailed] = useState(false);
  const pendingTotal = missions.reduce((n,m)=>n + m.pending_checkpoints,0);
  const missionsWithPending = useMemo(
    () => missions.filter((m) => m.pending_checkpoints > 0).sort((a,b)=>a.created_at.localeCompare(b.created_at)),
    [missions]
  );

  useEffect(() => {
    let cancelled = false;
    if (missionsWithPending.length === 0) {
      setInboxFailed(false);
      setPendingDetails([]);
      return;
    }
    Promise.all(missionsWithPending.slice(0, visibleLimit).map((m) => api.getMission(m.id).catch(() => null))).then(
      (res) => {
        if (!cancelled) {
          setInboxFailed(res.includes(null));
          setPendingDetails(res.filter((d): d is MissionDetail => Boolean(d)));
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [missionsWithPending, missionVersion, visibleLimit, inboxRetry]);

  const flatPendingCheckpoints = useMemo(() => {
    const out: Array<{ mission: MissionDetail; cp: MissionCheckpoint }> = [];
    for (const m of pendingDetails) {
      for (const cp of m.checkpoints) {
        if (cp.status === "pending") out.push({ mission: m, cp });
      }
    }
    return out.sort((a,b)=>a.cp.created_at.localeCompare(b.cp.created_at));
  }, [pendingDetails]);

  const totalIn = usage?.today_input ?? 0;
  const totalCache = usage?.today_cache_read_tokens ?? 0;
  const cachePct = totalIn > 0 ? Math.min(100, Math.round((totalCache / totalIn) * 100)) : 0;
  const todayUsed = usage?.today_tokens ?? 0;
  const dailyBudget = usage?.daily_token_budget ?? 200000;
  const budgetPct = Math.min(100, Math.round((todayUsed / Math.max(1, dailyBudget)) * 100));
  const runningAutopilotCount = missions.filter(
    (m) => m.status === "planning" || m.status === "running"
  ).length;

  const handleHeroSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = heroInput.trim();
    if (!text || launching) return;

    if (heroMode === "discuss") {
      const targetId =
        heroProjectId && heroProjectId !== "__new__" && activeProjects.some((c) => c.id === heroProjectId)
          ? heroProjectId
          : activeProjects[0]?.id;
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

    const shortTitle = text.split(/\r?\n/)[0].slice(0, 42);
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
          ? tr("已拍板推进，并记住偏好到团队记忆库", "Approved & saved preference")
          : tr("已拍板，大管家正在继续推进", "Approved — Manager Bot resuming"),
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
    <div data-testid="home-launchpad" className="flex-1 overflow-y-auto bg-studio-hero">
      {pendingTotal > 0 && (
        <div className="max-w-5xl mx-auto px-6 pt-5">
          <div className="flex flex-wrap gap-3 items-center border border-[var(--accent-border)] rounded-xl bg-[var(--bg-surface)] p-4">
            <strong className="text-sm text-[var(--accent)]">{tr("待拍板", "Awaiting approval")} · {pendingTotal}</strong>
            <span className="text-sm flex-1 truncate">{flatPendingCheckpoints[0]?.cp.title}</span>
            {inboxFailed && <Button size="xs" variant="secondary" onClick={()=>setInboxRetry(x=>x+1)}>{tr("部分加载失败，重试","Retry failed items")}</Button>}
            <Button size="xs" variant="primary" onClick={()=>document.querySelector('[data-testid="home-decision-inbox"]')?.scrollIntoView({block:"start"})}>{tr("查看审批","Review decisions")}</Button>
          </div>
        </div>
      )}
      {/* Top Spotlight Hero Band */}
      <div className="bg-studio-dots border-b border-[var(--border)]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 pb-7 space-y-6 animate-studio-in">
          {/* Status Ribbon + Headline */}
          <div className="max-w-3xl mx-auto text-center space-y-3">
            <div className="inline-flex flex-wrap items-center justify-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border)] shadow-[var(--shadow-xs)] text-[11.5px] font-medium text-[var(--ink-secondary)]">
                <span className="w-2 h-2 rounded-full bg-[var(--success)]" />
                {tr(`${agents.length} 位专职成员 · ${managerBots.length} 位大管家待命`, `${agents.length} specialists · ${managerBots.length} manager bots ready`)}
              </span>
              {runningAutopilotCount > 0 && (
                <Badge tone="active">
                  <Compass className="w-3 h-3" />
                  {tr(`${runningAutopilotCount} 个大目标自动运行中`, `${runningAutopilotCount} autopilot running`)}
                </Badge>
              )}
              {pendingTotal > 0 && (
                <Badge tone="brand">
                  <ShieldAlert className="w-3 h-3" />
                  {tr(`${pendingTotal} 项等你拍板`, `${pendingTotal} awaiting sign-off`)}
                </Badge>
              )}
            </div>

            <h1 className="text-[28px] sm:text-[36px] font-bold tracking-[-0.03em] text-[var(--ink-primary)] leading-[1.15]">
              {greetingByHour(tr)}
            </h1>
            <p className="text-[14px] text-[var(--ink-secondary)] max-w-xl mx-auto">
              {tr(
                "用大白话说出你想做的事，剩下的拆解、写代码、跑测试和汇报交给你的 AI 团队。",
                "Describe your goal in plain words — your AI team plans, builds, verifies, and checks in only when it matters."
              )}
            </p>
          </div>

          {/* Sculpted Floating Command Deck */}
          <div className="max-w-3xl mx-auto">
            <form
              onSubmit={handleHeroSubmit}
              data-testid="home-hero-composer"
              className="rounded-[22px] bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-[var(--shadow-hero)] focus-within:border-[var(--accent)] transition-all overflow-hidden"
            >
              {/* Deck Top Strip */}
              <div className="px-4 py-2.5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-inset)]">
                <div className="inline-flex p-0.5 rounded-xl bg-[var(--bg-hover)] text-[12px]">
                  <button
                    type="button"
                    data-testid="hero-mode-autopilot"
                    onClick={() => setHeroMode("autopilot")}
                    className={`h-7 px-3 rounded-lg font-semibold inline-flex items-center gap-1.5 transition-all ${
                      heroMode === "autopilot"
                        ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-xs)]"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    <Compass className={`w-3.5 h-3.5 ${heroMode === "autopilot" ? "text-[var(--accent)]" : ""}`} />
                    {tr("大管家全权推进", "Autopilot Mission")}
                  </button>
                  <button
                    type="button"
                    data-testid="hero-mode-discuss"
                    onClick={() => setHeroMode("discuss")}
                    className={`h-7 px-3 rounded-lg font-semibold inline-flex items-center gap-1.5 transition-all ${
                      heroMode === "discuss"
                        ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-xs)]"
                        : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    }`}
                  >
                    <MessageSquare className={`w-3.5 h-3.5 ${heroMode === "discuss" ? "text-[var(--accent)]" : ""}`} />
                    {tr("拉团队头脑风暴", "Team Discussion")}
                  </button>
                </div>

                <div className="hidden sm:flex items-center gap-2 text-[11.5px] text-[var(--ink-muted)]">
                  <div className="flex -space-x-1.5">
                    {agents.slice(0, 4).map((a) => (
                      <StudioAvatar key={a.id} entity={a} size="xs" ring title={a.name} />
                    ))}
                  </div>
                  <span>
                    {heroMode === "autopilot"
                      ? tr("自动拆步骤 · 安全副本修改", "Auto DAG · Safe branch")
                      : tr("多人协作讨论 · 随时 @点名", "Group brainstorm · @mention")}
                  </span>
                </div>
              </div>

              {/* Seamless Borderless Writing Canvas */}
              <div className="px-4 pt-3.5 pb-2">
                <textarea
                  rows={3}
                  data-testid="home-hero-input"
                  value={heroInput}
                  onChange={(e) => setHeroInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") handleHeroSubmit(e);
                  }}
                  placeholder={
                    heroMode === "autopilot"
                      ? tr(
                          "告诉我你想完成什么，例如：给项目新增导出 Excel 报表功能，补齐测试并写使用说明...",
                          "Describe what you want shipped — e.g. Add Excel export with tests and usage docs..."
                        )
                      : tr(
                          "先聊聊想法？例如：大家讨论一下首页交互怎么改更清爽，先别改代码...",
                          "Want to brainstorm first? e.g. Let's review the onboarding UX before editing code..."
                        )
                  }
                  className="w-full bg-transparent text-[15px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none resize-none leading-relaxed"
                />
              </div>

              {/* Tactile Bottom Control Bar */}
              <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border)]">
                <div className="flex flex-wrap items-center gap-2">
                  {heroMode === "autopilot" && managerBots.length > 0 && (
                    <select
                      value={heroManagerId}
                      onChange={(e) => setHeroManagerId(e.target.value)}
                      aria-label={tr("负责的大管家", "Manager Bot")}
                      className="h-8 px-2.5 rounded-xl bg-[var(--bg-inset)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[12px] font-medium text-[var(--ink-primary)] outline-none cursor-pointer max-w-[190px]"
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
                    aria-label={tr("目标项目", "Target Project")}
                    className="h-8 px-2.5 rounded-xl bg-[var(--bg-inset)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[12px] font-medium text-[var(--ink-primary)] outline-none cursor-pointer max-w-[200px]"
                  >
                    {activeProjects.map((c) => (
                      <option key={c.id} value={c.id}>
                        📁 {c.name}
                      </option>
                    ))}
                    {heroMode === "autopilot" && (
                      <option value="__new__">{tr("＋ 自动新建项目", "+ Auto new project")}</option>
                    )}
                  </select>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  data-testid="home-hero-submit"
                  disabled={!heroInput.trim() || launching}
                  className="!rounded-full px-5 disabled:!opacity-70"
                >
                  {heroMode === "autopilot" ? (
                    <>
                      <span>{tr("确认并开工", "Review & Launch")}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>{tr("发给团队", "Send to Team")}</span>
                    </>
                  )}
                </Button>
              </div>
            </form>
          </div>

          {/* 4 Sculpted Scenario Starter Cards — Full-Width Pyramid Layout (Zero Truncation) */}
          <div className="max-w-5xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {MISSION_TEMPLATES.map((tpl) => {
              const vis = TEMPLATE_VISUALS[tpl.id];
              const Icon = vis.icon;
              return (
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
                  className="group p-3.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] hover:border-[var(--border-strong)] shadow-[var(--shadow-xs)] hover:shadow-[var(--shadow-card)] hover:-translate-y-0.5 text-left transition-all flex items-start gap-2.5"
                >
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
                    style={{ backgroundColor: vis.soft, color: vis.color }}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-semibold text-[var(--ink-primary)] leading-snug flex items-start justify-between gap-1">
                      <span>{isEn ? tpl.nameEn : tpl.nameZh}</span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-[var(--ink-muted)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0 mt-0.5" />
                    </div>
                    <p className="text-[11px] text-[var(--ink-secondary)] line-clamp-2 mt-0.5 leading-snug">
                      {isEn ? tpl.taglineEn : tpl.taglineZh}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main 12-Col Bento Studio Grid */}
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 8 Columns: Executive Decision Inbox + Active Projects Portfolio */}
        <div className="lg:col-span-8 space-y-6">
          {/* Executive Pending Decisions */}
          {pendingTotal > 0 && (
            <section data-testid="home-decision-inbox" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-bold tracking-[-0.015em] text-[var(--ink-primary)] flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[var(--brand)] animate-pulse" />
                  {tr(`待你拍板（${pendingTotal}）`, `Decisions Waiting for You (${pendingTotal})`)}
                </h2>
                <span className="text-[12px] text-[var(--ink-muted)]">
                  {tr("确认后大管家立即自动续跑", "Manager Bot resumes immediately")}
                </span>
              </div>

              {visibleLimit < missionsWithPending.length && <Button size="xs" variant="secondary" onClick={()=>setVisibleLimit(n=>n+6)}>{tr("加载更多审批","Load more")}</Button>}
              {flatPendingCheckpoints.map(({ mission, cp }) => {
                const defaultOpt = cp.options.find((o) => o.recommended)?.id || cp.options[0]?.id || "approve";
                const picked = cpSelectedOpt[cp.id] || defaultOpt;
                const ch = channelMap.get(mission.channel_id);
                return (
                  <Card
                    key={cp.id}
                    className="overflow-hidden border-[var(--border-strong)]"
                  >
                    <div className="flex">
                      <div className="w-1.5 bg-[var(--brand)] shrink-0" />
                      <div className="flex-1 p-4 sm:p-5 space-y-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone="brand">{ch?.name || mission.channel_id}</Badge>
                              <h3 className="text-[14.5px] font-bold text-[var(--ink-primary)]">
                                {cp.title}
                              </h3>
                            </div>
                            {mission.tasks.filter(t=>t.id === cp.task_id && t.candidate_sha).map(t=>(
                              <div key={t.id} className="text-xs font-mono break-all text-[var(--ink-secondary)]">
                                {t.candidate_sha?.slice(0,12)} → {t.target_branch} · {t.updated_at.slice(0,19)} UTC
                              </div>
                            ))}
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
                                {tr("查看改动", "Diff")}
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => openProject(mission.channel_id, "autopilot", { missionId: mission.id })}
                            >
                              {tr("进入大管家", "Open")}
                            </Button>
                          </div>
                        </div>

                        {/* Sculpted Radio Option Cards */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                          {cp.options.map((opt) => {
                            const active = picked === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setCpSelectedOpt((prev) => ({ ...prev, [cp.id]: opt.id }))}
                                className={`p-3 rounded-xl border text-left transition-all space-y-1 ${
                                  active
                                    ? "bg-[var(--accent-soft)] border-[var(--accent)] shadow-[var(--shadow-xs)]"
                                    : "bg-[var(--bg-inset)] border-[var(--border)] hover:bg-[var(--bg-hover)]"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                                    <span
                                      className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                        active ? "border-[var(--accent)]" : "border-[var(--ink-muted)]"
                                      }`}
                                    >
                                      {active && <span className="w-2 h-2 rounded-full bg-[var(--accent)]" />}
                                    </span>
                                    <span>{opt.label}</span>
                                  </span>
                                  {opt.recommended && <Badge tone="accent">{tr("推荐", "Rec")}</Badge>}
                                </div>
                                {opt.description && (
                                  <p className="text-[11px] text-[var(--ink-secondary)] pl-6 leading-snug">
                                    {opt.description}
                                  </p>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 pt-1">
                          <input
                            value={cpNote[cp.id] || ""}
                            onChange={(e) => setCpNote((prev) => ({ ...prev, [cp.id]: e.target.value }))}
                            placeholder={tr("补充批示或调整意见（可选）...", "Optional guidance note...")}
                            className="flex-1 min-w-[180px] h-9 px-3 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] focus:border-[var(--accent)] focus:bg-[var(--bg-surface)] text-[12.5px] outline-none transition"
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
                            size="md"
                            disabled={resolvingId === cp.id}
                            onClick={() => handleResolveCheckpoint(mission, cp)}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {resolvingId === cp.id ? tr("提交中...", "Applying...") : tr("确认拍板", "Approve")}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </section>
          )}

          {/* Active Projects Portfolio */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold tracking-[-0.015em] text-[var(--ink-primary)] flex items-center gap-2">
                <FolderKanban className="w-4 h-4 text-[var(--accent)]" />
                {tr(`项目空间 (${activeProjects.length})`, `Active Projects (${activeProjects.length})`)}
              </h2>
              <Button size="xs" variant="secondary" onClick={() => setNewGroupOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                {tr("新建项目", "New Project")}
              </Button>
            </div>

            {activeProjects.length === 0 ? (
              <Card>
                <EmptyState
                  icon={<FolderKanban className="w-6 h-6" />}
                  title={tr("还没有项目空间", "No Projects Yet")}
                  description={tr("创建一个项目空间，把对话、任务流程图与代码预览都收纳在一起。", "Create a project to unify discussions, task DAGs, and live previews.")}
                  action={
                    <Button variant="primary" onClick={() => setNewGroupOpen(true)}>
                      <Plus className="w-4 h-4" />
                      {tr("创建首个项目", "Create Project")}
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
                      className="p-4 hover:border-[var(--border-strong)] hover:-translate-y-0.5 transition-all flex flex-col justify-between gap-3.5"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openProject(ch.id, "discuss")}
                            className="text-left group min-w-0"
                          >
                            <h3 className="text-[15px] font-bold tracking-[-0.015em] text-[var(--ink-primary)] group-hover:text-[var(--accent)] truncate transition">
                              {ch.name}
                            </h3>
                            {ch.description && (
                              <p className="text-[12px] text-[var(--ink-secondary)] line-clamp-1 mt-0.5">
                                {ch.description}
                              </p>
                            )}
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            {busy && <Badge tone="accent">{tr("运行中", "Live")}</Badge>}
                            {pendingCnt > 0 && <Badge tone="brand">{pendingCnt} {tr("待拍板", "due")}</Badge>}
                          </div>
                        </div>

                        {latestMsn ? (
                          <button
                            type="button"
                            onClick={() => openProject(ch.id, "autopilot", { missionId: latestMsn.id })}
                            className="w-full p-2.5 rounded-xl bg-[var(--bg-inset)] hover:bg-[var(--bg-hover)] text-left transition space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-[12px]">
                              <span className="font-semibold text-[var(--ink-primary)] truncate inline-flex items-center gap-1.5">
                                <Compass className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                                {latestMsn.title}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums shrink-0">
                                {latestMsn.tasks_done}/{latestMsn.tasks_total}
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
                              <div
                                className="h-full bg-[var(--accent)] rounded-full transition-all"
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
                        ) : (
                          <div className="flex items-center justify-between text-[11.5px] text-[var(--ink-muted)] pt-0.5">
                            <span className="truncate font-mono">
                              {isPro && ch.workspace_path
                                ? ch.workspace_path.split(/[\\/]/).slice(-1)[0]
                                : tr("随时发起讨论或大管家托管", "Ready for chat or autopilot")}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border)]">
                        <div className="flex -space-x-1.5">
                          {(members.length ? members : agents).slice(0, 4).map((a) => (
                            <StudioAvatar key={a.id} entity={a} size="xs" ring title={a.name} />
                          ))}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button size="xs" variant="ghost" onClick={() => openProject(ch.id, "discuss")}>
                            {tr("协作室", "Discuss")}
                          </Button>
                          <Button size="xs" variant="ghost" onClick={() => openProject(ch.id, "flow")}>
                            {tr("推进图", "Flow")}
                          </Button>
                          <Button size="xs" variant="soft" onClick={() => openProject(ch.id, "autopilot")}>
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

        {/* Right 4 Columns: Live Studio Pulse Bento Column */}
        <div className="lg:col-span-4 space-y-4">
          {/* Studio Telemetry Ring Card */}
          <Card className="p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-bold text-[var(--ink-primary)]">
                {tr("今日额度与省流脉搏", "Studio Telemetry")}
              </span>
              <button
                type="button"
                onClick={() => openControl("costs")}
                className="text-[11.5px] font-medium text-[var(--accent)] hover:underline inline-flex items-center gap-0.5"
              >
                {tr("明细", "Details")}
                <ArrowUpRight className="w-3 h-3" />
              </button>
            </div>

            <div className="flex items-center gap-4">
              <ProgressRing
                value={budgetPct}
                size={68}
                stroke={6}
                color={budgetPct >= 85 ? "var(--danger)" : budgetPct >= 65 ? "var(--warn)" : "var(--accent)"}
                label={`${budgetPct}%`}
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-[11.5px] text-[var(--ink-muted)]">{tr("今日净消耗", "Today Net Spend")}</div>
                <div className="text-[19px] font-bold font-mono tabular-nums text-[var(--ink-primary)] leading-tight">
                  {todayUsed.toLocaleString()}
                  <span className="text-[11.5px] font-normal text-[var(--ink-muted)] ml-1">tok</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Badge tone="success">
                    {tr(`缓存读取占比 ${cachePct}%`, `${cachePct}% cached`)}
                  </Badge>
                  <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                    {usage?.today_calls ?? 0} {tr("次调用", "calls")}
                  </span>
                </div>
              </div>
            </div>
          </Card>

          {/* Live AI Team Roster Card */}
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-bold text-[var(--ink-primary)]">
                {tr("在线 AI 工作室团队", "Your AI Studio Team")}
              </span>
              <button
                type="button"
                onClick={() => openTeam("managers")}
                className="text-[11.5px] font-medium text-[var(--accent)] hover:underline"
              >
                {tr("管理团队", "Manage")}
              </button>
            </div>

            {/* Manager Bots */}
            {managerBots.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  {tr("专属大管家", "Manager Bots")}
                </div>
                {managerBots.slice(0, 3).map((mb) => (
                  <div
                    key={mb.id}
                    className="p-2 rounded-xl bg-[var(--bg-inset)] flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => openTeam("managers", mb.id)}
                      className="flex items-center gap-2 min-w-0 text-left"
                    >
                      <StudioAvatar
                        entity={{ name: mb.name, avatar_color: mb.avatar_color, avatar_url: mb.avatar_url }}
                        size="sm"
                        onlineDot
                      />
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-[var(--ink-primary)] truncate">
                          {mb.name}
                        </div>
                        <div className="text-[11px] text-[var(--ink-muted)] truncate">{mb.title}</div>
                      </div>
                    </button>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => openLaunchMissionModal({ managerBotId: mb.id })}
                    >
                      <Bot className="w-3 h-3 text-[var(--accent)]" />
                      {tr("派目标", "Assign")}
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {/* Specialists */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                  {tr("专职成员", "Specialists")}
                </span>
                <button
                  type="button"
                  onClick={() => openNewAgentModal(null)}
                  className="text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] inline-flex items-center gap-0.5"
                >
                  <Plus className="w-3 h-3" />
                  {tr("招募", "Add")}
                </button>
              </div>
              <div className="space-y-1">
                {agents.slice(0, 5).map((ag) => (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => openDm(ag.id)}
                    className="w-full p-2 rounded-xl hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 text-left transition group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <StudioAvatar entity={ag} size="sm" onlineDot />
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-[var(--ink-primary)] truncate">
                          {ag.name}
                        </div>
                        <div className="text-[11px] text-[var(--ink-muted)] truncate">
                          {ag.role_title}
                        </div>
                      </div>
                    </div>
                    <span className="text-[11px] text-[var(--ink-muted)] group-hover:text-[var(--accent)] inline-flex items-center gap-1 shrink-0">
                      <MessageCircle className="w-3.5 h-3.5" />
                      {tr("私聊", "Chat")}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </Card>

          {/* Subtle Pro Shortcut Note */}
          <div className="px-3.5 py-3 rounded-2xl border border-dashed border-[var(--border-strong)] flex items-center justify-between gap-2 text-[12px] text-[var(--ink-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
              {tr("按 Ctrl+K 可秒切任意项目与功能", "Press Ctrl+K to jump anywhere")}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
