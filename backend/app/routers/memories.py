from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..database import db_session, utc_now
from ..models import MemoryCreate, MemoryOut, MemoryUpdate
from ..services.memory_service import (
    _row_to_memory,
    list_memories,
    maybe_extract_habit_from_user_message,
    upsert_memory,
)

router = APIRouter(prefix="/api/memories", tags=["memories"])


@router.get("", response_model=list[MemoryOut])
def get_memories(agent_id: str | None = None):
    return list_memories(agent_id=agent_id)


@router.post("", response_model=MemoryOut)
def create_memory(body: MemoryCreate):
    return upsert_memory(
        content=body.content,
        category=body.category,
        agent_id=body.agent_id,
        confidence=body.confidence,
        pinned=body.pinned,
    )


@router.post("/extract/{channel_id}")
def extract_channel_memories(channel_id: str):
    with db_session() as conn:
        ch = conn.execute("SELECT type, dm_agent_id FROM channels WHERE id = ?", (channel_id,)).fetchone()
        rows = conn.execute(
            "SELECT content FROM messages WHERE channel_id = ? AND sender_type = 'user' ORDER BY id DESC LIMIT 30",
            (channel_id,),
        ).fetchall()
    ch_type = ch["type"] if ch else "group"
    dm_aid = (ch["dm_agent_id"] or "") if ch else ""
    extracted = []
    for r in rows:
        mem = maybe_extract_habit_from_user_message(
            r["content"], channel_id, channel_type=ch_type, dm_agent_id=dm_aid
        )
        if mem:
            extracted.append(mem.model_dump())
    return {"extracted_count": len(extracted), "items": extracted}


@router.patch("/{memory_id}", response_model=MemoryOut)
def update_memory(memory_id: str, body: MemoryUpdate):
    with db_session() as conn:
        row = conn.execute("SELECT * FROM user_memories WHERE id = ?", (memory_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Memory not found")
        updates = body.model_dump(exclude_none=True)
        if "pinned" in updates:
            updates["pinned"] = int(updates["pinned"])
        updates["updated_at"] = utc_now()
        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        conn.execute(
            f"UPDATE user_memories SET {set_clause} WHERE id = ?",
            (*updates.values(), memory_id),
        )
        updated = conn.execute("SELECT * FROM user_memories WHERE id = ?", (memory_id,)).fetchone()
    return _row_to_memory(updated)


@router.delete("/{memory_id}")
def delete_memory(memory_id: str):
    with db_session() as conn:
        res = conn.execute("DELETE FROM user_memories WHERE id = ?", (memory_id,))
        if res.rowcount == 0:
            raise HTTPException(404, "Memory not found")
    return {"deleted": memory_id}
