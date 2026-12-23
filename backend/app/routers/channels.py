from __future__ import annotations

import base64
import json
import os
import re
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse

from .. import config as app_config
from ..config import DEFAULT_DRIVE_SYNC_ROOT, DEFAULT_PROJECTS_ROOT
from ..database import db_session, utc_now
from ..models import (
    AttachmentUploadRequest,
    ChannelCreate,
    ChannelOut,
    ChannelUpdate,
    MessageOut,
    QualityGate,
    RetryMessageRequest,
    SendMessageRequest,
    SessionOut,
    SpecAppendRequest,
    SpecUpdateRequest,
    WorkspaceFileUploadRequest,
)
from ..services.orchestrator import enrich_message_row, orchestrator
from ..services.skill_registry import skill_registry
from ..services.spec_service import append_to_spec, read_spec, write_spec
from ..services.workspace_service import (
    ensure_git_repo,
    list_workspace_files,
    read_workspace_file,
)

router = APIRouter(prefix="/api/channels", tags=["channels"])


def _row_to_channel(row) -> ChannelOut:
    keys = row.keys()
    try:
        raw_gates = json.loads((row["quality_gates_json"] if "quality_gates_json" in keys else "[]") or "[]")
    except Exception:
        raw_gates = []
    return ChannelOut(
        id=row["id"],
        name=row["name"],
        type=row["type"],
        dm_agent_id=row["dm_agent_id"],
        description=row["description"],
        max_rounds=int(row["max_rounds"]),
        window_size=int(row["window_size"]),
        rolling_summary=row["rolling_summary"] or "",
        workspace_path=row["workspace_path"] or "",
        github_url=row["github_url"] or "",
        drive_sync_path=row["drive_sync_path"] or "",
        sandbox_mode=(row["sandbox_mode"] if "sandbox_mode" in keys else "local_worktree") or "local_worktree",
        sandbox_image=(row["sandbox_image"] if "sandbox_image" in keys else "python:3.12-slim") or "python:3.12-slim",
        sandbox_endpoint=(row["sandbox_endpoint"] if "sandbox_endpoint" in keys else "") or "",
        archived=bool(row["archived"]) if "archived" in keys else False,
        quality_gates=[QualityGate(**g) for g in raw_gates if isinstance(g, dict)],
        member_agent_ids=json.loads(row["member_agent_ids_json"] or "[]"),
        created_at=row["created_at"],
    )


def _slugify(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "-", name)
    cleaned = re.sub(r"\s+", "-", cleaned).strip(" .-")
    return cleaned[:50] or f"proj-{uuid.uuid4().hex[:6]}"


@router.get("", response_model=list[ChannelOut])
def list_channels():
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM channels ORDER BY CASE WHEN type='group' THEN 0 ELSE 1 END, created_at ASC"
        ).fetchall()
    return [_row_to_channel(r) for r in rows]


