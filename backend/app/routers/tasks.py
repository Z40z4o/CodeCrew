from __future__ import annotations

import asyncio
import json
import uuid

from fastapi import APIRouter, HTTPException

from ..database import db_session, utc_now
from ..models import (
    EffortType,
    MergePreflightOut,
    TaskCreate, RaceCreate,
    TaskCrossReviewRequest,
    TaskDepsUpdateRequest,
    TaskOut,
    TaskReviewRequest,
    TaskRunRequest,
)
from ..services import delivery
from ..services.integration_service import notify_external_webhooks
from ..services.orchestrator import _build_handoff_packet, _enrich_task_row, orchestrator
from ..services.quality_gate_service import run_quality_gates
from ..services.workspace_service import (
    archive_to_drive,
    capture_worktree_diff,

    preflight_merge_check,
)

router = APIRouter(prefix="/api/tasks", tags=["tasks"])


def _manual(row):
    if row["race_outcome"] == "archived":
        raise HTTPException(409, "该对比方案已归档")
    if row["mission_id"]:
        raise HTTPException(409, "该任务由大管家调度，请从托管页面操作")
    if row["status"] in ("done", "running") or row["id"] in orchestrator._active_task_ids:
        raise HTTPException(409, "任务运行中或已完成，不能重复操作")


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


