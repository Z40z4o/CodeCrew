from __future__ import annotations

import asyncio
import json
import uuid

from fastapi import APIRouter, HTTPException

from ..database import db_session, utc_now
from ..models import (
    EffortType,
    MergePreflightOut,
    TaskCreate,
    TaskCrossReviewRequest,
    TaskDepsUpdateRequest,
    TaskOut,
    TaskReviewRequest,
    TaskRunRequest,
)
from ..services.integration_service import notify_external_webhooks
from ..services.orchestrator import _build_handoff_packet, _enrich_task_row, orchestrator
from ..services.quality_gate_service import run_quality_gates
from ..services.workspace_service import (
    archive_to_drive,
    capture_worktree_diff,
    commit_and_merge_worktree,
    preflight_merge_check,
)

router = APIRouter(prefix="/api/tasks", tags=["tasks"])


def _row_to_task_out(row) -> TaskOut:
    return TaskOut(**_enrich_task_row(row))


@router.get("", response_model=list[TaskOut])
def list_tasks(channel_id: str | None = None):
    with db_session() as conn:
        if channel_id:
            rows = conn.execute(
                "SELECT * FROM tasks WHERE channel_id = ? ORDER BY created_at DESC",
                (channel_id,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM tasks ORDER BY created_at DESC").fetchall()
    return [_row_to_task_out(r) for r in rows]


async def _run_task_bg(
    task_id: str,
    override_model: str | None = None,
    override_effort: EffortType | None = None,
    persistent_mode: bool = False,
    max_iterations: int = 5,
    force: bool = False,
) -> None:
    try:
        await orchestrator.execute_task_worker(
            task_id,
            override_model=override_model,
            override_effort=override_effort,
            persistent_mode=persistent_mode,
            max_iterations=max_iterations,
            force=force,
        )
    except Exception as exc:
        err_text = f"任务异步执行异常: {exc}"
        updated_row = None
        with db_session() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
            if row:
                prev_logs = row["cli_logs"] or ""
                new_logs = (prev_logs + "\n[ERROR] " + err_text).strip()[-40000:]
                conn.execute(
                    "UPDATE tasks SET status = 'blocked', cli_logs = ?, updated_at = ? WHERE id = ?",
                    (new_logs, utc_now(), task_id),
                )
                updated_row = _enrich_task_row(
                    conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
                )
        if updated_row:
            await orchestrator.emit(updated_row["channel_id"], "task_updated", {"task": updated_row})
            msg = orchestrator.insert_message(
                channel_id=updated_row["channel_id"],
                sender_type="system",
                sender_id="system",
                sender_name="System",
                content=f"任务 `{updated_row['title']}` ({task_id}) 启动失败：{exc}",
                task_id=task_id,
            )
            await orchestrator.emit(updated_row["channel_id"], "message", {"message": msg})
    finally:
        orchestrator._active_task_ids.discard(task_id)


@router.post("/channel/{channel_id}/run-ready")
async def run_ready_dag_tasks(channel_id: str, body: TaskRunRequest | None = None):
    with db_session() as conn:
        ch = conn.execute("SELECT id FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    req = body or TaskRunRequest()
    orchestrator.set_active_dag(channel_id, req.persistent_mode, req.max_iterations)
    result = await orchestrator.trigger_ready_downstream_tasks(
        channel_id,
        persistent_mode=req.persistent_mode,
        max_iterations=req.max_iterations,
    )
    return {"ok": True, "channel_id": channel_id, **result}


@router.post("", response_model=TaskOut)
async def create_task(body: TaskCreate):
    try:
        rec = orchestrator.create_task_record(
            channel_id=body.channel_id,
            title=body.title,
            description=body.description,
            assigned_by_agent_id=body.assigned_by_agent_id,
            assigned_to_agent_id=body.assigned_to_agent_id,
            depends_on=body.depends_on,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    await orchestrator.emit(body.channel_id, "task_created", {"task": _enrich_task_row(rec)})
    if body.auto_run:
        orchestrator._active_task_ids.add(rec["id"])
        asyncio.create_task(_run_task_bg(rec["id"]))
    return _row_to_task_out(rec)


@router.patch("/{task_id}/dependencies", response_model=TaskOut)
async def update_task_dependencies(task_id: str, body: TaskDepsUpdateRequest):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        channel_id = row["channel_id"]
    try:
        cleaned = orchestrator.validate_task_dependencies(channel_id, task_id, body.depends_on)
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    with db_session() as conn:
        conn.execute(
            "UPDATE tasks SET depends_on_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(cleaned, ensure_ascii=False), utc_now(), task_id),
        )
        updated = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())
    await orchestrator.emit(channel_id, "task_updated", {"task": updated})
    return TaskOut(**updated)


@router.get("/{task_id}/merge-preflight", response_model=MergePreflightOut)
def merge_preflight(task_id: str):
    with db_session() as conn:
        task = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not task:
            raise HTTPException(404, "Task not found")
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (task["channel_id"],)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    res = preflight_merge_check(
        ch["workspace_path"] or "",
        task["branch_name"] or "",
        task["worktree_path"] or "",
    )
    return MergePreflightOut(**res)


@router.post("/{task_id}/run")
async def run_task(task_id: str, body: TaskRunRequest | None = None, sync: bool = False):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        if row["status"] == "running" or task_id in orchestrator._active_task_ids:
            raise HTTPException(409, "任务正在执行中，请勿重复启动")

    req = body or TaskRunRequest()
    if not req.force:
        unmet = orchestrator.get_unmet_dependencies(task_id)
        if unmet:
            desc = ", ".join(f"{d['title']}({d['status']})" for d in unmet)
            raise HTTPException(400, f"前置依赖任务尚未完成: {desc}")

    if sync:
        try:
            updated = await orchestrator.execute_task_worker(
                task_id,
                override_model=req.override_model,
                override_effort=req.override_effort,
                persistent_mode=req.persistent_mode,
                max_iterations=req.max_iterations,
                force=req.force,
            )
            return _row_to_task_out(updated)
        except ValueError as exc:
            raise HTTPException(400, str(exc))
    else:
        orchestrator._active_task_ids.add(task_id)
        asyncio.create_task(
            _run_task_bg(
                task_id,
                override_model=req.override_model,
                override_effort=req.override_effort,
                persistent_mode=req.persistent_mode,
                max_iterations=req.max_iterations,
                force=req.force,
            )
        )
        return {"started": True, "task_id": task_id}


@router.post("/{task_id}/stop")
async def stop_task(task_id: str):
    stopped = orchestrator.stop_task(task_id)
    return {"stopped": stopped, "task_id": task_id}


@router.post("/{task_id}/run-gates", response_model=TaskOut)
async def rerun_task_gates(task_id: str):
    with db_session() as conn:
        task = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not task:
            raise HTTPException(404, "Task not found")
        if task["status"] == "running" or task_id in orchestrator._active_task_ids:
            raise HTTPException(409, "任务正在执行中，请先停止或等待完成后再重跑门禁")
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (task["channel_id"],)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")

    try:
        gates = json.loads((ch["quality_gates_json"] if "quality_gates_json" in ch.keys() else "[]") or "[]")
    except Exception:
        gates = []

    workdir = task["worktree_path"] or ch["workspace_path"] or ""
    gates_ok, gate_results, fail_text = await run_quality_gates(workdir, gates)
    git_diff = capture_worktree_diff(workdir, ch["workspace_path"] or "") if workdir else (task["git_diff"] or "")
    new_status = "in_review" if gates_ok else "blocked"
    handoff = _build_handoff_packet(
        git_diff=git_diff,
        gate_results=gate_results,
        gates_ok=gates_ok,
        res_output="手动重跑质量门禁完成",
        res_error=fail_text,
        new_status=new_status,
    )
    prev_logs = task["cli_logs"] or ""
    gate_summary = " | ".join(
        f"{'PASS' if g['ok'] else 'FAIL'} {g['level']}:{g['name']}" for g in gate_results
    ) or "无已配置门禁"
    new_logs = (prev_logs + f"\n\n[手动重跑门禁] {gate_summary}\n{fail_text}".strip())[-40000:]

    with db_session() as conn:
        conn.execute(
            """
            UPDATE tasks
            SET status = ?, git_diff = ?, cli_logs = ?,
                gate_results_json = ?, handoff_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                new_status,
                git_diff,
                new_logs,
                json.dumps(gate_results, ensure_ascii=False),
                json.dumps(handoff, ensure_ascii=False),
                utc_now(),
                task_id,
            ),
        )
        updated = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())

    await orchestrator.emit(updated["channel_id"], "task_updated", {"task": updated})
    return TaskOut(**updated)


@router.post("/{task_id}/cross-review")
async def cross_review_task(task_id: str, body: TaskCrossReviewRequest):
    try:
        msg = await orchestrator.cross_review_task(task_id, body.reviewer_agent_id)
        return {"ok": True, "message": msg}
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.post("/{task_id}/archive-drive")
async def archive_task_to_drive(task_id: str):
    with db_session() as conn:
        task = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not task:
            raise HTTPException(404, "Task not found")
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (task["channel_id"],)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")

    report = (
        f"# 任务成果报告：{task['title']} ({task['id']})\n\n"
        f"- 状态：{task['status']}\n"
        f"- 指派给：{task['assigned_to_agent_id']}\n"
        f"- 分支：{task['branch_name'] or '无'}\n"
        f"- 更新时间：{task['updated_at']}\n\n"
        f"## 任务描述\n{task['description']}\n\n"
        f"## Git Diff\n```diff\n{task['git_diff'] or '(无)'}\n```\n\n"
        f"## CLI 执行日志\n```\n{(task['cli_logs'] or '')[-8000:]}\n```\n"
    )
    try:
        saved_path = archive_to_drive(
            ch["drive_sync_path"] or "",
            f"{task['id']}-report.md",
            report,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    msg = orchestrator.insert_message(
        channel_id=task["channel_id"],
        sender_type="system",
        sender_id="system",
        sender_name="成果归档",
        content=f"任务 `{task['title']}` 报告已归档到 Google Drive 同步目录：`{saved_path}`",
        task_id=task_id,
    )
    await orchestrator.emit(task["channel_id"], "message", {"message": msg})
    return {"ok": True, "saved_path": saved_path}


@router.post("/{task_id}/review", response_model=TaskOut)
async def review_task(task_id: str, body: TaskReviewRequest):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        if row["status"] == "running" or task_id in orchestrator._active_task_ids:
            raise HTTPException(409, "任务正在执行中，请先停止或等待完成后再评审或合并")
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (row["channel_id"],)).fetchone()

    if body.action == "reject" and body.auto_rerun and not (ch and ch["workspace_path"]):
        raise HTTPException(400, "项目未绑定本地工作目录 (workspace_path)，无法自动回喂续修")

    merge_note = ""
    if body.action == "approve_merge":
        if not ch or not ch["workspace_path"]:
            raise HTTPException(400, "项目未绑定本地 Git 仓库，无法自动合并")
        ok, merge_msg = commit_and_merge_worktree(
            ch["workspace_path"],
            row["branch_name"],
            row["worktree_path"],
            f"task({task_id}): {row['title']}",
        )
        if not ok:
            raise HTTPException(409, merge_msg)
        merge_note = f"（{merge_msg}）"
        new_status = "done"
    elif body.action == "approve":
        new_status = "done"
    else:
        new_status = "todo"

    now = utc_now()
    next_comments_json: str | None = None
    summary_text = (body.comment or "").strip()
    is_generic_reject_note = summary_text in ("", "打回修改", "Changes requested")
    if body.action == "reject" and (body.comments or not is_generic_reject_note):
        try:
            existing_comments = json.loads(
                (row["review_comments_json"] if "review_comments_json" in row.keys() else "[]") or "[]"
            )
            if not isinstance(existing_comments, list):
                existing_comments = []
        except Exception:
            existing_comments = []
        for c in body.comments:
            existing_comments.append(
                {
                    "id": uuid.uuid4().hex[:10],
                    "file": c.file.strip(),
                    "line": int(c.line),
                    "side": c.side,
                    "code_snippet": (c.code_snippet or "")[:300],
                    "comment": c.comment.strip(),
                    "resolved": False,
                    "created_at": c.created_at or now,
                }
            )
        if not is_generic_reject_note:
            existing_comments.append(
                {
                    "id": uuid.uuid4().hex[:10],
                    "file": "(summary)",
                    "line": 0,
                    "side": "file",
                    "code_snippet": "",
                    "comment": summary_text[:2000],
                    "resolved": False,
                    "created_at": now,
                }
            )
        next_comments_json = json.dumps(existing_comments[-80:], ensure_ascii=False)
    elif new_status == "done":
        try:
            existing_comments = json.loads(
                (row["review_comments_json"] if "review_comments_json" in row.keys() else "[]") or "[]"
            )
            if isinstance(existing_comments, list) and existing_comments:
                for item in existing_comments:
                    if isinstance(item, dict):
                        item["resolved"] = True
                next_comments_json = json.dumps(existing_comments, ensure_ascii=False)
        except Exception:
            next_comments_json = None

    with db_session() as conn:
        if next_comments_json is not None:
            conn.execute(
                "UPDATE tasks SET status = ?, review_comments_json = ?, updated_at = ? WHERE id = ?",
                (new_status, next_comments_json, now, task_id),
            )
        else:
            conn.execute(
                "UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?",
                (new_status, now, task_id),
            )
        updated = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())

    await orchestrator.emit(updated["channel_id"], "task_updated", {"task": updated})
    line_comment_md = ""
    if body.action == "reject" and body.comments:
        bullet_lines = [
            f"- `{c.file}:L{c.line}` — {c.comment.strip()}" for c in body.comments[:12]
        ]
        if len(body.comments) > 12:
            bullet_lines.append(f"- ...（共 {len(body.comments)} 条行级批注）")
        line_comment_md = "\n" + "\n".join(bullet_lines)
    auto_rerun_note = ""
    should_auto_rerun = (
        body.action == "reject"
        and body.auto_rerun
        and task_id not in orchestrator._active_task_ids
        and bool(ch and ch["workspace_path"])
    )
    if should_auto_rerun:
        auto_rerun_note = "（已自动回喂 Agent 原工作区续修）"
    note = (
        f"任务 `{updated['title']}` ({task_id}) 验收结果：**{new_status}**{merge_note}{auto_rerun_note}"
        + (f" — {body.comment}" if body.comment else "")
        + line_comment_md
    )
    msg = orchestrator.insert_message(
        channel_id=updated["channel_id"],
        sender_type="system",
        sender_id=body.reviewer_id,
        sender_name="验收评审",
        content=note,
        task_id=task_id,
    )
    await orchestrator.emit(updated["channel_id"], "message", {"message": msg})
    if should_auto_rerun:
        orchestrator._active_task_ids.add(task_id)
        asyncio.create_task(_run_task_bg(task_id, force=True))
    if new_status == "done":
        if updated["channel_id"] in orchestrator._active_dag_channels:
            dag_pm, dag_iters = orchestrator._active_dag_channels[updated["channel_id"]]
            await orchestrator.trigger_ready_downstream_tasks(
                updated["channel_id"],
                persistent_mode=dag_pm,
                max_iterations=dag_iters,
            )
        asyncio.create_task(
            notify_external_webhooks(
                "task_done",
                f"任务验收通过: {updated['title']}",
                note,
                channel_name=ch["name"] if ch else "",
            )
        )
    return TaskOut(**updated)
