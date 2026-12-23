from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import APIRouter, HTTPException

from ..database import db_session, utc_now
from ..models import (
    ManagerBotCreate,
    ManagerBotOut,
    ManagerBotPromptDefaultsOut,
    ManagerBotUpdate,
)
from ..services.chief_of_staff_service import chief_of_staff, get_chief_prompt_defaults
from ..services.orchestrator import orchestrator

router = APIRouter(prefix="/api/manager-bots", tags=["manager-bots"])


def _enrich_manager_bot_row(conn: Any, row: Any) -> dict[str, Any]:
    d = dict(row)
    try:
        subs = json.loads(d.pop("subordinate_agent_ids_json", "[]") or "[]")
        d["subordinate_agent_ids"] = subs if isinstance(subs, list) else []
    except Exception:
        d["subordinate_agent_ids"] = []
    d["default_auto_handoff"] = bool(d.get("default_auto_handoff", 1))
    d.setdefault("plan_prompt_override", "")
    d.setdefault("review_prompt_override", "")
    d.setdefault("pivot_prompt_override", "")
    bid = d["id"]
    total_m = conn.execute(
        "SELECT COUNT(*) FROM missions WHERE manager_bot_id = ?",
        (bid,),
    ).fetchone()[0]
    active_m = conn.execute(
        "SELECT COUNT(*) FROM missions WHERE manager_bot_id = ? AND status IN ('planning', 'running', 'waiting_boss')",
        (bid,),
    ).fetchone()[0]
    pending_cp = conn.execute(
        """
        SELECT COUNT(*) FROM mission_checkpoints mc
        JOIN missions m ON m.id = mc.mission_id
        WHERE m.manager_bot_id = ? AND mc.status = 'pending'
        """,
        (bid,),
    ).fetchone()[0]
    d["total_missions_count"] = int(total_m or 0)
    d["active_missions_count"] = int(active_m or 0)
    d["pending_checkpoints_count"] = int(pending_cp or 0)
    return d


def _validate_subordinates_and_channel(
    conn: Any,
    subordinate_ids: list[str] | None,
    default_channel_id: str | None,
) -> tuple[list[str] | None, str | None]:
    cleaned_subs: list[str] | None = None
    if subordinate_ids is not None:
        valid_agent_ids = {r["id"] for r in conn.execute("SELECT id FROM agents").fetchall()}
        cleaned_subs = [s for s in dict.fromkeys(subordinate_ids) if s in valid_agent_ids]

    cleaned_ch: str | None = None
    if default_channel_id is not None:
        ch_id = default_channel_id.strip()
        if ch_id:
            ch = conn.execute("SELECT id, type FROM channels WHERE id = ?", (ch_id,)).fetchone()
            if not ch:
                raise HTTPException(400, f"默认项目群 `{ch_id}` 不存在")
            if ch["type"] != "group":
                raise HTTPException(400, "管理 Bot 只能绑定项目讨论群（不能绑定私聊频道）")
        cleaned_ch = ch_id
    return cleaned_subs, cleaned_ch


@router.get("", response_model=list[ManagerBotOut])
def list_manager_bots():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM manager_bots ORDER BY created_at ASC").fetchall()
        return [ManagerBotOut(**_enrich_manager_bot_row(conn, r)) for r in rows]


@router.get("/prompt-defaults", response_model=ManagerBotPromptDefaultsOut)
def get_manager_prompt_defaults():
    """Returns built-in fixed default prompts used by Manager Bots when per-stage overrides are empty."""
    return ManagerBotPromptDefaultsOut(**get_chief_prompt_defaults())


@router.get("/{bot_id}", response_model=ManagerBotOut)
def get_manager_bot(bot_id: str):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM manager_bots WHERE id = ?", (bot_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Manager bot not found")
        return ManagerBotOut(**_enrich_manager_bot_row(conn, row))


