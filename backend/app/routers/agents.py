from __future__ import annotations

import base64
import json
import re
import time
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from .. import config as app_config
from ..database import db_session, utc_now
from ..models import AgentCreate, AgentOut, AgentUpdate, AvatarUploadRequest
from ..services.orchestrator import orchestrator

router = APIRouter(prefix="/api/agents", tags=["agents"])

_AVATAR_DATA_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp|gif);base64,(.+)$", re.DOTALL | re.IGNORECASE)
_AVATAR_EXTS = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif"}
_SAFE_AGENT_ID_RE = re.compile(r"^[a-zA-Z0-9_-]+$")


def _validate_agent_id(agent_id: str) -> str:
    if not _SAFE_AGENT_ID_RE.match(agent_id or ""):
        raise HTTPException(400, "非法角色 ID")
    return agent_id


def _avatars_dir() -> Path:
    d = app_config.DATA_DIR / "avatars"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _remove_avatar_files(agent_id: str) -> None:
    if not _SAFE_AGENT_ID_RE.match(agent_id or ""):
        return
    d = _avatars_dir()
    for p in d.glob(f"{agent_id}.*"):
        try:
            p.unlink(missing_ok=True)
        except OSError:
            pass


def _row_to_agent(row) -> AgentOut:
    keys = row.keys()
    allow_native = bool(row["allow_native_skills"]) if "allow_native_skills" in keys else True
    avatar_url = (row["avatar_url"] or "") if "avatar_url" in keys else ""
    return AgentOut(
        id=row["id"],
        name=row["name"],
        role_title=row["role_title"],
        avatar_color=row["avatar_color"],
        avatar_url=avatar_url,
        system_prompt=row["system_prompt"],
        engine=row["engine"],
        model=row["model"] or "",
        reasoning_effort=row["reasoning_effort"],
        can_execute_code=bool(row["can_execute_code"]),
        allow_native_skills=allow_native,
        enabled_skills=json.loads(row["enabled_skills_json"] or "[]"),
        enabled_plugins=json.loads(row["enabled_plugins_json"] or "[]"),
        created_at=row["created_at"],
    )


@router.get("", response_model=list[AgentOut])
def list_agents():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM agents ORDER BY created_at ASC").fetchall()
    return [_row_to_agent(r) for r in rows]


@router.post("", response_model=AgentOut)
def create_agent(body: AgentCreate):
    agent_id = f"agent-{uuid.uuid4().hex[:6]}"
    now = utc_now()
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO agents (
                id, name, role_title, avatar_color, avatar_url, system_prompt, engine,
                model, reasoning_effort, can_execute_code, allow_native_skills,
                enabled_skills_json, enabled_plugins_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                agent_id,
                body.name,
                body.role_title,
                body.avatar_color,
                body.avatar_url,
                body.system_prompt,
                body.engine,
                body.model,
                body.reasoning_effort,
                int(body.can_execute_code),
                int(body.allow_native_skills),
                json.dumps(body.enabled_skills),
                json.dumps(body.enabled_plugins),
                now,
            ),
        )
        conn.execute(
            """
            INSERT INTO channels (
                id, name, type, dm_agent_id, description, max_rounds, window_size,
                rolling_summary, summary_msg_id, workspace_path, github_url,
                drive_sync_path, member_agent_ids_json, created_at
            ) VALUES (?, ?, 'dm', ?, ?, 1, 12, '', 0, '', '', '', ?, ?)
            """,
            (
                f"dm-{agent_id}",
                f"私聊 · {body.name}",
                agent_id,
                f"与 {body.name}（{body.role_title}）的一对一私聊通道。",
                json.dumps([agent_id]),
                now,
            ),
        )
        row = conn.execute("SELECT * FROM agents WHERE id = ?", (agent_id,)).fetchone()
    return _row_to_agent(row)


@router.patch("/{agent_id}", response_model=AgentOut)
def update_agent(agent_id: str, body: AgentUpdate):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM agents WHERE id = ?", (agent_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Agent not found")
        updates = body.model_dump(exclude_none=True)
        if "enabled_skills" in updates:
            updates["enabled_skills_json"] = json.dumps(updates.pop("enabled_skills"))
        if "enabled_plugins" in updates:
            updates["enabled_plugins_json"] = json.dumps(updates.pop("enabled_plugins"))
        if "can_execute_code" in updates:
            updates["can_execute_code"] = int(updates["can_execute_code"])
        if "allow_native_skills" in updates:
            updates["allow_native_skills"] = int(updates["allow_native_skills"])
        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
            conn.execute(
                f"UPDATE agents SET {set_clause} WHERE id = ?",
                (*updates.values(), agent_id),
            )
            if "name" in updates:
                conn.execute(
                    "UPDATE channels SET name = ? WHERE id = ?",
                    (f"私聊 · {updates['name']}", f"dm-{agent_id}"),
                )
        updated = conn.execute("SELECT * FROM agents WHERE id = ?", (agent_id,)).fetchone()
    return _row_to_agent(updated)


