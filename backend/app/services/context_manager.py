from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Optional

from ..config import MAX_SINGLE_MSG_CHARS, SUMMARY_TRIGGER_OVERFLOW
from ..database import db_session
from .memory_service import build_compact_memory_block, list_memories
from .spec_service import get_spec_delta_for_resumed_work, get_spec_hash

_SHORT_ACK_RE = re.compile(
    r"^(收到|好的|明白|ok|okay|行|可以|没问题|不错|赞|辛苦了|谢谢|了解|嗯|好|同意|确认|收到啦|好的老板|\+1|111|666)"
    r"[。！!~～👍👌✅🎉\s]*$",
    re.IGNORECASE,
)


def _short_hash(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()[:8]


def build_pinned_messages_block(
    channel_id: str,
    exclude_ids: Optional[set[int]] = None,
    exclude_after_id: int = 0,
    max_items: int = 8,
    max_chars: int = 1200,
) -> tuple[str, str]:
    """
    Returns (formatted_block, pin_hash).
    Fetches pinned messages for `channel_id` so critical decisions stay alive even after rolling out of the recent window.
    `exclude_after_id`: skips items with `id > exclude_after_id` (already carried by `delta_ctx` on the same turn)
    while still keeping them in `pin_hash`.
    """
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, sender_name, content
            FROM messages
            WHERE channel_id = ? AND is_pinned = 1
            ORDER BY id DESC
            LIMIT ?
            """,
            (channel_id, max_items),
        ).fetchall()

    if not rows:
        return "", _short_hash("")

    chronological = list(reversed(rows))
    pin_sig = "\n".join(f"{r['id']}:{r['content'][:200]}" for r in chronological)
    pin_hash = _short_hash(pin_sig)

    excluded = exclude_ids or set()
    lines: list[str] = []
    used = 0
    for r in chronological:
        rid = int(r["id"])
        if rid in excluded or (exclude_after_id > 0 and rid > exclude_after_id):
            continue
        txt = re.sub(r"\s+", " ", (r["content"] or "").strip())
        if len(txt) > 300:
            txt = txt[:300] + "…"
        entry = f"- [{r['sender_name']}]: {txt}"
        if used + len(entry) + 1 > max_chars:
            break
        lines.append(entry)
        used += len(entry) + 1

    if not lines:
        return "", pin_hash
    return "【群置顶关键信息（长期保活）】\n" + "\n".join(lines), pin_hash


def compute_session_rules_state(
    channel_id: str,
    agent_row: Any,
    exclude_pins_after_id: int = 0,
    workspace_path: str = "",
) -> dict[str, str]:
    """
    Computes compact composite hash `<prompt_h>:<mem_h>:<pin_h>` (or `:<spec_h>` when `workspace_path` is passed
    for `work` sessions) so resumed CLI long-sessions spend 0 extra tokens when rules/spec are unchanged,
    while immediately injecting compact deltas whenever prompt, memory, pinned messages, or SPEC.md change.
    """
    role_title = str(agent_row["role_title"] or "").strip()
    sys_prompt = str(agent_row["system_prompt"] or "").strip()
    prompt_h = _short_hash(f"{agent_row['name']}\n{role_title}\n{sys_prompt}")

    memory_block = build_compact_memory_block(agent_id=agent_row["id"])
    mem_h = _short_hash(memory_block)

    pin_block, pin_h = build_pinned_messages_block(
        channel_id, exclude_after_id=exclude_pins_after_id
    )
    spec_h = get_spec_hash(workspace_path) if workspace_path else ""
    rules_hash = f"{prompt_h}:{mem_h}:{pin_h}:{spec_h}" if workspace_path else f"{prompt_h}:{mem_h}:{pin_h}"
    return {
        "rules_hash": rules_hash,
        "prompt_h": prompt_h,
        "mem_h": mem_h,
        "pin_h": pin_h,
        "spec_h": spec_h,
        "memory_block": memory_block,
        "pin_block": pin_block,
    }


def build_resumed_rules_delta(
    channel_id: str,
    agent_row: Any,
    prev_rules_hash: str,
    prev_updated_at: str,
    exclude_pins_after_id: int = 0,
    workspace_path: str = "",
) -> tuple[str, str]:
    """
    Compares current prompt/memory/pinned(/spec) state against a resumed session's saved `rules_hash`.
    Returns (delta_block, new_rules_hash). Returns ("", new_rules_hash) when nothing changed (0 tokens!).
    """
    state = compute_session_rules_state(
        channel_id,
        agent_row,
        exclude_pins_after_id=exclude_pins_after_id,
        workspace_path=workspace_path,
    )
    cur_hash = state["rules_hash"]
    if prev_rules_hash == cur_hash:
        return "", cur_hash

    parts: list[str] = []
    if prev_rules_hash and ":" in prev_rules_hash:
        old_parts = prev_rules_hash.split(":")
        old_p = old_parts[0] if len(old_parts) > 0 else ""
        old_m = old_parts[1] if len(old_parts) > 1 else ""
        old_pin = old_parts[2] if len(old_parts) > 2 else ""
        old_spec = old_parts[3] if len(old_parts) > 3 else ""

        if old_p != state["prompt_h"]:
            sp = str(agent_row["system_prompt"] or "").strip()
            if len(sp) > 900:
                sp = sp[:900] + "…"
            parts.append(
                f"【角色设定已更新，请立即按最新设定执行】\n"
                f"身份: {agent_row['name']}（{agent_row['role_title']}）\n{sp}"
            )

        if old_m != state["mem_h"]:
            if state["memory_block"]:
                parts.append(f"【记忆库已更新，请立即遵循以下最新记忆】\n{state['memory_block']}")
            else:
                parts.append("【记忆库已清空，请忽略之前旧记忆约束】")

        if old_pin != state["pin_h"]:
            if state["pin_block"]:
                parts.append(state["pin_block"])
            elif state["pin_h"] == _short_hash(""):
                parts.append("【群置顶关键信息已清空】")

        if workspace_path and old_spec != state["spec_h"]:
            empty_spec_h = _short_hash("")
            if not old_spec and state["spec_h"] == empty_spec_h:
                pass
            else:
                spec_delta = get_spec_delta_for_resumed_work(workspace_path, seen_hash=old_spec)
                if spec_delta:
                    parts.append(spec_delta)
    else:
        # Legacy session with no saved rules_hash yet: inject newer memories and any existing pinned messages once
        if prev_updated_at:
            recent_mems = [
                m
                for m in (list_memories(agent_id="") + list_memories(agent_id=agent_row["id"]))
                if (m.updated_at or "") > prev_updated_at
            ]
            if recent_mems:
                lines = [f"- [{m.category}] {m.content}" for m in recent_mems[:6]]
                parts.append("【新增记忆与规则（请立即生效）】\n" + "\n".join(lines))
        if state["pin_block"]:
            parts.append(state["pin_block"])
        if workspace_path and state["spec_h"] != _short_hash(""):
            spec_delta = get_spec_delta_for_resumed_work(workspace_path)
            if spec_delta:
                parts.append(spec_delta)

    return "\n\n".join(parts), cur_hash


def estimate_tokens(text: str) -> int:
    """Fast heuristic token estimator for mixed CJK + English (~3 chars/token)."""
    if not text:
        return 0
    return max(1, (len(text) + 2) // 3)


def maybe_compact_channel_history(channel_id: str) -> None:
    """Fold older messages into rolling_summary so context stays bounded."""
    with db_session() as conn:
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
        if not ch:
            return
        window_size = int(ch["window_size"] or 10)
        summary_msg_id = int(ch["summary_msg_id"] or 0)
        rolling_summary = ch["rolling_summary"] or ""

        rows = conn.execute(
            """
            SELECT id, sender_name, content
            FROM messages
            WHERE channel_id = ? AND id > ?
            ORDER BY id ASC
            """,
            (channel_id, summary_msg_id),
        ).fetchall()

        if len(rows) <= window_size + SUMMARY_TRIGGER_OVERFLOW:
            return

        to_fold = rows[:-window_size]
        if not to_fold:
            return

        snippets: list[str] = []
        for r in to_fold:
            clean = r["content"].replace("\n", " ").strip()
            if len(clean) > 120:
                clean = clean[:120] + "…"
            snippets.append(f"{r['sender_name']}: {clean}")

        new_block = " | ".join(snippets)
        combined = f"{rolling_summary}\n{new_block}".strip() if rolling_summary else new_block
        if len(combined) > 1800:
            combined = "...(更早记录已省略)...\n" + combined[-1700:]

        new_summary_msg_id = to_fold[-1]["id"]
        conn.execute(
            "UPDATE channels SET rolling_summary = ?, summary_msg_id = ? WHERE id = ?",
            (combined, new_summary_msg_id, channel_id),
        )


def build_agent_prompt(
    channel_id: str,
    agent_row,
    peers: list,
    latest_user_or_trigger_text: str = "",
    must_reply: bool = False,
) -> tuple[str, str, int]:
    """
    Returns (system_prompt, user_prompt, est_input_tokens).
    Enforces strict 3-tier context budget:
      1. Compact role prompt + anti-fluff / anti-loop / task protocol
      2. Compact boss habit memory + progressive skill/plugin index
      3. Channel rolling summary + bounded sliding window of recent messages
    """
    maybe_compact_channel_history(channel_id)

    with db_session() as conn:
        ch = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
        window_size = int(ch["window_size"] or 10) if ch else 10
        recent_rows = conn.execute(
            """
            SELECT id, sender_type, sender_name, content
            FROM messages
            WHERE channel_id = ?
            ORDER BY id DESC
            LIMIT ?
            """,
            (channel_id, window_size),
        ).fetchall()

    recent_rows = list(reversed(recent_rows))
    recent_ids = {int(r["id"]) for r in recent_rows}
    pinned_block, _ = build_pinned_messages_block(channel_id, exclude_ids=recent_ids)
    peer_desc = ", ".join(
        f"{p['name']}({p['id']}, {p['role_title']})" for p in peers if p["id"] != agent_row["id"]
    )
    allow_native_skills = bool(
        agent_row["allow_native_skills"] if "allow_native_skills" in agent_row.keys() else 1
    )
    memory_block = build_compact_memory_block(agent_id=agent_row["id"])

    is_dm = bool(ch and ch["type"] == "dm")
    if is_dm:
        skill_note_dm = (
            "\n3. 已获授权在需要时调用本地 CLI 内置 Skills/插件。"
            if allow_native_skills
            else ""
        )
        protocol_rules = (
            "【1v1 私聊规范】\n"
            "1. 直接、简练回应老板，不客套不注水；发现方案漏洞或风险时直白指出。\n"
            "2. 已落盘到工作区的长文档只报核心结论与文件路径，禁止整篇复述。"
            f"{skill_note_dm}\n"
            f"你的身份: {agent_row['name']}（{agent_row['role_title']}，派单用ID: {agent_row['id']}）"
        )
    else:
        skill_note = (
            "\n6. 你已获授权，执行任务或讨论时可直接调用本地 CLI（agy / codex / claude）内置的 Skills 与插件。"
            if allow_native_skills
            else ""
        )

        pass_rule = (
            "3. 老板本轮明确点名了你，请直接简明回应或表态（哪怕只有一句话确认），本轮禁止输出 `[PASS]`。\n"
            if must_reply
            else "3. 如果当前话题不需要你插话、或你没有实质补充，请仅输出 `[PASS]`（系统会保持静默，不会刷屏）。\n"
        )

        protocol_rules = (
            "【群聊协作规范】\n"
            "1. 像真实高效团队的同事在工作群里一样自然、简练地沟通；不要自报内部编号，也不要用“就位/职责/待办”这类机器人模板。\n"
            "2. 禁止客套、奉承或重复别人刚说过的话；发现老板或同事方案有漏洞/风险时直白指出。\n"
            + pass_rule
            + "4. 【省流控长】已落盘到工作区文档（如 tasks.md / review-queue.md / SPEC.md）的详细内容，群里只发 3~5 行核心结论与文件路径，禁止整篇复述；常规讨论直奔重点，避免冗余展开。\n"
            "5. 仅在需要真正派发工程落地任务时，在回复末尾附带：\n"
            '   [TASK_ASSIGN]{"to":"<成员ID>","title":"<简短标题>","description":"<目标与验收标准>"}[/TASK_ASSIGN]'
            f"{skill_note}\n"
            f"群里其他同事: {peer_desc or '无'}\n"
            f"你的身份: {agent_row['name']}（{agent_row['role_title']}，派单用ID: {agent_row['id']}）"
        )

    sys_parts = [agent_row["system_prompt"].strip(), protocol_rules]
    if memory_block:
        sys_parts.append(memory_block)
    system_prompt = "\n\n".join(sys_parts)

    ctx_parts: list[str] = []
    if ch:
        if is_dm:
            dm_meta = [f"【1v1 私聊】{ch['name']}"]
            if ch["workspace_path"]:
                dm_meta.append(f"工作目录: {ch['workspace_path']}")
            ctx_parts.append("\n".join(dm_meta))
        else:
            ctx_parts.append(
                f"【当前频道】{ch['name']} (type={ch['type']})\n"
                f"工作目录: {ch['workspace_path'] or '未绑定'} | GitHub: {ch['github_url'] or '未绑定'} | Drive同步: {ch['drive_sync_path'] or '未绑定'}"
            )
        if ch["rolling_summary"]:
            ctx_parts.append(f"【历史滚动纪要】\n{ch['rolling_summary']}")
    if pinned_block:
        ctx_parts.append(pinned_block)

    msg_lines: list[str] = ["【近期对话窗口】"]
    for r in recent_rows:
        txt = r["content"].strip()
        if len(txt) > MAX_SINGLE_MSG_CHARS:
            txt = txt[:MAX_SINGLE_MSG_CHARS] + "\n...(长消息已截断)..."
        msg_lines.append(f"[{r['sender_name']}]: {txt}")
    ctx_parts.append("\n".join(msg_lines))
    if is_dm:
        ctx_parts.append(f"请以「{agent_row['name']}」的身份直接简明回复老板。")
    elif must_reply:
        ctx_parts.append(
            f"老板直接点名了「{agent_row['name']}」，请简明回应（哪怕只有一句话确认或表态），本次禁止输出 [PASS]。"
        )
    else:
        ctx_parts.append(f"请以「{agent_row['name']}」的身份自然接话；如果无需你补充发言，只输出 [PASS]。")

    user_prompt = "\n\n".join(ctx_parts)
    est_tokens = estimate_tokens(system_prompt) + estimate_tokens(user_prompt)
    return system_prompt, user_prompt, est_tokens


def build_incremental_group_context(
    channel_id: str,
    last_synced_msg_id: int,
    max_chars: int = 2400,
    exclude_agent_id: str = "",
) -> tuple[str, int]:
    """
    Fetches new substantive group messages since `last_synced_msg_id` to sync a resumed CLI session.
    - Skips the requesting agent's own replies (`exclude_agent_id`) and `[PASS]` noise.
    - When total length exceeds `max_chars`, ALWAYS preserves the newest tail & latest triggering message
      intact, and compresses earlier middle chatter into a compact digest instead of truncating the latest messages!
    """
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, sender_type, sender_id, sender_name, content, is_pinned
            FROM messages
            WHERE channel_id = ? AND id > ?
            ORDER BY id ASC
            """,
            (channel_id, last_synced_msg_id),
        ).fetchall()

    if not rows:
        return "", last_synced_msg_id

    latest_id = int(rows[-1]["id"])
    items: list[dict[str, Any]] = []
    for r in rows:
        if exclude_agent_id and r["sender_type"] == "agent" and r["sender_id"] == exclude_agent_id:
            continue
        txt = (r["content"] or "").strip()
        if not txt:
            continue
        if r["sender_type"] == "system":
            if "[PASS]" in txt or "本轮讨论上限" in txt:
                continue
            if "调用失败" in txt or "退出码" in txt:
                first_line = txt.splitlines()[0].strip()
                txt = first_line[:90] + ("…" if len(first_line) > 90 else "")
        items.append(
            {
                "id": int(r["id"]),
                "sender_type": r["sender_type"],
                "sender_name": r["sender_name"],
                "content": txt,
                "is_pinned": bool(r["is_pinned"]) if "is_pinned" in r.keys() else False,
            }
        )

    if not items:
        return "", latest_id

    def _format_full(item: dict[str, Any], is_last: bool) -> str:
        limit = 600 if is_last else 300
        txt = item["content"]
        if len(txt) > limit:
            txt = txt[:limit] + "…"
        pin_tag = " [置顶]" if item["is_pinned"] else ""
        return f"- [{item['sender_name']}{pin_tag}]: {txt}"

    # Fast path: everything fits cleanly within budget without compression
    full_lines = [_format_full(it, i == len(items) - 1) for i, it in enumerate(items)]
    if sum(len(ln) + 1 for ln in full_lines) <= max_chars:
        return "【自上次执行以来的群聊新增决策与讨论】\n" + "\n".join(full_lines), latest_id

    # Over budget:
    # 1. Always preserve the newest tail (~68% of budget) so the latest replies & Boss trigger are never cut off
    tail_budget = max(260, int(max_chars * 0.68))
    tail_entries: list[str] = []
    tail_used = 0
    split_idx = len(items)
    for idx in range(len(items) - 1, -1, -1):
        entry = _format_full(items[idx], is_last=(idx == len(items) - 1))
        if tail_entries and tail_used + len(entry) + 1 > tail_budget:
            break
        tail_entries.append(entry)
        tail_used += len(entry) + 1
        split_idx = idx
    tail_entries.reverse()

    # 2. Compress earlier middle messages into a tight digest (folding short chatter/acks)
    middle_items = items[:split_idx]
    middle_budget = max(120, max_chars - tail_used - 90)
    middle_lines: list[str] = []
    folded_acks = 0
    if middle_items:
        substantive_mid: list[dict[str, Any]] = []
        for it in middle_items:
            norm_txt = re.sub(r"\s+", " ", it["content"]).strip()
            if not it["is_pinned"] and _SHORT_ACK_RE.match(norm_txt):
                folded_acks += 1
                continue
            substantive_mid.append(it)

        def _format_compact(it: dict[str, Any]) -> str:
            one_line = re.sub(r"\s+", " ", it["content"]).strip()
            cap = 110 if (it["is_pinned"] or it["sender_type"] == "user") else 68
            if len(one_line) > cap:
                one_line = one_line[:cap] + "…"
            pin_tag = "[置顶]" if it["is_pinned"] else ""
            return f"· {pin_tag}{it['sender_name']}: {one_line}"

        # Prioritize pinned + user + most recent middle items when middle is huge, keeping chronological order
        compact_pairs = [(i, _format_compact(it)) for i, it in enumerate(substantive_mid)]
        total_mid_len = sum(len(s) + 1 for _, s in compact_pairs)
        if total_mid_len <= middle_budget:
            middle_lines = [s for _, s in compact_pairs]
        else:
            # Keep pinned items first, then walk backward contiguously from newest middle items until budget fills
            chosen: dict[int, str] = {}
            mid_used = 0
            for i, s in compact_pairs:
                if substantive_mid[i]["is_pinned"] and mid_used + len(s) + 1 <= middle_budget:
                    chosen[i] = s
                    mid_used += len(s) + 1
            for i, s in reversed(compact_pairs):
                if i in chosen:
                    continue
                if mid_used + len(s) + 1 > middle_budget:
                    break
                chosen[i] = s
                mid_used += len(s) + 1
            omitted = len(substantive_mid) - len(chosen)
            if omitted > 0:
                middle_lines.append(f"· ...(更早 {omitted} 条中间讨论已省略)...")
            for i in sorted(chosen.keys()):
                middle_lines.append(chosen[i])

    out_sections: list[str] = ["【自上次执行以来的群聊新增决策与讨论】"]
    if middle_lines or folded_acks > 0:
        fold_note = f"，已折叠 {folded_acks} 条短寒暄" if folded_acks > 0 else ""
        out_sections.append(f"[中间讨论压缩摘要（共 {len(middle_items)} 条{fold_note}）]")
        if middle_lines:
            out_sections.extend(middle_lines)
        out_sections.append("[近期最新消息]")
    out_sections.extend(tail_entries)
    return "\n".join(out_sections), latest_id
