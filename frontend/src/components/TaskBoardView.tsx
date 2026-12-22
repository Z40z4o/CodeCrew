import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  FolderUp,
  GitBranch,
  GitMerge,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import type {
  Agent,
  Channel,
  EffortType,
  MergePreflightResult,
  SessionItem,
  TaskItem,
  TaskStatusType,
} from "../types";
import { DiffReviewViewer } from "./DiffReviewViewer";
import { EffortSelector, ModelSelector } from "./ModelSelector";
import { TaskDagFlow } from "./TaskDagFlow";

interface TaskBoardViewProps {
  channel: Channel | null;
  agents: Agent[];
  tasks: TaskItem[];
  sessions: SessionItem[];
  agyModels: string[];
  codexModels: string[];
  claudeModels?: string[];
  codexModelEfforts: Record<string, EffortType[]>;
  liveLogs: Record<string, string[]>;
  selectedTaskId: string;
  setSelectedTaskId: (id: string) => void;
  onRefreshAll: () => Promise<void>;
  onBackToChat?: () => void;
}

const STATUS_BADGE: Record<TaskStatusType, { zh: string; en: string; cls: string }> = {
  todo: { zh: "待执行", en: "To Do", cls: "bg-[#F2F3F5] text-[#646A73]" },
  running: { zh: "执行中", en: "Running", cls: "bg-[#EBF2FF] text-[#3370FF]" },
  in_review: { zh: "待验收", en: "In Review", cls: "bg-[#FFF7E6] text-[#D97706]" },
  done: { zh: "已完成", en: "Done", cls: "bg-[#E8F8F0] text-[#059669]" },
  blocked: { zh: "受阻", en: "Blocked", cls: "bg-[#FEECEB] text-[#F54A45]" },
};

