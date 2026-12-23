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
import { useI18n } from "../../../i18n";
import type { Agent, TaskItem, TaskStatusType } from "../../../types";

const NODE_W = 204;
const NODE_H = 78;
const COL_GAP = 48;
const ROW_GAP = 16;
const PAD_X = 12;
const PAD_Y = 26;

const STATUS_META: Record<TaskStatusType, { zh: string; en: string; border: string; bg: string; badge: string }> = {
  done: {
    zh: "已完成",
    en: "Done",
    border: "border-[var(--success-border)]",
    bg: "bg-[var(--success-soft)]",
    badge: "bg-[var(--success-soft)] text-[var(--success)]",
  },
  running: {
    zh: "推进中",
    en: "Running",
    border: "border-[var(--active)]",
    bg: "bg-[var(--active-soft)]",
    badge: "bg-[var(--active-soft)] text-[var(--active)]",
  },
  in_review: {
    zh: "待验收",
    en: "In Review",
    border: "border-[var(--warn-border)]",
    bg: "bg-[var(--warn-soft)]",
    badge: "bg-[var(--warn-soft)] text-[var(--warn)]",
  },
  blocked: {
    zh: "受阻",
    en: "Blocked",
    border: "border-[var(--danger-border)]",
    bg: "bg-[var(--danger-soft)]",
    badge: "bg-[var(--danger-soft)] text-[var(--danger)]",
  },
  todo: {
    zh: "排队中",
    en: "Queued",
    border: "border-[var(--border)]",
    bg: "bg-[var(--bg-surface)]",
    badge: "bg-[var(--bg-inset)] text-[var(--ink-secondary)]",
  },
};

function StatusDot({ status }: { status: TaskStatusType }) {
  if (status === "done") return <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />;
  if (status === "running") return <Loader2 className="w-3.5 h-3.5 text-[var(--active)] animate-spin shrink-0" />;
  if (status === "in_review") return <Clock className="w-3.5 h-3.5 text-[var(--warn)] shrink-0" />;
  if (status === "blocked") return <XCircle className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />;
  return <Circle className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />;
}