@router.post("/{agent_id}/avatar", response_model=AgentOut)
def upload_agent_avatar(agent_id: str, body: AvatarUploadRequest):
    _validate_agent_id(agent_id)
    m = _AVATAR_DATA_RE.match(body.data_url.strip())
    if not m:
        raise HTTPException(400, "头像必须是 base64 编码的 png/jpg/webp/gif 图片")
    ext = m.group(1).lower()
    if ext == "jpeg":
        ext = "jpg"
    try:
        raw = base64.b64decode(m.group(2), validate=True)
    except Exception:
        raise HTTPException(400, "图片 base64 解码失败")
    if len(raw) > 2 * 1024 * 1024:
        raise HTTPException(400, "头像文件不能超过 2MB")

    with db_session() as conn:
        row = conn.execute("SELECT id FROM agents WHERE id = ?", (agent_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Agent not found")
        _remove_avatar_files(agent_id)
        target = _avatars_dir() / f"{agent_id}.{ext}"
        target.write_bytes(raw)
        avatar_url = f"/api/agents/{agent_id}/avatar?v={int(time.time())}"
        conn.execute("UPDATE agents SET avatar_url = ? WHERE id = ?", (avatar_url, agent_id))
        updated = conn.execute("SELECT * FROM agents WHERE id = ?", (agent_id,)).fetchone()
    return _row_to_agent(updated)


@router.get("/{agent_id}/avatar")
def get_agent_avatar(agent_id: str):
    _validate_agent_id(agent_id)
    d = _avatars_dir()
    for p in d.glob(f"{agent_id}.*"):
        ext = p.suffix.lstrip(".").lower()
        if ext in _AVATAR_EXTS and p.is_file():
            return FileResponse(str(p), media_type=_AVATAR_EXTS[ext])
    raise HTTPException(404, "Avatar not found")


@router.delete("/{agent_id}/avatar", response_model=AgentOut)
def delete_agent_avatar(agent_id: str):
    _validate_agent_id(agent_id)
    with db_session() as conn:
        row = conn.execute("SELECT id FROM agents WHERE id = ?", (agent_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Agent not found")
        _remove_avatar_files(agent_id)
        conn.execute("UPDATE agents SET avatar_url = '' WHERE id = ?", (agent_id,))
        updated = conn.execute("SELECT * FROM agents WHERE id = ?", (agent_id,)).fetchone()
    return _row_to_agent(updated)


@router.delete("/{agent_id}")
async def delete_agent(agent_id: str):
    from ..services.chief_of_staff_service import chief_of_staff
    from .manager_bots import _enrich_manager_bot_row

    dm_id = f"dm-{agent_id}"
    if orchestrator.is_running(dm_id):
        orchestrator.stop_channel(dm_id)
    chief_of_staff.stop_missions_for_agent(agent_id)
    _remove_avatar_files(agent_id)
    updated_mgr_bots: list[dict] = []
    with db_session() as conn:
        res = conn.execute("DELETE FROM agents WHERE id = ?", (agent_id,))
        if res.rowcount == 0:
            raise HTTPException(404, "Agent not found")
        conn.execute("DELETE FROM channels WHERE dm_agent_id = ?", (agent_id,))
        conn.execute("DELETE FROM channel_agent_sessions WHERE agent_id = ?", (agent_id,))
        conn.execute("DELETE FROM user_memories WHERE agent_id = ?", (agent_id,))
        group_rows = conn.execute(
            "SELECT id, member_agent_ids_json FROM channels WHERE type = 'group'"
        ).fetchall()
        for gr in group_rows:
            members = json.loads(gr["member_agent_ids_json"] or "[]")
            if agent_id in members:
                filtered = [m for m in members if m != agent_id]
                conn.execute(
                    "UPDATE channels SET member_agent_ids_json = ? WHERE id = ?",
                    (json.dumps(filtered), gr["id"]),
                )
        mgr_rows = conn.execute(
            "SELECT id, subordinate_agent_ids_json FROM manager_bots"
        ).fetchall()
        now = utc_now()
        affected_mgr_ids: list[str] = []
        for mr in mgr_rows:
            subs = json.loads(mr["subordinate_agent_ids_json"] or "[]")
            if agent_id in subs:
                filtered_subs = [s for s in subs if s != agent_id]
                conn.execute(
                    "UPDATE manager_bots SET subordinate_agent_ids_json = ?, updated_at = ? WHERE id = ?",
                    (json.dumps(filtered_subs), now, mr["id"]),
                )
                affected_mgr_ids.append(mr["id"])
        for mid in affected_mgr_ids:
            mrow = conn.execute("SELECT * FROM manager_bots WHERE id = ?", (mid,)).fetchone()
            if mrow:
                updated_mgr_bots.append(_enrich_manager_bot_row(conn, mrow))
    for mgr_out in updated_mgr_bots:
        await orchestrator.emit("__all__", "manager_bot_updated", {"manager_bot": mgr_out})
    return {"deleted": agent_id}