export function TaskBoardView({
  channel,
  agents,
  tasks,
  sessions,
  agyModels,
  codexModels,
  claudeModels = [],
  codexModelEfforts,
  liveLogs,
  selectedTaskId,
  setSelectedTaskId,
  onRefreshAll,
  onBackToChat,
}: TaskBoardViewProps) {
  const { isEn, tr } = useI18n();
  const statusLabel = (s: TaskStatusType) => {
    const b = STATUS_BADGE[s] || STATUS_BADGE.todo;
    return isEn ? b.en : b.zh;
  };
  const [filter, setFilter] = useState<"all" | TaskStatusType>("all");
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [assignee, setAssignee] = useState("coder");
  const [overrideModel, setOverrideModel] = useState("");
  const [overrideEffort, setOverrideEffort] = useState<"" | EffortType>("");
  const [persistentMode, setPersistentMode] = useState(false);
  const [maxIterations, setMaxIterations] = useState(5);
  const [reviewerId, setReviewerId] = useState("qa");
  const [newDeps, setNewDeps] = useState<string[]>([]);
  const [preflightResult, setPreflightResult] = useState<MergePreflightResult | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  useEffect(() => {
    setPreflightResult(null);
  }, [selectedTaskId]);

  useEffect(() => {
    if (!agents.length) return;
    if (!agents.some((a) => a.id === assignee)) {
      setAssignee((agents.find((a) => a.can_execute_code) || agents[0]).id);
    }
    if (!agents.some((a) => a.id === reviewerId)) {
      setReviewerId((agents.find((a) => /qa|测试|审查/i.test(a.name)) || agents[0]).id);
    }
  }, [agents, assignee, reviewerId]);

  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const filtered = filter === "all" ? tasks : tasks.filter((t) => t.status === filter);
  const activeTask =
    filtered.find((t) => t.id === selectedTaskId) ||
    tasks.find((t) => t.id === selectedTaskId) ||
    filtered[0] ||
    null;

  const createTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!channel || !newTitle.trim()) return;
    const created = await api.createTask({
      channel_id: channel.id,
      title: newTitle.trim(),
      description: newDesc.trim() || newTitle.trim(),
      assigned_to_agent_id: assignee,
      depends_on: newDeps,
    });
    setNewTitle("");
    setNewDesc("");
    setNewDeps([]);
    setSelectedTaskId(created.id);
    await onRefreshAll();
  };

  return (
    <div className="flex-1 flex h-full min-w-0 bg-white">
      {/* Left Master List */}
      <div className="w-[340px] shrink-0 border-r border-[#E5E6EB] flex flex-col bg-[#FAFAFB]">
        <div className="p-4 border-b border-[#E5E6EB] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {onBackToChat && (
                <button
                  onClick={onBackToChat}
                  title={tr("返回群聊", "Back to chat")}
                  className="h-7 px-2 rounded-md bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[#1F2329] text-[12px] inline-flex items-center gap-1 shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> {tr("返回", "Back")}
                </button>
              )}
              <h2 className="text-[15px] font-semibold text-[#1F2329] truncate">
                {tr("任务看板", "Task Board")} {channel ? `· ${channel.name}` : ""}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {channel && tasks.some((t) => t.status === "todo") && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await api.runReadyDag(channel.id, persistentMode, maxIterations);
                      setActionMsg(
                        res.started_task_ids.length > 0
                          ? tr(
                              `DAG 并行调度已启动 ${res.started_task_ids.length} 个就绪任务（${res.waiting_task_ids.length} 个等待上游完成）`,
                              `DAG started ${res.started_task_ids.length} ready tasks (${res.waiting_task_ids.length} waiting on upstream)`
                            )
                          : tr(
                              `暂无可立即启动的就绪任务（${res.waiting_task_ids.length} 个正等待前置依赖）`,
                              `No ready tasks yet (${res.waiting_task_ids.length} waiting on dependencies)`
                            )
                      );
                      await onRefreshAll();
                    } catch (err) {
                      setActionMsg(tr(`DAG 调度失败: ${String(err)}`, `DAG launch failed: ${String(err)}`));
                    }
                  }}
                  title={tr(
                    "自动并行启动所有前置依赖已满足的待执行任务，完成后自动接力下游",
                    "Run all dependency-satisfied tasks in parallel and auto-trigger downstream tasks"
                  )}
                  className="h-7 px-2 rounded-md bg-[#EBF2FF] hover:bg-[#DCE8FF] text-[#3370FF] text-[11.5px] font-medium inline-flex items-center gap-1"
                >
                  <Play className="w-3 h-3" /> {tr("并行调度 DAG", "Run DAG")}
                </button>
              )}
              <span className="text-[12px] text-[#8F959E]">
                {tr(`${tasks.length} 项`, `${tasks.length} tasks`)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-1">
            {(["all", "todo", "running", "in_review", "done", "blocked"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setFilter(s)}
                className={`px-2 py-0.5 rounded-md text-[11.5px] transition ${
                  filter === s
                    ? "bg-[#3370FF] text-white font-medium"
                    : "bg-white border border-[#E5E6EB] text-[#646A73] hover:bg-[#F5F6F7]"
                }`}
              >
                {s === "all" ? tr("全部", "All") : statusLabel(s)}
              </button>
            ))}
          </div>

          {channel && (
            <form onSubmit={createTask} className="p-2.5 rounded-xl bg-white border border-[#E5E6EB] space-y-2">
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={tr("新建任务标题...", "New task title...")}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12.5px] outline-none focus:border-[#3370FF]"
              />
              <textarea
                rows={2}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder={tr("目标与验收标准...", "Goal & acceptance criteria...")}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px] outline-none focus:border-[#3370FF]"
              />
              <div className="flex gap-2">
                <select
                  value={assignee}
                  onChange={(e) => setAssignee(e.target.value)}
                  className="flex-1 h-7 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {tr(`指派: ${a.name}`, `Assign: ${a.name}`)}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="h-7 px-3 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12px] font-medium inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> {tr("派单", "Create")}
                </button>
              </div>
              {tasks.length > 0 && (
                <div className="space-y-1 pt-0.5">
                  <div className="text-[11px] text-[#8F959E]">
                    {tr("前置依赖 DAG（可选，完成后自动触发）：", "Upstream DAG dependencies (optional, auto-triggers):")}
                  </div>
                  <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
                    {tasks.slice(0, 12).map((t) => {
                      const picked = newDeps.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setNewDeps((prev) =>
                              picked ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                            )
                          }
                          className={`px-1.5 py-0.5 rounded text-[11px] border truncate max-w-[140px] ${
                            picked
                              ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF]"
                              : "bg-[#F7F8FA] border-[#E5E6EB] text-[#646A73]"
                          }`}
                          title={t.title}
                        >
                          {picked ? "✓ " : ""}
                          {t.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </form>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {filtered.length === 0 ? (
            <div className="text-center text-[12.5px] text-[#8F959E] py-12">
              {tr("暂无符合条件的任务", "No tasks match this filter")}
            </div>
          ) : (
            filtered.map((t) => {
              const active = activeTask?.id === t.id;
              const badge = STATUS_BADGE[t.status] || STATUS_BADGE.todo;
              return (
                <button
                  key={t.id}
                  onClick={() => setSelectedTaskId(t.id)}
                  className={`w-full text-left p-3 rounded-xl border transition ${
                    active
                      ? "bg-[#EBF2FF] border-[#3370FF]/50"
                      : "bg-white border-[#E5E6EB] hover:border-[#C9CDD4]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#1F2329] line-clamp-1">
                      {t.title}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] shrink-0 ${badge.cls}`}>
                      {statusLabel(t.status)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11.5px] text-[#8F959E]">
                    <span>
                      {agentMap.get(t.assigned_by_agent_id)?.name || t.assigned_by_agent_id} →{" "}
                      {agentMap.get(t.assigned_to_agent_id)?.name || t.assigned_to_agent_id}
                    </span>
                    <span className="flex items-center gap-1.5 font-mono shrink-0 whitespace-nowrap">
                      {(t.depends_on || []).length > 0 && (
                        <span className="px-1.5 py-0.2 rounded bg-[#FFF7E6] text-[#D97706] font-sans text-[10.5px] whitespace-nowrap">
                          {tr(`依赖 ${t.depends_on?.length}`, `Deps ${t.depends_on?.length}`)}
                        </span>
                      )}
                      {t.id}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Detail Pane */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {tasks.length > 0 && (
          <TaskDagFlow
            tasks={tasks}
            agents={agents}
            selectedTaskId={activeTask?.id || ""}
            onSelectTask={setSelectedTaskId}
          />
        )}
        {!activeTask ? (
          <div className="h-full flex items-center justify-center text-[#8F959E] text-sm">
            {tr("从左侧选择一个任务查看详情、CLI 日志与 Git Diff", "Select a task on the left to inspect details, CLI logs & Git diff")}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E6EB]">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-[18px] font-semibold text-[#1F2329]">{activeTask.title}</h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[12px] font-medium ${
                      (STATUS_BADGE[activeTask.status] || STATUS_BADGE.todo).cls
                    }`}
                  >
                    {statusLabel(activeTask.status)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#646A73]">
                  <span>ID: {activeTask.id}</span>
                  <span>
                    {tr("执行者：", "Assignee: ")}
                    {agentMap.get(activeTask.assigned_to_agent_id)?.name || activeTask.assigned_to_agent_id}
                  </span>
                  {activeTask.branch_name && (
                    <span className="inline-flex items-center gap-1 font-mono text-[#3370FF]">
                      <GitBranch className="w-3.5 h-3.5" /> {activeTask.branch_name}
                    </span>
                  )}
                  {(() => {
                    const targetAg = agentMap.get(activeTask.assigned_to_agent_id);
                    const matchedSess = sessions.find(
                      (s) =>
                        s.agent_id === activeTask.assigned_to_agent_id &&
                        (!targetAg || s.engine === targetAg.engine)
                    );
                    if (!matchedSess) {
                      return (
                        <span className="text-[#8F959E]">
                          {tr("将开启新 CLI 长会话", "Will start a new CLI session")}
                        </span>
                      );
                    }
                    return (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#E8F8F0] text-[#059669]">
                        {tr("长会话已绑定:", "Session bound:")} {matchedSess.session_id.slice(0, 8)}
                        <button
                          type="button"
                          onClick={async () => {
                            await api.resetSessions(activeTask.channel_id, activeTask.assigned_to_agent_id);
                            setActionMsg(
                              tr(
                                "已重置该角色在此群的 CLI 长会话，下次执行将全新启动",
                                "Reset this agent's CLI session for this channel"
                              )
                            );
                            await onRefreshAll();
                          }}
                          title={tr("重置开发长会话", "Reset work session")}
                          className="hover:text-[#047857]"
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })()}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <ModelSelector
                    engine={agentMap.get(activeTask.assigned_to_agent_id)?.engine || "codex"}
                    value={overrideModel}
                    onChange={setOverrideModel}
                    agyModels={agyModels}
                    codexModels={codexModels}
                    claudeModels={claudeModels}
                    placeholder={tr("覆盖模型(默认跟角色)", "Model override (default)")}
                    className="h-8 w-44 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px] font-mono outline-none"
                  />
                  {overrideModel && (
                    <button
                      type="button"
                      onClick={() => setOverrideModel("")}
                      title={tr("清除覆盖模型", "Clear model override")}
                      className="h-8 w-7 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[#646A73] hover:text-[#1F2329] flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <EffortSelector
                  engine={agentMap.get(activeTask.assigned_to_agent_id)?.engine}
                  model={overrideModel || agentMap.get(activeTask.assigned_to_agent_id)?.model || ""}
                  value={overrideEffort}
                  onChange={setOverrideEffort}
                  codexModelEfforts={codexModelEfforts}
                  allowEmpty
                  emptyLabel={tr("默认强度", "Default effort")}
                  className="h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
                />
                <label
                  className="h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px] text-[#1F2329] inline-flex items-center gap-1.5 cursor-pointer select-none"
                  title={tr(
                    "开启后将持续自查、跑测试并修复，直到模型输出 [TASK_DONE] 或达到最大轮数",
                    "Iteratively self-check, run gates & fix errors until [TASK_DONE] or max rounds"
                  )}
                >
                  <input
                    type="checkbox"
                    checked={persistentMode}
                    onChange={(e) => setPersistentMode(e.target.checked)}
                    className="rounded accent-[#3370FF]"
                  />
                  {tr("持续模式", "Auto Loop")}
                </label>
                {persistentMode && (
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={maxIterations}
                    onChange={(e) =>
                      setMaxIterations(Math.max(1, Math.min(12, Number(e.target.value) || 5)))
                    }
                    title={tr("持续模式最大迭代轮数", "Max auto-loop iterations")}
                    className="h-8 w-14 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px] font-mono text-center"
                  />
                )}
                {activeTask.status === "running" && (
                  <button
                    onClick={async () => {
                      await api.stopTask(activeTask.id);
                      setActionMsg(tr("已发送停止信号，当前轮执行结束后立即中止", "Stop signal sent; terminating task"));
                    }}
                    className="h-8 px-3 rounded-lg bg-[#FEECEB] hover:bg-[#FDD8D6] text-[#F54A45] text-[12.5px] font-medium inline-flex items-center gap-1"
                  >
                    <Square className="w-3 h-3 fill-current" /> {tr("停止任务", "Stop Task")}
                  </button>
                )}
                <button
                  onClick={async () => {
                    try {
                      await api.runTask(activeTask.id, {
                        override_model: overrideModel.trim() || null,
                        override_effort: overrideEffort || null,
                        persistent_mode: persistentMode,
                        max_iterations: maxIterations,
                      });
                      setActionMsg(
                        persistentMode
                          ? tr(
                              `已开启持续模式（最多 ${maxIterations} 轮），正在自主推进...`,
                              `Auto loop started (up to ${maxIterations} iterations)...`
                            )
                          : tr("已触发后台 CLI 执行，正在输出日志...", "CLI execution triggered; streaming logs...")
                      );
                      await onRefreshAll();
                    } catch (err) {
                      setActionMsg(tr(`无法启动任务: ${String(err)}`, `Failed to start task: ${String(err)}`));
                    }
                  }}
                  disabled={activeTask.status === "running"}
                  className="h-8 px-3.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" /> {persistentMode ? tr("持续推进", "Run Auto Loop") : tr("执行 CLI 任务", "Run CLI Task")}
                </button>
              </div>
            </div>

            {actionMsg && (
              <div className="px-3.5 py-2 rounded-lg bg-[#EBF2FF] text-[#3370FF] text-[12.5px]">
                {actionMsg}
              </div>
            )}

            <div className="p-4 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] text-[13px] text-[#1F2329] whitespace-pre-wrap">
              {activeTask.description}
            </div>

            {/* Phase B: DAG Dependencies */}
            {tasks.length > 1 && (
              <div className="p-3 rounded-xl bg-white border border-[#E5E6EB] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#1F2329]">
                    {tr(
                      "DAG 前置依赖（点击切换，前置任务全部达标后自动接力）",
                      "DAG Upstream Dependencies (click to toggle; auto-chains once satisfied)"
                    )}
                  </span>
                  <span className="text-[11px] text-[#8F959E]">
                    {tr(
                      `${(activeTask.depends_on || []).length} 项前置依赖`,
                      `${(activeTask.depends_on || []).length} dependencies`
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tasks
                    .filter((t) => t.id !== activeTask.id)
                    .slice(0, 15)
                    .map((t) => {
                      const deps = activeTask.depends_on || [];
                      const isDep = deps.includes(t.id);
                      const satisfied =
                        t.status === "done" ||
                        (t.status === "in_review" &&
                          (t.gate_results || []).every((g) => g.ok));
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={async () => {
                            const nextDeps = isDep
                              ? deps.filter((d) => d !== t.id)
                              : [...deps, t.id];
                            try {
                              await api.updateTaskDependencies(activeTask.id, nextDeps);
                              setActionMsg(tr("DAG 前置依赖已更新", "DAG dependencies updated"));
                              await onRefreshAll();
                            } catch (err) {
                              setActionMsg(tr(`依赖设置失败: ${String(err)}`, `Dependency error: ${String(err)}`));
                            }
                          }}
                          className={`px-2 py-0.5 rounded-md text-[11.5px] border inline-flex items-center gap-1 ${
                            isDep
                              ? satisfied
                                ? "bg-[#E8F8F0] border-[#059669]/40 text-[#059669]"
                                : "bg-[#FFF7E6] border-[#D97706]/40 text-[#D97706]"
                              : "bg-[#FAFAFB] border-[#E5E6EB] text-[#646A73] hover:border-[#3370FF]"
                          }`}
                        >
                          <span>{isDep ? (satisfied ? "✅" : "⏳") : "+"}</span>
                          <span className="truncate max-w-[160px]">{t.title}</span>
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Phase A: Deterministic Quality Gates & Structured Handoff Packet */}
            {((activeTask.gate_results && activeTask.gate_results.length > 0) ||
              (activeTask.handoff && activeTask.handoff.verification)) && (
              <div className="p-4 rounded-xl bg-white border border-[#E5E6EB] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12.5px] font-semibold text-[#1F2329] mr-1">
                      {tr("质量门禁与交接包", "Quality Gates & Handoff Packet")}
                    </span>
                    {(activeTask.gate_results || []).map((g, i) => (
                      <span
                        key={`${g.level}-${g.name}-${i}`}
                        title={`${g.command} (${g.duration_ms}ms)\n${g.snippet}`}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                          g.ok
                            ? "bg-[#E8F8F0] text-[#059669]"
                            : "bg-[#FEECEB] text-[#F54A45]"
                        }`}
                      >
                        {g.ok ? "✅" : "❌"} {g.level} {g.name} ({g.duration_ms}ms)
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={activeTask.status === "running"}
                    onClick={async () => {
                      try {
                        await api.runTaskGates(activeTask.id);
                        setActionMsg(tr("已重跑质量门禁检查", "Quality gates re-executed"));
                        await onRefreshAll();
                      } catch (err) {
                        setActionMsg(tr(`重跑门禁失败: ${String(err)}`, `Failed to re-run gates: ${String(err)}`));
                      }
                    }}
                    className="h-7 px-2.5 rounded-md bg-[#F5F6F7] hover:bg-[#EBEDF0] disabled:opacity-40 text-[#1F2329] text-[11.5px] inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" /> {tr("重跑门禁", "Re-run Gates")}
                  </button>
                </div>

                {activeTask.handoff && activeTask.handoff.verification && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12px] bg-[#FAFAFB] p-3 rounded-lg border border-[#E5E6EB]">
                    <div>
                      <span className="font-semibold text-[#1F2329]">{tr("改动文件：", "Changed files: ")}</span>
                      <span className="text-[#646A73] font-mono">
                        {(activeTask.handoff.changed_files || []).length > 0
                          ? (activeTask.handoff.changed_files || []).join(", ")
                          : tr("无", "None")}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-[#1F2329]">{tr("门禁验证：", "Verification: ")}</span>
                      <span className="text-[#646A73]">{activeTask.handoff.verification}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[#1F2329]">{tr("交付摘要：", "Risks / Notes: ")}</span>
                      <span className="text-[#646A73]">{activeTask.handoff.risks}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[#1F2329]">{tr("建议动作：", "Next action: ")}</span>
                      <span className="text-[#3370FF]">{activeTask.handoff.next_action}</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Phase 2 Action Toolbar */}
            <div className="flex flex-wrap items-center gap-2.5 p-3.5 rounded-xl bg-white border border-[#E5E6EB]">
              <select
                value={reviewerId}
                onChange={(e) => setReviewerId(e.target.value)}
                className="h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[12px]"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {tr(`审查人: ${a.name}`, `Reviewer: ${a.name}`)}
                  </option>
                ))}
              </select>
              <button
                onClick={async () => {
                  try {
                    await api.crossReviewTask(activeTask.id, reviewerId);
                    setActionMsg(tr("交叉代码审查意见已发送至讨论群", "Cross-review posted to channel"));
                    await onRefreshAll();
                  } catch (err) {
                    setActionMsg(tr(`交叉审查失败: ${String(err)}`, `Cross-review failed: ${String(err)}`));
                  }
                }}
                className="h-8 px-3 rounded-lg bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#1F2329] text-[12.5px] inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4 text-[#3370FF]" /> {tr("发起交叉审查", "Cross Review")}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await api.mergePreflight(activeTask.id);
                    setPreflightResult(res);
                    setActionMsg(res.summary);
                  } catch (err) {
                    setActionMsg(tr(`冲突预检失败: ${String(err)}`, `Preflight failed: ${String(err)}`));
                  }
                }}
                title={tr(
                  "使用 git merge-tree 零代价预检分支合并冲突，不触碰主工作区",
                  "Zero-touch git merge-tree conflict check without modifying main worktree"
                )}
                className="h-8 px-3 rounded-lg bg-[#EBF2FF] hover:bg-[#DCE8FF] text-[#3370FF] text-[12.5px] font-medium inline-flex items-center gap-1.5"
              >
                <GitBranch className="w-4 h-4" /> {tr("冲突预检", "Conflict Check")}
              </button>
              <button
                disabled={activeTask.status === "running"}
                onClick={async () => {
                  try {
                    await api.reviewTask(activeTask.id, "approve_merge", tr("审批通过并合并主分支", "Approved & merged to main"));
                    setActionMsg(tr("任务已验收通过并合并到主分支", "Approved and merged into main branch"));
                    await onRefreshAll();
                  } catch (err) {
                    setActionMsg(tr(`合并失败: ${String(err)}`, `Merge failed: ${String(err)}`));
                  }
                }}
                className="h-8 px-3 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-40 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
              >
                <GitMerge className="w-4 h-4" /> {tr("批准并合并分支", "Approve & Merge")}
              </button>
              <button
                disabled={activeTask.status === "running"}
                onClick={async () => {
                  try {
                    await api.reviewTask(activeTask.id, "approve", tr("标记完成", "Marked done"));
                    setActionMsg(tr("已标记为完成", "Marked as done"));
                    await onRefreshAll();
                  } catch (err) {
                    setActionMsg(tr(`操作失败: ${String(err)}`, `Action failed: ${String(err)}`));
                  }
                }}
                className="h-8 px-3 rounded-lg bg-[#EBF2FF] hover:bg-[#DCE8FF] disabled:opacity-40 text-[#3370FF] text-[12.5px] inline-flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" /> {tr("仅标记完成", "Mark Done")}
              </button>
              <button
                disabled={activeTask.status === "running"}
                onClick={async () => {
                  try {
                    await api.reviewTask(activeTask.id, "reject", tr("打回修改", "Changes requested"));
                    setActionMsg(tr("已打回为待执行", "Returned to To Do"));
                    await onRefreshAll();
                  } catch (err) {
                    setActionMsg(tr(`打回失败: ${String(err)}`, `Reject failed: ${String(err)}`));
                  }
                }}
                className="h-8 px-3 rounded-lg bg-[#FEECEB] disabled:opacity-40 text-[#F54A45] text-[12.5px] inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" /> {tr("打回", "Reject")}
              </button>
              <button
                onClick={async () => {
                  try {
                    const r = await api.archiveTaskToDrive(activeTask.id);
                    setActionMsg(tr(`已归档到 Drive 同步目录: ${r.saved_path}`, `Archived to Drive folder: ${r.saved_path}`));
                  } catch (err) {
                    setActionMsg(tr(`归档失败: ${String(err)}`, `Archive failed: ${String(err)}`));
                  }
                }}
                className="h-8 px-3 rounded-lg border border-[#DEE0E3] hover:bg-[#F5F6F7] text-[#646A73] text-[12.5px] inline-flex items-center gap-1.5 ml-auto"
              >
                <FolderUp className="w-4 h-4" /> {tr("归档到 Drive", "Archive to Drive")}
              </button>
            </div>

            {/* Phase B: git merge-tree Zero-Cost Preflight Banner */}
            {preflightResult && (
              <div
                className={`p-3 rounded-xl border text-[12px] space-y-1 ${
                  preflightResult.can_merge
                    ? "bg-[#E8F8F0] border-[#059669]/30 text-[#047857]"
                    : "bg-[#FEECEB] border-[#F54A45]/30 text-[#D92D20]"
                }`}
              >
                <div className="font-semibold flex items-center justify-between gap-2">
                  <span>
                    {preflightResult.can_merge
                      ? tr("✅ 合并预检通过", "✅ Merge preflight passed")
                      : tr("❌ 合并预检拦截冲突", "❌ Merge conflicts detected")}
                    {tr(
                      `（${preflightResult.branch_name || "-"} → ${preflightResult.base_branch || "-"}）`,
                      ` (${preflightResult.branch_name || "-"} → ${preflightResult.base_branch || "-"})`
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreflightResult(null)}
                    className="text-current opacity-60 hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div>{preflightResult.summary}</div>
                {preflightResult.conflicts.length > 0 && (
                  <div className="font-mono text-[11.5px]">
                    {tr("冲突文件:", "Conflicting files:")} {preflightResult.conflicts.join(", ")}
                  </div>
                )}
              </div>
            )}

            {/* Live CLI Logs */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#1F2329]">
                <Terminal className="w-4 h-4 text-[#646A73]" /> {tr("CLI 实时执行日志", "Live CLI Execution Logs")}
              </div>
              <pre className="p-3.5 rounded-xl bg-[#1F2329] text-[#E5E6EB] font-mono text-[12px] max-h-60 overflow-auto whitespace-pre-wrap">
                {liveLogs[activeTask.id]?.join("\n") || activeTask.cli_logs || tr("(尚无执行日志)", "(No CLI logs yet)")}
              </pre>
            </div>

            {/* Interactive File Tree + Line-Level Diff Review & Comment-to-Fix */}
            <DiffReviewViewer
              taskId={activeTask.id}
              rawDiff={activeTask.git_diff || ""}
              persistedComments={activeTask.review_comments || []}
              disabled={activeTask.status === "running"}
              onSubmitReject={async (comments, summary, autoRerun) => {
                try {
                  await api.reviewTask(activeTask.id, "reject", summary, {
                    comments,
                    auto_rerun: autoRerun,
                  });
                  setActionMsg(
                    autoRerun
                      ? tr(
                          `已带 ${comments.length} 条行级批注打回并自动触发原工作区续修`,
                          `Rejected with ${comments.length} line comments — auto-fixing in worktree`
                        )
                      : tr(
                          `已带 ${comments.length} 条行级批注打回为待执行`,
                          `Rejected with ${comments.length} line comments`
                        )
                  );
                  await onRefreshAll();
                } catch (err) {
                  setActionMsg(tr(`批注打回失败: ${String(err)}`, `Failed to submit review comments: ${String(err)}`));
                  throw err;
                }
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}
