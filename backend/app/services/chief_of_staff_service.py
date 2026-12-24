from __future__ import annotations

import asyncio
import json
import uuid
from pathlib import Path
from typing import Any, Optional

from .. import config as app_config
from ..database import db_session, utc_now
from ..models import (
    CheckpointResolveRequest,
    MissionCreateRequest,
    MissionPivotRequest,
    MissionUpdateRequest,
)
from . import delivery
from .context_manager import _short_hash, estimate_tokens
from .integration_service import notify_external_webhooks
from .memory_service import build_compact_memory_block, upsert_memory
from .orchestrator import _enrich_task_row, _should_rotate_claude_session, orchestrator
from .runners import get_runner
from .runners.base import RunnerRequest
from .skill_registry import skill_registry
from .spec_service import get_spec_context_for_work
from .workspace_service import (

    ensure_git_repo,
    filter_diff_for_llm,

)

EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]
CHIEF_SESSION_ROTATE_TOKENS = 60_000
_RESUMABLE_CHIEF_ENGINES = {"codex", "antigravity", "claude_code", "workbuddy", "mock"}


def _get_chief_scratch_dir() -> str:
    """Returns a clean, permanently empty working directory for Chief pure-JSON calls so CLIs
    never auto-discover and ingest large repository CLAUDE.md / AGENTS.md rule files."""
    scratch = app_config.DB_PATH.parent / "chief_scratch"
    try:
        scratch.mkdir(parents=True, exist_ok=True)
        return str(scratch)
    except OSError:
        return ""

DEFAULT_CHIEF_PERSONA_PROMPT = (
    "你是冷静严谨的总经理助理（研发总控）。负责将老板的大目标拆解为清晰的并行/串行 DAG 子任务，"
    "合理指派给绑定下属并在强度与预算上限内推进。严格审查每份 Diff，发现漏洞直接精准打回，"
    "只在关键架构决策、不可逆变更或熔断时给出明确方案请老板拍板。"
)

DEFAULT_CHIEF_PLAN_PROMPT = (
    "你是冷静、高执行力的总经理助理（任务拆解总控），按以下规则拆解任务：\n"
    "1. 拆分 1~6 个最小闭环子任务，合理利用 `depends_on_keys` 表达依赖，能并行的尽量并行。\n"
    "2. 编码任务指派给 `可写代码=True` 的成员；文档/审查/方案任务指派给对应专家。\n"
    "3. 涉及不可逆改动、架构选型分歧或核心视觉/产品决策的节点，将 `requires_boss_review` 设为 `true`。\n"
    "4. 每个任务标注合理思考强度 `effort`（low/medium/high），严格控制在预算与系统上限内，不客套不注水。"
)

DEFAULT_CHIEF_REVIEW_PROMPT = (
    "你是严谨的工程总控审查官，负责把关每次子任务交付的 Git Diff 与验证结果：\n"
    "1. 只有确实存在功能缺陷、漏需求、边界 Bug、安全漏洞或门禁未通过时才判 `reject`，"
    "并在 `comments` 中给出具体到文件与行号的精准修改指令。\n"
    "2. 遇到需求歧义、架构选型分歧或不可逆变更需要老板定夺时判 `escalate`，并提供 2~3 个明确对比方案（`options`）。\n"
    "3. 代码符合任务目标、边界清晰且门禁通过时直接 `approve`，绝不吹毛求疵拖慢节奏，也不敷衍放行。"
)

DEFAULT_CHIEF_PIVOT_PROMPT = (
    "你是务实的总经理助理，负责评估老板中途补充/变更指令对当前任务清单的影响：\n"
    "1. 绝不推翻已完成的任务（done）；优先通过 `append_task` 追加增量任务或 `revise_pending` 修订尚未开始的待办任务。\n"
    "2. 如果变更仅是补充说明/偏好约束且不影响现有任务拆解，可选 `note_only` 并用一句中文说明影响评估。\n"
    "3. 新任务需指派给合适的团队成员并标注合理思考强度（low/medium/high）。"
)


def get_chief_prompt_defaults() -> dict[str, str]:
    return {
        "persona_prompt": DEFAULT_CHIEF_PERSONA_PROMPT,
        "plan_prompt": DEFAULT_CHIEF_PLAN_PROMPT,
        "review_prompt": DEFAULT_CHIEF_REVIEW_PROMPT,
        "pivot_prompt": DEFAULT_CHIEF_PIVOT_PROMPT,
    }


def clamp_effort(
    requested: str,
    effort_policy: str,
    effort_ceiling: str,
    manual_effort: str,
) -> str:
    """Computes effective reasoning effort respecting Manual lock or Smart-Auto ceiling."""
    if effort_policy == "manual":
        return manual_effort if manual_effort in EFFORT_ORDER else "medium"
    ceil = effort_ceiling if effort_ceiling in EFFORT_ORDER else "high"
    req = (requested or "medium").strip().lower()
    if req not in EFFORT_ORDER:
        req = "medium"
    return EFFORT_ORDER[min(EFFORT_ORDER.index(req), EFFORT_ORDER.index(ceil))]


def step_up_effort(
    current: str,
    effort_policy: str,
    effort_ceiling: str,
    manual_effort: str,
) -> str:
    """Escalates effort by one notch on retry when in Smart-Auto mode, never exceeding ceiling."""
    if effort_policy == "manual":
        return manual_effort if manual_effort in EFFORT_ORDER else "medium"
    cur = current if current in EFFORT_ORDER else "low"
    ceil = effort_ceiling if effort_ceiling in EFFORT_ORDER else "high"
    next_idx = min(EFFORT_ORDER.index(cur) + 1, EFFORT_ORDER.index(ceil))
    return EFFORT_ORDER[next_idx]


def extract_json_object(raw: str) -> Optional[dict[str, Any]]:
    """Robustly extracts the first valid JSON object from an LLM reply (handles fenced blocks & prose)."""
    text = (raw or "").strip()
    if not text:
        return None
    decoder = json.JSONDecoder()
    idx = 0
    while True:
        pos = text.find("{", idx)
        if pos < 0:
            return None
        try:
            obj, _ = decoder.raw_decode(text[pos:])
            if isinstance(obj, dict):
                return obj
        except Exception:
            pass
        idx = pos + 1


def _row_to_checkpoint(row: Any) -> dict[str, Any]:
    d = dict(row)
    try:
        opts = json.loads(d.pop("options_json", "[]") or "[]")
        d["options"] = opts if isinstance(opts, list) else []
    except Exception:
        d["options"] = []
    d["blocking"] = bool(d.get("blocking", 1))
    d["remember_preference"] = bool(d.get("remember_preference", 0))
    return d


def _row_to_event(row: Any) -> dict[str, Any]:
    d = dict(row)
    try:
        meta = json.loads(d.pop("meta_json", "{}") or "{}")
        d["meta"] = meta if isinstance(meta, dict) else {}
    except Exception:
        d["meta"] = {}
    return d


def _enrich_mission_row(conn: Any, row: Any) -> dict[str, Any]:
    d = dict(row)
    d["auto_handoff"] = bool(d.get("auto_handoff", 1))
    mid = d["id"]
    pending_cp = conn.execute(
        "SELECT COUNT(*) FROM mission_checkpoints WHERE mission_id = ? AND status = 'pending'",
        (mid,),
    ).fetchone()[0]
    t_total = conn.execute(
        "SELECT COUNT(*) FROM tasks WHERE mission_id = ?",
        (mid,),
    ).fetchone()[0]
    t_done = conn.execute(
        "SELECT COUNT(*) FROM tasks WHERE mission_id = ? AND status = 'done'",
        (mid,),
    ).fetchone()[0]
    d["pending_checkpoints"] = int(pending_cp or 0)
    d["tasks_total"] = int(t_total or 0)
    d["tasks_done"] = int(t_done or 0)
    return d