export function StudioTaskDag({
  tasks,
  agents,
  selectedTaskId = "",
  onSelectTask,
}: {
  tasks: TaskItem[];
  agents: Agent[];
  selectedTaskId?: string;
  onSelectTask: (taskId: string) => void;
}) {
  const { isEn, tr } = useI18n();
  const [collapsed, setCollapsed] = useState(false);
  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const layout = useMemo(() => {
    const ordered = [...tasks].sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""));
    const byId = new Map(ordered.map((t) => [t.id, t]));
    const depthMemo = new Map<string, number>();

    const calcDepth = (id: string, visiting: Set<string>): number => {
      if (depthMemo.has(id)) return depthMemo.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const t = byId.get(id);
      const validDeps = (t?.depends_on || []).filter((d) => byId.has(d) && d !== id);
      const d = validDeps.length === 0 ? 0 : Math.max(...validDeps.map((dep) => calcDepth(dep, visiting) + 1));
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
    const positions = new Map<string, { x: number; y: number; col: number }>();
    let maxRows = 1;
    colKeys.forEach((colKey, colIdx) => {
      const colTasks = columns.get(colKey) || [];
      maxRows = Math.max(maxRows, colTasks.length);
      colTasks.forEach((t, rowIdx) => {
        positions.set(t.id, {
          x: PAD_X + colIdx * (NODE_W + COL_GAP),
          y: PAD_Y + rowIdx * (NODE_H + ROW_GAP),
          col: colIdx,
        });
      });
    });

    const edges: Array<{ id: string; fromId: string; toId: string; x1: number; y1: number; x2: number; y2: number; done: boolean; active: boolean }> = [];
    for (const t of ordered) {
      const toPos = positions.get(t.id);
      if (!toPos) continue;
      for (const depId of t.depends_on || []) {
        const fromPos = positions.get(depId);
        const fromTask = byId.get(depId);
        if (!fromPos || !fromTask) continue;
        edges.push({
          id: `${depId}->${t.id}`,
          fromId: depId,
          toId: t.id,
          x1: fromPos.x + NODE_W,
          y1: fromPos.y + NODE_H / 2,
          x2: toPos.x,
          y2: toPos.y + NODE_H / 2,
          done: fromTask.status === "done",
          active: t.status === "running" || fromTask.status === "running",
        });
      }
    }

    const width = Math.max(460, PAD_X * 2 + colKeys.length * NODE_W + Math.max(0, colKeys.length - 1) * COL_GAP);
    const height = Math.max(120, PAD_Y + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP + 14);
    return { colKeys, positions, edges, width, height };
  }, [tasks]);

  const doneCnt = tasks.filter((t) => t.status === "done").length;
  const runningCnt = tasks.filter((t) => t.status === "running").length;
  const reviewCnt = tasks.filter((t) => t.status === "in_review").length;
  const pct = tasks.length > 0 ? Math.round((doneCnt / tasks.length) * 100) : 0;

  if (tasks.length === 0) return null;

  return (
    <div
      data-testid="task-dag-flow"
      className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden"
    >
      <div className="px-4 py-2.5 bg-[var(--bg-inset)] border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink-primary)] hover:text-[var(--accent)] transition"
        >
          {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <Workflow className="w-4 h-4 text-[var(--accent)]" />
          <span>{tr("实时执行流程图", "Live Execution Flow")}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-mono tabular-nums">
          <div className="flex items-center gap-2">
            <div className="w-24 h-1.5 rounded-full bg-[var(--border)] overflow-hidden">
              <div className="h-full bg-[var(--success)] transition-all" style={{ width: `${pct}%` }} />
            </div>
            <span className="text-[var(--ink-primary)] font-semibold">
              {doneCnt}/{tasks.length} ({pct}%)
            </span>
          </div>
          {runningCnt > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-[var(--active-soft)] text-[var(--active)]">
              {tr(`进行中 ${runningCnt}`, `${runningCnt} active`)}
            </span>
          )}
          {reviewCnt > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-[var(--warn-soft)] text-[var(--warn)]">
              {tr(`待验收 ${reviewCnt}`, `${reviewCnt} review`)}
            </span>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="overflow-x-auto p-4 bg-[var(--bg-canvas)] bg-studio-dots">
          <div className="relative" style={{ width: layout.width, height: layout.height }}>
            {layout.colKeys.map((_, idx) => (
              <div
                key={idx}
                className="absolute top-0 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]"
                style={{ left: PAD_X + idx * (NODE_W + COL_GAP), width: NODE_W }}
              >
                {tr(`阶段 0${idx + 1}`, `Stage 0${idx + 1}`)}
              </div>
            ))}

            <svg
              width={layout.width}
              height={layout.height}
              className="absolute inset-0 pointer-events-none"
            >
              {layout.edges.map((e) => {
                const dx = Math.max(26, (e.x2 - e.x1) * 0.5);
                const d = `M ${e.x1} ${e.y1} C ${e.x1 + dx} ${e.y1}, ${e.x2 - dx} ${e.y2}, ${e.x2} ${e.y2}`;
                return (
                  <path
                    key={e.id}
                    d={d}
                    fill="none"
                    stroke={e.active ? "var(--accent)" : e.done ? "var(--success)" : "var(--border-strong)"}
                    strokeWidth={e.active ? 2.5 : e.done ? 2 : 1.5}
                    strokeDasharray={e.active ? "5 3" : e.done ? undefined : "4 3"}
                    className={e.active ? "animate-dag-flow" : undefined}
                  />
                );
              })}
            </svg>

            {tasks.map((t) => {
              const pos = layout.positions.get(t.id);
              if (!pos) return null;
              const st = STATUS_META[t.status] || STATUS_META.todo;
              const owner = agentMap.get(t.assigned_to_agent_id);
              const selected = selectedTaskId === t.id;
              const unresolved = (t.review_comments || []).filter((c) => !c.resolved).length;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`dag-node-${t.id}`}
                  onClick={() => onSelectTask(t.id)}
                  style={{ left: pos.x, top: pos.y, width: NODE_W, height: NODE_H }}
                  className={`absolute p-2.5 rounded-xl border text-left transition flex flex-col justify-between ${st.border} ${st.bg} ${
                    selected ? "ring-2 ring-[var(--accent)] shadow-md" : "hover:shadow-sm"
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <StatusDot status={t.status} />
                      <span className="text-[12px] font-semibold text-[var(--ink-primary)] truncate">
                        {t.title}
                      </span>
                    </span>
                    <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-medium shrink-0 ${st.badge}`}>
                      {isEn ? st.en : st.zh}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1 text-[10.5px] text-[var(--ink-secondary)]">
                    <span className="truncate">{owner?.name || t.assigned_to_agent_id}</span>
                    <span className="inline-flex items-center gap-1 shrink-0 font-mono">
                      {t.branch_name && <GitBranch className="w-3 h-3 text-[var(--ink-muted)]" />}
                      {unresolved > 0 && (
                        <span className="text-[var(--warn)] inline-flex items-center gap-0.5">
                          <MessageSquareWarning className="w-3 h-3" />
                          {unresolved}
                        </span>
                      )}
                    </span>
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
