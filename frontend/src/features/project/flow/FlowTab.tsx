import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  CheckCircle2,
  Eye,
  Flag,
  GitBranch,
  GitMerge,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Square,
  Terminal,
  Workflow,
} from "lucide-react";
import { api } from "../../../api";
import { useAppData } from "../../../context/AppDataContext";
import { useTheme } from "../../../context/ThemeContext";
import { useI18n } from "../../../i18n";
import type { Channel, MergePreflightResult, TaskItem, TaskStatusType } from "../../../types";
import {
  Badge,
  type BadgeTone,
  Button,
  Card,
  EmptyState,
  Modal,
  StudioAvatar,
  studioInputCls,
  studioSelectCls,
  studioTextareaCls,
} from "../../../ui/primitives";
import { StudioDiffViewer } from "./StudioDiffViewer";
import { StudioTaskDag } from "./StudioTaskDag";

const STATUS_LABEL: Record<TaskStatusType, { zh: string; en: string; tone: BadgeTone }> = {
  todo: { zh: "待执行", en: "Queued", tone: "neutral" },
  running: { zh: "执行中", en: "Running", tone: "active" },
  in_review: { zh: "待验收", en: "In Review", tone: "warn" },
  done: { zh: "已完成", en: "Done", tone: "success" },
  blocked: { zh: "受阻", en: "Blocked", tone: "danger" },
};