def _mark_task_review_comments_resolved(conn: Any, task_id: str) -> None:
    row = conn.execute("SELECT review_comments_json FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if not row:
        return
    try:
        arr = json.loads(row["review_comments_json"] or "[]")
    except Exception:
        return
    if not isinstance(arr, list) or not arr:
        return
    changed = False
    for item in arr:
        if isinstance(item, dict) and not item.get("resolved"):
            item["resolved"] = True
            changed = True
    if changed:
        conn.execute(
            "UPDATE tasks SET review_comments_json = ? WHERE id = ?",
            (json.dumps(arr, ensure_ascii=False), task_id),
        )


class ChiefOfStaffService:
    """Autonomous Chief of Staff (总经理助理) mission supervisor with non-blocking human checkpoints."""

    def __init__(self) -> None:
        self._decision_locks = {}
        self._running_missions: dict[str, asyncio.Task] = {}
        self._stop_events: dict[str, asyncio.Event] = {}

    def is_mission_running(self, mission_id: str) -> bool:
        t = self._running_missions.get(mission_id)
        return bool(t and not t.done())

    def list_missions(self, channel_id: Optional[str] = None) -> list[dict[str, Any]]:
        with db_session() as conn:
            if channel_id:
                rows = conn.execute(
                    "SELECT * FROM missions WHERE channel_id = ? ORDER BY created_at DESC",
                    (channel_id,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM missions ORDER BY created_at DESC").fetchall()
            return [_enrich_mission_row(conn, r) for r in rows]

    def get_mission_detail(self, mission_id: str) -> Optional[dict[str, Any]]:
        with db_session() as conn:
            row = conn.execute("SELECT * FROM missions WHERE id = ?", (mission_id,)).fetchone()
            if not row:
                return None
            base = _enrich_mission_row(conn, row)
            task_rows = conn.execute(
                "SELECT * FROM tasks WHERE mission_id = ? ORDER BY created_at ASC",
                (mission_id,),
            ).fetchall()
            cp_rows = conn.execute(
                "SELECT * FROM mission_checkpoints WHERE mission_id = ? ORDER BY created_at DESC",
                (mission_id,),
            ).fetchall()
            ev_rows = conn.execute(
                "SELECT * FROM mission_events WHERE mission_id = ? ORDER BY id DESC LIMIT 120",
                (mission_id,),
            ).fetchall()
        base["tasks"] = [_enrich_task_row(r) for r in task_rows]
        base["checkpoints"] = [_row_to_checkpoint(r) for r in cp_rows]
        base["events"] = [_row_to_event(r) for r in reversed(ev_rows)]
        return base

    def _add_event(
        self,
        mission_id: str,
        channel_id: str,
        event_type: str,
        title: str,
        detail: str = "",
        task_id: str = "",
        actor: str = "chief",
        meta: Optional[dict[str, Any]] = None,
    ) -> dict[str, Any]:
        now = utc_now()
        with db_session() as conn:
            cur = conn.execute(
                """
                INSERT INTO mission_events (
                    mission_id, channel_id, task_id, event_type, actor, title, detail, meta_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    mission_id,
                    channel_id,
                    task_id or "",
                    event_type,
                    actor,
                    title[:180],
                    detail[:3000],
                    json.dumps(meta or {}, ensure_ascii=False),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM mission_events WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _row_to_event(row)

    def _get_mission_summary(self, mission_id: str) -> Optional[dict[str, Any]]:
        with db_session() as conn:
            row = conn.execute("SELECT * FROM missions WHERE id = ?", (mission_id,)).fetchone()
            if not row:
                return None
            return _enrich_mission_row(conn, row)

    async def _emit_mission(self, mission_id: str, event_name: str = "mission_updated") -> None:
        summary = self._get_mission_summary(mission_id)
        if summary:
            await orchestrator.emit(summary["channel_id"], event_name, {"mission": summary})

    async def emit_mission_deleted(self, channel_id: str, mission_id: str) -> None:
        await orchestrator.emit(channel_id, "mission_deleted", {"mission_id": mission_id})

    async def _post_chief_message(
        self,
        channel_id: str,
        chief_agent: Any,
        content: str,
        task_id: Optional[str] = None,
        model_used: str = "",
        effort_used: str = "",
    ) -> dict[str, Any]:
        msg = orchestrator.insert_message(
            channel_id=channel_id,
            sender_type="agent",
            sender_id=chief_agent["id"],
            sender_name=f"{chief_agent['name']} · 总控",
            content=content,
            model_used=model_used or chief_agent["model"],
            effort_used=effort_used or chief_agent["reasoning_effort"],
            task_id=task_id,
        )
        await orchestrator.emit(channel_id, "message", {"message": msg})
        return msg

    def _add_tokens_used(self, mission_id: str, net_tokens: int) -> int:
        delta = max(0, int(net_tokens or 0))
        with db_session() as conn:
            conn.execute(
                "UPDATE missions SET tokens_used = tokens_used + ?, updated_at = ? WHERE id = ?",
                (delta, utc_now(), mission_id),
            )
            row = conn.execute("SELECT tokens_used FROM missions WHERE id = ?", (mission_id,)).fetchone()
        return int(row["tokens_used"]) if row else 0

    def _latest_usage_log_id(self) -> int:
        with db_session() as conn:
            row = conn.execute("SELECT COALESCE(MAX(id), 0) AS mx FROM usage_logs").fetchone()
        return int(row["mx"] or 0) if row else 0

    def _sum_usage_since(
        self,
        since_log_id: int,
        channel_id: str,
        agent_ids: Optional[list[str]] = None,
    ) -> int:
        with db_session() as conn:
            if agent_ids:
                unique_ids = list(dict.fromkeys(agent_ids))
                placeholders = ",".join("?" for _ in unique_ids)
                row = conn.execute(
                    f"""
                    SELECT COALESCE(SUM(
                        (CASE WHEN est_input_tokens > cache_read_tokens THEN est_input_tokens - cache_read_tokens ELSE 0 END)
                        + est_output_tokens
                    ), 0) AS net_tok
                    FROM usage_logs
                    WHERE id > ? AND channel_id = ? AND mode = 'work' AND agent_id IN ({placeholders})
                    """,
                    (since_log_id, channel_id, *unique_ids),
                ).fetchone()
            else:
                row = conn.execute(
                    """
                    SELECT COALESCE(SUM(
                        (CASE WHEN est_input_tokens > cache_read_tokens THEN est_input_tokens - cache_read_tokens ELSE 0 END)
                        + est_output_tokens
                    ), 0) AS net_tok
                    FROM usage_logs
                    WHERE id > ? AND channel_id = ? AND mode = 'work'
                    """,
                    (since_log_id, channel_id),
                ).fetchone()
        return int(row["net_tok"] or 0) if row else 0

    def _resolve_mission_chief(self, conn: Any, mission: Any) -> Optional[dict[str, Any]]:
        """Resolves either a dedicated `manager_bots` entity or a legacy `agents` chief into a uniform dict."""
        mgr_id = ""
        try:
            mgr_id = (mission["manager_bot_id"] or "").strip()
        except Exception:
            mgr_id = ""
        if mgr_id:
            m_row = conn.execute("SELECT * FROM manager_bots WHERE id = ?", (mgr_id,)).fetchone()
            if m_row:
                try:
                    subs = json.loads(m_row["subordinate_agent_ids_json"] or "[]")
                    if not isinstance(subs, list):
                        subs = []
                except Exception:
                    subs = []
                return {
                    "id": m_row["id"],
                    "name": m_row["name"],
                    "role_title": m_row["title"] or "总经理助理 · 总控",
                    "engine": m_row["engine"],
                    "model": m_row["model"] or "",
                    "reasoning_effort": m_row["reasoning_effort"] or "low",
                    "persona_prompt": m_row["persona_prompt"] or "",
                    "plan_prompt_override": (
                        m_row["plan_prompt_override"] or ""
                        if "plan_prompt_override" in m_row.keys()
                        else ""
                    ),
                    "review_prompt_override": (
                        m_row["review_prompt_override"] or ""
                        if "review_prompt_override" in m_row.keys()
                        else ""
                    ),
                    "pivot_prompt_override": (
                        m_row["pivot_prompt_override"] or ""
                        if "pivot_prompt_override" in m_row.keys()
                        else ""
                    ),
                    "report_style": m_row["report_style"] or "concise",
                    "subordinate_agent_ids": subs,
                    "can_execute_code": 0,
                    "is_manager_bot": True,
                }
            # Dedicated manager bot was explicitly bound and later deleted — do NOT silently fall back to another agent
            return None

        aid = (mission["chief_agent_id"] or "").strip()
        if not aid:
            return None
        a_row = conn.execute("SELECT * FROM agents WHERE id = ?", (aid,)).fetchone()
        if not a_row:
            return None
        return {
            "id": a_row["id"],
            "name": a_row["name"],
            "role_title": a_row["role_title"] or "",
            "engine": a_row["engine"],
            "model": a_row["model"] or "",
            "reasoning_effort": a_row["reasoning_effort"] or "low",
            "persona_prompt": a_row["system_prompt"] or "",
            "plan_prompt_override": "",
            "review_prompt_override": "",
            "pivot_prompt_override": "",
            "report_style": "concise",
            "subordinate_agent_ids": [],
            "can_execute_code": int(bool(a_row["can_execute_code"])),
            "is_manager_bot": False,
        }

    def _resolve_mission_roster(self, conn: Any, ch: Any, chief: dict[str, Any]) -> list[dict[str, Any]]:
        """Returns the execution team for this mission (honoring a Manager Bot's bound subordinates first)."""
        ag_rows = conn.execute("SELECT * FROM agents ORDER BY created_at ASC").fetchall()
        ag_map = {r["id"]: dict(r) for r in ag_rows}
        bound_subs = [s for s in (chief.get("subordinate_agent_ids") or []) if s in ag_map]
        if bound_subs:
            return [ag_map[s] for s in dict.fromkeys(bound_subs)]
        member_ids = json.loads((ch["member_agent_ids_json"] if ch else "[]") or "[]")
        channel_roster = [ag_map[m] for m in member_ids if m in ag_map]
        if channel_roster:
            return channel_roster
        if ag_map:
            return list(ag_map.values())
        return [dict(chief)] if not chief.get("is_manager_bot") else []

    async def _run_chief_llm(
        self,
        mission: dict[str, Any],
        chief_agent: Any,
        channel: Any,
        prompt: str,
        system_prompt: str,
    ) -> tuple[bool, str, int]:
        """Runs a tight, non-destructive Chief reasoning call with mission-scoped session persistence,
        clean scratch cwd (avoiding repo CLAUDE.md/AGENTS.md bloat), and exact per-turn delta accounting."""
        model_to_use = (mission.get("chief_model_override") or "").strip() or chief_agent["model"]
        effort_to_use = (mission.get("chief_effort_override") or "").strip() or clamp_effort(
            chief_agent["reasoning_effort"] or "low",
            "auto",
            mission.get("effort_ceiling") or "high",
            mission.get("manual_effort") or "medium",
        )
        persona_prefix = ""
        effective_system_prompt = system_prompt
        if chief_agent.get("is_manager_bot"):
            persona = (chief_agent.get("persona_prompt") or "").strip() or DEFAULT_CHIEF_PERSONA_PROMPT
            rstyle = (chief_agent.get("report_style") or "concise").strip()
            style_hint = {
                "executive": "汇报风格：高管极简结论优先，每条摘要控制在 1~2 句核心结果与风险。",
                "detailed": "汇报风格：详尽审计风格，评审与拆解明确列出具体文件路径、边界条件和验证要点。",
                "concise": "汇报风格：简洁务实工程风格，重点突出阻塞点与可执行修改指令。",
            }.get(rstyle, "")
            prefix_parts = [p for p in (persona, style_hint) if p]
            if prefix_parts:
                persona_prefix = "\n".join(prefix_parts)
                effective_system_prompt = persona_prefix + "\n\n" + system_prompt
        else:
            persona_prefix = (chief_agent.get("persona_prompt") or "").strip()

        engine_name = str(chief_agent["engine"] or "")
        mission_id = str(mission.get("id") or "").strip()
        chief_scope = f"chief:{mission_id}" if mission_id else "chief"
        chief_rules_hash = _short_hash(f"{model_to_use}\n{persona_prefix}")
        can_persist = bool(mission_id) and engine_name in _RESUMABLE_CHIEF_ENGINES
        scratch_cwd = _get_chief_scratch_dir()
        runner = get_runner(engine_name)

        async with orchestrator._get_worker_lock(
            mission["channel_id"], chief_agent["id"], f"{chief_scope}:{engine_name}"
        ):
            prev_sess_id = ""
            prev_cum_in = 0
            prev_cum_out = 0
            prev_cum_cache = 0
            prev_tool_profile = ""
            if can_persist:
                (
                    prev_sess_id,
                    _,
                    prev_cum_in,
                    prev_cum_out,
                    prev_cum_cache,
                    prev_tool_profile,
                    prev_updated_at,
                    prev_turn_in,
                    prev_rules_hash,
                ) = orchestrator._get_session(
                    mission["channel_id"], chief_agent["id"], engine_name, scope=chief_scope
                )
                effective_prev_in = prev_turn_in if prev_turn_in > 0 else prev_cum_in
                need_rotate = (
                    (bool(prev_sess_id) and prev_rules_hash != chief_rules_hash)
                    or (bool(prev_sess_id) and effective_prev_in >= CHIEF_SESSION_ROTATE_TOKENS)
                    or _should_rotate_claude_session(
                        engine_name,
                        model_to_use,
                        prev_sess_id,
                        effective_prev_in,
                        prev_updated_at,
                        hard_rotate_tokens=CHIEF_SESSION_ROTATE_TOKENS,
                    )
                )
                if need_rotate:
                    prev_sess_id = ""
                    prev_cum_in = 0
                    prev_cum_out = 0
                    prev_cum_cache = 0
                    prev_tool_profile = ""

            est_in = estimate_tokens(prompt) + (0 if prev_sess_id else estimate_tokens(effective_system_prompt))
            res = await runner.run(
                RunnerRequest(
                    prompt=prompt,
                    system_prompt=effective_system_prompt,
                    mode="chat",
                    model=model_to_use,
                    reasoning_effort=effort_to_use,  # type: ignore[arg-type]
                    workdir=scratch_cwd,
                    timeout_sec=120,
                    allow_native_skills=False,
                    session_id=prev_sess_id,
                    session_tool_profile=prev_tool_profile,
                    persist_session=can_persist,
                    can_execute_code=False,
                )
            )
            turn_in, turn_out, turn_cache, new_cum_in, new_cum_out, new_cum_cache = (
                orchestrator._compute_turn_usage(
                    res, est_in, prev_sess_id, prev_cum_in, prev_cum_out, prev_cum_cache
                )
            )
            if can_persist and res.ok and res.session_id:
                orchestrator._save_session(
                    mission["channel_id"],
                    chief_agent["id"],
                    engine_name,
                    res.session_id,
                    0,
                    new_cum_in,
                    new_cum_out,
                    new_cum_cache,
                    scope=chief_scope,
                    tool_profile=getattr(res, "tool_profile_used", "") or prev_tool_profile,
                    last_turn_in=turn_in,
                    rules_hash=chief_rules_hash,
                )

        net_tok = max(0, turn_in - turn_cache) + turn_out
        with db_session() as conn:
            conn.execute(
                """
                INSERT INTO usage_logs (
                    channel_id, agent_id, engine, model, effort, mode,
                    est_input_tokens, est_output_tokens, cache_read_tokens,
                    duration_ms, created_at, mission_id, run_id
                ) VALUES (?, ?, ?, ?, ?, 'chief', ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    mission["channel_id"],
                    chief_agent["id"],
                    res.engine or engine_name,
                    res.model_used or model_to_use,
                    effort_to_use,
                    turn_in,
                    turn_out,
                    turn_cache,
                    res.duration_ms,
                    utc_now(), mission["id"], uuid.uuid4().hex,
                ),
            )
        self._add_tokens_used(mission["id"], net_tok)
        return bool(res.ok), (res.output if res.ok else (res.error or "")), net_tok

    def _raise_checkpoint(
        self,
        mission_id: str,
        channel_id: str,
        kind: str,
        title: str,
        summary: str,
        options: list[dict[str, Any]],
        *,
        task_id: str = "",
        blocking: bool = True,
    ) -> dict[str, Any]:
        """Idempotently creates a human checkpoint (avoids duplicate pending checkpoints for the same task+kind)."""
        with db_session() as conn:
            existing = conn.execute(
                """
                SELECT * FROM mission_checkpoints
                WHERE mission_id = ? AND task_id = ? AND kind = ? AND status = 'pending'
                LIMIT 1
                """,
                (mission_id, task_id or "", kind),
            ).fetchone()
            if existing:
                return _row_to_checkpoint(existing)

            cp_id = f"cp-{uuid.uuid4().hex[:8]}"
            now = utc_now()
            conn.execute(
                """
                INSERT INTO mission_checkpoints (
                    id, mission_id, channel_id, task_id, kind, title, summary,
                    options_json, blocking, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
                """,
                (
                    cp_id,
                    mission_id,
                    channel_id,
                    task_id or "",
                    kind,
                    title[:160],
                    summary[:2400],
                    json.dumps(options, ensure_ascii=False),
                    int(bool(blocking)),
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM mission_checkpoints WHERE id = ?", (cp_id,)).fetchone()
        self._add_event(
            mission_id=mission_id,
            channel_id=channel_id,
            task_id=task_id,
            event_type="checkpoint_raised",
            actor="chief",
            title=f"等待老板拍板：{title}",
            detail=summary,
            meta={"checkpoint_id": row["id"], "kind": kind, "blocking": blocking},
        )
        return _row_to_checkpoint(row)

    async def create_mission(
        self,
        body: MissionCreateRequest,
        *,
        sync: bool = False,
    ) -> dict[str, Any]:
        fields_set = set(body.model_fields_set)
        with db_session() as conn:
            mgr_row = None
            mgr_id = (body.manager_bot_id or "").strip()
            chief_agent_id = (body.chief_agent_id or "").strip()
            if mgr_id:
                mgr_row = conn.execute("SELECT * FROM manager_bots WHERE id = ?", (mgr_id,)).fetchone()
                if not mgr_row:
                    raise ValueError(f"Manager bot `{mgr_id}` not found")
                chief_agent_id = mgr_row["id"]
            else:
                if not chief_agent_id:
                    raise ValueError("请指定管理 Bot (manager_bot_id) 或总控角色 (chief_agent_id)")
                chief = conn.execute("SELECT * FROM agents WHERE id = ?", (chief_agent_id,)).fetchone()
                if not chief:
                    raise ValueError(f"Chief agent `{chief_agent_id}` not found")

            # Inherit Manager Bot defaults for any governance / team fields not explicitly overridden
            autonomy_level = (
                body.autonomy_level
                if ("autonomy_level" in fields_set or not mgr_row)
                else mgr_row["default_autonomy_level"]
            )
            effort_policy = (
                body.effort_policy
                if ("effort_policy" in fields_set or not mgr_row)
                else mgr_row["default_effort_policy"]
            )
            effort_ceiling = (
                body.effort_ceiling
                if ("effort_ceiling" in fields_set or not mgr_row)
                else mgr_row["default_effort_ceiling"]
            )
            manual_effort = (
                body.manual_effort
                if ("manual_effort" in fields_set or not mgr_row)
                else mgr_row["default_manual_effort"]
            )
            max_reject_per_task = (
                int(body.max_reject_per_task)
                if ("max_reject_per_task" in fields_set or not mgr_row)
                else int(mgr_row["default_max_reject_per_task"])
            )
            auto_handoff = (
                bool(body.auto_handoff)
                if ("auto_handoff" in fields_set or not mgr_row)
                else bool(mgr_row["default_auto_handoff"])
            )
            token_budget = (
                int(body.token_budget)
                if ("token_budget" in fields_set or not mgr_row)
                else int(mgr_row["default_token_budget"])
            )
            max_cycles = (
                int(body.max_cycles)
                if ("max_cycles" in fields_set or not mgr_row)
                else int(mgr_row["default_max_cycles"])
            )

            mgr_subs: list[str] = []
            if mgr_row:
                try:
                    raw_subs = json.loads(mgr_row["subordinate_agent_ids_json"] or "[]")
                    if isinstance(raw_subs, list):
                        mgr_subs = [str(x) for x in raw_subs if x]
                except Exception:
                    mgr_subs = []

            target_channel_id = (body.channel_id or "").strip()
            if (
                not target_channel_id
                and not body.create_new_channel
                and "channel_id" not in fields_set
                and mgr_row
                and (mgr_row["default_channel_id"] or "").strip()
            ):
                target_channel_id = (mgr_row["default_channel_id"] or "").strip()

            new_channel_ws_path = ""
            if body.create_new_channel or not target_channel_id:
                from ..config import DEFAULT_DRIVE_SYNC_ROOT, DEFAULT_PROJECTS_ROOT
                from ..routers.channels import _slugify

                ch_id = f"proj-{uuid.uuid4().hex[:8]}"
                ch_name = (body.new_channel_name or body.title).strip()[:80]
                slug = _slugify(ch_name)
                cand_ws = DEFAULT_PROJECTS_ROOT / slug
                in_use = conn.execute(
                    "SELECT 1 FROM channels WHERE workspace_path = ?", (str(cand_ws),)
                ).fetchone()
                if not body.workspace_path.strip() and (cand_ws.exists() or in_use):
                    slug = f"{slug}-{ch_id[-4:]}"
                ws_path = body.workspace_path.strip() or str(DEFAULT_PROJECTS_ROOT / slug)
                drive_path = str(DEFAULT_DRIVE_SYNC_ROOT / slug)
                ensure_git_repo(ws_path)
                new_channel_ws_path = ws_path

                valid_agent_ids = {r["id"] for r in conn.execute("SELECT id FROM agents").fetchall()}
                raw_mids = body.member_agent_ids if ("member_agent_ids" in fields_set and body.member_agent_ids) else mgr_subs
                mids = [m for m in dict.fromkeys(raw_mids) if m in valid_agent_ids]
                if not mids:
                    mids = list(valid_agent_ids)
                if not mgr_row and chief_agent_id in valid_agent_ids and chief_agent_id not in mids:
                    mids.insert(0, chief_agent_id)
                now_ch = utc_now()
                conn.execute(
                    """
                    INSERT INTO channels (
                        id, name, type, dm_agent_id, description, max_rounds, window_size,
                        rolling_summary, summary_msg_id, workspace_path, github_url,
                        drive_sync_path, sandbox_mode, sandbox_image, sandbox_endpoint,
                        quality_gates_json, member_agent_ids_json, created_at
                    ) VALUES (?, ?, 'group', NULL, ?, 4, 10, '', 0, ?, '', ?, 'local_worktree', 'python:3.12-slim', '', '[]', ?, ?)
                    """,
                    (
                        ch_id,
                        ch_name,
                        f"[总控托管目标] {body.goal[:180]}",
                        ws_path,
                        drive_path,
                        json.dumps(mids),
                        now_ch,
                    ),
                )
                target_channel_id = ch_id
            else:
                ch_row = conn.execute("SELECT * FROM channels WHERE id = ?", (target_channel_id,)).fetchone()
                if not ch_row:
                    raise ValueError(f"Channel `{target_channel_id}` not found")
                if ch_row["type"] != "group":
                    raise ValueError("总控托管模式仅支持在项目讨论群运行（不能在私聊频道启动）")
                if not (ch_row["workspace_path"] or "").strip():
                    raise ValueError(
                        "目标项目群尚未绑定本地项目目录 (workspace_path)，请先配置工作区或切换为「一键拉新群」"
                    )

            mission_id = f"msn-{uuid.uuid4().hex[:8]}"
            now = utc_now()
            conn.execute(
                """
                INSERT INTO missions (
                    id, channel_id, title, goal, chief_agent_id, manager_bot_id,
                    chief_model_override, chief_effort_override,
                    autonomy_level, effort_policy, effort_ceiling, manual_effort,
                    max_reject_per_task, auto_handoff, token_budget, max_cycles,
                    status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    mission_id,
                    target_channel_id,
                    body.title.strip()[:120],
                    body.goal.strip(),
                    chief_agent_id,
                    mgr_id,
                    (body.chief_model_override or "").strip(),
                    body.chief_effort_override or "",
                    autonomy_level,
                    effort_policy,
                    effort_ceiling,
                    manual_effort,
                    max_reject_per_task,
                    int(auto_handoff),
                    token_budget,
                    max_cycles,
                    "planning" if body.auto_start else "paused",
                    now,
                    now,
                ),
            )

        if new_channel_ws_path:
            skill_registry.scan(extra_workspace=new_channel_ws_path)

        self._add_event(
            mission_id=mission_id,
            channel_id=target_channel_id,
            event_type="mission_started",
            actor="boss",
            title=f"立项托管：{body.title.strip()}",
            detail=body.goal.strip(),
            meta={
                "manager_bot_id": mgr_id,
                "autonomy_level": autonomy_level,
                "effort_policy": effort_policy,
                "effort_ceiling": effort_ceiling,
                "token_budget": token_budget,
            },
        )
        await self._emit_mission(mission_id, "mission_created")

        if body.auto_start:
            if sync:
                await self._run_mission_loop(mission_id)
            else:
                self.start_mission_bg(mission_id)

        detail = self.get_mission_detail(mission_id)
        assert detail is not None
        return detail

    async def update_mission_config(self, mission_id: str, body: MissionUpdateRequest) -> dict[str, Any]:
        updates = body.model_dump(exclude_none=True)
        if "auto_handoff" in updates:
            updates["auto_handoff"] = int(bool(updates["auto_handoff"]))
        with db_session() as conn:
            row = conn.execute("SELECT * FROM missions WHERE id = ?", (mission_id,)).fetchone()
            if not row:
                raise ValueError(f"Mission `{mission_id}` not found")
            if updates:
                updates["updated_at"] = utc_now()
                set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
                conn.execute(
                    f"UPDATE missions SET {set_clause} WHERE id = ?",
                    (*updates.values(), mission_id),
                )
        self._add_event(
            mission_id=mission_id,
            channel_id=row["channel_id"],
            event_type="config_updated",
            actor="boss",
            title="更新托管策略与强度设置",
            detail=json.dumps(body.model_dump(exclude_none=True), ensure_ascii=False),
        )
        await self._emit_mission(mission_id)
        detail = self.get_mission_detail(mission_id)
        assert detail is not None
        return detail

    def start_mission_bg(self, mission_id: str) -> bool:
        if self.is_mission_running(mission_id):
            return False
        stop_ev = asyncio.Event()
        self._stop_events[mission_id] = stop_ev
        self._running_missions[mission_id] = asyncio.create_task(self._run_mission_loop(mission_id, stop_ev))
        return True

    async def pause_or_stop_mission(self, mission_id: str, *, mode: str = "paused") -> dict[str, Any]:
        with db_session() as conn:
            row = conn.execute("SELECT * FROM missions WHERE id = ?", (mission_id,)).fetchone()
            if not row:
                raise ValueError(f"Mission `{mission_id}` not found")
            channel_id = row["channel_id"]
            running_task_ids = [
                r["id"]
                for r in conn.execute(
                    "SELECT id FROM tasks WHERE mission_id = ? AND status = 'running'",
                    (mission_id,),
                ).fetchall()
            ]

        # Signal stop BEFORE cancelling so in-flight loop & workers wind down cleanly
        ev = self._stop_events.get(mission_id)
        if ev:
            ev.set()
        for tid in running_task_ids:
            orchestrator.stop_task(tid)

        task_handle = self._running_missions.get(mission_id)
        if task_handle and not task_handle.done():
            task_handle.cancel()
            try:
                await asyncio.wait_for(asyncio.shield(task_handle), timeout=1.5)
            except (asyncio.CancelledError, asyncio.TimeoutError, Exception):
                pass

        next_status = "stopped" if mode == "stopped" else "paused"
        now = utc_now()
        reset_tasks: list[dict[str, Any]] = []
        with db_session() as conn:
            conn.execute(
                "UPDATE missions SET status = ?, updated_at = ? WHERE id = ?",
                (next_status, now, mission_id),
            )
            # Re-queue tasks interrupted by pause/stop so Resume never hangs on zombie `running`
            # and never penalizes reject_count for Boss's manual pause.
            interrupted_ids = set(running_task_ids)
            for r in conn.execute(
                "SELECT id FROM tasks WHERE mission_id = ? AND status = 'running'",
                (mission_id,),
            ).fetchall():
                interrupted_ids.add(r["id"])
            for tid in interrupted_ids:
                t_row = conn.execute("SELECT status, cli_logs FROM tasks WHERE id = ?", (tid,)).fetchone()
                if not t_row:
                    continue
                if t_row["status"] == "running" or (
                    t_row["status"] == "blocked" and "[STOPPED]" in (t_row["cli_logs"] or "")
                ):
                    conn.execute(
                        "UPDATE tasks SET status = 'todo', updated_at = ? WHERE id = ?",
                        (now, tid),
                    )
                    reset_tasks.append(
                        _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone())
                    )
            if next_status == "stopped":
                conn.execute(
                    """
                    UPDATE mission_checkpoints
                    SET status = 'dismissed', resolved_at = ?
                    WHERE mission_id = ? AND status = 'pending'
                    """,
                    (now, mission_id),
                )

        for rt in reset_tasks:
            await orchestrator.emit(channel_id, "task_updated", {"task": rt})

        self._add_event(
            mission_id=mission_id,
            channel_id=channel_id,
            event_type="mission_paused" if mode != "stopped" else "mission_stopped",
            actor="boss",
            title="老板暂停托管运行" if mode != "stopped" else "老板中止托管任务",
        )
        await self._emit_mission(mission_id)
        detail = self.get_mission_detail(mission_id)
        assert detail is not None
        return detail

    def stop_missions_for_channel(self, channel_id: str) -> None:
        with db_session() as conn:
            rows = conn.execute(
                "SELECT id FROM missions WHERE channel_id = ?", (channel_id,)
            ).fetchall()
            running_tids = [
                r["id"]
                for r in conn.execute(
                    "SELECT id FROM tasks WHERE channel_id = ? AND mission_id != '' AND status = 'running'",
                    (channel_id,),
                ).fetchall()
            ]
        for tid in running_tids:
            orchestrator.stop_task(tid)
        for r in rows:
            mid = r["id"]
            ev = self._stop_events.pop(mid, None)
            if ev:
                ev.set()
            t = self._running_missions.pop(mid, None)
            if t and not t.done():
                t.cancel()

    def stop_missions_for_agent(self, agent_id: str) -> None:
        with db_session() as conn:
            rows = conn.execute(
                "SELECT id FROM missions WHERE chief_agent_id = ? AND manager_bot_id = '' AND status IN ('planning', 'running', 'waiting_boss')",
                (agent_id,),
            ).fetchall()
            mids = [r["id"] for r in rows]
            for mid in mids:
                for tr in conn.execute(
                    "SELECT id FROM tasks WHERE mission_id = ? AND status = 'running'",
                    (mid,),
                ).fetchall():
                    orchestrator.stop_task(tr["id"])
                conn.execute(
                    "UPDATE tasks SET status = 'todo', updated_at = ? WHERE mission_id = ? AND status = 'running'",
                    (utc_now(), mid),
                )
                conn.execute(
                    "UPDATE missions SET status = 'paused', last_error = ?, updated_at = ? WHERE id = ?",
                    ("原总控角色已删除，已自动暂停托管", utc_now(), mid),
                )
        for mid in mids:
            ev = self._stop_events.pop(mid, None)
            if ev:
                ev.set()
            t = self._running_missions.pop(mid, None)
            if t and not t.done():
                t.cancel()

    def stop_missions_for_manager_bot(self, manager_bot_id: str) -> None:
        with db_session() as conn:
            rows = conn.execute(
                "SELECT id FROM missions WHERE manager_bot_id = ? AND status IN ('planning', 'running', 'waiting_boss')",
                (manager_bot_id,),
            ).fetchall()
            mids = [r["id"] for r in rows]
            for mid in mids:
                for tr in conn.execute(
                    "SELECT id FROM tasks WHERE mission_id = ? AND status = 'running'",
                    (mid,),
                ).fetchall():
                    orchestrator.stop_task(tr["id"])
                conn.execute(
                    "UPDATE tasks SET status = 'todo', updated_at = ? WHERE mission_id = ? AND status = 'running'",
                    (utc_now(), mid),
                )
                conn.execute(
                    "UPDATE missions SET status = 'paused', last_error = ?, updated_at = ? WHERE id = ?",
                    ("原管理 Bot 已删除，已自动暂停托管", utc_now(), mid),
                )
        for mid in mids:
            ev = self._stop_events.pop(mid, None)
            if ev:
                ev.set()
            t = self._running_missions.pop(mid, None)
            if t and not t.done():
                t.cancel()

    async def resolve_checkpoint(self, mission_id, checkpoint_id, body, *, sync=False):
        async with self._decision_locks.setdefault(mission_id, asyncio.Lock()):
            return await self._resolve_checkpoint(mission_id, checkpoint_id, body, sync=sync)

    async def _resolve_checkpoint(
        self,
        mission_id: str,
        checkpoint_id: str,
        body: CheckpointResolveRequest,
        *,
        sync: bool = False,
    ) -> dict[str, Any]:
        with db_session() as conn:
            m_row = conn.execute("SELECT * FROM missions WHERE id = ?", (mission_id,)).fetchone()
            if not m_row:
                raise ValueError(f"Mission `{mission_id}` not found")
            if m_row["status"] == "stopped":
                raise ValueError("该托管任务已中止，无法继续拍板")
            cp_row = conn.execute(
                "SELECT * FROM mission_checkpoints WHERE id = ? AND mission_id = ?",
                (checkpoint_id, mission_id),
            ).fetchone()
            if not cp_row:
                raise ValueError(f"Checkpoint `{checkpoint_id}` not found")
            if cp_row["status"] != "pending":
                raise ValueError("该拍板节点已处理，请勿重复提交")
            ch_row = conn.execute("SELECT * FROM channels WHERE id = ?", (m_row["channel_id"],)).fetchone()
            options = json.loads(cp_row["options_json"] or "[]")
            opt_map = {o.get("id"): o for o in options if isinstance(o, dict) and o.get("id")}
            chosen = opt_map.get(body.selected_option_id)
            if opt_map and chosen is None:
                raise ValueError(
                    f"无效的拍板选项 `{body.selected_option_id}`，可选值: {', '.join(opt_map.keys())}"
                )
            chosen_label = (chosen.get("label") if chosen else body.selected_option_id) or body.selected_option_id

        opt_id = body.selected_option_id
        cp_kind = cp_row["kind"]
        cp_task_id = cp_row["task_id"] or ""
        ws_path = (ch_row["workspace_path"] if ch_row else "") or ""

        if cp_kind == "decision" and cp_task_id and opt_id in ("approve", "proceed") and not body.boss_note.strip():
            with db_session() as conn:
                decision_task = conn.execute("SELECT * FROM tasks WHERE id=? AND mission_id=?", (cp_task_id,mission_id)).fetchone()
            if not decision_task:
                raise ValueError("验收冲突，找不到任务")
            try:
                delivery.validate(decision_task, ch_row)
            except ValueError as exc:
                raise ValueError(f"验收冲突：{exc}") from exc
        # Execute risky git merge operations BEFORE marking checkpoint resolved so conflicts never silently pass!
        pre_merge_lines: list[str] = []
        if cp_kind == "task_checkpoint" and opt_id in ("approve", "approve_merge"):
            with db_session() as conn:
                t_row = conn.execute("SELECT * FROM tasks WHERE id=? AND mission_id=?", (cp_task_id,mission_id)).fetchone()
            if not t_row or not ws_path:
                raise ValueError("合并对象不存在")
            if opt_id == "approve":
                try:
                    delivery.validate(t_row, ch_row)
                except ValueError as exc:
                    raise ValueError(f"验收冲突：{exc}") from exc
            else:
                async with orchestrator._get_git_lock(ws_path):
                    try:
                        m_msg = await delivery.integrate(ch_row, [t_row])
                        ok_m = True
                    except ValueError as exc:
                        ok_m, m_msg = False, str(exc)
                self._add_event(
                    mission_id=mission_id,
                    channel_id=m_row["channel_id"],
                    task_id=cp_task_id,
                    event_type="branch_merged" if ok_m else "merge_failed",
                    actor="chief",
                    title="分支已合并主干" if ok_m else "分支合并遇到冲突",
                    detail=m_msg,
                )
                if not ok_m:
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET last_error = ?, updated_at = ? WHERE id = ?",
                            (f"任务分支合并冲突：{m_msg}"[:1000], utc_now(), mission_id),
                        )
                    await self._emit_mission(mission_id)
                    raise ValueError(f"分支合并冲突（已保持待拍板状态，未标完成）：{m_msg}")

        elif cp_kind == "final_delivery" and opt_id == "approve_merge_all":
            if not ws_path:
                raise ValueError("合并目标不存在")
            with db_session() as conn:
                done_tasks = conn.execute("SELECT * FROM tasks WHERE mission_id=? ORDER BY created_at", (mission_id,)).fetchall()
            failed_branches = []
            async with orchestrator._get_git_lock(ws_path):
                try:
                    pre_merge_lines.append(await delivery.integrate(ch_row, done_tasks, "done"))
                except ValueError as exc:
                    failed_branches.append(str(exc))
                    pre_merge_lines.append(str(exc))
            if failed_branches:
                fail_summary = "; ".join(failed_branches)[:900]
                self.generate_digest(mission_id, extra_footer="\n".join(pre_merge_lines))
                self._add_event(
                    mission_id=mission_id,
                    channel_id=m_row["channel_id"],
                    event_type="merge_failed",
                    actor="chief",
                    title=f"终审合入遇到冲突（{len(failed_branches)} 个分支失败）",
                    detail="\n".join(pre_merge_lines),
                )
                with db_session() as conn:
                    conn.execute(
                        "UPDATE missions SET status = 'waiting_boss', last_error = ?, updated_at = ? WHERE id = ?",
                        (f"终审合入冲突，请处理后重试或选择仅标记完成：{fail_summary}", utc_now(), mission_id),
                    )
                await self._emit_mission(mission_id)
                raise ValueError(f"部分分支合并冲突（未标记托管完成）：{fail_summary}")

        now = utc_now()
        with db_session() as conn:
            conn.execute(
                """
                UPDATE mission_checkpoints
                SET status = 'resolved', selected_option_id = ?, boss_note = ?,
                    remember_preference = ?, resolved_at = ?
                WHERE id = ?
                """,
                (
                    body.selected_option_id,
                    body.boss_note.strip(),
                    int(bool(body.remember_preference)),
                    now,
                    checkpoint_id,
                ),
            )
            conn.execute(
                "UPDATE missions SET last_error = '', updated_at = ? WHERE id = ?",
                (now, mission_id),
            )

        # Capture Boss preference into long-term memory when requested
        if body.remember_preference:
            pref_text = (body.preference_text or "").strip() or (
                f"决策偏好（{cp_row['title']}）：优先选择「{chosen_label}」"
                + (f"；补充要求：{body.boss_note.strip()}" if body.boss_note.strip() else "")
            )
            mem = upsert_memory(
                content=pref_text[:480],
                category="workflow",
                source_channel_id=m_row["channel_id"],
                agent_id="",
                confidence=0.95,
                pinned=True,
            )
            await orchestrator.emit(m_row["channel_id"], "memory_updated", {"memory": mem.model_dump()})

        self._add_event(
            mission_id=mission_id,
            channel_id=m_row["channel_id"],
            task_id=cp_task_id,
            event_type="checkpoint_resolved",
            actor="boss",
            title=f"老板拍板：{cp_row['title']} → {chosen_label}",
            detail=body.boss_note.strip(),
            meta={
                "checkpoint_id": checkpoint_id,
                "option_id": body.selected_option_id,
                "remember_preference": body.remember_preference,
            },
        )

        should_resume = True

        if cp_kind == "plan_approval":
            if opt_id == "reject_plan":
                deleted_task_ids: list[str] = []
                with db_session() as conn:
                    deleted_task_ids = [
                        r["id"]
                        for r in conn.execute(
                            "SELECT id FROM tasks WHERE mission_id = ? AND status = 'todo'",
                            (mission_id,),
                        ).fetchall()
                    ]
                    conn.execute("DELETE FROM tasks WHERE mission_id = ? AND status = 'todo'", (mission_id,))
                    cur_goal = conn.execute("SELECT goal FROM missions WHERE id = ?", (mission_id,)).fetchone()["goal"]
                    next_goal = (
                        f"{cur_goal}\n\n[老板修订规划要求]\n{body.boss_note.strip()}"
                        if body.boss_note.strip()
                        else cur_goal
                    )
                    conn.execute(
                        "UPDATE missions SET goal = ?, status = 'planning', updated_at = ? WHERE id = ?",
                        (next_goal, utc_now(), mission_id),
                    )
                for del_tid in deleted_task_ids:
                    await orchestrator.emit(m_row["channel_id"], "task_deleted", {"task_id": del_tid})
            elif opt_id == "abort":
                should_resume = False
                await self.pause_or_stop_mission(mission_id, mode="stopped")

        elif cp_kind == "task_checkpoint" and cp_task_id:
            if opt_id in ("approve", "approve_merge"):
                with db_session() as conn:
                    _mark_task_review_comments_resolved(conn, cp_task_id)
                    conn.execute(
                        "UPDATE tasks SET status = 'done', requires_boss_review = 0, updated_at = ? WHERE id = ?",
                        (utc_now(), cp_task_id),
                    )
                    t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (cp_task_id,)).fetchone())
                await orchestrator.emit(m_row["channel_id"], "task_updated", {"task": t_upd})
            elif opt_id == "reject":
                note = body.boss_note.strip() or "老板要求根据评审反馈重新修改"
                self._append_task_review_comments(
                    cp_task_id,
                    [{"file": "(summary)", "line": 0, "side": "file", "comment": f"[老板批示] {note}"}],
                )
                with db_session() as conn:
                    conn.execute(
                        "UPDATE tasks SET status = 'todo', updated_at = ? WHERE id = ?",
                        (utc_now(), cp_task_id),
                    )
                    t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (cp_task_id,)).fetchone())
                await orchestrator.emit(m_row["channel_id"], "task_updated", {"task": t_upd})

        elif cp_kind == "circuit_breaker":
            if opt_id == "increase_budget":
                with db_session() as conn:
                    conn.execute(
                        "UPDATE missions SET token_budget = MAX(token_budget, tokens_used) + 100000, updated_at = ? WHERE id = ?",
                        (utc_now(), mission_id),
                    )
            elif opt_id == "add_cycles":
                with db_session() as conn:
                    conn.execute(
                        "UPDATE missions SET max_cycles = MAX(max_cycles, cycles_done) + 10, updated_at = ? WHERE id = ?",
                        (utc_now(), mission_id),
                    )
            elif opt_id == "retry_task" and cp_task_id:
                note = body.boss_note.strip()
                if note:
                    self._append_task_review_comments(
                        cp_task_id,
                        [{"file": "(summary)", "line": 0, "side": "file", "comment": f"[老板补充指导] {note}"}],
                    )
                with db_session() as conn:
                    conn.execute(
                        "UPDATE tasks SET status = 'todo', reject_count = 0, updated_at = ? WHERE id = ?",
                        (utc_now(), cp_task_id),
                    )
                    t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (cp_task_id,)).fetchone())
                await orchestrator.emit(m_row["channel_id"], "task_updated", {"task": t_upd})
            elif opt_id == "skip_task" and cp_task_id:
                with db_session() as conn:
                    _mark_task_review_comments_resolved(conn, cp_task_id)
                    conn.execute(
                        "UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?",
                        (utc_now(), cp_task_id),
                    )
                    t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (cp_task_id,)).fetchone())
                await orchestrator.emit(m_row["channel_id"], "task_updated", {"task": t_upd})
            elif opt_id in ("pause", "abort"):
                should_resume = False
                await self.pause_or_stop_mission(mission_id, mode="stopped" if opt_id == "abort" else "paused")
                if opt_id == "abort":
                    self.generate_digest(mission_id)
                    await self._emit_mission(mission_id)

        elif cp_kind == "decision":
            boss_note = body.boss_note.strip()
            decision_text = f"老板针对「{cp_row['title']}」拍板采用：{chosen_label}" + (
                f"（补充：{boss_note}）" if boss_note else ""
            )
            if cp_task_id:
                if opt_id == "retry_review":
                    # Keep task in `in_review` so Step B immediately re-runs Chief review without burning worker tokens
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE tasks SET status = 'in_review', updated_at = ? WHERE id = ?",
                            (utc_now(), cp_task_id),
                        )
                        t_upd = _enrich_task_row(
                            conn.execute("SELECT * FROM tasks WHERE id = ?", (cp_task_id,)).fetchone()
                        )
                    await orchestrator.emit(m_row["channel_id"], "task_updated", {"task": t_upd})
                elif opt_id in ("proceed", "approve") and not boss_note:
                    with db_session() as conn:
                        _mark_task_review_comments_resolved(conn, cp_task_id)
                        conn.execute(
                            "UPDATE tasks SET status = 'done', requires_boss_review = 0, updated_at = ? WHERE id = ?",
                            (utc_now(), cp_task_id),
                        )
                        t_upd = _enrich_task_row(
                            conn.execute("SELECT * FROM tasks WHERE id = ?", (cp_task_id,)).fetchone()
                        )
                    await orchestrator.emit(m_row["channel_id"], "task_updated", {"task": t_upd})
                else:
                    self._append_task_review_comments(
                        cp_task_id,
                        [{"file": "(summary)", "line": 0, "side": "file", "comment": decision_text}],
                    )
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE tasks SET status = 'todo', updated_at = ? WHERE id = ?",
                            (utc_now(), cp_task_id),
                        )
                        t_upd = _enrich_task_row(
                            conn.execute("SELECT * FROM tasks WHERE id = ?", (cp_task_id,)).fetchone()
                        )
                    await orchestrator.emit(m_row["channel_id"], "task_updated", {"task": t_upd})

        elif cp_kind == "final_delivery":
            should_resume = False
            digest = self.generate_digest(mission_id, extra_footer="\n".join(pre_merge_lines))
            with db_session() as conn:
                conn.execute(
                    "UPDATE missions SET status = 'completed', digest_md = ?, last_error = '', updated_at = ? WHERE id = ?",
                    (digest, utc_now(), mission_id),
                )
            self._add_event(
                mission_id=mission_id,
                channel_id=m_row["channel_id"],
                event_type="mission_completed",
                actor="chief",
                title="托管目标验收交付完成",
                detail="\n".join(pre_merge_lines) if pre_merge_lines else "所有任务已验收收口（保留独立分支）",
            )

        await self._emit_mission(mission_id)
        if should_resume:
            with db_session() as conn:
                has_other_blocking = conn.execute(
                    """
                    SELECT 1 FROM mission_checkpoints
                    WHERE mission_id = ? AND status = 'pending' AND blocking = 1 AND task_id = ''
                    LIMIT 1
                    """,
                    (mission_id,),
                ).fetchone()
            if not has_other_blocking:
                with db_session() as conn:
                    conn.execute(
                        "UPDATE missions SET status = 'running', updated_at = ? WHERE id = ?",
                        (utc_now(), mission_id),
                    )
                if sync:
                    await self._run_mission_loop(mission_id)
                else:
                    self.start_mission_bg(mission_id)

        detail = self.get_mission_detail(mission_id)
        assert detail is not None
        return detail

    async def apply_pivot(
        self,
        mission_id: str,
        body: MissionPivotRequest,
        *,
        sync: bool = False,
    ) -> dict[str, Any]:
        """Mid-flight change / pivot triage: Chief assesses impact and appends/revises tasks cleanly."""
        with db_session() as conn:
            m_row = conn.execute("SELECT * FROM missions WHERE id = ?", (mission_id,)).fetchone()
            if not m_row:
                raise ValueError(f"Mission `{mission_id}` not found")
            ch = conn.execute("SELECT * FROM channels WHERE id = ?", (m_row["channel_id"],)).fetchone()
            chief = self._resolve_mission_chief(conn, m_row)
            existing_tasks = conn.execute(
                "SELECT id, title, status, assigned_to_agent_id FROM tasks WHERE mission_id = ? ORDER BY created_at ASC",
                (mission_id,),
            ).fetchall()
            roster = self._resolve_mission_roster(conn, ch, chief) if (ch and chief) else []

        if not ch or not chief:
            raise ValueError("Mission channel or chief manager missing")
        mission_dict = dict(m_row)
        roster_text = "\n".join(
            f"- {a['id']} ({a['name']} / {a['role_title']}, can_code={bool(a['can_execute_code'])})"
            for a in roster
        )
        tasks_text = "\n".join(
            f"- {t['id']} [{t['status']}] {t['title']} (owner={t['assigned_to_agent_id']})"
            for t in existing_tasks
        ) or "(暂无任务)"

        pivot_policy = (chief.get("pivot_prompt_override") or "").strip() or DEFAULT_CHIEF_PIVOT_PROMPT
        pivot_prompt = (
            f"【总目标】{mission_dict['title']}\n{mission_dict['goal']}\n\n"
            f"【当前任务清单】\n{tasks_text}\n\n"
            f"【团队成员】\n{roster_text}\n\n"
            f"【老板中途补充/变更指令】\n{body.instruction.strip()}\n\n"
            f"【变更评估准则】\n{pivot_policy}\n\n"
            "请评估该变更影响，只输出一个 JSON 对象：\n"
            '{\n'
            '  "action": "append_task" | "revise_pending" | "note_only",\n'
            '  "rationale": "一句中文说明变更影响评估",\n'
            '  "new_tasks": [{"title": "...", "description": "...", "assigned_to": "<agent_id>", "effort": "low|medium|high", "requires_boss_review": false, "deliverable_type": "code|doc|both"}],\n'
            '  "revise_task_id": "",\n'
            '  "revise_note": ""\n'
            '}'
        )
        ok, raw_out, _ = await self._run_chief_llm(
            mission_dict,
            chief,
            ch,
            pivot_prompt,
            "严格遵循【变更评估准则】并仅输出合法 JSON，绝不附带多余废话。",
        )
        parsed = extract_json_object(raw_out) if ok else None

        action = str((parsed or {}).get("action") or "append_task").strip()
        rationale = str((parsed or {}).get("rationale") or "已接收老板中途补充要求并调整执行清单。").strip()
        new_tasks_spec = (parsed or {}).get("new_tasks")
        if not isinstance(new_tasks_spec, list) or (action == "append_task" and not new_tasks_spec):
            # Deterministic fallback: always convert boss pivot into a concrete follow-up task
            default_coder = next((a["id"] for a in roster if a["can_execute_code"] and a["id"] != chief["id"]), None) or (
                roster[0]["id"] if roster else chief["id"]
            )
            new_tasks_spec = [
                {
                    "title": f"变更需求：{body.instruction.strip()[:48]}",
                    "description": body.instruction.strip(),
                    "assigned_to": default_coder,
                    "effort": "medium",
                    "requires_boss_review": False,
                    "deliverable_type": "code",
                }
            ]

        valid_agent_ids = {a["id"] for a in roster} or {chief["id"]}
        default_owner = next((a["id"] for a in roster if a["can_execute_code"]), chief["id"])
        created_ids: list[str] = []

        if action == "revise_pending":
            target_tid = str((parsed or {}).get("revise_task_id") or "").strip()
            note = str((parsed or {}).get("revise_note") or body.instruction.strip()).strip()
            if target_tid and any(t["id"] == target_tid and t["status"] in ("todo", "blocked") for t in existing_tasks):
                now_rev = utc_now()
                with db_session() as conn:
                    old_row = conn.execute("SELECT description FROM tasks WHERE id = ?", (target_tid,)).fetchone()
                    new_desc = f"{(old_row['description'] if old_row else '')}\n\n[中途需求变更]\n{note}".strip()
                    conn.execute(
                        "UPDATE tasks SET description = ?, status = 'todo', reject_count = 0, updated_at = ? WHERE id = ?",
                        (new_desc, now_rev, target_tid),
                    )
                    # Clear stale pending checkpoints on the revised task so Step C actually re-dispatches it
                    conn.execute(
                        """
                        UPDATE mission_checkpoints
                        SET status = 'dismissed', resolved_at = ?
                        WHERE mission_id = ? AND task_id = ? AND status = 'pending'
                        """,
                        (now_rev, mission_id, target_tid),
                    )
                    t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (target_tid,)).fetchone())
                await orchestrator.emit(mission_dict["channel_id"], "task_updated", {"task": t_upd})
            else:
                action = "append_task"

        if action == "append_task":
            for spec in new_tasks_spec[:4]:
                if not isinstance(spec, dict):
                    continue
                to_id = str(spec.get("assigned_to") or "").strip()
                if to_id not in valid_agent_ids:
                    to_id = default_owner
                eff = clamp_effort(
                    str(spec.get("effort") or "medium"),
                    mission_dict["effort_policy"],
                    mission_dict["effort_ceiling"],
                    mission_dict["manual_effort"],
                )
                rec = orchestrator.create_task_record(
                    channel_id=mission_dict["channel_id"],
                    title=str(spec.get("title") or "中途变更任务").strip(),
                    description=str(spec.get("description") or body.instruction.strip()).strip(),
                    assigned_by_agent_id=chief["id"],
                    assigned_to_agent_id=to_id,
                    mission_id=mission_id,
                    requires_boss_review=bool(spec.get("requires_boss_review", False)),
                    planned_effort=eff,
                    deliverable_type=str(spec.get("deliverable_type") or "code"),
                )
                created_ids.append(rec["id"])
                await orchestrator.emit(mission_dict["channel_id"], "task_created", {"task": rec})

        now_piv = utc_now()
        with db_session() as conn:
            latest_goal_row = conn.execute("SELECT goal FROM missions WHERE id = ?", (mission_id,)).fetchone()
            base_goal = latest_goal_row["goal"] if latest_goal_row else mission_dict["goal"]
            conn.execute(
                "UPDATE missions SET goal = ?, updated_at = ? WHERE id = ?",
                (f"{base_goal}\n\n[中途变更] {body.instruction.strip()}", now_piv, mission_id),
            )
            if action in ("append_task", "revise_pending"):
                # Dismiss any stale final_delivery checkpoint since new/revised work now exists
                conn.execute(
                    """
                    UPDATE mission_checkpoints
                    SET status = 'dismissed', resolved_at = ?
                    WHERE mission_id = ? AND kind = 'final_delivery' AND status = 'pending'
                    """,
                    (now_piv, mission_id),
                )

        self._add_event(
            mission_id=mission_id,
            channel_id=mission_dict["channel_id"],
            event_type="pivot_applied",
            actor="chief",
            title=f"中途需求变更分诊（{action}）",
            detail=f"老板指令：{body.instruction.strip()}\n评估：{rationale}"
            + (f"\n新增任务：{', '.join(created_ids)}" if created_ids else ""),
            meta={"action": action, "created_task_ids": created_ids},
        )
        await self._post_chief_message(
            mission_dict["channel_id"],
            chief,
            f"📌 **中途需求变更已处理（{mission_dict['title']}）**\n- 评估：{rationale}"
            + (f"\n- 新增子任务：{len(created_ids)} 项（不影响已完成任务）" if created_ids else ""),
        )

        if body.auto_resume and not self.is_mission_running(mission_id):
            with db_session() as conn:
                has_blocking = conn.execute(
                    """
                    SELECT 1 FROM mission_checkpoints
                    WHERE mission_id = ? AND status = 'pending' AND blocking = 1 AND task_id = ''
                    LIMIT 1
                    """,
                    (mission_id,),
                ).fetchone()
                if not has_blocking:
                    conn.execute(
                        """
                        UPDATE missions
                        SET status = 'running',
                            last_error = '',
                            max_cycles = CASE WHEN cycles_done >= max_cycles THEN cycles_done + 6 ELSE max_cycles END,
                            updated_at = ?
                        WHERE id = ?
                        """,
                        (utc_now(), mission_id),
                    )
            await self._emit_mission(mission_id)
            if not has_blocking:
                if sync:
                    await self._run_mission_loop(mission_id)
                else:
                    self.start_mission_bg(mission_id)
        else:
            await self._emit_mission(mission_id)

        detail = self.get_mission_detail(mission_id)
        assert detail is not None
        return detail

    def _append_task_review_comments(self, task_id: str, new_items: list[dict[str, Any]]) -> None:
        now = utc_now()
        with db_session() as conn:
            row = conn.execute("SELECT review_comments_json FROM tasks WHERE id = ?", (task_id,)).fetchone()
            try:
                arr = json.loads((row["review_comments_json"] if row else "[]") or "[]")
                if not isinstance(arr, list):
                    arr = []
            except Exception:
                arr = []
            for item in new_items:
                if not isinstance(item, dict) or not str(item.get("comment") or "").strip():
                    continue
                arr.append(
                    {
                        "id": uuid.uuid4().hex[:10],
                        "file": str(item.get("file") or "(summary)").strip() or "(summary)",
                        "line": int(item.get("line") or 0),
                        "side": str(item.get("side") or "new")
                        if str(item.get("side") or "new") in ("new", "old", "file")
                        else "new",
                        "code_snippet": str(item.get("code_snippet") or "")[:300],
                        "comment": str(item.get("comment") or "").strip()[:2000],
                        "resolved": False,
                        "created_at": now,
                    }
                )
            conn.execute(
                "UPDATE tasks SET review_comments_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(arr[-80:], ensure_ascii=False), now, task_id),
            )

    def generate_digest(self, mission_id: str, extra_footer: str = "") -> str:
        """Builds a crisp 1-Minute Executive Digest from real DB facts and saves it to `.hub/`."""
        detail = self.get_mission_detail(mission_id)
        if not detail:
            return ""
        with db_session() as conn:
            ch = conn.execute("SELECT * FROM channels WHERE id = ?", (detail["channel_id"],)).fetchone()
            ag_rows = conn.execute("SELECT id, name FROM agents").fetchall()
        ag_map = {r["id"]: r["name"] for r in ag_rows}

        tasks = detail["tasks"]
        done_cnt = sum(1 for t in tasks if t["status"] == "done")
        review_cnt = sum(1 for t in tasks if t["status"] == "in_review")
        blocked_cnt = sum(1 for t in tasks if t["status"] == "blocked")
        all_changed: list[str] = []
        for t in tasks:
            for f in (t.get("handoff") or {}).get("changed_files") or []:
                if f not in all_changed:
                    all_changed.append(f)

        lines: list[str] = [
            f"# 1 分钟高管简报 · {detail['title']}",
            "",
            f"- **托管目标**：{detail['goal'].splitlines()[0][:180]}",
            f"- **整体进度**：`{done_cnt}/{len(tasks)}` 已完成"
            + (f" · `{review_cnt}` 待验收" if review_cnt else "")
            + (f" · `{blocked_cnt}` 受阻" if blocked_cnt else ""),
            f"- **治理策略**：自主度 `{detail['autonomy_level']}` · 强度 `{detail['effort_policy']}`（上限 `{detail['effort_ceiling']}`）",
            f"- **净 Token 消耗**：`{detail['tokens_used']:,} / {detail['token_budget']:,}`（已调度 {detail['cycles_done']} 轮）",
            "",
            "## 交付清单（代码 + 文档）",
        ]
        if tasks:
            for idx, t in enumerate(tasks, 1):
                owner = ag_map.get(t["assigned_to_agent_id"], t["assigned_to_agent_id"])
                verif = (t.get("handoff") or {}).get("verification") or "-"
                branch = f" · `{t['branch_name']}`" if t.get("branch_name") else ""
                rej = f" · 打回 {t.get('reject_count', 0)} 次" if t.get("reject_count") else ""
                lines.append(
                    f"{idx}. **[{t['status']}] {t['title']}** — {owner} (`{t.get('planned_effort') or t.get('effort_used') or 'auto'}`{branch}{rej}) | 验证：{verif}"
                )
        else:
            lines.append("- （尚无拆分任务）")

        if all_changed:
            lines.extend(["", "## 变更文件汇总", ", ".join(f"`{f}`" for f in all_changed[:24])])

        resolved_cps = [c for c in detail["checkpoints"] if c["status"] == "resolved"]
        if resolved_cps:
            lines.extend(["", "## 老板拍板与关键决策"])
            for c in resolved_cps[:10]:
                pref_tag = "（已记入长期偏好）" if c["remember_preference"] else ""
                note_part = f" — {c['boss_note']}" if c["boss_note"] else ""
                lines.append(f"- **{c['title']}**：选定 `{c['selected_option_id']}`{note_part}{pref_tag}")

        pending_cps = [c for c in detail["checkpoints"] if c["status"] == "pending"]
        if pending_cps:
            lines.extend(["", "## 待老板处理事项"])
            for c in pending_cps:
                lines.append(f"- ⏳ **{c['title']}**：{c['summary'][:160]}")

        if extra_footer.strip():
            lines.extend(["", "## 分支合并结果", extra_footer.strip()])

        digest_md = "\n".join(lines).strip()
        with db_session() as conn:
            conn.execute(
                "UPDATE missions SET digest_md = ?, updated_at = ? WHERE id = ?",
                (digest_md, utc_now(), mission_id),
            )
        if ch and ch["workspace_path"]:
            try:
                hub_dir = Path(ch["workspace_path"]) / ".hub"
                hub_dir.mkdir(parents=True, exist_ok=True)
                (hub_dir / f"MISSION-{mission_id}-DIGEST.md").write_text(digest_md, encoding="utf-8")
            except OSError:
                pass
        return digest_md

    async def _plan_mission_tasks(
        self,
        mission: dict[str, Any],
        chief: Any,
        ch: Any,
        stop_ev: Optional[asyncio.Event] = None,
    ) -> bool:
        """Decomposes the Boss's goal into a real executable DAG of tasks (code + doc deliverables)."""
        with db_session() as conn:
            roster = self._resolve_mission_roster(conn, ch, chief)
        if not roster:
            raise ValueError("当前没有可用的执行员工（请先在团队或管理 Bot 下属中绑定至少一位 AI 员工）")

        roster_lines = "\n".join(
            f"- id=`{a['id']}` | 名称={a['name']} | 职责={a['role_title']} | 可写代码={bool(a['can_execute_code'])} | 引擎={a['engine']}"
            for a in roster
        )
        spec_ctx = get_spec_context_for_work(ch["workspace_path"] or "")
        mem_block = build_compact_memory_block(agent_id="")

        plan_policy = (chief.get("plan_prompt_override") or "").strip() or DEFAULT_CHIEF_PLAN_PROMPT
        plan_prompt = (
            "你是本项目的总经理助理（总控 Bot），需要将老板目标拆解为清晰、可并行执行的工程/文档任务 DAG。\n\n"
            f"【项目目标】\n标题：{mission['title']}\n详细要求：\n{mission['goal']}\n\n"
            f"【可用团队成员】\n{roster_lines}\n\n"
            + (f"{spec_ctx}\n\n" if spec_ctx else "")
            + (f"{mem_block}\n\n" if mem_block else "")
            + f"【拆解规则与策略（系统自动将 effort 限制在上限 `{mission['effort_ceiling']}` 内）】\n{plan_policy}\n\n"
            "【输出格式契约（系统自动校验，请严格只输出一个 JSON 对象，不要多余废话）】\n"
            '{\n'
            '  "summary": "2~3 句话概括整体拆解思路与里程碑",\n'
            '  "tasks": [\n'
            '    {\n'
            '      "key": "t1",\n'
            '      "title": "简短标题",\n'
            '      "description": "明确目标、文件路径与验收标准",\n'
            '      "assigned_to": "<成员id>",\n'
            '      "depends_on_keys": [],\n'
            '      "effort": "low|medium|high",\n'
            '      "requires_boss_review": false,\n'
            '      "deliverable_type": "code|doc|both"\n'
            '    }\n'
            '  ]\n'
            '}'
        )
        ok, raw_out, _ = await self._run_chief_llm(
            mission,
            chief,
            ch,
            plan_prompt,
            "严格遵循【拆解规则与策略】并只输出合法 JSON 任务规划，不客套不注水。",
        )
        parsed = extract_json_object(raw_out) if ok else None
        raw_tasks = parsed.get("tasks") if isinstance(parsed, dict) else None
        plan_summary = str((parsed or {}).get("summary") or "").strip()

        valid_ids = {a["id"] for a in roster}
        default_coder = (
            next((a["id"] for a in roster if a["can_execute_code"] and a["id"] != chief["id"]), None)
            or next((a["id"] for a in roster if a["can_execute_code"]), None)
            or roster[0]["id"]
        )

        if not isinstance(raw_tasks, list) or not raw_tasks:
            plan_summary = plan_summary or f"由 {default_coder} 执行目标落地并输出验证交付物。"
            raw_tasks = [
                {
                    "key": "t1",
                    "title": mission["title"],
                    "description": mission["goal"],
                    "assigned_to": default_coder,
                    "depends_on_keys": [],
                    "effort": "medium",
                    "requires_boss_review": False,
                    "deliverable_type": "both",
                }
            ]

        if stop_ev and stop_ev.is_set():
            return False

        # Two-pass creation so out-of-order `depends_on_keys` references still wire up accurately
        key_to_task_id: dict[str, str] = {}
        pending_dep_specs: list[tuple[str, list[str]]] = []
        created_tasks: list[dict[str, Any]] = []
        for idx, item in enumerate(raw_tasks[:8], 1):
            if not isinstance(item, dict):
                continue
            tkey = str(item.get("key") or f"t{idx}").strip()
            to_id = str(item.get("assigned_to") or "").strip()
            if to_id not in valid_ids:
                to_id = default_coder
            dep_keys = [
                str(k).strip()
                for k in (item.get("depends_on_keys") if isinstance(item.get("depends_on_keys"), list) else [])
                if str(k).strip()
            ]
            eff = clamp_effort(
                str(item.get("effort") or "medium"),
                mission["effort_policy"],
                mission["effort_ceiling"],
                mission["manual_effort"],
            )
            rec = orchestrator.create_task_record(
                channel_id=mission["channel_id"],
                title=str(item.get("title") or f"子任务 {idx}").strip(),
                description=str(item.get("description") or mission["goal"]).strip(),
                assigned_by_agent_id=chief["id"],
                assigned_to_agent_id=to_id,
                depends_on=[],
                mission_id=mission["id"],
                requires_boss_review=bool(item.get("requires_boss_review", False)),
                planned_effort=eff,
                deliverable_type=str(item.get("deliverable_type") or "code"),
            )
            key_to_task_id[tkey] = rec["id"]
            pending_dep_specs.append((rec["id"], dep_keys))
            created_tasks.append(rec)

        # Second pass: wire resolved dependencies (validating acyclic DAG per edge)
        wired_tasks: list[dict[str, Any]] = []
        for rec, (tid, dep_keys) in zip(created_tasks, pending_dep_specs):
            mapped_ids = [
                key_to_task_id[k]
                for k in dep_keys
                if k in key_to_task_id and key_to_task_id[k] != tid
            ]
            valid_deps: list[str] = []
            for cand_id in dict.fromkeys(mapped_ids):
                try:
                    valid_deps = orchestrator.validate_task_dependencies(
                        mission["channel_id"], tid, [*valid_deps, cand_id]
                    )
                except ValueError:
                    continue
            if valid_deps:
                with db_session() as conn:
                    conn.execute(
                        "UPDATE tasks SET depends_on_json = ?, updated_at = ? WHERE id = ?",
                        (json.dumps(valid_deps, ensure_ascii=False), utc_now(), tid),
                    )
                    rec = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone())
            wired_tasks.append(rec)
            await orchestrator.emit(mission["channel_id"], "task_created", {"task": rec})
        created_tasks = wired_tasks

        if stop_ev and stop_ev.is_set():
            return False

        with db_session() as conn:
            conn.execute(
                "UPDATE missions SET plan_summary = ?, status = 'running', updated_at = ? WHERE id = ?",
                (plan_summary, utc_now(), mission["id"]),
            )

        plan_bullets = "\n".join(
            f"- **{t['title']}** → `{t['assigned_to_agent_id']}`（强度 `{t['planned_effort']}`"
            + (" · 需老板拍板" if t["requires_boss_review"] else "")
            + "）"
            for t in created_tasks
        )
        self._add_event(
            mission_id=mission["id"],
            channel_id=mission["channel_id"],
            event_type="plan_created",
            actor="chief",
            title=f"已拆解 {len(created_tasks)} 项 DAG 子任务",
            detail=f"{plan_summary}\n{plan_bullets}".strip(),
            meta={"task_ids": [t["id"] for t in created_tasks]},
        )
        await self._post_chief_message(
            mission["channel_id"],
            chief,
            f"🧭 **总控立项拆解完成 · {mission['title']}**\n{plan_summary}\n\n{plan_bullets}",
        )

        # In `strict` mode, request Boss plan sign-off before executing code tasks
        if mission["autonomy_level"] == "strict":
            self._raise_checkpoint(
                mission_id=mission["id"],
                channel_id=mission["channel_id"],
                kind="plan_approval",
                title=f"审批执行规划（共 {len(created_tasks)} 项子任务）",
                summary=f"{plan_summary}\n{plan_bullets}",
                options=[
                    {
                        "id": "approve_plan",
                        "label": "批准规划并立即开跑",
                        "description": "按上述 DAG 依赖与模型强度开始并行执行",
                        "recommended": True,
                    },
                    {
                        "id": "reject_plan",
                        "label": "打回重拆规划",
                        "description": "清空当前待办并结合下方老板批注重新拆解",
                        "recommended": False,
                    },
                    {
                        "id": "abort",
                        "label": "中止本次托管",
                        "description": "取消执行并停止托管任务",
                        "recommended": False,
                    },
                ],
                blocking=True,
            )
            return False
        return True

    async def _review_completed_task(
        self,
        mission: dict[str, Any],
        chief: Any,
        ch: Any,
        task: dict[str, Any],
    ) -> None:
        """Chief reviews an `in_review` or `blocked` task: approves, rejects with line comments, hands off, or escalates."""
        tid = task["id"]
        # 1. Tasks explicitly flagged for Boss review (or strict autonomy) raise a Human Checkpoint
        if task["status"] == "in_review" and (
            task.get("requires_boss_review") or mission["autonomy_level"] == "strict"
        ):
            handoff = task.get("handoff") or {}
            files_str = ", ".join((handoff.get("changed_files") or [])[:10]) or "无代码文件改动"
            verif_str = handoff.get("verification") or "无自动门禁"
            self._raise_checkpoint(
                mission_id=mission["id"],
                channel_id=mission["channel_id"],
                task_id=tid,
                kind="task_checkpoint",
                title=f"里程碑验收：{task['title']}",
                summary=f"改动文件：{files_str}\n门禁结果：{verif_str}\n摘要：{str(handoff.get('risks') or '')[:360]}",
                options=[
                    {
                        "id": "approve",
                        "label": "验收通过并推进下游",
                        "description": "标记本任务完成（保留分支待终审合并）",
                        "recommended": True,
                    },
                    {
                        "id": "approve_merge",
                        "label": "验收通过并立即合并主干",
                        "description": "执行零冲突预检后直接合并当前分支",
                        "recommended": False,
                    },
                    {
                        "id": "reject",
                        "label": "打回修改",
                        "description": "附带下方意见回喂 Agent 原工作区续修",
                        "recommended": False,
                    },
                ],
                blocking=False,  # Non-blocking: independent tasks keep running!
            )
            return

        # 2. Zero-token fast path for blocked tasks (gate/CLI failure): reject or handoff immediately
        if task["status"] == "blocked":
            fail_reason = str((task.get("handoff") or {}).get("risks") or "执行受阻或质量门禁未通过")[:500]
            await self._handle_task_reject_or_handoff(
                mission,
                chief,
                ch,
                task,
                summary=f"质量门禁或执行失败：{fail_reason}",
                comments=[],
                next_effort=step_up_effort(
                    task.get("planned_effort") or task.get("effort_used") or "low",
                    mission["effort_policy"],
                    mission["effort_ceiling"],
                    mission["manual_effort"],
                ),
            )
            return

        # 2b. Zero-token empty-diff fast-reject for real-engine code-only tasks with zero workspace edits
        handoff = task.get("handoff") or {}
        raw_diff_txt = (task.get("git_diff") or "").strip()
        has_real_diff = (
            bool(handoff.get("changed_files"))
            or ("=== GIT DIFF ===" in raw_diff_txt)
            or ("diff --git " in raw_diff_txt)
        )
        engine_used = (task.get("engine_used") or "").strip().lower()
        if (
            (task.get("deliverable_type") or "code") == "code"
            and engine_used not in ("", "mock")
            and not has_real_diff
        ):
            await self._handle_task_reject_or_handoff(
                mission,
                chief,
                ch,
                task,
                summary="代码类任务未在工作区产生任何有效文件改动（空 Diff），已零 Token 自动打回要求落盘代码。",
                comments=[
                    {
                        "file": "(summary)",
                        "line": 0,
                        "side": "file",
                        "comment": "检测到工作区无代码变更（空 Diff）。请直接在当前 Git Worktree 中修改/新增目标代码文件并运行验证，而非仅口头回复方案。",
                    }
                ],
                next_effort=step_up_effort(
                    task.get("planned_effort") or task.get("effort_used") or "low",
                    mission["effort_policy"],
                    mission["effort_ceiling"],
                    mission["manual_effort"],
                ),
            )
            return

        # 3. Chief autonomous code & deliverable review (with smart noise-filtered diff)
        filtered_diff = filter_diff_for_llm(raw_diff_txt, max_chars=7000) or "(无)"
        review_policy = (chief.get("review_prompt_override") or "").strip() or DEFAULT_CHIEF_REVIEW_PROMPT
        review_prompt = (
            f"请作为总经理助理严格审查子任务交付成果：\n"
            f"任务：{task['title']} ({tid})\n"
            f"目标：{task['description']}\n"
            f"门禁：{handoff.get('verification') or '未配置'}\n"
            f"改动文件：{', '.join(handoff.get('changed_files') or []) or '无'}\n"
            f"Agent 总结：{str(handoff.get('risks') or '')[:600]}\n\n"
            f"Git Diff 节选：\n{filtered_diff}\n\n"
            f"【审查与打回准则】\n{review_policy}\n\n"
            "【输出格式契约（系统自动校验，仅输出严格 JSON）】\n"
            '{\n'
            '  "verdict": "approve" | "reject" | "escalate",\n'
            '  "summary": "一句核心评审结论",\n'
            '  "comments": [{"file": "path", "line": 1, "side": "new", "comment": "精准修改要求"}],\n'
            '  "next_effort": "low|medium|high",\n'
            '  "options": [{"id": "opt_a", "label": "方案A", "description": "...", "recommended": true}]\n'
            '}'
        )
        ok, raw_out, _ = await self._run_chief_llm(
            mission,
            chief,
            ch,
            review_prompt,
            "严格遵循【审查与打回准则】并仅输出合法 JSON。",
        )
        parsed = extract_json_object(raw_out) if ok else None
        verdict = str((parsed or {}).get("verdict") or "").strip().lower()
        summary = str((parsed or {}).get("summary") or "").strip()

        # Fail-closed: NEVER rubber-stamp unreviewed code if Chief CLI errored or returned non-JSON!
        if not ok or parsed is None or verdict not in ("approve", "reject", "escalate"):
            err_detail = (
                f"总控审查 CLI 调用失败：{(raw_out or '无返回')[:400]}"
                if not ok
                else f"总控返回无法解析为合法审查 JSON（verdict={verdict or '缺失'}）：{(raw_out or '')[:300]}"
            )
            self._add_event(
                mission_id=mission["id"],
                channel_id=mission["channel_id"],
                task_id=tid,
                event_type="review_failed",
                actor="chief",
                title=f"总控审查异常（未自动放行）：{task['title']}",
                detail=err_detail,
            )
            self._raise_checkpoint(
                mission_id=mission["id"],
                channel_id=mission["channel_id"],
                task_id=tid,
                kind="decision",
                title=f"总控审查异常，需老板确认：{task['title']}",
                summary=f"{err_detail}\n为防止未审代码误放行，请决定重新触发总控审查或由你人工裁决。",
                options=[
                    {
                        "id": "retry_review",
                        "label": "重试总控审查",
                        "description": "保留当前代码不变，重新调用总控审查（不重跑开发）",
                        "recommended": True,
                    },
                    {
                        "id": "approve",
                        "label": "人工检查无误，直接通过",
                        "description": "标记该子任务完成并推进下游",
                        "recommended": False,
                    },
                    {
                        "id": "reject",
                        "label": "打回修改",
                        "description": "附带下方意见回喂开发 Agent 续修",
                        "recommended": False,
                    },
                ],
                blocking=False,
            )
            return

        if verdict == "reject":
            summary = summary or "总控审查未通过，请按批注修改。"
            raw_comments = parsed.get("comments") if isinstance(parsed, dict) and isinstance(parsed.get("comments"), list) else []
            req_next_eff = str((parsed or {}).get("next_effort") or "").strip() or step_up_effort(
                task.get("planned_effort") or task.get("effort_used") or "low",
                mission["effort_policy"],
                mission["effort_ceiling"],
                mission["manual_effort"],
            )
            await self._handle_task_reject_or_handoff(
                mission,
                chief,
                ch,
                task,
                summary=summary,
                comments=raw_comments,
                next_effort=clamp_effort(
                    req_next_eff,
                    mission["effort_policy"],
                    mission["effort_ceiling"],
                    mission["manual_effort"],
                ),
            )
            return

        if verdict == "escalate":
            opts = parsed.get("options") if isinstance(parsed, dict) and isinstance(parsed.get("options"), list) else []
            clean_opts = [
                {
                    "id": str(o.get("id") or f"opt_{i}"),
                    "label": str(o.get("label") or f"选项 {i}"),
                    "description": str(o.get("description") or ""),
                    "recommended": bool(o.get("recommended", i == 1)),
                }
                for i, o in enumerate(opts[:4], 1)
                if isinstance(o, dict)
            ]
            if not clean_opts:
                clean_opts = [
                    {"id": "proceed", "label": "按当前方案继续", "description": summary, "recommended": True},
                    {"id": "revise", "label": "按批注调整方向", "description": "填写下方意见后重新执行", "recommended": False},
                ]
            self._raise_checkpoint(
                mission_id=mission["id"],
                channel_id=mission["channel_id"],
                task_id=tid,
                kind="decision",
                title=f"需老板定夺：{task['title']}",
                summary=summary,
                options=clean_opts,
                blocking=False,
            )
            return

        # Re-check after the asynchronous review before unblocking dependent tasks.
        try:
            delivery.validate(task, ch)
        except ValueError as exc:
            await self._handle_task_reject_or_handoff(mission, chief, ch, task, summary=str(exc),
                comments=[], next_effort=task.get("planned_effort") or "medium")
            return
        # Verified approve
        summary = summary or "总控审查通过。"
        with db_session() as conn:
            _mark_task_review_comments_resolved(conn, tid)
            conn.execute(
                "UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?",
                (utc_now(), tid),
            )
            t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone())
        await orchestrator.emit(mission["channel_id"], "task_updated", {"task": t_upd})
        self._add_event(
            mission_id=mission["id"],
            channel_id=mission["channel_id"],
            task_id=tid,
            event_type="task_reviewed_pass",
            actor="chief",
            title=f"审查通过：{task['title']}",
            detail=summary,
        )
        await self._post_chief_message(
            mission["channel_id"],
            chief,
            f"✅ 子任务 `{task['title']}` 审查通过：{summary}",
            task_id=tid,
        )

    async def _handle_task_reject_or_handoff(
        self,
        mission: dict[str, Any],
        chief: Any,
        ch: Any,
        task: dict[str, Any],
        *,
        summary: str,
        comments: list[dict[str, Any]],
        next_effort: str,
    ) -> None:
        tid = task["id"]
        new_rejects = int(task.get("reject_count") or 0) + 1
        raw_max_rej = mission.get("max_reject_per_task")
        max_rej = 2 if raw_max_rej is None else int(raw_max_rej)

        items_to_save = list(comments[:12])
        if summary:
            items_to_save.append({"file": "(summary)", "line": 0, "side": "file", "comment": f"[总控打回] {summary}"})
        self._append_task_review_comments(tid, items_to_save)

        if new_rejects <= max_rej:
            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE tasks
                    SET status = 'todo', reject_count = ?, planned_effort = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (new_rejects, next_effort, utc_now(), tid),
                )
                t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone())
            await orchestrator.emit(mission["channel_id"], "task_updated", {"task": t_upd})
            self._add_event(
                mission_id=mission["id"],
                channel_id=mission["channel_id"],
                task_id=tid,
                event_type="task_rejected",
                actor="chief",
                title=f"打回续修（第 {new_rejects}/{max_rej} 次）：{task['title']}",
                detail=f"{summary}（下次强度：`{next_effort}`）",
                meta={"reject_count": new_rejects, "next_effort": next_effort},
            )
            await self._post_chief_message(
                mission["channel_id"],
                chief,
                f"🔁 打回子任务 `{task['title']}`（第 {new_rejects}/{max_rej} 次，强度→`{next_effort}`）：{summary}",
                task_id=tid,
            )
            return

        # Exceeded reject cap -> try Auto-Handoff to another capable agent once before raising Circuit Breaker
        handoff_cnt = int(task.get("handoff_count") or 0)
        backup_agent = None
        if mission.get("auto_handoff") and handoff_cnt < 1:
            with db_session() as conn:
                roster_all = self._resolve_mission_roster(conn, ch, chief)
            candidates = [
                r
                for r in roster_all
                if r["id"] != task["assigned_to_agent_id"]
                and bool(r["can_execute_code"])
            ]
            # Prefer non-chief backup coder first
            non_chief = [r for r in candidates if r["id"] != chief["id"]]
            backup_agent = (non_chief or candidates)[0] if (non_chief or candidates) else None

        if backup_agent is not None:
            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE tasks
                    SET assigned_to_agent_id = ?, status = 'todo',
                        reject_count = 0, handoff_count = ?, planned_effort = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (backup_agent["id"], handoff_cnt + 1, next_effort, utc_now(), tid),
                )
                t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone())
            await orchestrator.emit(mission["channel_id"], "task_updated", {"task": t_upd})
            self._add_event(
                mission_id=mission["id"],
                channel_id=mission["channel_id"],
                task_id=tid,
                event_type="task_handoff",
                actor="chief",
                title=f"自动换将接力：{task['title']} → {backup_agent['name']}",
                detail=f"原执行者连续打回 {new_rejects} 次，已自动转交 {backup_agent['name']} 接手（强度 `{next_effort}`）。原因：{summary}",
                meta={"from": task["assigned_to_agent_id"], "to": backup_agent["id"]},
            )
            await self._post_chief_message(
                mission["channel_id"],
                chief,
                f"🔀 子任务 `{task['title']}` 连续打回超上限，已自动换将交由 **{backup_agent['name']}** 接手续修。",
                task_id=tid,
            )
            return

        # Circuit breaker: escalate to Boss cleanly
        with db_session() as conn:
            conn.execute(
                "UPDATE tasks SET status = 'blocked', reject_count = ?, updated_at = ? WHERE id = ?",
                (new_rejects, utc_now(), tid),
            )
            t_upd = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone())
        await orchestrator.emit(mission["channel_id"], "task_updated", {"task": t_upd})
        self._raise_checkpoint(
            mission_id=mission["id"],
            channel_id=mission["channel_id"],
            task_id=tid,
            kind="circuit_breaker",
            title=f"触发熔断保护：{task['title']}",
            summary=f"该任务已打回超上限（含换将），为避免无限烧 Token 已自动熔断。最近问题：{summary}",
            options=[
                {"id": "retry_task", "label": "补充批示后重试", "description": "清零打回计数并带老板批注重新执行", "recommended": True},
                {"id": "skip_task", "label": "跳过/手动标记完成", "description": "跳过此卡点继续推进其余任务", "recommended": False},
                {"id": "abort", "label": "中止整个托管目标", "description": "保留当前分支并停止运行", "recommended": False},
            ],
            blocking=False,
        )

    def _has_unmet_mission_deps(self, task: dict[str, Any], task_by_id: dict[str, dict[str, Any]]) -> bool:
        """Mission DAG requires upstream dependencies to be strictly `done` (never bypassing review/boss sign-off)."""
        deps = task.get("depends_on") or []
        if not deps:
            return False
        external_deps: list[str] = []
        for dep_id in deps:
            if dep_id in task_by_id:
                if task_by_id[dep_id]["status"] != "done":
                    return True
            else:
                external_deps.append(dep_id)
        if external_deps:
            with db_session() as conn:
                placeholders = ",".join("?" for _ in external_deps)
                rows = conn.execute(
                    f"SELECT id, status FROM tasks WHERE id IN ({placeholders})",
                    external_deps,
                ).fetchall()
            found = {r["id"]: r["status"] for r in rows}
            for ext_id in external_deps:
                if found.get(ext_id) != "done":
                    return True
        return False

    async def _run_mission_loop(
        self,
        mission_id: str,
        stop_ev: Optional[asyncio.Event] = None,
    ) -> None:
        ev = stop_ev or asyncio.Event()
        self._stop_events[mission_id] = ev
        try:
            while not ev.is_set():
                detail = self.get_mission_detail(mission_id)
                if not detail:
                    return
                if detail["status"] in ("paused", "stopped", "completed", "failed"):
                    return

                with db_session() as conn:
                    ch = conn.execute("SELECT * FROM channels WHERE id = ?", (detail["channel_id"],)).fetchone()
                    chief = self._resolve_mission_chief(conn, detail)
                if not ch or not chief:
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?",
                            ("关联项目群或管理 Bot 不存在", utc_now(), mission_id),
                        )
                    await self._emit_mission(mission_id)
                    return

                # Token budget guardrail
                if detail["tokens_used"] >= detail["token_budget"]:
                    self._raise_checkpoint(
                        mission_id=mission_id,
                        channel_id=detail["channel_id"],
                        kind="circuit_breaker",
                        title="触发 Token 预算熔断",
                        summary=f"当前托管净消耗已达 {detail['tokens_used']:,} / {detail['token_budget']:,} tokens，已自动暂停等待老板指示。",
                        options=[
                            {"id": "increase_budget", "label": "追加 100k 预算并继续", "description": "提高预算上限并恢复推进", "recommended": True},
                            {"id": "pause", "label": "保持暂停", "description": "暂不继续执行", "recommended": False},
                            {"id": "abort", "label": "停止并出简报", "description": "立即收口当前成果", "recommended": False},
                        ],
                        blocking=True,
                    )
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'waiting_boss', updated_at = ? WHERE id = ?",
                            (utc_now(), mission_id),
                        )
                    await self._emit_mission(mission_id)
                    return

                # Cycle safety cap
                if detail["cycles_done"] >= detail["max_cycles"]:
                    self._raise_checkpoint(
                        mission_id=mission_id,
                        channel_id=detail["channel_id"],
                        kind="circuit_breaker",
                        title=f"已达最大调度轮次上限 ({detail['max_cycles']})",
                        summary="为防止循环空转已暂停，可追加轮次继续或收口。",
                        options=[
                            {"id": "add_cycles", "label": "追加 10 轮调度并继续", "description": "提高轮次上限并恢复推进", "recommended": True},
                            {"id": "pause", "label": "暂停检查", "description": "查看当前 Diff 与日志", "recommended": False},
                            {"id": "abort", "label": "收口停止", "description": "结束本次托管", "recommended": False},
                        ],
                        blocking=True,
                    )
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'waiting_boss', updated_at = ? WHERE id = ?",
                            (utc_now(), mission_id),
                        )
                    await self._emit_mission(mission_id)
                    return

                pending_cps = [c for c in detail["checkpoints"] if c["status"] == "pending"]
                blocking_mission_cps = [c for c in pending_cps if c["blocking"] and not c["task_id"]]
                if blocking_mission_cps:
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'waiting_boss', updated_at = ? WHERE id = ?",
                            (utc_now(), mission_id),
                        )
                    await self._emit_mission(mission_id)
                    return

                # Step A: Decompose goal into DAG tasks if empty
                if not detail["tasks"]:
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'planning', cycles_done = cycles_done + 1, updated_at = ? WHERE id = ?",
                            (utc_now(), mission_id),
                        )
                    await self._emit_mission(mission_id)
                    can_proceed = await self._plan_mission_tasks(detail, chief, ch, stop_ev=ev)
                    if ev.is_set():
                        return
                    await self._emit_mission(mission_id)
                    if not can_proceed:
                        with db_session() as conn:
                            conn.execute(
                                "UPDATE missions SET status = 'waiting_boss', updated_at = ? WHERE id = ?",
                                (utc_now(), mission_id),
                            )
                        await self._emit_mission(mission_id)
                        return
                    continue

                # Refresh tasks & checkpoints
                tasks = detail["tasks"]
                task_by_id = {t["id"]: t for t in tasks}
                cp_task_ids = {c["task_id"] for c in pending_cps if c["task_id"]}

                # Step B: Review any newly finished (`in_review`) or `blocked` tasks not already waiting on Boss
                review_targets = [
                    t for t in tasks if t["status"] in ("in_review", "blocked") and t["id"] not in cp_task_ids
                ]
                if review_targets:
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'running', cycles_done = cycles_done + 1, updated_at = ? WHERE id = ?",
                            (utc_now(), mission_id),
                        )
                    for rt in review_targets:
                        if ev.is_set():
                            return
                        await self._review_completed_task(detail, chief, ch, rt)
                    if ev.is_set():
                        return
                    await self._emit_mission(mission_id)
                    continue

                # Step C: Dispatch ready `todo` tasks (parallel up to 2, strictly awaiting `done` upstream deps)
                ready_todos: list[dict[str, Any]] = []
                for t in tasks:
                    if t["status"] != "todo" or t["id"] in cp_task_ids:
                        continue
                    if t["id"] in orchestrator._active_task_ids:
                        continue
                    if self._has_unmet_mission_deps(t, task_by_id):
                        continue
                    ready_todos.append(t)

                if ready_todos:
                    batch = ready_todos[:2]
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'running', cycles_done = cycles_done + 1, updated_at = ? WHERE id = ?",
                            (utc_now(), mission_id),
                        )
                    for bt in batch:
                        eff = clamp_effort(
                            bt.get("planned_effort") or "medium",
                            detail["effort_policy"],
                            detail["effort_ceiling"],
                            detail["manual_effort"],
                        )
                        self._add_event(
                            mission_id=mission_id,
                            channel_id=detail["channel_id"],
                            task_id=bt["id"],
                            event_type="task_dispatched",
                            actor="chief",
                            title=f"派发执行：{bt['title']}",
                            detail=f"指派给 `{bt['assigned_to_agent_id']}` · 思考强度 `{eff}`",
                            meta={"effort": eff, "assignee": bt["assigned_to_agent_id"]},
                        )
                    await self._emit_mission(mission_id)

                    before_log_id = self._latest_usage_log_id()

                    async def _exec_one(bt: dict[str, Any]) -> None:
                        eff = clamp_effort(
                            bt.get("planned_effort") or "medium",
                            detail["effort_policy"],
                            detail["effort_ceiling"],
                            detail["manual_effort"],
                        )
                        try:
                            await orchestrator.execute_task_worker(
                                bt["id"],
                                override_effort=eff,  # type: ignore[arg-type]
                                persistent_mode=False,
                                mission_owner=mission_id,
                            )
                        except Exception as exc:
                            with db_session() as conn:
                                conn.execute(
                                    "UPDATE tasks SET status = 'blocked', cli_logs = ?, updated_at = ? WHERE id = ?",
                                    (f"[CHIEF DISPATCH ERROR] {exc}", utc_now(), bt["id"]),
                                )
                                t_upd = _enrich_task_row(
                                    conn.execute("SELECT * FROM tasks WHERE id = ?", (bt["id"],)).fetchone()
                                )
                            await orchestrator.emit(detail["channel_id"], "task_updated", {"task": t_upd})

                    await asyncio.gather(*[_exec_one(bt) for bt in batch])
                    with db_session() as conn:
                        worker_net = conn.execute("""
                            SELECT COALESCE(SUM(MAX(0,est_input_tokens-cache_read_tokens)+est_output_tokens),0)
                            FROM usage_logs WHERE id>? AND mission_id=? AND mode='work'
                        """, (before_log_id,mission_id)).fetchone()[0]
                    if worker_net > 0:
                        self._add_tokens_used(mission_id, worker_net)
                    if ev.is_set():
                        return
                    await self._emit_mission(mission_id)
                    continue

                # Step D: No ready tasks & nothing left to review
                if pending_cps:
                    if ev.is_set():
                        return
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'waiting_boss', updated_at = ? WHERE id = ?",
                            (utc_now(), mission_id),
                        )
                    await self._emit_mission(mission_id)
                    return

                running_tasks = [t for t in tasks if t["status"] == "running"]
                if running_tasks:
                    actively_running = [t for t in running_tasks if t["id"] in orchestrator._active_task_ids]
                    if actively_running:
                        await asyncio.sleep(0.5)
                        continue
                    # Recover orphaned zombie `running` tasks (e.g., after crash/restart) instead of spinning forever
                    recovered_rows: list[dict[str, Any]] = []
                    now_rec = utc_now()
                    with db_session() as conn:
                        for zt in running_tasks:
                            conn.execute(
                                "UPDATE tasks SET status = 'todo', updated_at = ? WHERE id = ?",
                                (now_rec, zt["id"]),
                            )
                            recovered_rows.append(
                                _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (zt["id"],)).fetchone())
                            )
                    for rr in recovered_rows:
                        await orchestrator.emit(detail["channel_id"], "task_updated", {"task": rr})
                    self._add_event(
                        mission_id=mission_id,
                        channel_id=detail["channel_id"],
                        event_type="zombie_recovered",
                        actor="chief",
                        title=f"检测到 {len(recovered_rows)} 个僵尸运行任务，已自动重置重派",
                    )
                    continue

                if not all(t["status"] == "done" for t in tasks):
                    if ev.is_set():
                        return
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'paused', last_error = ?, updated_at = ? WHERE id = ?",
                            ("存在前置依赖未满足或受阻任务，已自动暂停等待检查", utc_now(), mission_id),
                        )
                    await self._emit_mission(mission_id)
                    return

                # All tasks done! Generate 1-Minute Executive Digest & either ask final merge sign-off or complete.
                if ev.is_set():
                    return
                digest = self.generate_digest(mission_id)
                has_branches = any(bool(t.get("branch_name")) for t in tasks)
                if detail["autonomy_level"] != "autonomous" and has_branches:
                    self._raise_checkpoint(
                        mission_id=mission_id,
                        channel_id=detail["channel_id"],
                        kind="final_delivery",
                        title=f"终审交付与分支合并：{detail['title']}",
                        summary="所有子任务均已通过审查，高管简报已就绪。请选择是否将各任务分支合入主分支。",
                        options=[
                            {
                                "id": "approve_merge_all",
                                "label": "确认收货并合并所有分支",
                                "description": "逐个预检并合入主分支，完成本次托管",
                                "recommended": True,
                            },
                            {
                                "id": "complete_no_merge",
                                "label": "仅标记完成（暂不合并分支）",
                                "description": "保留各自 Git Worktree 分支由你手动合并",
                                "recommended": False,
                            },
                        ],
                        blocking=True,
                    )
                    with db_session() as conn:
                        conn.execute(
                            "UPDATE missions SET status = 'waiting_boss', digest_md = ?, updated_at = ? WHERE id = ?",
                            (digest, utc_now(), mission_id),
                        )
                    await self._post_chief_message(
                        detail["channel_id"],
                        chief,
                        f"📋 **托管目标已就绪，请老板终审拍板**：\n\n{digest}",
                    )
                    await self._emit_mission(mission_id)
                    return

                with db_session() as conn:
                    conn.execute(
                        "UPDATE missions SET status = 'completed', digest_md = ?, updated_at = ? WHERE id = ?",
                        (digest, utc_now(), mission_id),
                    )
                self._add_event(
                    mission_id=mission_id,
                    channel_id=detail["channel_id"],
                    event_type="mission_completed",
                    actor="chief",
                    title="托管目标全部完成并已生成高管简报",
                    detail=f"共完成 {len(tasks)} 项任务，净消耗 {detail['tokens_used']:,} tokens。",
                )
                await self._post_chief_message(detail["channel_id"], chief, digest)
                asyncio.create_task(
                    notify_external_webhooks(
                        "approval",
                        f"总控托管完成: {detail['title']}",
                        digest[:1500],
                        channel_name=ch["name"],
                    )
                )
                await self._emit_mission(mission_id)
                return

        except asyncio.CancelledError:
            return
        except Exception as exc:
            if not ev.is_set():
                with db_session() as conn:
                    conn.execute(
                        "UPDATE missions SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?",
                        (str(exc)[:1000], utc_now(), mission_id),
                    )
                await self._emit_mission(mission_id)
        finally:
            cur = asyncio.current_task()
            if self._running_missions.get(mission_id) is cur:
                self._running_missions.pop(mission_id, None)


chief_of_staff = ChiefOfStaffService()