@router.post("", response_model=ManagerBotOut)
async def create_manager_bot(body: ManagerBotCreate):
    cleaned_name = body.name.strip()
    if not cleaned_name:
        raise HTTPException(400, "管理 Bot 名称不能为空")
    bot_id = f"mgr-{uuid.uuid4().hex[:8]}"
    now = utc_now()
    with db_session() as conn:
        cleaned_subs, cleaned_ch = _validate_subordinates_and_channel(
            conn, body.subordinate_agent_ids, body.default_channel_id
        )
        conn.execute(
            """
            INSERT INTO manager_bots (
                id, name, title, avatar_color, avatar_url, engine, model, reasoning_effort,
                persona_prompt, plan_prompt_override, review_prompt_override, pivot_prompt_override,
                report_style, default_autonomy_level, default_effort_policy,
                default_effort_ceiling, default_manual_effort, default_max_reject_per_task,
                default_auto_handoff, default_token_budget, default_max_cycles,
                subordinate_agent_ids_json, default_channel_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                bot_id,
                cleaned_name,
                body.title.strip() or "总经理助理 · 总控",
                body.avatar_color.strip() or "#3370FF",
                body.avatar_url.strip(),
                body.engine,
                body.model.strip(),
                body.reasoning_effort,
                body.persona_prompt.strip(),
                body.plan_prompt_override.strip(),
                body.review_prompt_override.strip(),
                body.pivot_prompt_override.strip(),
                body.report_style,
                body.default_autonomy_level,
                body.default_effort_policy,
                body.default_effort_ceiling,
                body.default_manual_effort,
                int(body.default_max_reject_per_task),
                int(bool(body.default_auto_handoff)),
                int(body.default_token_budget),
                int(body.default_max_cycles),
                json.dumps(cleaned_subs or [], ensure_ascii=False),
                cleaned_ch or "",
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM manager_bots WHERE id = ?", (bot_id,)).fetchone()
        out = _enrich_manager_bot_row(conn, row)
    await orchestrator.emit("__all__", "manager_bot_updated", {"manager_bot": out})
    return ManagerBotOut(**out)


@router.patch("/{bot_id}", response_model=ManagerBotOut)
async def update_manager_bot(bot_id: str, body: ManagerBotUpdate):
    updates = body.model_dump(exclude_none=True)
    with db_session() as conn:
        row = conn.execute("SELECT * FROM manager_bots WHERE id = ?", (bot_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Manager bot not found")
        cleaned_subs, cleaned_ch = _validate_subordinates_and_channel(
            conn,
            updates.pop("subordinate_agent_ids", None),
            updates.pop("default_channel_id", None),
        )
        if cleaned_subs is not None:
            updates["subordinate_agent_ids_json"] = json.dumps(cleaned_subs, ensure_ascii=False)
        if cleaned_ch is not None:
            updates["default_channel_id"] = cleaned_ch
        if "default_auto_handoff" in updates:
            updates["default_auto_handoff"] = int(bool(updates["default_auto_handoff"]))
        if "name" in updates:
            cleaned_name = updates["name"].strip()
            if not cleaned_name:
                raise HTTPException(400, "管理 Bot 名称不能为空")
            updates["name"] = cleaned_name
        if "title" in updates:
            updates["title"] = updates["title"].strip()
        if "persona_prompt" in updates:
            updates["persona_prompt"] = updates["persona_prompt"].strip()
        if "plan_prompt_override" in updates:
            updates["plan_prompt_override"] = updates["plan_prompt_override"].strip()
        if "review_prompt_override" in updates:
            updates["review_prompt_override"] = updates["review_prompt_override"].strip()
        if "pivot_prompt_override" in updates:
            updates["pivot_prompt_override"] = updates["pivot_prompt_override"].strip()
        if "model" in updates:
            updates["model"] = updates["model"].strip()
        if updates:
            updates["updated_at"] = utc_now()
            set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
            conn.execute(
                f"UPDATE manager_bots SET {set_clause} WHERE id = ?",
                (*updates.values(), bot_id),
            )
        updated = conn.execute("SELECT * FROM manager_bots WHERE id = ?", (bot_id,)).fetchone()
        out = _enrich_manager_bot_row(conn, updated)
    await orchestrator.emit("__all__", "manager_bot_updated", {"manager_bot": out})
    return ManagerBotOut(**out)


@router.delete("/{bot_id}")
async def delete_manager_bot(bot_id: str):
    with db_session() as conn:
        row = conn.execute("SELECT id FROM manager_bots WHERE id = ?", (bot_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Manager bot not found")
    chief_of_staff.stop_missions_for_manager_bot(bot_id)
    with db_session() as conn:
        conn.execute("DELETE FROM channel_agent_sessions WHERE agent_id = ?", (bot_id,))
        conn.execute("DELETE FROM manager_bots WHERE id = ?", (bot_id,))
    await orchestrator.emit("__all__", "manager_bot_deleted", {"manager_bot_id": bot_id})
    return {"deleted": bot_id}
