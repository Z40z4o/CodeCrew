import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookmarkCheck,
  CheckCircle2,
  Compass,
  Copy,
  FileText,
  GitBranch,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { api } from "../../../api";
import { useAppData } from "../../../context/AppDataContext";
import { useTheme } from "../../../context/ThemeContext";
import { useI18n } from "../../../i18n";
import type {
  AutonomyLevelType,
  Channel,
  EffortPolicyType,
  EffortType,
  MissionCheckpoint,
  MissionDetail,
  MissionStatusType,
} from "../../../types";
import { MISSION_TEMPLATES } from "../../../utils/missionTemplates";
import {
  Badge,
  type BadgeTone,
  Button,
  Card,
  MarkdownProse,
  ProgressRing,
  StudioAvatar,
  studioInputCls,
  studioSelectCls,
} from "../../../ui/primitives";
import { StudioTaskDag } from "../flow/StudioTaskDag";

const EFFORT_OPTIONS: EffortType[] = ["low", "medium", "high", "xhigh", "max"];

const STATUS_BADGE: Record<MissionStatusType, { zh: string; en: string; tone: BadgeTone }> = {
  planning: { zh: "拆解规划中", en: "Planning", tone: "active" },
  running: { zh: "大管家推进中", en: "Running", tone: "active" },
  waiting_boss: { zh: "等你拍板", en: "Needs Sign-off", tone: "warn" },
  paused: { zh: "已暂停", en: "Paused", tone: "neutral" },
  completed: { zh: "已验收完成", en: "Completed", tone: "success" },
  failed: { zh: "遇到异常", en: "Failed", tone: "danger" },
  stopped: { zh: "已中止", en: "Stopped", tone: "neutral" },
};