@router.post("/race", response_model=list[TaskOut])
async def create_race(body: RaceCreate):
    if body.agent_a == body.agent_b or not body.title.strip():
        raise HTTPException(400, "需要两位不同的成员和有效标题")
    group = uuid.uuid4().hex
    rows = []
    with db_session() as conn:
        ch = conn.execute("SELECT * FROM channels WHERE id=?", (body.channel_id,)).fetchone()
        if not ch or not ch["workspace_path"]:
            raise HTTPException(400, "项目工作区不可用")
        try:
            branch = delivery.target(ch["workspace_path"])
            base = delivery.head(ch["workspace_path"])
        except ValueError as exc:
            raise HTTPException(409, str(exc))
        now = utc_now()
        for slot, owner in (("A", body.agent_a), ("B", body.agent_b)):
            if not conn.execute("SELECT 1 FROM agents WHERE id=?", (owner,)).fetchone():
                raise HTTPException(400, "赛马成员不存在")
            tid = "task-" + uuid.uuid4().hex[:12]
            conn.execute("""INSERT INTO tasks (id,channel_id,title,description,assigned_to_agent_id,
                race_group_id,race_slot,target_branch,base_sha,created_at,updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (tid,body.channel_id,f"[赛马 {slot}] {body.title.strip()}",body.description or body.title,
                 owner, group,slot,branch,base,now,now))
            rows.append(_enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id=?",(tid,)).fetchone()))
    for row in rows:
        orchestrator._active_task_ids.add(row["id"])
    for row in rows:
        await orchestrator.emit(body.channel_id,"task_created",{"task":row})
    for row in rows:
        asyncio.create_task(_run_task_bg(row["id"]))
    return rows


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
    if body.auto_run:
        orchestrator._active_task_ids.add(rec["id"])
        asyncio.create_task(_run_task_bg(rec["id"]))
    await orchestrator.emit(body.channel_id, "task_created", {"task": _enrich_task_row(rec)})
    return _row_to_task_out(rec)


@router.patch("/{task_id}/dependencies", response_model=TaskOut)
async def update_task_dependencies(task_id: str, body: TaskDepsUpdateRequest):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        _manual(row)
        if row["base_sha"]:
            raise HTTPException(409, "执行后不能更换任务依赖，请创建新任务")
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
    if task["target_branch"] and task["target_branch"] != res["base_branch"]:
        res.update(can_merge=False, summary="目标分支不匹配，请切回 " + task["target_branch"])
    elif task["candidate_sha"]:
        try:
            delivery.validate(task, ch, "done" if task["status"] == "done" else "in_review")
        except ValueError as exc:
            res.update(can_merge=False, summary=str(exc))
    else:
        res.update(can_merge=False, summary="无有效候选版本，请先运行任务")
    return MergePreflightOut(**res)


@router.post("/{task_id}/run")
async def run_task(task_id: str, body: TaskRunRequest | None = None, sync: bool = False):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        _manual(row)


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
        row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        _manual(row)
        if row["status"] != "in_review" or not row["candidate_sha"]:
            raise HTTPException(409, "需要有效候选提交，未通过的任务请重新运行")
    orchestrator._active_task_ids.add(task_id)
    try:
        return await _rerun_validated(task_id)
    finally:
        orchestrator._active_task_ids.discard(task_id)


async def _rerun_validated(task_id):
    with db_session() as conn:
        task = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not task:
            raise HTTPException(404, "Task not found")
        if task["status"] == "running":
            raise HTTPException(409, "任务正在执行中，请先停止或等待完成后再重跑门禁")
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (task["channel_id"],)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")

    try:
        gates = json.loads((ch["quality_gates_json"] if "quality_gates_json" in ch.keys() else "[]") or "[]")
    except Exception:
        gates = []

    if not gates:
        raise HTTPException(409, "没有配置门禁")
    try:
        delivery.validate(task, ch)
    except ValueError as exc:
        raise HTTPException(409, str(exc))
    workdir = task["worktree_path"]
    gates_ok, gate_results, fail_text = await run_quality_gates(workdir, gates)
    try:
        delivery.ensure_clean(workdir, task["candidate_sha"])
    except ValueError as exc:
        gates_ok, fail_text = False, str(exc)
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
    previous_handoff = json.loads(task["handoff_json"] or "{}")
    for key in ("input_tokens", "output_tokens", "cache_tokens", "duration_ms"):
        if key in previous_handoff:
            handoff[key] = previous_handoff[key]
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


@router.post("/{task_id}/merge-approved")
async def merge_approved(task_id: str, candidate_sha: str):
    """Explicit second step for retained branches. Never override an active mission."""
    with db_session() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        if not candidate_sha or row["candidate_sha"] != candidate_sha or row["status"] != "done":
            raise HTTPException(409, "没有匹配的已批准版本")
        if row["mission_id"]:
            m = conn.execute("SELECT status FROM missions WHERE id=?", (row["mission_id"],)).fetchone()
            if not m or m["status"] != "completed":
                raise HTTPException(409, "请先完成托管审批")
        ch = conn.execute("SELECT * FROM channels WHERE id=?", (row["channel_id"],)).fetchone()
    if not ch or task_id in orchestrator._active_task_ids:
        raise HTTPException(409, "项目不存在或任务正在处理")
    orchestrator._active_task_ids.add(task_id)
    try:
        async with orchestrator._get_git_lock(ch["workspace_path"]):
            note = await delivery.integrate(ch, [row], "done")
        msg = orchestrator.insert_message(channel_id=row["channel_id"], sender_type="system",
            sender_id="system", sender_name="CodeCrew", content=f"{task_id} · {note}", task_id=task_id)
        await orchestrator.emit(row["channel_id"], "message", {"message": msg})
        return {"summary": note}
    except ValueError as exc:
        raise HTTPException(409, str(exc))
    finally:
        orchestrator._active_task_ids.discard(task_id)


@router.post("/{task_id}/review", response_model=TaskOut)
async def review_task(task_id: str, body: TaskReviewRequest):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        _manual(row)
        if body.candidate_sha is not None and row["candidate_sha"] != body.candidate_sha:
            raise HTTPException(409, "页面中的候选版本已过期，请刷新后重新审核")
        if row["race_group_id"] and body.action != "reject":
            peer = conn.execute("SELECT * FROM tasks WHERE race_group_id=? AND id!=?",
                                (row["race_group_id"], task_id)).fetchone()
            if not peer or peer["status"] not in ("blocked", "in_review") or peer["id"] in orchestrator._active_task_ids:
                raise HTTPException(409, "请等待另一赛道结束后再选择")
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (row["channel_id"],)).fetchone()

    if body.action == "reject" and body.auto_rerun and not (ch and ch["workspace_path"]):
        raise HTTPException(400, "项目未绑定本地工作目录 (workspace_path)，无法自动回喂续修")

    merge_note = ""
    if body.action in ("approve", "approve_merge"):
        if not ch or not ch["workspace_path"]:
            raise HTTPException(400, "项目未绑定本地 Git 仓库")
        claimed = {task_id}
        if row["race_group_id"]:
            claimed.add(peer["id"])
        orchestrator._active_task_ids.update(claimed)
        try:
            async with orchestrator._get_git_lock(ch["workspace_path"]):
                if body.action == "approve_merge":
                    merge_note = "（" + await delivery.integrate(ch, [row]) + "）"
                else:
                    delivery.validate(row, ch)
        except ValueError as exc:
            raise HTTPException(409, str(exc))
        finally:
            orchestrator._active_task_ids.difference_update(claimed)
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
        if new_status == "done" and row["race_group_id"]:
            conn.execute("""UPDATE tasks SET race_outcome=CASE WHEN id=? THEN 'winner' ELSE 'archived' END,
                         status=CASE WHEN id=? THEN status ELSE 'blocked' END
                         WHERE race_group_id=?""", (task_id, task_id, row["race_group_id"]))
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

    if new_status == "done" and row["race_group_id"]:
        with db_session() as conn:
            archived = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id=?", (peer["id"],)).fetchone())
        await orchestrator.emit(updated["channel_id"], "task_updated", {"task": archived})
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