@router.post("", response_model=ChannelOut)
def create_channel(body: ChannelCreate):
    ch_id = f"proj-{uuid.uuid4().hex[:8]}"
    slug = _slugify(body.name)
    with db_session() as conn:
        candidate_ws = DEFAULT_PROJECTS_ROOT / slug
        in_use = conn.execute(
            "SELECT 1 FROM channels WHERE workspace_path = ?",
            (str(candidate_ws),),
        ).fetchone()
    if not body.workspace_path.strip() and (candidate_ws.exists() or in_use):
        slug = f"{slug}-{ch_id[-4:]}"
    ws_path = body.workspace_path.strip() or str(DEFAULT_PROJECTS_ROOT / slug)
    drive_path = body.drive_sync_path.strip() or str(DEFAULT_DRIVE_SYNC_ROOT / slug)
    ensure_git_repo(ws_path)

    with db_session() as conn:
        member_ids = body.member_agent_ids
        if not member_ids:
            member_ids = [r["id"] for r in conn.execute("SELECT id FROM agents").fetchall()]
        now = utc_now()
        conn.execute(
            """
            INSERT INTO channels (
                id, name, type, dm_agent_id, description, max_rounds, window_size,
                rolling_summary, summary_msg_id, workspace_path, github_url,
                drive_sync_path, sandbox_mode, sandbox_image, sandbox_endpoint,
                quality_gates_json, member_agent_ids_json, created_at
            ) VALUES (?, ?, 'group', NULL, ?, ?, ?, '', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                ch_id,
                body.name,
                body.description,
                body.max_rounds,
                body.window_size,
                ws_path,
                body.github_url.strip(),
                drive_path,
                body.sandbox_mode,
                body.sandbox_image.strip() or "python:3.12-slim",
                body.sandbox_endpoint.strip(),
                json.dumps([g.model_dump() for g in body.quality_gates], ensure_ascii=False),
                json.dumps(member_ids),
                now,
            ),
        )
        row = conn.execute("SELECT * FROM channels WHERE id = ?", (ch_id,)).fetchone()
    skill_registry.scan(extra_workspace=ws_path)
    return _row_to_channel(row)


@router.patch("/{channel_id}", response_model=ChannelOut)
async def update_channel(channel_id: str, body: ChannelUpdate):
    added: list[str] = []
    removed: list[str] = []
    name_map: dict[str, str] = {}
    is_group = False

    with db_session() as conn:
        row = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Channel not found")
        is_group = row["type"] == "group"
        old_members: list[str] = json.loads(row["member_agent_ids_json"] or "[]")
        updates = body.model_dump(exclude_none=True)
        if "member_agent_ids" in updates:
            new_members = list(dict.fromkeys(updates.pop("member_agent_ids")))
            updates["member_agent_ids_json"] = json.dumps(new_members)
            if is_group:
                added = [m for m in new_members if m not in old_members]
                removed = [m for m in old_members if m not in new_members]
                if added or removed:
                    ag_rows = conn.execute("SELECT id, name FROM agents").fetchall()
                    name_map = {r["id"]: r["name"] for r in ag_rows}
        if "quality_gates" in updates:
            updates["quality_gates_json"] = json.dumps(updates.pop("quality_gates"), ensure_ascii=False)
        if "archived" in updates:
            updates["archived"] = int(updates["archived"])
        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
            conn.execute(
                f"UPDATE channels SET {set_clause} WHERE id = ?",
                (*updates.values(), channel_id),
            )
        updated = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
    if updated["workspace_path"]:
        skill_registry.scan(extra_workspace=updated["workspace_path"])

    if is_group and (added or removed):
        parts: list[str] = []
        if added:
            names = "、".join(name_map.get(i, i) for i in added)
            parts.append(f"已邀请 {names} 加入群聊")
        if removed:
            names = "、".join(name_map.get(i, i) for i in removed)
            parts.append(f"已将 {names} 移出群聊")
        notice_msg = orchestrator.insert_message(
            channel_id=channel_id,
            sender_type="system",
            sender_id="system",
            sender_name="群成员变更",
            content="；".join(parts),
        )
        await orchestrator.emit(channel_id, "message", {"message": notice_msg})

    return _row_to_channel(updated)


@router.delete("/{channel_id}")
async def delete_channel(channel_id: str):
    from ..services.chief_of_staff_service import chief_of_staff
    from .manager_bots import _enrich_manager_bot_row

    chief_of_staff.stop_missions_for_channel(channel_id)
    orchestrator.stop_channel(channel_id)
    deleted_mission_ids: list[str] = []
    updated_mgr_bots: list[dict] = []
    with db_session() as conn:
        row = conn.execute("SELECT id, type FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Channel not found")
        if row["type"] == "dm":
            raise HTTPException(400, "私聊频道不能直接删除，请删除对应角色")
        deleted_mission_ids = [
            r["id"]
            for r in conn.execute("SELECT id FROM missions WHERE channel_id = ?", (channel_id,)).fetchall()
        ]
        affected_mgr_ids = {
            r["id"]
            for r in conn.execute(
                "SELECT id FROM manager_bots WHERE default_channel_id = ?", (channel_id,)
            ).fetchall()
        }
        affected_mgr_ids.update(
            r["manager_bot_id"]
            for r in conn.execute(
                "SELECT DISTINCT manager_bot_id FROM missions WHERE channel_id = ? AND manager_bot_id != ''",
                (channel_id,),
            ).fetchall()
        )
        conn.execute("DELETE FROM channel_agent_sessions WHERE channel_id = ?", (channel_id,))
        conn.execute(
            "UPDATE manager_bots SET default_channel_id = '', updated_at = ? WHERE default_channel_id = ?",
            (utc_now(), channel_id),
        )
        conn.execute("DELETE FROM channels WHERE id = ?", (channel_id,))
        for mid in affected_mgr_ids:
            mrow = conn.execute("SELECT * FROM manager_bots WHERE id = ?", (mid,)).fetchone()
            if mrow:
                updated_mgr_bots.append(_enrich_manager_bot_row(conn, mrow))
    orchestrator._active_dag_channels.pop(channel_id, None)
    orchestrator._stop_events.pop(channel_id, None)
    orchestrator._running_tasks.pop(channel_id, None)
    orchestrator._queued_messages.pop(channel_id, None)
    from .system_tools import stop_preview_for_channel

    stop_preview_for_channel(channel_id)
    for mid in deleted_mission_ids:
        await chief_of_staff.emit_mission_deleted(channel_id, mid)
    for mgr_out in updated_mgr_bots:
        await orchestrator.emit("__all__", "manager_bot_updated", {"manager_bot": mgr_out})
    return {"deleted": channel_id}


@router.get("/{channel_id}/messages", response_model=list[MessageOut])
def list_messages(channel_id: str, limit: int = 100, before_id: int = 0, around_id: int = 0):
    safe_limit = max(1, min(int(limit or 100), 300))
    with db_session() as conn:
        if around_id > 0:
            before_rows = conn.execute(
                """
                SELECT * FROM messages WHERE channel_id = ? AND id < ?
                ORDER BY id DESC LIMIT 25
                """,
                (channel_id, around_id),
            ).fetchall()
            after_rows = conn.execute(
                """
                SELECT * FROM messages WHERE channel_id = ? AND id >= ?
                ORDER BY id ASC LIMIT ?
                """,
                (channel_id, around_id, max(safe_limit, 135)),
            ).fetchall()
            rows = list(reversed(before_rows)) + list(after_rows)
        elif before_id > 0:
            rows = conn.execute(
                """
                SELECT * FROM (
                    SELECT * FROM messages WHERE channel_id = ? AND id < ?
                    ORDER BY id DESC LIMIT ?
                ) sub ORDER BY id ASC
                """,
                (channel_id, before_id, safe_limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM (
                    SELECT * FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT ?
                ) sub ORDER BY id ASC
                """,
                (channel_id, safe_limit),
            ).fetchall()
    return [MessageOut(**enrich_message_row(r)) for r in rows]