export function AutopilotTab({ channel }: { channel: Channel }) {
  const { isEn, tr } = useI18n();
  const { isPro } = useTheme();
  const {
    missions,
    missionVersion,
    agents,
    agentMap,
    managerMap,
    nav,
    setSelectedMissionId,
    openProject,
    openTeam,
    openLaunchMissionModal,
    refreshGlobals,
    pushToast,
  } = useAppData();

  const projectMissions = useMemo(
    () => missions.filter((m) => m.channel_id === channel.id),
    [channel.id, missions]
  );

  const selectedId = useMemo(() => {
    if (nav.selectedMissionId && projectMissions.some((m) => m.id === nav.selectedMissionId)) {
      return nav.selectedMissionId;
    }
    return projectMissions[0]?.id || "";
  }, [nav.selectedMissionId, projectMissions]);

  const [detail, setDetail] = useState<MissionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pivotText, setPivotText] = useState("");
  const [pivoting, setPivoting] = useState(false);
  const [cpOpt, setCpOpt] = useState<Record<string, string>>({});
  const [cpNote, setCpNote] = useState<Record<string, string>>({});
  const [cpRemember, setCpRemember] = useState<Record<string, boolean>>({});
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [copiedDigest, setCopiedDigest] = useState(false);
  const seqRef = useRef(0);

  const loadDetail = useCallback(async (mid: string) => {
    const seq = ++seqRef.current;
    if (!mid) {
      setDetail(null);
      return;
    }
    setLoading(true);
    try {
      const d = await api.getMission(mid);
      if (seqRef.current === seq) setDetail(d);
    } catch {
      // deleted
    } finally {
      if (seqRef.current === seq) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDetail(selectedId);
  }, [loadDetail, missionVersion, selectedId]);

  const pendingCps = useMemo(
    () => (detail?.checkpoints || []).filter((c) => c.status === "pending"),
    [detail?.checkpoints]
  );
  const hasBlockingMissionCp = useMemo(
    () => pendingCps.some((c) => c.blocking && !c.task_id),
    [pendingCps]
  );

  if (projectMissions.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-5 animate-studio-in">
          <Card className="p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <Badge tone="accent">
                  <Sparkles className="w-3 h-3" />
                  {tr("大管家全自动托管", "Manager Bot Autopilot")}
                </Badge>
                <h2 className="text-[20px] font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
                  {tr(`让大管家接管「${channel.name}」的复杂目标`, `Let a Manager Bot Lead "${channel.name}"`)}
                </h2>
                <p className="text-[13px] text-[var(--ink-secondary)] max-w-2xl">
                  {tr(
                    "选一个下方模板或直接写需求，大管家会自动拆解并行步骤、派给对应成员写代码、审 Diff 打回，只在关键节点找你拍板。",
                    "Pick a scenario below or write a brief — your Manager Bot decomposes tasks, delegates coding, reviews diffs, and delivers a 1-minute digest."
                  )}
                </p>
              </div>
              <Button
                variant="primary"
                data-testid="project-launch-mission-btn"
                onClick={() => openLaunchMissionModal({ channelId: channel.id })}
              >
                <Plus className="w-4 h-4" />
                {tr("发起新大目标", "New Mission")}
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {MISSION_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => openLaunchMissionModal({ templateId: tpl.id, channelId: channel.id })}
                  className="group p-4 rounded-xl bg-[var(--bg-inset)] hover:bg-[var(--accent-soft)] border border-[var(--border)] hover:border-[var(--accent-border)] text-left transition space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[13.5px] text-[var(--ink-primary)] group-hover:text-[var(--accent)]">
                      {isEn ? tpl.nameEn : tpl.nameZh}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-muted)] group-hover:text-[var(--accent)]" />
                  </div>
                  <p className="text-[12px] text-[var(--ink-secondary)]">{isEn ? tpl.taglineEn : tpl.taglineZh}</p>
                </button>
              ))}
            </div>
          </Card>
        </div>
      </div>
    );
  }

  const updateGov = async (patch: Parameters<typeof api.updateMission>[1], toast?: string) => {
    if (!detail || busy) return;
    setBusy(true);
    try {
      const upd = await api.updateMission(detail.id, patch);
      setDetail(upd);
      if (toast) pushToast(toast, "success");
    } catch (e) {
      pushToast(String(e), "danger");
    } finally {
      setBusy(false);
    }
  };

  const resolveCp = async (cp: MissionCheckpoint) => {
    if (!detail || resolvingId) return;
    const defaultOpt = cp.options.find((o) => o.recommended)?.id || cp.options[0]?.id || "approve";
    const chosen = cpOpt[cp.id] || defaultOpt;
    setResolvingId(cp.id);
    try {
      const upd = await api.resolveCheckpoint(detail.id, cp.id, {
        selected_option_id: chosen,
        boss_note: (cpNote[cp.id] || "").trim(),
        remember_preference: Boolean(cpRemember[cp.id]),
      });
      setDetail(upd);
      await refreshGlobals();
      pushToast(tr("已拍板，大管家继续推进", "Decision applied"), "success");
    } catch (e) {
      pushToast(String(e), "danger");
      await loadDetail(detail.id);
    } finally {
      setResolvingId(null);
    }
  };

  const mgr = detail?.manager_bot_id ? managerMap.get(detail.manager_bot_id) : undefined;
  const legacyAg = detail ? agentMap.get(detail.chief_agent_id) : undefined;
  const st = detail ? STATUS_BADGE[detail.status] || STATUS_BADGE.paused : STATUS_BADGE.paused;
  const tokenPct = detail
    ? Math.min(100, Math.round((detail.tokens_used / Math.max(1, detail.token_budget)) * 100))
    : 0;

  return (
    <div data-testid="autopilot-tab" className="flex-1 overflow-y-auto p-5 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-4 animate-studio-in">
        {/* Mission Switcher Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {projectMissions.map((m) => {
              const active = m.id === selectedId;
              const badge = STATUS_BADGE[m.status] || STATUS_BADGE.paused;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMissionId(m.id)}
                  className={`h-8 px-3 rounded-xl text-[12.5px] border inline-flex items-center gap-1.5 transition ${
                    active
                      ? "bg-[var(--bg-surface)] border-[var(--accent)] text-[var(--ink-primary)] font-semibold shadow-xs"
                      : "bg-[var(--bg-inset)] border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  <span className="truncate max-w-[180px]">{m.title}</span>
                  {m.pending_checkpoints > 0 ? (
                    <Badge tone="warn">⏳ {m.pending_checkpoints}</Badge>
                  ) : (
                    <Badge tone={badge.tone}>{m.tasks_done}/{m.tasks_total}</Badge>
                  )}
                </button>
              );
            })}
          </div>
          <Button
            size="sm"
            variant="primary"
            data-testid="project-launch-mission-btn"
            onClick={() => openLaunchMissionModal({ channelId: channel.id })}
          >
            <Plus className="w-3.5 h-3.5" />
            {tr("新大目标", "New Mission")}
          </Button>
        </div>

        {loading && !detail ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
          </div>
        ) : (
          detail && (
            <>
              {/* Mission Command Card */}
              <Card className="p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <ProgressRing
                      value={
                        detail.tasks_total > 0
                          ? Math.round((detail.tasks_done / detail.tasks_total) * 100)
                          : detail.status === "completed"
                          ? 100
                          : 0
                      }
                      size={52}
                      stroke={5}
                      color={detail.status === "completed" ? "var(--success)" : "var(--accent)"}
                      label={`${detail.tasks_done}/${detail.tasks_total}`}
                    />
                    <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[18px] font-bold tracking-[-0.015em] text-[var(--ink-primary)]">
                        {detail.title}
                      </h2>
                      <Badge tone={st.tone}>{isEn ? st.en : st.zh}</Badge>
                      {isPro && <Badge tone="neutral">{detail.id}</Badge>}
                    </div>
                    <p className="text-[12.5px] text-[var(--ink-secondary)] line-clamp-3 whitespace-pre-wrap">
                      {detail.goal}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--ink-secondary)] pt-0.5">
                      {mgr ? (
                        <button
                          type="button"
                          onClick={() => openTeam("managers", mgr.id)}
                          className="inline-flex items-center gap-1.5 hover:text-[var(--accent)] transition"
                        >
                          <StudioAvatar
                            entity={{ name: mgr.name, avatar_color: mgr.avatar_color, avatar_url: mgr.avatar_url }}
                            size="xs"
                          />
                          <span>{tr("大管家：", "Manager:")}</span>
                          <strong className="text-[var(--ink-primary)] underline decoration-dotted">{mgr.name}</strong>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <StudioAvatar entity={legacyAg} size="xs" />
                          <span>{legacyAg?.name || detail.chief_agent_id}</span>
                        </span>
                      )}
                      <span className="font-mono text-[11.5px] text-[var(--ink-muted)] tabular-nums">
                        {tr(`进度轮次 ${detail.cycles_done}/${detail.max_cycles}`, `Cycles ${detail.cycles_done}/${detail.max_cycles}`)}
                      </span>
                    </div>
                  </div>
                  </div>

                  {/* Live Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {(detail.status === "paused" ||
                      (detail.status === "waiting_boss" && !hasBlockingMissionCp) ||
                      detail.status === "failed" ||
                      detail.status === "stopped") && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            setDetail(await api.resumeMission(detail.id));
                            await refreshGlobals();
                          } catch (e) {
                            pushToast(String(e), "danger");
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Play className="w-3.5 h-3.5" />
                        {tr("继续推进", "Resume")}
                      </Button>
                    )}
                    {(detail.status === "running" || detail.status === "planning") && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            setDetail(await api.pauseMission(detail.id));
                            await refreshGlobals();
                          } catch (e) {
                            pushToast(String(e), "danger");
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Pause className="w-3.5 h-3.5" />
                        {tr("暂停", "Pause")}
                      </Button>
                    )}
                    {detail.status !== "completed" && detail.status !== "stopped" && (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            setDetail(await api.stopMission(detail.id));
                            await refreshGlobals();
                          } catch (e) {
                            pushToast(String(e), "danger");
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Square className="w-3 h-3 fill-current" />
                        {tr("中止", "Stop")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid="mission-refresh-digest-btn"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          setDetail(await api.refreshMissionDigest(detail.id));
                          pushToast(tr("1 分钟高管简报已刷新", "Executive Digest refreshed"), "success");
                        } catch (e) {
                          pushToast(String(e), "danger");
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {tr("刷新简报", "Digest")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title={tr("删除该托管记录", "Delete mission")}
                      onClick={async () => {
                        if (!window.confirm(tr(`删除托管目标「${detail.title}」吗？`, `Delete "${detail.title}"?`))) return;
                        try {
                          await api.deleteMission(detail.id);
                          await refreshGlobals();
                          pushToast(tr("已删除托管目标", "Mission deleted"), "info");
                        } catch (e) {
                          pushToast(String(e), "danger");
                        }
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                {detail.last_error && (
                  <div className="px-3 py-2 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-border)] text-[var(--danger)] text-[12px] flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{detail.last_error}</span>
                  </div>
                )}

                {/* Governance & Budget Strip */}
                <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-3 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      disabled={busy}
                      value={detail.autonomy_level}
                      onChange={(e) =>
                        updateGov(
                          { autonomy_level: e.target.value as AutonomyLevelType },
                          tr("已更新参与深度", "Autonomy updated")
                        )
                      }
                      className={`${studioSelectCls} !w-auto !h-8 text-[12px]`}
                    >
                      <option value="strict">{tr("每步确认", "Strict")}</option>
                      <option value="balanced">{tr("关键拍板", "Balanced")}</option>
                      <option value="autonomous">{tr("全权推进", "Autonomous")}</option>
                    </select>
                    {isPro && (
                      <>
                        <select
                          disabled={busy}
                          value={detail.effort_policy}
                          onChange={(e) => updateGov({ effort_policy: e.target.value as EffortPolicyType })}
                          className={`${studioSelectCls} !w-auto !h-8 text-[12px]`}
                        >
                          <option value="auto">{tr("智能调强度", "Smart Effort")}</option>
                          <option value="manual">{tr("固定强度", "Fixed Effort")}</option>
                        </select>
                        <select
                          disabled={busy}
                          value={detail.effort_policy === "auto" ? detail.effort_ceiling : detail.manual_effort}
                          onChange={(e) =>
                            detail.effort_policy === "auto"
                              ? updateGov({ effort_ceiling: e.target.value as EffortType })
                              : updateGov({ manual_effort: e.target.value as EffortType })
                          }
                          className={`${studioSelectCls} !w-auto !h-8 text-[12px]`}
                        >
                          {EFFORT_OPTIONS.map((lv) => (
                            <option key={lv} value={lv}>
                              {detail.effort_policy === "auto" ? `Cap: ${lv}` : `Fix: ${lv}`}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-[11.5px]">
                    <span className="text-[var(--ink-muted)]">{tr("预算", "Budget")}</span>
                    <div className="w-24 h-2 rounded-full bg-[var(--bg-inset)] overflow-hidden">
                      <div
                        className="h-full transition-all"
                        style={{
                          width: `${tokenPct}%`,
                          backgroundColor:
                            tokenPct >= 90 ? "var(--danger)" : tokenPct >= 70 ? "var(--warn)" : "var(--success)",
                        }}
                      />
                    </div>
                    <span className="font-mono tabular-nums text-[var(--ink-primary)]">
                      {detail.tokens_used.toLocaleString()} / {detail.token_budget.toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* Mid-flight Pivot Input */}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!pivotText.trim() || pivoting) return;
                    setPivoting(true);
                    try {
                      const upd = await api.pivotMission(detail.id, pivotText.trim(), true);
                      setDetail(upd);
                      setPivotText("");
                      await refreshGlobals();
                      pushToast(tr("中途变更已分诊并排入计划", "Mid-flight pivot applied"), "success");
                    } catch (err) {
                      pushToast(String(err), "danger");
                    } finally {
                      setPivoting(false);
                    }
                  }}
                  className="flex items-center gap-2 pt-2 border-t border-[var(--border)]"
                >
                  <input
                    value={pivotText}
                    onChange={(e) => setPivotText(e.target.value)}
                    placeholder={tr(
                      "中途想改需求或加要求？直接说，不影响已完成的工作...",
                      "Need a mid-flight tweak or follow-up? Describe it without disrupting completed tasks..."
                    )}
                    className={`${studioInputCls} !h-8.5 text-[12.5px]`}
                  />
                  <Button type="submit" variant="secondary" size="sm" disabled={!pivotText.trim() || pivoting}>
                    <Send className="w-3.5 h-3.5" />
                    {pivoting ? tr("评估中...", "Triaging...") : tr("中途改需求", "Apply Pivot")}
                  </Button>
                </form>
              </Card>

              {/* Pending Boss Checkpoints */}
              {pendingCps.length > 0 && (
                <section data-testid="checkpoint-cards" className="space-y-3">
                  <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--warn)]">
                    <ShieldAlert className="w-4 h-4" />
                    {tr(`等你拍板 (${pendingCps.length})`, `Waiting for Your Sign-off (${pendingCps.length})`)}
                  </div>
                  {pendingCps.map((cp) => {
                    const defaultOpt = cp.options.find((o) => o.recommended)?.id || cp.options[0]?.id || "approve";
                    const picked = cpOpt[cp.id] || defaultOpt;
                    return (
                      <Card key={cp.id} className="p-4 border-[var(--warn-border)] bg-[var(--warn-soft)] space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <h3 className="text-[14px] font-semibold text-[var(--ink-primary)]">{cp.title}</h3>
                            {cp.summary && (
                              <p className="text-[12.5px] text-[var(--ink-secondary)] whitespace-pre-wrap">
                                {cp.summary}
                              </p>
                            )}
                          </div>
                          {cp.task_id && (
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() => openProject(channel.id, "flow", { taskId: cp.task_id })}
                            >
                              <GitBranch className="w-3.5 h-3.5" />
                              {tr("查看代码对比", "Inspect Diff")}
                            </Button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          {cp.options.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setCpOpt((prev) => ({ ...prev, [cp.id]: opt.id }))}
                              className={`p-2.5 rounded-xl border text-left transition space-y-0.5 ${
                                picked === opt.id
                                  ? "bg-[var(--bg-surface)] border-[var(--accent)] ring-1 ring-[var(--accent)] shadow-xs"
                                  : "bg-[var(--bg-surface)] border-[var(--border)] hover:border-[var(--border-strong)]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{opt.label}</span>
                                {opt.recommended && <Badge tone="accent">{tr("推荐", "Rec")}</Badge>}
                              </div>
                              {opt.description && (
                                <p className="text-[11px] text-[var(--ink-secondary)]">{opt.description}</p>
                              )}
                            </button>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <input
                            value={cpNote[cp.id] || ""}
                            onChange={(e) => setCpNote((prev) => ({ ...prev, [cp.id]: e.target.value }))}
                            placeholder={tr("补充批示（可选）...", "Optional note...")}
                            className="flex-1 min-w-[180px] h-8 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-[12.5px] outline-none focus:border-[var(--accent)]"
                          />
                          <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(cpRemember[cp.id])}
                              onChange={(e) => setCpRemember((prev) => ({ ...prev, [cp.id]: e.target.checked }))}
                              className="rounded accent-[var(--accent)]"
                            />
                            <BookmarkCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
                            {tr("记住偏好", "Remember")}
                          </label>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={resolvingId === cp.id}
                            onClick={() => resolveCp(cp)}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {resolvingId === cp.id ? tr("提交中...", "Applying...") : tr("确认拍板", "Confirm")}
                          </Button>
                        </div>
                      </Card>
                    );
                  })}
                </section>
              )}

              {/* Live Visual DAG Flow */}
              {detail.tasks.length > 0 && (
                <StudioTaskDag
                  tasks={detail.tasks}
                  agents={agents}
                  onSelectTask={(tid) => openProject(channel.id, "flow", { taskId: tid })}
                />
              )}

              {/* Activity Timeline + 1-Minute Executive Digest */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <Card className="xl:col-span-6 p-4 flex flex-col max-h-[460px]">
                  <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border)]">
                    <span className="text-[13.5px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
                      <Compass className="w-4 h-4 text-[var(--accent)]" />
                      {tr("大管家推进轨迹", "Activity Timeline")}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--ink-muted)]">
                      {detail.events.length}
                    </span>
                  </div>
                  <div className="flex-1 overflow-y-auto pt-3 space-y-3 pr-1">
                    {detail.events.map((ev) => (
                      <div key={ev.id} className="pl-3 border-l-2 border-[var(--border)] relative space-y-0.5 text-[12px]">
                        <span
                          className="w-2 h-2 rounded-full absolute -left-[5px] top-1.5"
                          style={{
                            backgroundColor:
                              ev.event_type.includes("rejected") || ev.event_type.includes("failed")
                                ? "var(--danger)"
                                : ev.event_type.includes("checkpoint") || ev.event_type.includes("handoff")
                                ? "var(--warn)"
                                : ev.event_type.includes("pass") || ev.event_type.includes("completed")
                                ? "var(--success)"
                                : "var(--accent)",
                          }}
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[var(--ink-primary)]">{ev.title}</span>
                          <span className="text-[10.5px] font-mono text-[var(--ink-muted)] shrink-0">
                            {ev.created_at ? ev.created_at.slice(11, 19) : ""}
                          </span>
                        </div>
                        {ev.detail && (
                          <p className="text-[11.5px] text-[var(--ink-secondary)] whitespace-pre-wrap break-words">
                            {ev.detail}
                          </p>
                        )}
                        {ev.task_id && (
                          <button
                            type="button"
                            onClick={() => openProject(channel.id, "flow", { taskId: ev.task_id })}
                            className="text-[11px] text-[var(--accent)] hover:underline inline-flex items-center gap-0.5"
                          >
                            {tr("查看改动", "Inspect task")}
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>

                <Card className="xl:col-span-6 p-4 flex flex-col max-h-[460px]">
                  <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border)]">
                    <span className="text-[13.5px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-[var(--accent)]" />
                      {tr("1 分钟高管简报", "1-Minute Executive Digest")}
                    </span>
                    {detail.digest_md && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          navigator.clipboard?.writeText(detail.digest_md).catch(() => {});
                          setCopiedDigest(true);
                          window.setTimeout(() => setCopiedDigest(false), 1500);
                        }}
                      >
                        <Copy className="w-3 h-3" />
                        {copiedDigest ? tr("已复制", "Copied") : tr("复制", "Copy")}
                      </Button>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto pt-3 pr-1">
                    {detail.digest_md ? (
                      <MarkdownProse content={detail.digest_md} className="text-[13px]" />
                    ) : (
                      <div className="h-full flex flex-col items-center justify-center text-center text-[12px] text-[var(--ink-muted)] py-10 gap-2">
                        <FileText className="w-7 h-7 opacity-40" />
                        <span>
                          {tr(
                            "全部完成后会自动生成结构化汇报；也可随时点上方「刷新简报」即时查看。",
                            "Auto-generated on completion, or click 'Digest' above anytime."
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                </Card>
              </div>
            </>
          )
        )}
      </div>
    </div>
  );
}
