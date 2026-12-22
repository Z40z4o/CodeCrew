import { useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  GitBranch,
  Loader2,
  MessageSquareWarning,
  Workflow,
  XCircle,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { Agent, TaskItem, TaskStatusType } from "../types";

interface TaskDagFlowProps {
  tasks: TaskItem[];
  agents: Agent[];
  selectedTaskId: string;
  onSelectTask: (taskId: string) => void;
}

const NODE_W = 196;
const NODE_H = 76;
const COL_GAP = 48;
const ROW_GAP = 18;
const PAD_X = 12;
const PAD_Y = 24;

const STATUS_STYLE: Record<
  TaskStatusType,
  { zh: string; en: string; border: string; bg: string; badge: string }
> = {
  done: {
    zh: "已完成",
    en: "Done",
    border: "border-[#059669]/45",
    bg: "bg-[#F0FDF4]",
    badge: "bg-[#DCFCE7] text-[#047857]",
  },
  running: {
    zh: "执行中",
    en: "Running",
    border: "border-[#3370FF]/60",
    bg: "bg-[#EBF2FF]/75",
    badge: "bg-[#DCE8FF] text-[#1D4ED8]",
  },
  in_review: {
    zh: "待验收",
    en: "In Review",
    border: "border-[#D97706]/50",
    bg: "bg-[#FFFBEB]",
    badge: "bg-[#FEF3C7] text-[#B45309]",
  },
  blocked: {
    zh: "受阻",
    en: "Blocked",
    border: "border-[#F54A45]/55",
    bg: "bg-[#FEF2F2]",
    badge: "bg-[#FEE2E2] text-[#B91C1C]",
  },
  todo: {
    zh: "待执行",
    en: "To Do",
    border: "border-[#DEE0E3]",
    bg: "bg-white",
    badge: "bg-[#F2F3F5] text-[#646A73]",
  },
};

function StatusIcon({ status }: { status: TaskStatusType }) {
  if (status === "done") return <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] shrink-0" />;
  if (status === "running") return <Loader2 className="w-3.5 h-3.5 text-[#3370FF] animate-spin shrink-0" />;
  if (status === "in_review") return <Clock className="w-3.5 h-3.5 text-[#D97706] shrink-0" />;
  if (status === "blocked") return <XCircle className="w-3.5 h-3.5 text-[#F54A45] shrink-0" />;
  return <Circle className="w-3.5 h-3.5 text-[#8F959E] shrink-0" />;
}