_ATTACHMENT_DATA_RE = re.compile(
    r"^data:image/(png|jpeg|jpg|webp|gif);base64,(.+)$", re.DOTALL | re.IGNORECASE
)
_ATTACHMENT_EXTS = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "gif": "image/gif",
}


def _attachments_dir() -> Path:
    d = app_config.DATA_DIR / "attachments"
    d.mkdir(parents=True, exist_ok=True)
    return d


@router.post("/{channel_id}/messages", response_model=MessageOut)
async def send_message(channel_id: str, body: SendMessageRequest, sync: bool = False):
    with db_session() as conn:
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    msg = await orchestrator.handle_user_message(
        channel_id=channel_id,
        content=body.content,
        override_agent_id=body.override_agent_id,
        override_engine=body.override_engine,
        override_model=body.override_model,
        override_effort=body.override_effort,
        max_rounds_override=body.max_rounds,
        image_paths=body.image_paths,
        wait_for_completion=sync,
        interrupt=body.interrupt,
    )
    return MessageOut(**msg)


@router.post("/{channel_id}/messages/{msg_id}/pin", response_model=MessageOut)
async def toggle_pin_message(channel_id: str, msg_id: int):
    with db_session() as conn:
        row = conn.execute(
            "SELECT * FROM messages WHERE channel_id = ? AND id = ?",
            (channel_id, msg_id),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Message not found")
        next_pinned = 0 if int(row["is_pinned"] or 0) else 1
        conn.execute(
            "UPDATE messages SET is_pinned = ? WHERE channel_id = ? AND id = ?",
            (next_pinned, channel_id, msg_id),
        )
        updated = conn.execute(
            "SELECT * FROM messages WHERE channel_id = ? AND id = ?",
            (channel_id, msg_id),
        ).fetchone()
    enriched = enrich_message_row(updated)
    await orchestrator.emit(channel_id, "message_updated", {"message": enriched})
    return MessageOut(**enriched)


@router.post("/{channel_id}/messages/{msg_id}/retry", response_model=MessageOut)
async def retry_single_message(
    channel_id: str,
    msg_id: int,
    body: RetryMessageRequest | None = None,
    sync: bool = True,
):
    req = body or RetryMessageRequest()
    try:
        msg = await orchestrator.retry_failed_message(
            channel_id=channel_id,
            msg_id=msg_id,
            override_engine=req.override_engine,
            override_model=req.override_model,
            override_effort=req.override_effort,
            wait_for_completion=sync,
        )
        return MessageOut(**msg)
    except ValueError as exc:
        code = 409 if "正在执行中" in str(exc) else 404
        raise HTTPException(code, str(exc))


_WIN_RESERVED_NAMES = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def _sanitize_upload_filename(raw_name: str) -> str:
    clean = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", Path(raw_name or "").name).strip(" .")
    if not clean:
        return f"file-{uuid.uuid4().hex[:8]}"
    stem = Path(clean).stem.upper()
    if stem in _WIN_RESERVED_NAMES:
        clean = f"_{clean}"
    return clean[:180]


@router.post("/{channel_id}/workspace-upload")
async def upload_workspace_file(channel_id: str, request: Request, filename: str = ""):
    """
    Saves a dragged/picked file directly into `<workspace_path>/uploads/` for agents to inspect.
    Supports both low-memory binary streaming (`application/octet-stream` + `?filename=...`)
    and backwards-compatible JSON `{filename, data_base64}` payloads, capped at 50MB.
    """
    with db_session() as conn:
        ch = conn.execute(
            "SELECT workspace_path FROM channels WHERE id = ?", (channel_id,)
        ).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    ws = (ch["workspace_path"] or "").strip()
    if not ws:
        raise HTTPException(400, "当前频道未绑定工作区目录，无法上传工作区文件")

    max_bytes = 50 * 1024 * 1024
    uploads_dir = Path(ws) / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    content_type = (request.headers.get("content-type") or "").lower()

    if "application/json" in content_type:
        try:
            payload = await request.json()
            body = WorkspaceFileUploadRequest(**payload)
        except Exception:
            raise HTTPException(400, "无效的上传 JSON 请求")
        raw_b64 = body.data_base64.strip()
        if "," in raw_b64 and raw_b64.lower().startswith("data:"):
            raw_b64 = raw_b64.split(",", 1)[1]
        try:
            raw = base64.b64decode(raw_b64, validate=True)
        except Exception:
            raise HTTPException(400, "文件 base64 解码失败")
        if len(raw) > max_bytes:
            raise HTTPException(400, "单文件不能超过 50MB")
        clean_name = _sanitize_upload_filename(body.filename)
        target = uploads_dir / clean_name
        if target.exists():
            stem, suf = target.stem, target.suffix
            target = uploads_dir / f"{stem}-{uuid.uuid4().hex[:4]}{suf}"
        target.write_bytes(raw)
        written = len(raw)
    else:
        raw_fname = filename or request.headers.get("x-filename") or ""
        clean_name = _sanitize_upload_filename(raw_fname)
        target = uploads_dir / clean_name
        if target.exists():
            stem, suf = target.stem, target.suffix
            target = uploads_dir / f"{stem}-{uuid.uuid4().hex[:4]}{suf}"
        written = 0
        try:
            with open(target, "wb") as fh:
                async for chunk in request.stream():
                    if not chunk:
                        continue
                    written += len(chunk)
                    if written > max_bytes:
                        fh.close()
                        target.unlink(missing_ok=True)
                        raise HTTPException(400, "单文件不能超过 50MB")
                    fh.write(chunk)
        except HTTPException:
            raise
        except Exception as exc:
            target.unlink(missing_ok=True)
            raise HTTPException(400, f"写入工作区文件失败: {exc}")

    rel_path = f"uploads/{target.name}"
    return {
        "filename": target.name,
        "rel_path": rel_path,
        "abs_path": str(target.resolve()),
        "size": written,
    }


@router.delete("/{channel_id}/messages/{msg_id}")
def delete_single_message(channel_id: str, msg_id: int):
    with db_session() as conn:
        res = conn.execute(
            "DELETE FROM messages WHERE channel_id = ? AND id = ?",
            (channel_id, msg_id),
        )
        if res.rowcount == 0:
            raise HTTPException(404, "Message not found")
    return {"deleted": msg_id}


@router.delete("/{channel_id}/messages")
def clear_channel_messages(channel_id: str):
    with db_session() as conn:
        ch = conn.execute("SELECT id FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
        res = conn.execute("DELETE FROM messages WHERE channel_id = ?", (channel_id,))
        conn.execute(
            "DELETE FROM channel_agent_sessions WHERE channel_id = ? AND scope = 'chat'",
            (channel_id,),
        )
        conn.execute(
            "UPDATE channels SET rolling_summary = '', summary_msg_id = 0 WHERE id = ?",
            (channel_id,),
        )
    return {"cleared": res.rowcount}


@router.post("/{channel_id}/attachments")
def upload_channel_attachment(channel_id: str, body: AttachmentUploadRequest):
    with db_session() as conn:
        ch = conn.execute("SELECT id FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")

    m = _ATTACHMENT_DATA_RE.match(body.data_url.strip())
    if not m:
        raise HTTPException(400, "仅支持 base64 编码的 png/jpg/webp/gif 图片")
    ext = m.group(1).lower()
    if ext == "jpeg":
        ext = "jpg"
    try:
        raw = base64.b64decode(m.group(2), validate=True)
    except Exception:
        raise HTTPException(400, "图片 base64 解码失败")
    if len(raw) > 5 * 1024 * 1024:
        raise HTTPException(400, "图片附件不能超过 5MB")

    att_id = uuid.uuid4().hex[:12]
    safe_filename = f"{att_id}.{ext}"
    target = _attachments_dir() / safe_filename
    target.write_bytes(raw)
    return {
        "id": att_id,
        "filename": body.filename or safe_filename,
        "url": f"/api/channels/{channel_id}/attachments/{safe_filename}",
        "path": str(target),
    }


@router.get("/{channel_id}/attachments/{filename}")
def get_channel_attachment(channel_id: str, filename: str):
    safe_name = Path(filename).name
    if safe_name != filename or "/" in filename or "\\" in filename:
        raise HTTPException(400, "非法文件名")
    target = _attachments_dir() / safe_name
    ext = target.suffix.lstrip(".").lower()
    if not target.is_file() or ext not in _ATTACHMENT_EXTS:
        raise HTTPException(404, "Attachment not found")
    return FileResponse(str(target), media_type=_ATTACHMENT_EXTS[ext])


@router.post("/{channel_id}/stop")
async def stop_channel_run(channel_id: str):
    stopped = orchestrator.stop_channel(channel_id)
    await orchestrator.emit(channel_id, "status", {"running": False, "detail": "已手动停止"})
    return {"stopped": stopped}


@router.get("/{channel_id}/sessions", response_model=list[SessionOut])
def get_channel_sessions(channel_id: str):
    return [SessionOut(**s) for s in orchestrator.list_sessions(channel_id)]


@router.post("/{channel_id}/sessions/reset")
async def reset_channel_sessions(channel_id: str, agent_id: str | None = None):
    count = orchestrator.reset_sessions(channel_id, agent_id=agent_id)
    await orchestrator.emit(channel_id, "session_updated", {"reset": True, "count": count})
    return {"reset_count": count}


@router.get("/{channel_id}/spec")
def get_channel_spec(channel_id: str):
    with db_session() as conn:
        ch = conn.execute("SELECT workspace_path FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    return read_spec(ch["workspace_path"] or "")


@router.put("/{channel_id}/spec")
def put_channel_spec(channel_id: str, body: SpecUpdateRequest):
    with db_session() as conn:
        ch = conn.execute("SELECT workspace_path FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    try:
        return write_spec(ch["workspace_path"] or "", body.content)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.post("/{channel_id}/spec/append")
def post_append_channel_spec(channel_id: str, body: SpecAppendRequest):
    with db_session() as conn:
        ch = conn.execute("SELECT workspace_path FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    try:
        return append_to_spec(ch["workspace_path"] or "", body.text, sender_name=body.sender_name)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.get("/{channel_id}/artifacts")
def list_channel_artifacts(channel_id: str):
    with db_session() as conn:
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    return {
        "workspace_path": ch["workspace_path"] or "",
        "github_url": ch["github_url"] or "",
        "drive_sync_path": ch["drive_sync_path"] or "",
        "workspace_files": list_workspace_files(ch["workspace_path"] or ""),
        "drive_files": list_workspace_files(ch["drive_sync_path"] or ""),
    }


@router.post("/{channel_id}/open-folder")
def open_channel_folder(channel_id: str, scope: Literal["workspace", "drive"] = "workspace"):
    with db_session() as conn:
        ch = conn.execute(
            "SELECT workspace_path, drive_sync_path FROM channels WHERE id = ?",
            (channel_id,),
        ).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    raw_path = ch["drive_sync_path"] if scope == "drive" else ch["workspace_path"]
    if not raw_path:
        raise HTTPException(400, "该目录尚未绑定")
    target = Path(raw_path)
    target.mkdir(parents=True, exist_ok=True)
    try:
        if sys.platform == "win32":
            os.startfile(str(target))
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(target)])
        else:
            subprocess.Popen(["xdg-open", str(target)])
    except Exception as exc:
        raise HTTPException(500, f"无法打开目录: {exc}")
    return {"opened": str(target)}


@router.get("/{channel_id}/file-preview")
def preview_channel_file(channel_id: str, scope: str = "workspace", path: str = ""):
    with db_session() as conn:
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Channel not found")
    root = ch["drive_sync_path"] if scope == "drive" else ch["workspace_path"]
    try:
        content = read_workspace_file(root or "", path)
        return {"path": path, "scope": scope, "content": content}
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc))
