from __future__ import annotations

import re
import uuid
from typing import Optional

from ..config import MAX_MEMORY_CHARS
from ..database import db_session, utc_now
from ..models import MemoryCategory, MemoryOut

_PREFERENCE_CUES = [
    ("workflow", ("d盘", "d:\\", "google drive", "云端", "github", "worktree", "分支", "提交")),
    ("style", ("不要奉承", "不要夸", "直接说", "有错就说", "别客套", "先说结论", "简洁", "中文")),
    ("tech", ("python", "fastapi", "react", "typescript", "tailwind", "sqlite", "token", "上下文")),
    ("taboo", ("禁止", "严禁", "不要", "绝不", "别用")),
]


def _row_to_memory(row) -> MemoryOut:
    keys = row.keys()
    return MemoryOut(
        id=row["id"],
        category=row["category"],
        content=row["content"],
        source_channel_id=row["source_channel_id"],
        agent_id=(row["agent_id"] if "agent_id" in keys else "") or "",
        confidence=float(row["confidence"]),
        pinned=bool(row["pinned"]),
        updated_at=row["updated_at"],
    )


def list_memories(agent_id: Optional[str] = None) -> list[MemoryOut]:
    with db_session() as conn:
        if agent_id is None:
            rows = conn.execute(
                "SELECT * FROM user_memories ORDER BY pinned DESC, updated_at DESC"
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM user_memories WHERE agent_id = ? ORDER BY pinned DESC, updated_at DESC",
                (agent_id,),
            ).fetchall()
    return [_row_to_memory(r) for r in rows]


def upsert_memory(
    content: str,
    category: MemoryCategory = "general",
    source_channel_id: str = "",
    agent_id: str = "",
    confidence: float = 0.85,
    pinned: bool = False,
) -> MemoryOut:
    clean = re.sub(r"\s+", " ", content).strip()
    now = utc_now()
    with db_session() as conn:
        existing = conn.execute(
            "SELECT * FROM user_memories WHERE content = ? AND agent_id = ?",
            (clean, agent_id),
        ).fetchone()
        if existing:
            conn.execute(
                """
                UPDATE user_memories
                SET category = ?, confidence = MAX(confidence, ?), updated_at = ?
                WHERE id = ?
                """,
                (category, confidence, now, existing["id"]),
            )
            row = conn.execute(
                "SELECT * FROM user_memories WHERE id = ?", (existing["id"],)
            ).fetchone()
            return _row_to_memory(row)

        mem_id = str(uuid.uuid4())[:8]
        conn.execute(
            """
            INSERT INTO user_memories (
                id, category, content, source_channel_id, agent_id, confidence, pinned, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                mem_id,
                category,
                clean[:480],
                source_channel_id,
                agent_id,
                confidence,
                int(pinned),
                now,
            ),
        )
        row = conn.execute("SELECT * FROM user_memories WHERE id = ?", (mem_id,)).fetchone()
        return _row_to_memory(row)


def maybe_extract_habit_from_user_message(
    text: str,
    channel_id: str,
    channel_type: str = "group",
    dm_agent_id: str = "",
) -> Optional[MemoryOut]:
    """
    Zero-token-cost memory extractor:
    - In DM: saves substantive instructions/preferences/facts directly to that bot's private memory (`agent_id = dm_agent_id`),
      unless user explicitly marks it as global ("全员/所有人/全局").
    - In Group: saves explicit boss rules/preferences as global memory (`agent_id = ""`).
    """
    stripped = text.strip()
    if len(stripped) < 6:
        return None

    global_triggers = ("以后", "记住", "习惯", "偏好", "规定", "一律", "必须", "不要", "严禁", "默认放")
    dm_extra_triggers = ("你负责", "注意", "要求", "重点", "只做", "优先", "帮我记", "目标", "背景", "我叫", "我是")
    is_dm = channel_type == "dm" and bool(dm_agent_id)

    triggers = global_triggers + dm_extra_triggers if is_dm else global_triggers
    has_cue = any(w in stripped for w in triggers)
    if not has_cue:
        return None

    lower = stripped.lower()
    detected_cat: MemoryCategory = "general"
    for cat, keywords in _PREFERENCE_CUES:
        if any(k in lower for k in keywords):
            detected_cat = cat  # type: ignore[assignment]
            break

    parts = re.split(r"[。！？\n]", stripped)
    matched_parts = [p.strip() for p in parts if any(w in p for w in triggers)]
    summary = "；".join(matched_parts)[:240] if matched_parts else stripped[:240]
    if len(summary) < 6:
        return None

    # Scope decision: DM defaults to that bot's private memory unless explicitly global
    target_agent_id = ""
    if is_dm and not any(g in stripped for g in ("所有人都", "全员", "全局", "全部员工")):
        target_agent_id = dm_agent_id

    return upsert_memory(
        content=summary,
        category=detected_cat,
        source_channel_id=channel_id,
        agent_id=target_agent_id,
        confidence=0.84,
        pinned=False,
    )


def build_compact_memory_block(agent_id: str = "", max_chars: int = MAX_MEMORY_CHARS) -> str:
    global_mems = list_memories(agent_id="")
    bot_mems = list_memories(agent_id=agent_id) if agent_id else []
    if not global_mems and not bot_mems:
        return ""

    lines: list[str] = []
    used = 0

    if global_mems:
        header = "[老板全局习惯与公司铁律]"
        lines.append(header)
        used += len(header)
        global_budget = int(max_chars * 0.6) if bot_mems else max_chars
        for m in global_mems:
            pin_mark = "*" if m.pinned else "-"
            line = f"{pin_mark} [{m.category}] {m.content}"
            if used + len(line) + 1 > global_budget:
                break
            lines.append(line)
            used += len(line) + 1

    if bot_mems:
        header = "[你的专属长期记忆（含私聊沉淀，仅你可见）]"
        if used + len(header) + 2 <= max_chars:
            lines.append(header)
            used += len(header)
            for m in bot_mems:
                pin_mark = "*" if m.pinned else "-"
                line = f"{pin_mark} [{m.category}] {m.content}"
                if used + len(line) + 1 > max_chars:
                    break
                lines.append(line)
                used += len(line) + 1

    return "\n".join(lines)