export function TaskDagFlow({
  tasks,
  agents,
  selectedTaskId,
  onSelectTask,
}: TaskDagFlowProps) {
  const { isEn, tr } = useI18n();
  const [collapsed, setCollapsed] = useState(false);

  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const layout = useMemo(() => {
    // Explicit chronological sort makes stage layout deterministic regardless of WS update order
    const ordered = [...tasks].sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""));
    const byId = new Map(ordered.map((t) => [t.id, t]));
    const depthMemo = new Map<string, number>();

    const calcDepth = (id: string, visiting: Set<string>): number => {
      if (depthMemo.has(id)) return depthMemo.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const t = byId.get(id);
      const validDeps = (t?.depends_on || []).filter((d) => byId.has(d) && d !== id);
      const d =
        validDeps.length === 0
          ? 0
          : Math.max(...validDeps.map((depId) => calcDepth(depId, visiting) + 1));
      visiting.delete(id);
      depthMemo.set(id, d);
      return d;
    };

    const columns = new Map<number, TaskItem[]>();
    for (const t of ordered) {
      const col = calcDepth(t.id, new Set());
      const arr = columns.get(col) || [];
      arr.push(t);
      columns.set(col, arr);
    }

    const colKeys = Array.from(columns.keys()).sort((a, b) => a - b);
    const positions = new Map<string, { x: number; y: number; col: number; task: TaskItem }>();
    let maxRows = 1;

    colKeys.forEach((colIdx, ci) => {
      const colTasks = columns.get(colIdx) || [];
      if (colTasks.length > maxRows) maxRows = colTasks.length;
      colTasks.forEach((t, ri) => {
        positions.set(t.id, {
          x: PAD_X + ci * (NODE_W + COL_GAP),
          y: PAD_Y + ri * (NODE_H + ROW_GAP),
          col: ci,
          task: t,
        });
      });
    });

    const edges: Array<{
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      colSpan: number;
      satisfied: boolean;
      active: boolean;
    }> = [];
    let hasSkipEdge = false;
    for (const t of ordered) {
      const targetPos = positions.get(t.id);
      if (!targetPos) continue;
      for (const depId of t.depends_on || []) {
        const srcPos = positions.get(depId);
        if (!srcPos || depId === t.id) continue;
        const src = srcPos.task;
        // Mission / Boss-review tasks require strict `done` upstream completion;
        // regular manual DAG tasks match `is_dependency_satisfied` (`done`, or `in_review` with passing gates).
        const strictDoneOnly = Boolean(src.mission_id || t.mission_id || src.requires_boss_review);
        const satisfied =
          src.status === "done" ||
          (!strictDoneOnly &&
            src.status === "in_review" &&
            (src.gate_results || []).every((g) => g.ok));
        const colSpan = Math.abs(targetPos.col - srcPos.col);
        if (colSpan > 1) hasSkipEdge = true;
        edges.push({
          id: `${depId}->${t.id}`,
          x1: srcPos.x + NODE_W,
          y1: srcPos.y + NODE_H / 2,
          x2: targetPos.x,
          y2: targetPos.y + NODE_H / 2,
          colSpan,
          satisfied,
          active: t.status === "running",
        });
      }
    }

    const width = Math.max(
      NODE_W + PAD_X * 2,
      colKeys.length * NODE_W + Math.max(0, colKeys.length - 1) * COL_GAP + PAD_X * 2
    );
    const bottomPad = hasSkipEdge ? PAD_Y + 18 : 14;
    const height = Math.max(
      NODE_H + PAD_Y + bottomPad,
      maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP + PAD_Y + bottomPad
    );

    return { colKeys, positions, edges, width, height };
  }, [tasks]);

  if (tasks.length === 0) return null;

  const doneCount = tasks.filter((t) => t.status === "done").length;
  const runningCount = tasks.filter((t) => t.status === "running").length;
  const reviewCount = tasks.filter((t) => t.status === "in_review").length;
  const pct = Math.round((doneCount / tasks.length) * 100);

  return (
    <div
      data-testid="task-dag-flow"
      className="rounded-xl bg-white border border-[#E5E6EB] overflow-hidden"
    >
      <div className="px-3.5 py-2.5 bg-[#FAFAFB] border-b border-[#E5E6EB] flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 text-[12.5px] font-semibold text-[#1F2329] hover:text-[#3370FF] transition"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          <Workflow className="w-4 h-4 text-[#3370FF]" />
          <span>{tr("任务执行流程图 / DAG 进度树", "Task Execution Flowchart & DAG Progress")}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <div className="flex items-center gap-1.5">
            <div className="w-20 h-1.5 rounded-full bg-[#E5E6EB] overflow-hidden">
              <div
                className="h-full bg-[#059669] transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="font-mono text-[#646A73]">
              {doneCount}/{tasks.length} ({pct}%)
            </span>
          </div>
          {runningCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-[#EBF2FF] text-[#3370FF] font-medium">
              {tr(`执行中 ${runningCount}`, `${runningCount} Running`)}
            </span>
          )}
          {reviewCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-[#FFF7E6] text-[#D97706] font-medium">
              {tr(`待验收 ${reviewCount}`, `${reviewCount} In Review`)}
            </span>
          )}
          <span className="text-[#8F959E] hidden sm:inline">
            {tr("点击节点切换查看 Diff 与日志", "Click any node to inspect Diff & logs")}
          </span>
        </div>
      </div>

      {!collapsed && (
        <div className="overflow-x-auto bg-[#FCFDFE] p-2">
          <div
            className="relative"
            style={{ width: `${layout.width}px`, height: `${layout.height}px` }}
          >
            {/* Stage headers watermark */}
            {layout.colKeys.map((_, ci) => (
              <div
                key={`stage-${ci}`}
                style={{
                  left: `${PAD_X + ci * (NODE_W + COL_GAP)}px`,
                  top: "0px",
                  width: `${NODE_W}px`,
                }}
                className="absolute text-[10px] font-medium uppercase tracking-wider text-[#A6ABB3] text-center pointer-events-none"
              >
                {tr(`阶段 ${ci + 1}`, `Stage ${ci + 1}`)}
              </div>
            ))}

            {/* Curved dependency connectors */}
            <svg
              width={layout.width}
              height={layout.height}
              className="absolute inset-0 pointer-events-none"
            >
              <defs>
                <marker
                  id="dag-arrow-done"
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <path d="M0,0 L7,3.5 L0,7 Z" fill="#059669" />
                </marker>
                <marker
                  id="dag-arrow-active"
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <path d="M0,0 L7,3.5 L0,7 Z" fill="#3370FF" />
                </marker>
                <marker
                  id="dag-arrow-idle"
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <path d="M0,0 L7,3.5 L0,7 Z" fill="#C9CDD4" />
                </marker>
              </defs>
              {layout.edges.map((e) => {
                const dx = Math.max(24, (e.x2 - e.x1) * 0.5);
                // Bow long-span edges (e.g. Stage 1 -> Stage 3 on same row) smoothly below intermediate cards
                const d =
                  e.colSpan > 1 && Math.abs(e.y1 - e.y2) < NODE_H
                    ? `M ${e.x1} ${e.y1} C ${e.x1 + 36} ${e.y1 + NODE_H * 0.78}, ${e.x2 - 36} ${e.y2 + NODE_H * 0.78}, ${e.x2} ${e.y2}`
                    : `M ${e.x1} ${e.y1} C ${e.x1 + dx} ${e.y1}, ${e.x2 - dx} ${e.y2}, ${e.x2} ${e.y2}`;
                const stroke = e.satisfied ? "#059669" : e.active ? "#3370FF" : "#C9CDD4";
                const marker = e.satisfied
                  ? "url(#dag-arrow-done)"
                  : e.active
                  ? "url(#dag-arrow-active)"
                  : "url(#dag-arrow-idle)";
                return (
                  <path
                    key={e.id}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={e.satisfied || e.active ? 2 : 1.5}
                    strokeDasharray={e.active ? "5 3" : undefined}
                    markerEnd={marker}
                  />
                );
              })}
            </svg>

            {/* Task nodes */}
            {Array.from(layout.positions.values()).map(({ x, y, task }) => {
              const st = STATUS_STYLE[task.status] || STATUS_STYLE.todo;
              const selected = task.id === selectedTaskId;
              const assignee = agentMap.get(task.assigned_to_agent_id);
              const gates = task.gate_results || [];
              const passedGates = gates.filter((g) => g.ok).length;
              const unresolvedNotes = (task.review_comments || []).filter((c) => !c.resolved).length;

              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onSelectTask(task.id)}
                  style={{
                    left: `${x}px`,
                    top: `${y}px`,
                    width: `${NODE_W}px`,
                    height: `${NODE_H}px`,
                  }}
                  className={`absolute rounded-xl border p-2.5 text-left transition flex flex-col justify-between shadow-[0_1px_2px_rgba(31,35,41,0.04)] ${
                    st.bg
                  } ${st.border} ${
                    selected
                      ? "ring-2 ring-[#3370FF] shadow-md"
                      : "hover:border-[#3370FF]/70 hover:shadow-sm"
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <StatusIcon status={task.status} />
                      <span className="text-[12px] font-semibold text-[#1F2329] truncate">
                        {task.title}
                      </span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-medium shrink-0 ${st.badge}`}
                    >
                      {isEn ? st.en : st.zh}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1 text-[10.5px] text-[#646A73]">
                    <span className="truncate">
                      {assignee?.name || task.assigned_to_agent_id}
                    </span>
                    <div className="flex items-center gap-1 shrink-0 font-mono">
                      {gates.length > 0 && (
                        <span
                          className={`px-1 py-0.2 rounded text-[9.5px] ${
                            passedGates === gates.length
                              ? "bg-[#DCFCE7] text-[#047857]"
                              : "bg-[#FEE2E2] text-[#B91C1C]"
                          }`}
                        >
                          {passedGates}/{gates.length}
                        </span>
                      )}
                      {task.requires_boss_review && task.status !== "done" && (
                        <span
                          title={tr("该节点需老板拍板验收", "Requires Boss checkpoint approval")}
                          className="px-1 rounded bg-[#FFF7E6] border border-[#D97706]/30 text-[#B45309] text-[9px] font-sans font-semibold"
                        >
                          {tr("老板审", "Boss")}
                        </span>
                      )}
                      {(task.reject_count || 0) > 0 && (
                        <span
                          title={tr(`已打回修改 ${task.reject_count} 次`, `Rejected ${task.reject_count}x`)}
                          className="px-1 rounded bg-[#FEE2E2] text-[#B91C1C] text-[9px]"
                        >
                          ↺{task.reject_count}
                        </span>
                      )}
                      {unresolvedNotes > 0 && (
                        <span
                          title={tr(`${unresolvedNotes} 条待修批注`, `${unresolvedNotes} unresolved comments`)}
                          className="inline-flex items-center gap-0.5 px-1 rounded bg-[#FEF3C7] text-[#B45309] text-[9.5px]"
                        >
                          <MessageSquareWarning className="w-2.5 h-2.5" />
                          {unresolvedNotes}
                        </span>
                      )}
                      {task.branch_name && (
                        <GitBranch className="w-3 h-3 text-[#3370FF]" />
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