export function FlowTab({ channel }: { channel: Channel }) {
  const { isEn, tr } = useI18n();
  const { isPro } = useTheme();
  const {
    tasks,
    missions,
    agents,
    agentMap,
    liveLogs,
    nav,
    setSelectedTaskId,
    refreshAll,
    pushToast,
  } = useAppData();

  const [filter, setFilter] = useState<"all" | TaskStatusType>("all");
  const [showCreate, setShowCreate] = useState(false);
  const [showRace, setShowRace] = useState(false);

  // Create task state
  const coders = useMemo(() => agents.filter((a) => a.can_execute_code), [agents]);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newAssignee, setNewAssignee] = useState(coders[0]?.id || agents[0]?.id || "");
  const [newDeps, setNewDeps] = useState<string[]>([]);
  const [newAutoRun, setNewAutoRun] = useState(true);

  // Race mode state
  const [raceTitle, setRaceTitle] = useState("");
  const [raceDesc, setRaceDesc] = useState("");
  const [raceA, setRaceA] = useState(coders[0]?.id || agents[0]?.id || "");
  const [raceB, setRaceB] = useState(coders[1]?.id || coders[0]?.id || agents[0]?.id || "");
  const [raceLaunching, setRaceLaunching] = useState(false);

  // Detail inspector state
  const [preflight, setPreflight] = useState<MergePreflightResult | null>(null);
  const [busyTask, setBusyTask] = useState(false);
  const [rejectNote, setRejectNote] = useState("");

  const filteredTasks = useMemo(
    () => (filter === "all" ? tasks : tasks.filter((t) => t.status === filter)),
    [filter, tasks]
  );

  const selectedTask = useMemo<TaskItem | null>(() => {
    if (nav.selectedTaskId) {
      const hit = tasks.find((t) => t.id === nav.selectedTaskId);
      if (hit) return hit;
    }
    return filteredTasks[0] || tasks[0] || null;
  }, [filteredTasks, nav.selectedTaskId, tasks]);

  useEffect(() => {
    setPreflight(null);
    setRejectNote("");
  }, [selectedTask?.id, selectedTask?.candidate_sha, selectedTask?.status]);

  const raceSibling = selectedTask?.race_group_id
    ? tasks.find(t => t.id !== selectedTask.id && t.race_group_id === selectedTask.race_group_id)
    : undefined;
  const locked = Boolean(selectedTask?.mission_id || selectedTask?.status === "done" || selectedTask?.race_outcome === "archived");
  const approve = async (task: TaskItem, merge: boolean) => {
    setBusyTask(true);
    try {
      await api.reviewTask(task.id, merge ? "approve_merge" : "approve", tr("验收通过", "Approved"),
        { candidate_sha: task.candidate_sha });
      await refreshAll();
      pushToast(merge ? tr("已合入 ", "Merged into ") + task.target_branch : tr("已验收，保留分支", "Approved, branch retained"), "success");
    } catch (e) { pushToast(String(e), "danger"); }
    finally { setBusyTask(false); }
  };

  const openCreateModal = () => {
    setNewAssignee(coders[0]?.id || agents[0]?.id || "");
    setShowCreate(true);
  };

  const openRaceModal = () => {
    setRaceA(coders[0]?.id || agents[0]?.id || "");
    setRaceB(coders[1]?.id || coders[0]?.id || agents[0]?.id || "");
    setShowRace(true);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    try {
      const created = await api.createTask({
        channel_id: channel.id,
        title: newTitle.trim(),
        description: newDesc.trim() || newTitle.trim(),
        assigned_to_agent_id: newAssignee || coders[0]?.id || agents[0]?.id || "coder",
        depends_on: newDeps,
        auto_run: newAutoRun,
      });
      setShowCreate(false);
      setNewTitle("");
      setNewDesc("");
      setNewDeps([]);
      setSelectedTaskId(created.id);
      await refreshAll();
      pushToast(tr(`任务「${created.title}」已创建`, `Task "${created.title}" created`), "success");
    } catch (err) {
      pushToast(String(err), "danger");
    }
  };

  const handleLaunchRace = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetA = raceA || coders[0]?.id || agents[0]?.id || "";
    const targetB = raceB || coders[1]?.id || targetA;
    if (!raceTitle.trim() || !targetA || !targetB || raceLaunching) return;
    setRaceLaunching(true);
    try {
      const [tA, tB] = await api.createRace({
        channel_id: channel.id, title: raceTitle.trim(), description: raceDesc.trim(),
        agent_a: targetA, agent_b: targetB
      });
      setShowRace(false);
      setRaceTitle("");
      setRaceDesc("");
      setSelectedTaskId(tA.id);
      await refreshAll();
      pushToast(
        tr(`双引擎赛马已开跑：${tA.id} vs ${tB.id}`, `Race Mode started: ${tA.id} vs ${tB.id}`),
        "success"
      );
    } catch (err) {
      pushToast(String(err), "danger");
    } finally {
      setRaceLaunching(false);
    }
  };

  return (
    <div data-testid="flow-tab" className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-5 py-3 border-b border-[var(--border)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "todo", "running", "in_review", "blocked", "done"] as const).map((k) => {
            const cnt = k === "all" ? tasks.length : tasks.filter((t) => t.status === k).length;
            const active = filter === k;
            const label =
              k === "all"
                ? tr("全部", "All")
                : isEn
                ? STATUS_LABEL[k].en
                : STATUS_LABEL[k].zh;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`h-7 px-2.5 rounded-full text-[12px] border transition tabular-nums ${
                  active
                    ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                    : "bg-[var(--bg-inset)] border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                {label} ({cnt})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {tasks.some((t) => t.status === "todo" && !t.mission_id) && (
            <Button
              size="xs"
              variant="secondary"
              onClick={async () => {
                try {
                  const res = await api.runReadyDag(channel.id);
                  await refreshAll();
                  pushToast(
                    tr(`已并行启动 ${res.started_task_ids.length} 项就绪任务`, `Started ${res.started_task_ids.length} ready task(s)`),
                    "success"
                  );
                } catch (e) {
                  pushToast(String(e), "danger");
                }
              }}
            >
              <Play className="w-3 h-3" />
              {tr("并行启动就绪任务", "Run Ready")}
            </Button>
          )}
          <Button
            size="xs"
            variant="soft"
            data-testid="open-race-mode-btn"
            onClick={openRaceModal}
          >
            <Flag className="w-3 h-3" />
            {tr("双引擎赛马", "Race Mode")}
          </Button>
          <Button
            size="xs"
            variant="primary"
            data-testid="open-create-task-btn"
            onClick={openCreateModal}
          >
            <Plus className="w-3.5 h-3.5" />
            {tr("新建任务", "New Task")}
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {tasks.length > 0 && (
          <StudioTaskDag
            tasks={tasks}
            agents={agents}
            selectedTaskId={selectedTask?.id || ""}
            onSelectTask={(tid) => setSelectedTaskId(tid)}
          />
        )}

        {tasks.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Workflow className="w-6 h-6" />}
              title={tr("还没有拆分出执行任务", "No Tasks Yet")}
              description={tr(
                "你可以手动新建单个编码任务、发起双引擎赛马对比两套方案，或者直接切到「大管家」自动拆解完整流程图。",
                "Create a task manually, launch a 2-engine Race Mode comparison, or let Autopilot plan a full DAG."
              )}
              action={
                <div className="flex gap-2">
                  <Button variant="primary" onClick={openCreateModal}>
                    <Plus className="w-4 h-4" />
                    {tr("新建任务", "New Task")}
                  </Button>
                  <Button variant="soft" onClick={openRaceModal}>
                    <Flag className="w-4 h-4" />
                    {tr("双引擎赛马", "Race Mode")}
                  </Button>
                </div>
              }
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Task List Column */}
            <div className="lg:col-span-4 space-y-2">
              {filteredTasks.map((t) => {
                const st = STATUS_LABEL[t.status] || STATUS_LABEL.todo;
                const active = selectedTask?.id === t.id;
                const owner = agentMap.get(t.assigned_to_agent_id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTaskId(t.id)}
                    className={`w-full p-3 rounded-xl border text-left transition space-y-1.5 ${
                      active
                        ? "bg-[var(--bg-surface)] border-[var(--accent)] shadow-xs"
                        : "bg-[var(--bg-surface)] border-[var(--border)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[var(--ink-primary)] line-clamp-1">
                        {t.title}
                      </span>
                      <Badge tone={st.tone}>{isEn ? st.en : st.zh}</Badge>
                    </div>
                    <div className="flex items-center justify-between text-[11.5px] text-[var(--ink-secondary)]">
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <StudioAvatar entity={owner} size="xs" />
                        <span className="truncate">{owner?.name || t.assigned_to_agent_id}</span>
                      </span>
                      {t.branch_name && (
                        <span className="font-mono text-[10.5px] text-[var(--ink-muted)] truncate max-w-[110px]">
                          {t.branch_name}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Selected Task Inspector */}
            <div className="lg:col-span-8">
              {selectedTask && (
                <Card className="p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[16px] font-bold text-[var(--ink-primary)]">
                          {selectedTask.title}
                        </h3>
                        <Badge tone={(STATUS_LABEL[selectedTask.status] || STATUS_LABEL.todo).tone}>
                          {isEn
                            ? (STATUS_LABEL[selectedTask.status] || STATUS_LABEL.todo).en
                            : (STATUS_LABEL[selectedTask.status] || STATUS_LABEL.todo).zh}
                        </Badge>
                        {isPro && selectedTask.branch_name && (
                          <Badge tone="neutral">
                            <GitBranch className="w-3 h-3" />
                            {selectedTask.branch_name}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[12.5px] text-[var(--ink-secondary)] whitespace-pre-wrap">
                        {selectedTask.description}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {selectedTask.status === "running" ? (
                        <Button
                          size="xs"
                          variant="danger"
                          onClick={async () => {
                            try {
                              await api.stopTask(selectedTask.id);
                              await refreshAll();
                            } catch (e) {
                              pushToast(String(e), "danger");
                            }
                          }}
                        >
                          <Square className="w-3 h-3 fill-current" />
                          {tr("停止", "Stop")}
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          variant="primary"
                          disabled={busyTask || locked}
                          onClick={async () => {
                            setBusyTask(true);
                            try {
                              await api.runTask(selectedTask.id);
                              await refreshAll();
                              pushToast(tr("已派发执行", "Task started"), "info");
                            } catch (e) {
                              pushToast(String(e), "danger");
                            } finally {
                              setBusyTask(false);
                            }
                          }}
                        >
                          <Play className="w-3 h-3" />
                          {tr("运行 / 重跑", "Run")}
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={busyTask || locked || selectedTask.status !== "in_review" || !channel.quality_gates?.length}
                        onClick={async () => {
                          setBusyTask(true);
                          try {
                            await api.runTaskGates(selectedTask.id);
                            await refreshAll();
                            pushToast(tr("质量门禁执行完成", "Quality gates completed"), "info");
                          } catch (e) {
                            pushToast(String(e), "danger");
                          } finally {
                            setBusyTask(false);
                          }
                        }}
                      >
                        <ShieldCheck className="w-3 h-3" />
                        {tr("跑门禁", "Gates")}
                      </Button>
                      {selectedTask.branch_name && (
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={async () => {
                            try {
                              const res = await api.mergePreflight(selectedTask.id);
                              setPreflight(res);
                            } catch (e) {
                              pushToast(String(e), "danger");
                            }
                          }}
                        >
                          <GitMerge className="w-3 h-3" />
                          {tr("冲突预检", "Preflight")}
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="ghost"
                        title={tr("派另一位成员交叉审查", "Cross-review")}
                        onClick={async () => {
                          const reviewer =
                            agents.find((a) => a.id === "qa") ||
                            agents.find((a) => a.id !== selectedTask.assigned_to_agent_id) ||
                            agents[0];
                          if (!reviewer) return;
                          try {
                            await api.crossReviewTask(selectedTask.id, reviewer.id);
                            pushToast(tr(`已请 ${reviewer.name} 交叉审查并输出到协作室`, `Sent to ${reviewer.name} for review`), "success");
                          } catch (e) {
                            pushToast(String(e), "danger");
                          }
                        }}
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        title={tr("归档交付报告到 Drive", "Archive to Drive")}
                        onClick={async () => {
                          try {
                            const res = await api.archiveTaskToDrive(selectedTask.id);
                            pushToast(tr(`已归档至 ${res.saved_path}`, `Archived to ${res.saved_path}`), "success");
                          } catch (e) {
                            pushToast(String(e), "danger");
                          }
                        }}
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>

                  {selectedTask.mission_id && <Badge tone="neutral">{tr("由大管家调度，请到托管页审批", "Managed in Autopilot")}</Badge>}
                  {selectedTask.race_outcome && <Badge tone="neutral">{selectedTask.race_outcome === "winner" ? tr("已选用", "Winner") : tr("未选用 · 已归档", "Archived")}</Badge>}
                  {selectedTask.target_branch && (
                    <div className="text-xs font-mono text-[var(--ink-secondary)] break-all">
                      {tr("基线 ", "Base ")}{selectedTask.base_sha?.slice(0,10)} · {tr("候选 ", "Candidate ")}{selectedTask.candidate_sha?.slice(0,10) || "—"} → {selectedTask.target_branch}
                    </div>
                  )}
                  {selectedTask.depends_on?.map(id => {
                    const dep = tasks.find(t => t.id === id);
                    return <button className="block text-xs underline" key={id} onClick={()=>setSelectedTaskId(id)}>
                      {dep?.title || id} · {dep?.status === "done" ? tr("已批准", "Approved") : dep?.status === "in_review" ? tr("待批准，合并前需确认", "Approval needed before merge") : tr("等待上游", "Waiting for upstream")} {dep?.candidate_sha?.slice(0,10)}
                    </button>;
                  })}
                  {/* Race Mode sibling quick switch */}
                  {raceSibling && (
                    <div className="p-2.5 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <div className="w-full grid gap-1">
                        {[selectedTask,raceSibling].sort((a,b)=>(a.race_slot||"").localeCompare(b.race_slot||"")).map(t=>(
                          <div key={t.id} className="flex flex-wrap gap-x-3 gap-y-1">
                            <b>{t.race_slot} · {agentMap.get(t.assigned_to_agent_id)?.name}</b>
                            <span>{t.handoff?.changed_files?.length ?? 0} {tr("个文件","files")}</span>
                            <span>{t.gate_results?.length ? t.gate_results.filter(g=>g.ok).length+"/"+t.gate_results.length+" "+tr("检查通过","checks passed") : tr("无检查结果","No checks")}</span>
                            <span>{t.handoff?.duration_ms == null ? "—" : (t.handoff.duration_ms/1000).toFixed(1)+" s"}</span>
                            <span>{((t.handoff?.input_tokens||0)+(t.handoff?.output_tokens||0)).toLocaleString()} tok</span>
                          </div>
                        ))}
                      </div>
                      <span className="font-medium text-[var(--accent)] inline-flex items-center gap-1.5">
                        <Flag className="w-3.5 h-3.5" />
                        {tr(`赛马对比组：另一路「${raceSibling.title}」(${raceSibling.status})`, `Race sibling: "${raceSibling.title}" (${raceSibling.status})`)}
                      </span>
                      <Button size="xs" variant="secondary" onClick={() => setSelectedTaskId(raceSibling.id)}>
                        {tr("切看另一路 Diff", "Compare Other Branch")}
                      </Button>
                    </div>
                  )}

                  {/* Preflight result */}
                  {preflight && (
                    <div
                      className={`p-3 rounded-xl border text-[12px] ${
                        preflight.can_merge
                          ? "bg-[var(--success-soft)] border-[var(--success-border)] text-[var(--success)]"
                          : "bg-[var(--danger-soft)] border-[var(--danger-border)] text-[var(--danger)]"
                      }`}
                    >
                      <div className="font-semibold">{preflight.summary}</div>
                      {preflight.conflicts.length > 0 && (
                        <div className="font-mono text-[11px] mt-1">
                          Conflicts: {preflight.conflicts.join(", ")}
                        </div>
                      )}
                    </div>
                  )}

                  {selectedTask.status === "done" && selectedTask.candidate_sha &&
                    (!selectedTask.mission_id || missions.some(m=>m.id===selectedTask.mission_id && m.status==="completed")) && (
                    <Button size="xs" variant="secondary" disabled={busyTask} onClick={async()=>{
                      setBusyTask(true);
                      try {
                        const result = await api.mergeApproved(selectedTask.id, selectedTask.candidate_sha!);
                        pushToast(result.summary, "success");
                        await refreshAll();
                      } catch (e) {pushToast(String(e),"danger");}
                      finally {setBusyTask(false);}
                    }}>{tr("合入已批准版本到 ", "Merge approved revision into ")}{selectedTask.target_branch}</Button>
                  )}
                  {/* Quick Approve / Merge / Reject Bar */}
                  {!locked && selectedTask.status === "in_review" && selectedTask.candidate_sha && (
                    <div className="p-3 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] flex flex-wrap items-center gap-2">
                      <Button size="xs" variant="primary" disabled={busyTask} onClick={()=>approve(selectedTask,true)}>
                        <CheckCircle2 className="w-3.5 h-3.5" />{tr("验收并合入 ", "Approve & merge into ")}{selectedTask.target_branch}
                      </Button>
                      <Button size="xs" variant="secondary" disabled={busyTask} onClick={()=>approve(selectedTask,false)}>
                        {tr("仅验收，保留分支", "Approve only")}
                      </Button>
                      <input
                        value={rejectNote}
                        onChange={(e) => setRejectNote(e.target.value)}
                        placeholder={tr("快速打回意见（或直接点下方代码行写精确批注）...", "Quick reject note (or click diff lines below)...")}
                        className={`${studioInputCls} !h-7.5 flex-1 min-w-[180px] text-[12px]`}
                      />
                      <Button
                        size="xs"
                        variant="danger"
                        disabled={busyTask || !rejectNote.trim()}
                        onClick={async () => {
                          setBusyTask(true);
                          try {
                            await api.reviewTask(selectedTask.id, "reject", rejectNote.trim(), { auto_rerun: true, candidate_sha: selectedTask.candidate_sha });
                            setRejectNote("");
                            await refreshAll();
                            pushToast(tr("已打回并自动重跑", "Rejected & re-running"), "info");
                          } catch (e) {
                            pushToast(String(e), "danger");
                          } finally {
                            setBusyTask(false);
                          }
                        }}
                      >
                        <RotateCcw className="w-3 h-3" />
                        {tr("打回重改", "Reject")}
                      </Button>
                    </div>
                  )}

                  {/* Gate Results */}
                  {selectedTask.gate_results && selectedTask.gate_results.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[12px] font-semibold text-[var(--ink-primary)]">
                        {tr("自动质检门禁结果", "Quality Gate Results")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedTask.gate_results.map((g, idx) => (
                          <Badge key={idx} tone={g.ok ? "success" : "danger"}>
                            {g.ok ? "✅" : "❌"} {g.name} ({g.duration_ms}ms)
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Interactive Line-Level Diff Viewer */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                        {tr("代码改动对比（点击任意行写批注打回）", "Code Diff (click any line to annotate & reject)")}
                      </span>
                    </div>
                    <StudioDiffViewer
                      key={selectedTask.id}
                      rawDiff={selectedTask.git_diff}
                      existingComments={selectedTask.review_comments}
                      disabled={locked || selectedTask.status === "running"}
                      onSubmitReject={async (comments, summary, autoRerun) => {
                        try {
                          await api.reviewTask(selectedTask.id, "reject", summary || tr("请按行级批注修复", "Fix inline comments"), {
                            candidate_sha: selectedTask.candidate_sha,
                            comments,
                            auto_rerun: autoRerun,
                          });
                          await refreshAll();
                          pushToast(tr("已提交行级批注并打回续修", "Submitted line comments & rejected"), "success");
                        } catch (e) {
                          pushToast(String(e), "danger");
                          throw e;
                        }
                      }}
                    />
                  </div>

                  {/* Live & Historical CLI Logs */}
                  {(selectedTask.cli_logs || (liveLogs[selectedTask.id] || []).length > 0) && (
                    <details open={selectedTask.status === "running"} className="rounded-xl border border-[var(--border)] overflow-hidden">
                      <summary className="px-3 py-2 bg-[var(--bg-inset)] text-[12px] font-medium text-[var(--ink-secondary)] cursor-pointer inline-flex items-center gap-1.5 w-full">
                        <Terminal className="w-3.5 h-3.5" />
                        {tr("执行日志 (CLI Output)", "Execution Logs")}
                      </summary>
                      <pre className="p-3 bg-[var(--code-bg)] text-[var(--code-ink)] text-[11.5px] font-mono overflow-x-auto max-h-60 whitespace-pre-wrap">
                        {(liveLogs[selectedTask.id] || []).join("\n") || selectedTask.cli_logs}
                      </pre>
                    </details>
                  )}
                </Card>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create Task Modal */}
      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title={tr("新建单个执行任务", "Create New Task")}
      >
        <form onSubmit={handleCreateTask} className="p-5 space-y-4">
          <label className="block space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("任务标题", "Title")} *</span>
            <input required value={newTitle} onChange={(e) => setNewTitle(e.target.value)} className={studioInputCls} />
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("详细要求", "Instructions")}</span>
            <textarea rows={3} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} className={studioTextareaCls} />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[12px] text-[var(--ink-secondary)]">{tr("指派成员", "Assignee")}</span>
              <select value={newAssignee} onChange={(e) => setNewAssignee(e.target.value)} className={studioSelectCls}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.can_execute_code ? "💻" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-[12.5px] pt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={newAutoRun}
                onChange={(e) => setNewAutoRun(e.target.checked)}
                className="rounded accent-[var(--accent)]"
              />
              {tr("创建后立即开跑", "Start immediately")}
            </label>
          </div>
          {tasks.length > 0 && (
            <div className="space-y-1">
              <span className="text-[12px] text-[var(--ink-secondary)]">{tr("前置依赖任务（可选）", "Depends On (optional)")}</span>
              <div className="flex flex-wrap gap-1.5">
                {tasks.map((t) => {
                  const picked = newDeps.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setNewDeps((p) => (picked ? p.filter((x) => x !== t.id) : [...p, t.id]))}
                      className={`px-2 py-0.5 rounded-full text-[11.5px] border ${
                        picked
                          ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]"
                          : "bg-[var(--bg-inset)] border-[var(--border)] text-[var(--ink-secondary)]"
                      }`}
                    >
                      {t.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
            <Button variant="ghost" onClick={() => setShowCreate(false)}>{tr("取消", "Cancel")}</Button>
            <Button type="submit" variant="primary" disabled={!newTitle.trim()}>{tr("创建任务", "Create")}</Button>
          </div>
        </form>
      </Modal>

      {/* Race Mode Modal */}
      <Modal
        open={showRace}
        onClose={() => setShowRace(false)}
        title={
          <>
            <Flag className="w-4.5 h-4.5 text-[var(--accent)]" />
            {tr("双引擎赛马模式 (Race Mode)", "Dual-Engine Race Mode")}
          </>
        }
        subtitle={tr(
          "同一需求同时派给两位成员在各自隔离分支并行实现，跑完直接对比 Diff 择优合并。",
          "Run the same task simultaneously on two agents in isolated branches, then compare diffs and merge the winner."
        )}
      >
        <form onSubmit={handleLaunchRace} className="p-5 space-y-4">
          <label className="block space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("赛马题目", "Task Title")} *</span>
            <input required value={raceTitle} onChange={(e) => setRaceTitle(e.target.value)} className={studioInputCls} />
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("需求细节", "Specification")}</span>
            <textarea rows={3} value={raceDesc} onChange={(e) => setRaceDesc(e.target.value)} className={studioTextareaCls} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[12px] text-[var(--ink-secondary)]">{tr("赛道 A 选手", "Contender A")}</span>
              <select value={raceA} onChange={(e) => setRaceA(e.target.value)} className={studioSelectCls}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({a.engine})</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-[var(--ink-secondary)]">{tr("赛道 B 选手", "Contender B")}</span>
              <select value={raceB} onChange={(e) => setRaceB(e.target.value)} className={studioSelectCls}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({a.engine})</option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
            <Button variant="ghost" onClick={() => setShowRace(false)}>{tr("取消", "Cancel")}</Button>
            <Button type="submit" variant="primary" disabled={!raceTitle.trim() || raceLaunching || raceA === raceB}>
              <Flag className="w-3.5 h-3.5" />
              {raceLaunching ? tr("启动中...", "Launching...") : tr("同时开跑", "Start Race")}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
