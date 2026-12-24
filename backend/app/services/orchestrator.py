from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import re
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Coroutine, Optional

from ..config import get_hub_mcp_url
from ..database import db_session, utc_now
from .context_manager import (
    build_agent_prompt,
    build_incremental_group_context,
    build_resumed_rules_delta,
    compute_session_rules_state,
    estimate_tokens,
)
from . import delivery
from .integration_service import notify_external_webhooks
from .memory_service import maybe_extract_habit_from_user_message
from .quality_gate_service import run_quality_gates
from .runners import get_runner
from .runners.agy_runner import _parse_agy_stream_event, compact_agy_conversation
from .runners.base import RunnerRequest, RunnerResult
from .runners.claude_code_runner import parse_claude_stream_event
from .sandbox_service import dispatch_remote_sandbox, run_docker_check
from .spec_service import get_spec_context_for_work
from .workspace_service import capture_worktree_diff, filter_diff_for_llm

_DIFF_FILE_RE = re.compile(r"^(?:M|A|D|R\d*|\?\?)\s+(.+)$", re.MULTILINE)
_DIFF_HEADER_RE = re.compile(r'^diff --git "?a/(.+?)"? "?b/(.+?)"?$')


def _comment_sig(c: dict[str, Any]) -> str:
    cid = str(c.get("id") or "").strip()
    if cid:
        return f"id:{cid}"
    return (
        f"{c.get('file') or ''}:{c.get('line') or 0}:{c.get('side') or 'new'}:"
        f"{c.get('created_at') or ''}:{c.get('comment') or ''}"
    )


def _extract_changed_files(git_diff: str) -> list[str]:
    if not git_diff or git_diff.startswith("(工作区无代码变更"):
        return []
    files: list[str] = []
    in_diff = False
    for line in git_diff.splitlines():
        if line.startswith("=== GIT DIFF ==="):
            in_diff = True
            continue
        if not in_diff:
            m = _DIFF_FILE_RE.match(line.strip())
            if m:
                fname = m.group(1).strip().split("\t")[-1].strip().strip('"')
                if fname and fname not in files:
                    files.append(fname)
        else:
            mh = _DIFF_HEADER_RE.match(line.strip())
            if mh:
                fname = mh.group(2).strip().strip('"')
                if fname and fname not in files:
                    files.append(fname)
    return files[:40]


def _build_handoff_packet(
    git_diff: str,
    gate_results: list[dict[str, Any]],
    gates_ok: bool,
    res_output: str,
    res_error: Optional[str],
    new_status: str,
) -> dict[str, Any]:
    changed_files = _extract_changed_files(git_diff)
    if gate_results:
        parts = [f"{'✅' if g['ok'] else '❌'} {g['level']} {g['name']}" for g in gate_results]
        verification = " | ".join(parts)
    else:
        verification = "未配置自动门禁（仅模型自述验证）"

    summary = ((res_error if new_status == "blocked" else "") or res_output or res_error or "").replace("[TASK_DONE]", "").replace("[CONTINUE]", "").strip()
    risks = summary[:600] if summary else "无额外补充说明"
    if new_status == "blocked":
        next_action = "门禁或执行未通过，请查看失败摘要并修复后重跑，或开启持续模式自动修复。"
    elif gate_results and gates_ok:
        next_action = "质量门禁已全绿，建议让审查角色做高层次架构/逻辑 Review 或直接批准合并。"
    else:
        next_action = "建议先配置自动门禁或执行交叉审查后合并主分支。"
    return {
        "changed_files": changed_files,
        "verification": verification,
        "risks": risks,
        "next_action": next_action,
    }


def _extract_chat_stream_preview(engine: str, raw_line: str) -> tuple[str, bool]:
    """Extracts readable streaming preview text from raw CLI log lines. Returns (text, replace_mode)."""
    s = (raw_line or "").strip()
    if not s:
        return "", False
    if engine == "codex":
        if s.startswith("{") and s.endswith("}"):
            try:
                ev = json.loads(s)
                if isinstance(ev, dict):
                    item = ev.get("item")
                    if isinstance(item, dict):
                        itype = item.get("type")
                        if itype == "agent_message" and item.get("text"):
                            return str(item["text"]), True
                        if itype == "command_execution" and item.get("command"):
                            return f"[执行] {str(item['command'])[:80]}\n", False
            except Exception:
                pass
        return "", False

    if engine == "claude_code":
        if s.startswith("{") and s.endswith("}"):
            try:
                ev = json.loads(s)
                if isinstance(ev, dict):
                    parsed = parse_claude_stream_event(ev)
                    if parsed["final_result"]:
                        return str(parsed["final_result"]), True
                    if parsed["assistant_text"]:
                        return str(parsed["assistant_text"]), True
                    if parsed["text_delta"]:
                        return str(parsed["text_delta"]), False
                    if parsed["tool_notices"]:
                        return "\n".join(parsed["tool_notices"]) + "\n", False
            except Exception:
                pass
        return "", False

    if s.startswith("{") and s.endswith("}"):
        try:
            ev = json.loads(s)
            if isinstance(ev, dict):
                parsed = _parse_agy_stream_event(ev)
                if parsed["final_response"]:
                    return str(parsed["final_response"]), True
                if parsed["text_delta"]:
                    return str(parsed["text_delta"]), False
                if parsed["tool_notice"]:
                    return f"{parsed['tool_notice']}\n", False
                return "", False
        except Exception:
            pass
    return raw_line, False


def classify_cli_error(raw_error: str, engine: str = "") -> dict[str, str]:
    """Classifies raw CLI error output into actionable Chinese categories (quota / auth / network / model / generic)."""
    raw = (raw_error or "").strip()
    low = raw.lower()
    if any(
        k in low
        for k in (
            "quota",
            "rate limit",
            "rate_limit",
            "429",
            "usage limit",
            "limit reached",
            "too many requests",
            "resource_exhausted",
            "exceeded your current quota",
        )
    ):
        return {
            "kind": "quota_exhausted",
            "title": "额度或频率受限",
            "hint": "当前引擎/模型已达限额，可点击右侧一键切换备用引擎重试，或稍后等待额度刷新。",
            "raw": raw[-1200:],
        }
    if any(
        k in low
        for k in (
            "not logged in",
            "login required",
            "please log in",
            "sign in",
            "unauthorized",
            "401",
            "invalid api key",
            "authentication failed",
            "auth required",
        )
    ):
        cli_login_cmd = (
            "agy"
            if engine == "antigravity"
            else ("WorkBuddy" if engine == "workbuddy" else "claude" if engine == "claude_code" else "codex")
        )
        return {
            "kind": "auth_required",
            "title": "CLI 未登录或凭据失效",
            "hint": f"请在本机终端运行 `{cli_login_cmd}` 完成账号登录后重试。",
            "raw": raw[-1200:],
        }
    if any(
        k in low
        for k in (
            "timed out",
            "timeout",
            "connection refused",
            "econnreset",
            "econnrefused",
            "reconnecting",
            "network error",
            "proxy",
            "ssl",
            "dns",
        )
    ):
        return {
            "kind": "network_timeout",
            "title": "网络或代理连接超时",
            "hint": "请检查系统代理是否已正常开启并可访问对应模型服务，确认后点击重试。",
            "raw": raw[-1200:],
        }
    if any(
        k in low
        for k in (
            "model not found",
            "unknown model",
            "invalid model",
            "unsupported model",
            "does not exist or you do not have access",
        )
    ):
        return {
            "kind": "model_not_found",
            "title": "模型名称不可用",
            "hint": "可在顶栏「调强度」面板切换到本机已授权的模型后重试。",
            "raw": raw[-1200:],
        }
    short_hint = raw.splitlines()[-1][:180] if raw else "未知 CLI 执行异常"
    return {
        "kind": "execution_error",
        "title": "调用失败",
        "hint": short_hint,
        "raw": raw[-1200:],
    }


def enrich_message_row(row: Any) -> dict[str, Any]:
    d = dict(row)
    d["cache_read_tokens"] = int(d.get("cache_read_tokens") or 0)
    d["is_pinned"] = bool(d.get("is_pinned") or 0)
    raw_meta = d.pop("meta_json", None)
    if isinstance(raw_meta, str) and raw_meta.strip():
        try:
            parsed = json.loads(raw_meta)
            d["meta"] = parsed if isinstance(parsed, dict) else {}
        except Exception:
            d["meta"] = {}
    elif not isinstance(d.get("meta"), dict):
        d["meta"] = {}
    return d


def _enrich_task_row(row: Any) -> dict[str, Any]:
    d = dict(row)
    try:
        d["gate_results"] = json.loads(d.get("gate_results_json") or "[]")
    except Exception:
        d["gate_results"] = []
    try:
        d["handoff"] = json.loads(d.get("handoff_json") or "{}")
    except Exception:
        d["handoff"] = {}
    try:
        d["depends_on"] = json.loads(d.get("depends_on_json") or "[]")
    except Exception:
        d["depends_on"] = []
    try:
        d["review_comments"] = json.loads(d.get("review_comments_json") or "[]")
    except Exception:
        d["review_comments"] = []
    d["mission_id"] = str(d.get("mission_id") or "")
    d["requires_boss_review"] = bool(d.get("requires_boss_review") or 0)
    d["planned_effort"] = str(d.get("planned_effort") or "")
    d["reject_count"] = int(d.get("reject_count") or 0)
    d["handoff_count"] = int(d.get("handoff_count") or 0)
    d["deliverable_type"] = str(d.get("deliverable_type") or "code")
    return d

BroadcastFn = Callable[[str, dict[str, Any]], Coroutine[Any, Any, None]]

_TASK_ASSIGN_RE = re.compile(r"\[TASK_ASSIGN\]\s*(\{.*?\})\s*\[/TASK_ASSIGN\]", re.DOTALL)

# Batch 1 & 2 Token Optimization constants
CLAUDE_CACHE_TTL_SEC = 290  # Anthropic prompt cache expires at 5m; rotate bloated stale sessions instead of paying uncached input
CLAUDE_ROTATE_MIN_TOKENS = 40_000
CLAUDE_HARD_ROTATE_TOKENS = 110_000  # Even during active continuous chat, rotate before context snowballs to 150k-200k+
CLAUDE_WORK_HARD_ROTATE_TOKENS = 160_000
AGY_COMPACT_THRESHOLD_TOKENS = 120_000

_ALL_CALL_CUES = ("大家", "各位", "所有人", "全员", "你们", "一起", "分别", "@all", "@所有人")
_DUTY_BUCKETS: list[tuple[tuple[str, ...], tuple[str, ...], bool]] = [
    # (message cues, agent role/name/prompt cues, boost_can_execute_code)
    (
        ("代码", "写", "改", "修", "bug", "报错", "构建", "编译", "运行", "脚本", "three.js", "前端", "后端", "接口", "git", "部署", "性能", "开发", "实现", "glb", "打包", "dist"),
        ("开发", "工程", "coder", "全栈", "编程", "代码", "gpt", "codex"),
        True,
    ),
    (
        ("审查", "核验", "复验", "测试", "验收", "检查", "考据", "问题", "瑕疵", "review", "qa", "质检", "终审", "把关", "审一下"),
        ("审查", "测试", "qa", "考据", "质检", "验收", "review", "gemini"),
        False,
    ),
    (
        ("策划", "方案", "规划", "美术", "视觉", "审美", "风格", "拆任务", "分配", "下发", "需求", "原型", "交互", "pm", "产品", "设计", "架构", "统筹"),
        ("策划", "产品", "pm", "美术", "设计", "架构", "统筹", "claude"),
        False,
    ),
]


def _seconds_since_iso(iso_ts: str) -> float:
    if not iso_ts:
        return 0.0
    try:
        dt = datetime.fromisoformat(iso_ts.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return max(0.0, (datetime.now(timezone.utc) - dt).total_seconds())
    except Exception:
        return 0.0


def _should_rotate_claude_session(
    engine: str,
    model: str,
    prev_sess_id: str,
    prev_cum_in: int,
    updated_at: str,
    *,
    hard_rotate_tokens: int = CLAUDE_HARD_ROTATE_TOKENS,
) -> bool:
    """Rotates bloated Claude sessions either once Anthropic's 5-min prompt cache has expired (>= 40k tokens)
    OR when active context hits the hard ceiling (default 110k tokens for chat)."""
    if not prev_sess_id or engine not in ("antigravity", "claude_code"):
        return False
    if engine == "antigravity" and "claude" not in (model or "").lower():
        return False
    if hard_rotate_tokens > 0 and prev_cum_in >= hard_rotate_tokens:
        return True
    if prev_cum_in < CLAUDE_ROTATE_MIN_TOKENS:
        return False
    return _seconds_since_iso(updated_at) > CLAUDE_CACHE_TTL_SEC


def _extract_git_status_summary(git_diff: str, max_chars: int = 900) -> str:
    """Extracts compact file-list status (without replaying full diff bodies) for persistent-mode self-checks."""
    text = (git_diff or "").strip()
    if not text or text.startswith("(工作区无代码变更"):
        return "(暂无变更)"
    if "=== GIT DIFF ===" in text:
        head = text.split("=== GIT DIFF ===", 1)[0].strip()
        if head:
            if len(head) > max_chars:
                return head[:max_chars].rstrip("\n") + "\n...(变更列表已截断)"
            return head
    files = _extract_changed_files(text)
    if files:
        joined = "\n".join(f"- {f}" for f in files[:30])
        suffix = f"\n...(共 {len(files)} 个文件)" if len(files) > 30 else ""
        return f"=== GIT STATUS ===\n{joined}{suffix}"[:max_chars]
    return text[: min(400, max_chars)]


def _prompt_has_all_call(text: str) -> bool:
    low = (text or "").lower()
    return any(c in low for c in _ALL_CALL_CUES)


def _pick_best_owner_agent(trigger_text: str, ordered_members: list[Any]) -> str:
    """Zero-token duty-based router: picks the single best-matching agent when Boss didn't @mention or broadcast."""
    if not ordered_members:
        return ""
    low_msg = (trigger_text or "").lower()
    best_id = ordered_members[0]["id"]
    best_score = -1
    for idx, ag in enumerate(ordered_members):
        profile = f"{ag['name']} {ag['role_title']} {(ag['system_prompt'] or '')[:220]}".lower()
        can_exec = bool(ag["can_execute_code"])
        score = 0
        for msg_cues, ag_cues, boost_exec in _DUTY_BUCKETS:
            msg_hits = sum(1 for c in msg_cues if c in low_msg)
            if msg_hits > 0:
                ag_hits = sum(1 for c in ag_cues if c in profile)
                if ag_hits > 0:
                    score += msg_hits * (2 + ag_hits)
                if boost_exec and can_exec:
                    score += msg_hits * 2
        # Slight tie-breaker favoring earlier roster order (e.g. PM/planner first for ambiguous requests)
        if score > best_score or (score == best_score and idx == 0):
            best_score = score
            best_id = ag["id"]
    return best_id


class ChannelOrchestrator:
    def __init__(self) -> None:
        self._stop_events: dict[str, asyncio.Event] = {}
        self._task_stop_events: dict[str, asyncio.Event] = {}
        self._running_tasks: dict[str, asyncio.Task] = {}
        self._running_work_tasks: dict[str, asyncio.Task] = {}
        self._queued_messages: dict[str, list[dict[str, Any]]] = {}
        self._worker_locks: dict[str, asyncio.Lock] = {}
        self._git_locks: dict[str, asyncio.Lock] = {}
        self._last_compact_ts: dict[str, float] = {}
        self._active_dag_channels: dict[str, tuple[bool, int]] = {}
        self._active_task_ids: set[str] = set()
        self._broadcast: Optional[BroadcastFn] = None

    def get_queue_size(self, channel_id: str) -> int:
        return len(self._queued_messages.get(channel_id) or [])

    def set_active_dag(
        self, channel_id: str, persistent_mode: bool = False, max_iterations: int = 5
    ) -> None:
        self._active_dag_channels[channel_id] = (bool(persistent_mode), int(max_iterations))

    def _get_worker_lock(self, channel_id: str, agent_id: str, engine: str) -> asyncio.Lock:
        key = f"{channel_id}:{agent_id}:{engine}"
        lock = self._worker_locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._worker_locks[key] = lock
        return lock

    def _get_git_lock(self, workspace_path: str) -> asyncio.Lock:
        key = str(Path(workspace_path).resolve()).casefold() if workspace_path else "__default__"
        lock = self._git_locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._git_locks[key] = lock
        return lock

    def set_broadcaster(self, fn: BroadcastFn) -> None:
        self._broadcast = fn

    async def emit(self, channel_id: str, event_type: str, payload: dict[str, Any]) -> None:
        if self._broadcast:
            await self._broadcast(channel_id, {"type": event_type, "channel_id": channel_id, **payload})

    def is_running(self, channel_id: str) -> bool:
        t = self._running_tasks.get(channel_id)
        return bool(t and not t.done())

    def _get_session(
        self, channel_id: str, agent_id: str, engine: str, scope: str = "chat"
    ) -> tuple[str, int, int, int, int, str, str, int, str]:
        with db_session() as conn:
            row = conn.execute(
                """
                SELECT session_id, last_synced_msg_id,
                       last_cum_input_tokens, last_cum_output_tokens, last_cum_cache_read_tokens,
                       tool_profile, updated_at, last_turn_input_tokens, rules_hash
                FROM channel_agent_sessions
                WHERE channel_id = ? AND agent_id = ? AND engine = ? AND scope = ?
                """,
                (channel_id, agent_id, engine, scope),
            ).fetchone()
        if not row:
            return "", 0, 0, 0, 0, "", "", 0, ""
        keys = row.keys()
        return (
            (row["session_id"] or ""),
            int(row["last_synced_msg_id"] or 0),
            int(row["last_cum_input_tokens"] or 0),
            int(row["last_cum_output_tokens"] or 0),
            int(row["last_cum_cache_read_tokens"] or 0),
            (row["tool_profile"] or "") if "tool_profile" in keys else "",
            (row["updated_at"] or "") if "updated_at" in keys else "",
            int(row["last_turn_input_tokens"] or 0) if "last_turn_input_tokens" in keys else 0,
            (row["rules_hash"] or "") if "rules_hash" in keys else "",
        )

    def _save_session(
        self,
        channel_id: str,
        agent_id: str,
        engine: str,
        session_id: str,
        last_synced_msg_id: int,
        cum_in: int = 0,
        cum_out: int = 0,
        cum_cache: int = 0,
        scope: str = "chat",
        tool_profile: str = "",
        last_turn_in: int = 0,
        rules_hash: str = "",
    ) -> None:
        if not session_id:
            return
        with db_session() as conn:
            conn.execute(
                """
                INSERT INTO channel_agent_sessions (
                    channel_id, agent_id, engine, scope, session_id, last_synced_msg_id,
                    last_cum_input_tokens, last_cum_output_tokens, last_cum_cache_read_tokens,
                    tool_profile, last_turn_input_tokens, rules_hash, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(channel_id, agent_id, engine, scope) DO UPDATE SET
                    session_id = excluded.session_id,
                    last_synced_msg_id = MAX(channel_agent_sessions.last_synced_msg_id, excluded.last_synced_msg_id),
                    last_cum_input_tokens = excluded.last_cum_input_tokens,
                    last_cum_output_tokens = excluded.last_cum_output_tokens,
                    last_cum_cache_read_tokens = excluded.last_cum_cache_read_tokens,
                    tool_profile = CASE
                        WHEN excluded.session_id != channel_agent_sessions.session_id THEN excluded.tool_profile
                        ELSE COALESCE(NULLIF(excluded.tool_profile, ''), channel_agent_sessions.tool_profile)
                    END,
                    last_turn_input_tokens = CASE
                        WHEN excluded.session_id != channel_agent_sessions.session_id THEN excluded.last_turn_input_tokens
                        WHEN excluded.last_turn_input_tokens > 0 THEN excluded.last_turn_input_tokens
                        ELSE channel_agent_sessions.last_turn_input_tokens
                    END,
                    rules_hash = CASE
                        WHEN excluded.rules_hash != '' THEN excluded.rules_hash
                        ELSE channel_agent_sessions.rules_hash
                    END,
                    updated_at = excluded.updated_at
                """,
                (
                    channel_id,
                    agent_id,
                    engine,
                    scope,
                    session_id,
                    last_synced_msg_id,
                    cum_in,
                    cum_out,
                    cum_cache,
                    tool_profile or "",
                    int(last_turn_in or 0),
                    rules_hash or "",
                    utc_now(),
                ),
            )

    async def _compact_agy_locked(
        self, channel_id: str, agent_id: str, engine: str, session_id: str
    ) -> None:
        """Runs AGY conversation compaction under the agent's worker lock so it never races with `--resume`."""
        async with self._get_worker_lock(channel_id, agent_id, engine):
            await compact_agy_conversation(session_id)

    @staticmethod
    def _compute_turn_usage(
        res: Any,
        est_in: int,
        prev_session_id: str,
        prev_cum_in: int,
        prev_cum_out: int,
        prev_cum_cache: int,
    ) -> tuple[int, int, int, int, int, int]:
        """Returns (turn_in, turn_out, turn_cache, new_cum_in, new_cum_out, new_cum_cache)."""
        if getattr(res, "usage_is_cumulative", False):
            new_cum_in = int(getattr(res, "input_tokens", 0) or 0)
            new_cum_out = int(getattr(res, "output_tokens", 0) or 0)
            new_cum_cache = int(getattr(res, "cache_read_tokens", 0) or 0)
            if (
                prev_session_id
                and getattr(res, "session_id", "") == prev_session_id
                and new_cum_in >= prev_cum_in
            ):
                turn_in = max(0, new_cum_in - prev_cum_in)
                turn_out = max(0, new_cum_out - prev_cum_out)
                turn_cache = max(0, new_cum_cache - prev_cum_cache)
            else:
                turn_in = new_cum_in or est_in
                turn_out = new_cum_out or estimate_tokens(
                    res.output if res.ok else (res.error or "")
                )
                turn_cache = new_cum_cache
            return turn_in, turn_out, turn_cache, new_cum_in, new_cum_out, new_cum_cache

        turn_in = int(getattr(res, "input_tokens", 0) or 0) or est_in
        turn_out = int(getattr(res, "output_tokens", 0) or 0) or estimate_tokens(
            res.output if res.ok else (res.error or "")
        )
        turn_cache = int(getattr(res, "cache_read_tokens", 0) or 0)
        return turn_in, turn_out, turn_cache, 0, 0, 0

    def list_sessions(self, channel_id: str) -> list[dict[str, Any]]:
        with db_session() as conn:
            rows = conn.execute(
                "SELECT * FROM channel_agent_sessions WHERE channel_id = ? ORDER BY updated_at DESC",
                (channel_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def reset_sessions(self, channel_id: str, agent_id: Optional[str] = None) -> int:
        with db_session() as conn:
            if agent_id:
                res = conn.execute(
                    "DELETE FROM channel_agent_sessions WHERE channel_id = ? AND agent_id = ?",
                    (channel_id, agent_id),
                )
            else:
                res = conn.execute(
                    "DELETE FROM channel_agent_sessions WHERE channel_id = ?",
                    (channel_id,),
                )
            return res.rowcount

    def _get_orchestrator_config(self) -> dict[str, Any]:
        with db_session() as conn:
            row = conn.execute(
                "SELECT value FROM app_settings WHERE key = 'orchestrator_config_json'"
            ).fetchone()
        if row:
            try:
                return json.loads(row["value"])
            except Exception:
                pass
        return {
            "mode": "rule_based",
            "engine": "antigravity",
            "model": "gemini-pro-orchestrator-neon",
            "reasoning_effort": "low",
        }

    async def _pick_next_speaker_with_orchestrator(
        self,
        channel_id: str,
        ordered_members: list,
        last_speaker: Optional[str],
        latest_text: str,
        orch_cfg: dict[str, Any],
    ) -> Optional[str]:
        candidates = [m for m in ordered_members if m["id"] != last_speaker] or ordered_members
        member_list = ", ".join(f"{m['id']}({m['role_title']})" for m in candidates)
        prompt = (
            f"你是多Agent项目群的调度器(Orchestrator)。\n"
            f"可选下一个发言成员: {member_list}\n"
            f"最新消息摘要: {latest_text[:500]}\n"
            "如果已有明确结论或已无需继续讨论，请只输出 STOP；否则请只输出最合适接棒发言的 1 个成员 ID（不要多余解释）。"
        )
        runner = get_runner(str(orch_cfg.get("engine") or "antigravity"))
        res = await runner.run(
            RunnerRequest(
                prompt=prompt,
                system_prompt="只输出单个 agent_id 或 STOP。",
                mode="chat",
                model=str(orch_cfg.get("model") or "gemini-pro-orchestrator-neon"),
                reasoning_effort=str(orch_cfg.get("reasoning_effort") or "low"),  # type: ignore[arg-type]
                timeout_sec=30,
                allow_native_skills=False,
            )
        )
        if res.ok:
            ans = res.output.strip().split()[0].strip("`'\".,:") if res.output.strip() else ""
            if ans.upper() == "STOP":
                return "STOP"
            for m in ordered_members:
                if m["id"].lower() == ans.lower():
                    return m["id"]
        return candidates[0]["id"]

    def recover_incomplete(self):
        # Single desktop server. Do not repeat potentially billable CLI calls after a crash.
        with db_session() as conn:
            now = utc_now()
            conn.execute("""UPDATE tasks SET status='blocked', candidate_sha='', updated_at=?,
                            cli_logs=cli_logs || ? WHERE status='running'""",
                         (now, "\n上次运行中断，请核对工作树后手动重试。"))
            conn.execute("""UPDATE missions SET status='paused',updated_at=?,last_error=?
                            WHERE status IN ('running','planning')""",
                         (now, "上次运行中断，请核对进度后手动恢复。"))
            for row in conn.execute("SELECT * FROM pending_turns ORDER BY created_at").fetchall():
                conn.execute("""INSERT INTO messages(channel_id,sender_type,sender_id,sender_name,content,created_at)
                                VALUES(?, 'system','system','CodeCrew',?,?)""",
                             (row["channel_id"], "排队消息未确认完成，请核对后按需重发，已避免自动重复调用。\n"+row["trigger_text"], now))
            conn.execute("DELETE FROM pending_turns")

    def _queue_turn(self, channel_id, queue, turn):
        turn["pending_id"] = uuid.uuid4().hex
        with db_session() as conn:
            conn.execute("INSERT INTO pending_turns VALUES(?,?,?,?)",
                         (turn["pending_id"], channel_id, turn["trigger_text"], utc_now()))
        queue.append(turn)

    def _ack_turn(self, turn):
        if turn.get("pending_id"):
            with db_session() as conn:
                conn.execute("DELETE FROM pending_turns WHERE id=?", (turn["pending_id"],))

    def stop_channel(self, channel_id: str) -> bool:
        with db_session() as conn:
            conn.execute("DELETE FROM pending_turns WHERE channel_id=?", (channel_id,))
        stopped = False
        if self._queued_messages.pop(channel_id, None):
            stopped = True
        ev = self._stop_events.get(channel_id)
        if ev:
            ev.set()
            stopped = True
        running = self._running_tasks.get(channel_id)
        if running and not running.done():
            running.cancel()
            stopped = True
        return stopped

    def stop_task(self, task_id: str) -> bool:
        stopped = False
        ev = self._task_stop_events.get(task_id)
        if ev:
            ev.set()
            stopped = True
        running = self._running_work_tasks.get(task_id)
        if running and not running.done():
            running.cancel()
            stopped = True
        return stopped

    async def enqueue_or_start_discussion(
        self,
        channel_id: str,
        trigger_text: str,
        override_agent_id: Optional[str] = None,
        override_engine: Optional[str] = None,
        override_model: Optional[str] = None,
        override_effort: Optional[str] = None,
        max_rounds_override: Optional[int] = None,
        image_paths: Optional[list[str]] = None,
    ) -> bool:
        """Starts a group discussion loop or queues a trigger turn cleanly with status broadcast (used by MCP/external bridges)."""
        if self.is_running(channel_id):
            q = self._queued_messages.setdefault(channel_id, [])
            self._queue_turn(channel_id, q,
                {
                    "trigger_text": trigger_text,
                    "override_agent_id": override_agent_id,
                    "override_engine": override_engine,
                    "override_model": override_model,
                    "override_effort": override_effort,
                    "max_rounds_override": max_rounds_override,
                    "image_paths": image_paths or [],
                }
            )
            await self.emit(
                channel_id,
                "status",
                {
                    "running": True,
                    "queued_count": len(q),
                    "detail": f"当前发言进行中，已排队 {len(q)} 条补充消息...",
                },
            )
            return True

        stop_ev = asyncio.Event()
        self._stop_events[channel_id] = stop_ev
        self._running_tasks[channel_id] = asyncio.create_task(
            self._run_discussion_loop(
                channel_id=channel_id,
                trigger_text=trigger_text,
                override_agent_id=override_agent_id,
                override_engine=override_engine,
                override_model=override_model,
                override_effort=override_effort,
                max_rounds_override=max_rounds_override,
                image_paths=image_paths or [],
                stop_ev=stop_ev,
            )
        )
        return True

    def insert_message(
        self,
        channel_id: str,
        sender_type: str,
        sender_id: str,
        sender_name: str,
        content: str,
        model_used: str = "",
        effort_used: str = "",
        est_input_tokens: int = 0,
        est_output_tokens: int = 0,
        cache_read_tokens: int = 0,
        is_pinned: bool = False,
        meta: Optional[dict[str, Any]] = None,
        task_id: Optional[str] = None,
    ) -> dict[str, Any]:
        now = utc_now()
        meta_str = json.dumps(meta or {}, ensure_ascii=False)
        with db_session() as conn:
            cur = conn.execute(
                """
                INSERT INTO messages (
                    channel_id, sender_type, sender_id, sender_name, content,
                    model_used, effort_used, est_input_tokens, est_output_tokens,
                    cache_read_tokens, is_pinned, meta_json, task_id, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    channel_id,
                    sender_type,
                    sender_id,
                    sender_name,
                    content,
                    model_used,
                    effort_used,
                    est_input_tokens,
                    est_output_tokens,
                    int(cache_read_tokens or 0),
                    int(bool(is_pinned)),
                    meta_str,
                    task_id,
                    now,
                ),
            )
            msg_id = cur.lastrowid
            row = conn.execute("SELECT * FROM messages WHERE id = ?", (msg_id,)).fetchone()
        return enrich_message_row(row)

    def validate_task_dependencies(
        self,
        channel_id: str,
        task_id: Optional[str],
        depends_on: list[str],
    ) -> list[str]:
        cleaned: list[str] = []
        for dep in depends_on or []:
            d = str(dep or "").strip()
            if d and d not in cleaned:
                cleaned.append(d)
        if not cleaned:
            return []
        if task_id and task_id in cleaned:
            raise ValueError("任务不能依赖自身")

        with db_session() as conn:
            rows = conn.execute(
                "SELECT id, depends_on_json FROM tasks WHERE channel_id = ?",
                (channel_id,),
            ).fetchall()

        adj: dict[str, list[str]] = {}
        for r in rows:
            try:
                adj[r["id"]] = json.loads(r["depends_on_json"] or "[]")
            except Exception:
                adj[r["id"]] = []

        for dep_id in cleaned:
            if dep_id not in adj:
                raise ValueError(f"前置依赖任务不存在或不属于当前群: {dep_id}")

        if task_id:
            adj[task_id] = cleaned
            for dep_id in cleaned:
                visited: set[str] = set()
                stack = [dep_id]
                while stack:
                    cur = stack.pop()
                    if cur == task_id:
                        raise ValueError("检测到循环依赖，请调整 DAG 任务依赖链")
                    if cur in visited:
                        continue
                    visited.add(cur)
                    stack.extend(adj.get(cur, []))
        return cleaned

    def is_dependency_satisfied(self, dep_row: Any) -> bool:
        status = dep_row["status"]
        if status == "done":
            return True
        if status == "in_review":
            try:
                gates = json.loads(
                    (dep_row["gate_results_json"] if "gate_results_json" in dep_row.keys() else "[]")
                    or "[]"
                )
            except Exception:
                gates = []
            return all(bool(g.get("ok")) for g in gates)
        return False

    def get_unmet_dependencies(self, task_id: str) -> list[dict[str, Any]]:
        with db_session() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
            if not row:
                return []
            try:
                deps = json.loads(
                    (row["depends_on_json"] if "depends_on_json" in row.keys() else "[]") or "[]"
                )
            except Exception:
                deps = []
            if not deps:
                return []
            placeholders = ",".join("?" for _ in deps)
            dep_rows = {
                r["id"]: r
                for r in conn.execute(
                    f"SELECT id, title, status, gate_results_json FROM tasks WHERE id IN ({placeholders})",
                    deps,
                ).fetchall()
            }

        unmet: list[dict[str, Any]] = []
        for dep_id in deps:
            dr = dep_rows.get(dep_id)
            if not dr:
                unmet.append({"id": dep_id, "title": dep_id, "status": "missing"})
            elif not self.is_dependency_satisfied(dr):
                unmet.append({"id": dr["id"], "title": dr["title"], "status": dr["status"]})
        return unmet

    def create_task_record(
        self,
        channel_id: str,
        title: str,
        description: str,
        assigned_by_agent_id: str,
        assigned_to_agent_id: str,
        depends_on: Optional[list[str]] = None,
        mission_id: str = "",
        requires_boss_review: bool = False,
        planned_effort: str = "",
        deliverable_type: str = "code",
    ) -> dict[str, Any]:
        task_id = f"task-{uuid.uuid4().hex[:8]}"
        validated_deps = self.validate_task_dependencies(channel_id, task_id, depends_on or [])
        now = utc_now()
        with db_session() as conn:
            conn.execute(
                """
                INSERT INTO tasks (
                    id, channel_id, title, description,
                    assigned_by_agent_id, assigned_to_agent_id,
                    status, depends_on_json, mission_id,
                    requires_boss_review, planned_effort, deliverable_type,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'todo', ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    task_id,
                    channel_id,
                    title[:140],
                    description,
                    assigned_by_agent_id,
                    assigned_to_agent_id,
                    json.dumps(validated_deps, ensure_ascii=False),
                    mission_id or "",
                    int(bool(requires_boss_review)),
                    planned_effort or "",
                    deliverable_type or "code",
                    now,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        return _enrich_task_row(row)

    def _parse_mentions(self, text: str, members: list) -> list[str]:
        mentioned: list[str] = []
        lower = text.lower()
        for m in members:
            aid = m["id"].lower()
            aname = m["name"].strip().lower()
            short_name = re.split(r"[\s-]+", aname)[0] if aname else ""
            if f"@{aid}" in lower or (aname and f"@{aname}" in lower) or (short_name and f"@{short_name}" in lower):
                if m["id"] not in mentioned:
                    mentioned.append(m["id"])
        return mentioned

    def _parse_name_calls(self, text: str, members: list) -> list[str]:
        """Matches direct name calls without '@' (e.g. 'QA能不能说话') for natural group routing."""
        called: list[str] = []
        lower = text.lower()
        for m in members:
            aname = m["name"].strip().lower()
            short_name = re.split(r"[\s-]+", aname)[0] if aname else ""
            hit = False
            if len(aname) >= 2 and aname in lower:
                hit = True
            elif len(short_name) >= 2 and short_name in lower:
                # For pure ASCII short names (like 'pm', 'qa'), require word boundaries so 'spam' doesn't match 'pm'
                if short_name.isascii():
                    if re.search(rf"(?<![a-z0-9]){re.escape(short_name)}(?![a-z0-9])", lower):
                        hit = True
                else:
                    hit = True
            if hit and m["id"] not in called:
                called.append(m["id"])
        return called

    async def handle_user_message(
        self,
        channel_id: str,
        content: str,
        override_agent_id: Optional[str] = None,
        override_engine: Optional[str] = None,
        override_model: Optional[str] = None,
        override_effort: Optional[str] = None,
        max_rounds_override: Optional[int] = None,
        image_paths: Optional[list[str]] = None,
        wait_for_completion: bool = False,
        interrupt: bool = False,
    ) -> dict[str, Any]:
        # Save user message first
        user_msg = self.insert_message(
            channel_id=channel_id,
            sender_type="user",
            sender_id="user",
            sender_name="老板 (You)",
            content=content,
            meta={"image_paths": image_paths or []} if image_paths else None,
        )
        await self.emit(channel_id, "message", {"message": user_msg})

        # Zero-token heuristic memory extraction (DM -> bot-private memory; Group -> global boss habit)
        with db_session() as conn:
            ch_meta = conn.execute(
                "SELECT type, dm_agent_id FROM channels WHERE id = ?", (channel_id,)
            ).fetchone()
        ch_type = ch_meta["type"] if ch_meta else "group"
        dm_aid = (ch_meta["dm_agent_id"] or "") if ch_meta else ""
        new_mem = maybe_extract_habit_from_user_message(
            content, channel_id, channel_type=ch_type, dm_agent_id=dm_aid
        )
        if new_mem:
            await self.emit(channel_id, "memory_updated", {"memory": new_mem.model_dump()})

        # If a loop is already running: default to non-destructive queueing unless explicitly interrupted
        if self.is_running(channel_id):
            if not interrupt and not wait_for_completion:
                q = self._queued_messages.setdefault(channel_id, [])
                self._queue_turn(channel_id, q,
                    {
                        "trigger_text": content,
                        "override_agent_id": override_agent_id,
                        "override_engine": override_engine,
                        "override_model": override_model,
                        "override_effort": override_effort,
                        "max_rounds_override": max_rounds_override,
                        "image_paths": image_paths or [],
                    }
                )
                await self.emit(
                    channel_id,
                    "status",
                    {
                        "running": True,
                        "queued_count": len(q),
                        "detail": f"当前发言进行中，已排队 {len(q)} 条补充消息...",
                    },
                )
                user_msg["meta"] = {**(user_msg.get("meta") or {}), "queued": True}
                return user_msg

            self.stop_channel(channel_id)
            prev_task = self._running_tasks.get(channel_id)
            if prev_task:
                try:
                    await asyncio.wait_for(prev_task, timeout=2.0)
                except Exception:
                    pass

        stop_ev = asyncio.Event()
        self._stop_events[channel_id] = stop_ev

        coro = self._run_discussion_loop(
            channel_id=channel_id,
            trigger_text=content,
            override_agent_id=override_agent_id,
            override_engine=override_engine,
            override_model=override_model,
            override_effort=override_effort,
            max_rounds_override=max_rounds_override,
            image_paths=image_paths or [],
            stop_ev=stop_ev,
        )
        running = asyncio.create_task(coro)
        self._running_tasks[channel_id] = running
        if wait_for_completion:
            await running

        return user_msg

    async def _execute_single_chat_turn(
        self,
        channel_id: str,
        ch: Any,
        agent: Any,
        ordered_members: list[Any],
        latest_text: str,
        trigger_text: str,
        override_engine: Optional[str],
        override_model: Optional[str],
        override_effort: Optional[str],
        image_paths: list[str],
        must_reply: bool = False,
        emit_stream: bool = True,
    ) -> dict[str, Any]:
        """Executes one agent chat turn, saves session & usage logs, and returns structured outcome."""
        sys_prompt, user_prompt, est_in = build_agent_prompt(
            channel_id=channel_id,
            agent_row=agent,
            peers=ordered_members,
            latest_user_or_trigger_text=latest_text,
            must_reply=must_reply,
        )

        engine_to_use = (
            override_engine if (override_engine is not None and override_engine != "") else agent["engine"]
        )
        model_to_use = (
            override_model if (override_model is not None and override_model != "") else agent["model"]
        )
        effort_to_use = override_effort or agent["reasoning_effort"] or "low"
        runner = get_runner(engine_to_use)

        allow_native = (
            bool(agent["allow_native_skills"])
            if "allow_native_skills" in agent.keys()
            else True
        )
        async with self._get_worker_lock(channel_id, agent["id"], engine_to_use):
            (
                prev_sess_id,
                last_synced_msg_id,
                prev_cum_in,
                prev_cum_out,
                prev_cum_cache,
                prev_tool_profile,
                prev_updated_at,
                prev_turn_in,
                prev_rules_hash,
            ) = self._get_session(channel_id, agent["id"], engine_to_use, scope="chat")
            # Solution 1: Auto-rotate bloated Claude sessions once Anthropic's 5-min prompt cache has expired.
            # Prefer exact last single-turn context size (`prev_turn_in`) over lifetime cumulative total.
            effective_prev_in = prev_turn_in if prev_turn_in > 0 else prev_cum_in
            if _should_rotate_claude_session(
                engine_to_use, model_to_use, prev_sess_id, effective_prev_in, prev_updated_at
            ):
                prev_sess_id = ""
                prev_cum_in = 0
                prev_cum_out = 0
                prev_cum_cache = 0
                prev_tool_profile = ""
                prev_rules_hash = ""
            delta_ctx, latest_msg_id = build_incremental_group_context(
                channel_id, last_synced_msg_id, exclude_agent_id=agent["id"]
            )
            if prev_sess_id:
                rules_delta, cur_rules_hash = build_resumed_rules_delta(
                    channel_id,
                    agent,
                    prev_rules_hash,
                    prev_updated_at,
                    exclude_pins_after_id=last_synced_msg_id if (ch["type"] != "dm" and delta_ctx) else 0,
                )
                rules_prefix = f"{rules_delta}\n\n" if rules_delta else ""
                if ch["type"] == "dm":
                    prompt_for_runner = f"{rules_prefix}{trigger_text}"
                elif delta_ctx:
                    if must_reply:
                        prompt_for_runner = (
                            f"{rules_prefix}{delta_ctx}\n\n"
                            f"老板直接点名了 {agent['name']}（{agent['role_title']}），请简明回应"
                            "（哪怕只有一句话确认或表态），本次禁止输出 [PASS]。"
                        )
                    else:
                        prompt_for_runner = (
                            f"{rules_prefix}{delta_ctx}\n\n"
                            f"请以 {agent['name']}（{agent['role_title']}）的身份，仅在有实质增量价值时简明回复；"
                            "若无需补充或已达成一致，请只输出 [PASS]。"
                        )
                else:
                    if must_reply:
                        prompt_for_runner = (
                            f"{rules_prefix}最新消息：{latest_text}\n\n"
                            f"老板直接点名了 {agent['name']}，请简明回应，本次禁止输出 [PASS]。"
                        )
                    else:
                        prompt_for_runner = (
                            f"{rules_prefix}最新消息：{latest_text}\n\n"
                            f"请以 {agent['name']} 的身份简明回复，无需补充则只输出 [PASS]。"
                        )
                est_in = estimate_tokens(prompt_for_runner)
            else:
                cur_rules_hash = compute_session_rules_state(channel_id, agent)["rules_hash"]
                prompt_for_runner = user_prompt

            stream_parts: list[str] = []
            last_stream_emit = 0.0

            async def _on_chat_stream(chunk: str) -> None:
                nonlocal last_stream_emit
                if not emit_stream:
                    return
                piece, replace_mode = _extract_chat_stream_preview(engine_to_use, chunk)
                if not piece:
                    return
                if replace_mode:
                    stream_parts.clear()
                    stream_parts.append(piece)
                else:
                    stream_parts.append(piece)
                now_m = time.monotonic()
                if now_m - last_stream_emit >= 0.12:
                    last_stream_emit = now_m
                    preview = "".join(stream_parts).strip()[-3500:]
                    if preview and preview != "[PASS]":
                        await self.emit(
                            channel_id,
                            "stream_chunk",
                            {
                                "agent_id": agent["id"],
                                "agent_name": agent["name"],
                                "content": preview,
                            },
                        )

            res = await runner.run(
                RunnerRequest(
                    prompt=prompt_for_runner,
                    system_prompt=sys_prompt,
                    mode="chat",
                    model=model_to_use,
                    reasoning_effort=effort_to_use,  # type: ignore[arg-type]
                    workdir=ch["workspace_path"] or "",
                    allow_native_skills=allow_native,
                    session_id=prev_sess_id,
                    session_tool_profile=prev_tool_profile,
                    persist_session=True,
                    images=image_paths,
                    capability_hint_text=trigger_text if (ch["type"] == "dm" or must_reply) else latest_text,
                    can_execute_code=bool(agent["can_execute_code"]),
                ),
                on_log=_on_chat_stream if emit_stream else None,
            )

            turn_in, turn_out, turn_cache, new_cum_in, new_cum_out, new_cum_cache = (
                self._compute_turn_usage(
                    res, est_in, prev_sess_id, prev_cum_in, prev_cum_out, prev_cum_cache
                )
            )

            if res.ok and res.session_id:
                self._save_session(
                    channel_id,
                    agent["id"],
                    engine_to_use,
                    res.session_id,
                    latest_msg_id,
                    new_cum_in,
                    new_cum_out,
                    new_cum_cache,
                    scope="chat",
                    tool_profile=getattr(res, "tool_profile_used", "") or "",
                    last_turn_in=turn_in,
                    rules_hash=cur_rules_hash,
                )
                await self.emit(channel_id, "session_updated", {"agent_id": agent["id"]})
                # Solution 1: Locked background AGY compact based on actual single-turn context (`turn_in`), with 120s cooldown
                now_mono = time.monotonic()
                last_c = self._last_compact_ts.get(res.session_id, 0.0)
                if (
                    engine_to_use == "antigravity"
                    and "claude" not in (model_to_use or "").lower()
                    and turn_in >= AGY_COMPACT_THRESHOLD_TOKENS
                    and (now_mono - last_c) >= 120.0
                ):
                    self._last_compact_ts[res.session_id] = now_mono
                    asyncio.create_task(
                        self._compact_agy_locked(
                            channel_id, agent["id"], engine_to_use, res.session_id
                        )
                    )

        with db_session() as conn:
            conn.execute(
                """
                INSERT INTO usage_logs (
                    channel_id, agent_id, engine, model, effort, mode,
                    est_input_tokens, est_output_tokens, cache_read_tokens,
                    duration_ms, created_at
                ) VALUES (?, ?, ?, ?, ?, 'chat', ?, ?, ?, ?, ?)
                """,
                (
                    channel_id,
                    agent["id"],
                    res.engine or engine_to_use,
                    res.model_used or model_to_use,
                    effort_to_use,
                    turn_in,
                    turn_out,
                    turn_cache,
                    res.duration_ms,
                    utc_now(),
                ),
            )

        return {
            "agent": agent,
            "res": res,
            "engine_to_use": engine_to_use,
            "model_to_use": model_to_use,
            "effort_to_use": effort_to_use,
            "turn_in": turn_in,
            "turn_out": turn_out,
            "turn_cache": turn_cache,
            "new_cum_in": new_cum_in,
            "new_cum_out": new_cum_out,
            "new_cum_cache": new_cum_cache,
            "latest_text": latest_text,
            "image_paths": image_paths,
            "must_reply": must_reply,
        }

    async def _finalize_chat_turn(
        self,
        channel_id: str,
        outcome: dict[str, Any],
        agent_map: dict[str, Any],
        ordered_members: list[Any],
    ) -> dict[str, Any]:
        """Persists agent reply or classified error, extracts tasks & mentions."""
        agent = outcome["agent"]
        res = outcome["res"]
        engine_to_use = outcome["engine_to_use"]
        model_to_use = outcome["model_to_use"]
        effort_to_use = outcome["effort_to_use"]

        if not res.ok:
            err_info = classify_cli_error(res.error or "未知错误", engine_to_use)
            err_content = f"[{agent['name']}] 调用失败（{err_info['title']}）：{err_info['hint']}"
            err_msg = self.insert_message(
                channel_id=channel_id,
                sender_type="system",
                sender_id="system",
                sender_name="System",
                content=err_content,
                meta={
                    "is_error": True,
                    "error_kind": err_info["kind"],
                    "error_title": err_info["title"],
                    "error_hint": err_info["hint"],
                    "raw_error": err_info["raw"],
                    "failed_agent_id": agent["id"],
                    "failed_agent_name": agent["name"],
                    "failed_engine": engine_to_use,
                    "trigger_text": outcome["latest_text"],
                    "image_paths": outcome["image_paths"],
                },
            )
            await self.emit(channel_id, "message", {"message": err_msg})
            return {"status": "failed", "message": err_msg, "mentions": [], "reply_text": ""}

        reply_text = (res.output or "").strip()
        if reply_text == "[PASS]" or reply_text.upper() == "PASS":
            if outcome["must_reply"]:
                reply_text = "收到。"
            else:
                return {"status": "pass", "message": None, "mentions": [], "reply_text": ""}

        created_task_id: Optional[str] = None
        clean_reply = reply_text
        task_targets: list[str] = []
        for match in _TASK_ASSIGN_RE.finditer(reply_text):
            try:
                payload = json.loads(match.group(1))
                to_id = str(payload.get("to") or "coder").strip()
                if to_id not in agent_map:
                    to_id = ordered_members[0]["id"]
                title = str(payload.get("title") or "未命名协作任务").strip()
                desc = str(payload.get("description") or "").strip()
                raw_deps = payload.get("depends_on")
                deps = [str(d).strip() for d in raw_deps] if isinstance(raw_deps, list) else []
                task_rec = self.create_task_record(
                    channel_id=channel_id,
                    title=title,
                    description=desc,
                    assigned_by_agent_id=agent["id"],
                    assigned_to_agent_id=to_id,
                    depends_on=deps,
                )
                created_task_id = task_rec["id"]
                await self.emit(channel_id, "task_created", {"task": task_rec})
                if to_id != agent["id"] and to_id not in task_targets:
                    task_targets.append(to_id)
            except Exception:
                pass
        clean_reply = _TASK_ASSIGN_RE.sub("", clean_reply).strip() or reply_text

        msg_rec = self.insert_message(
            channel_id=channel_id,
            sender_type="agent",
            sender_id=agent["id"],
            sender_name=agent["name"],
            content=clean_reply,
            model_used=res.model_used or model_to_use,
            effort_used=effort_to_use,
            est_input_tokens=outcome["turn_in"],
            est_output_tokens=outcome["turn_out"],
            cache_read_tokens=outcome["turn_cache"],
            task_id=created_task_id,
        )
        # Keep `last_synced_msg_id` at the pre-run snapshot saved in `_execute_single_chat_turn`
        # so parallel peers' replies & queued messages inserted mid-turn are never skipped!
        await self.emit(channel_id, "message", {"message": msg_rec})

        mentions = [
            mid for mid in self._parse_mentions(clean_reply, ordered_members) if mid != agent["id"]
        ]
        return {
            "status": "replied",
            "message": msg_rec,
            "mentions": mentions,
            "task_targets": task_targets,
            "reply_text": clean_reply,
        }

    async def retry_failed_message(
        self,
        channel_id: str,
        msg_id: int,
        override_engine: Optional[str] = None,
        override_model: Optional[str] = None,
        override_effort: Optional[str] = None,
        wait_for_completion: bool = True,
    ) -> dict[str, Any]:
        """Retries ONLY the single failed agent recorded on a system error message, registered so Stop cancels it."""
        if self.is_running(channel_id):
            raise ValueError("当前频道正在执行中，请先停止或等待当前轮次完成后再重试")

        with db_session() as conn:
            err_row = conn.execute(
                "SELECT * FROM messages WHERE channel_id = ? AND id = ?",
                (channel_id, msg_id),
            ).fetchone()
            if not err_row:
                raise ValueError("Error message not found")
            err_msg = enrich_message_row(err_row)
            ch = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
            if not ch:
                raise ValueError("Channel not found")
            member_ids: list[str] = json.loads(ch["member_agent_ids_json"] or "[]")
            if ch["type"] == "dm" and ch["dm_agent_id"]:
                member_ids = [ch["dm_agent_id"]]
            placeholders = ",".join("?" for _ in member_ids) if member_ids else "''"
            agent_rows = (
                conn.execute(
                    f"SELECT * FROM agents WHERE id IN ({placeholders})", member_ids
                ).fetchall()
                if member_ids
                else []
            )
            prev_user = conn.execute(
                "SELECT content, meta_json FROM messages WHERE channel_id = ? AND sender_type = 'user' AND id < ? ORDER BY id DESC LIMIT 1",
                (channel_id, msg_id),
            ).fetchone()

        agent_map = {r["id"]: r for r in agent_rows}
        ordered_members = [agent_map[mid] for mid in member_ids if mid in agent_map]
        meta = err_msg.get("meta") or {}
        target_id = str(meta.get("failed_agent_id") or "").strip()
        if not target_id or target_id not in agent_map:
            m = re.match(r"^\[([^\]]+)\]", err_msg["content"] or "")
            if m:
                fname = m.group(1).strip().lower()
                for ag in ordered_members:
                    if ag["name"].strip().lower() == fname:
                        target_id = ag["id"]
                        break
        if not target_id or target_id not in agent_map:
            if not ordered_members:
                raise ValueError("No member agent available to retry")
            target_id = ordered_members[0]["id"]

        agent = agent_map[target_id]
        trigger_text = str(meta.get("trigger_text") or "").strip()
        image_paths = meta.get("image_paths") if isinstance(meta.get("image_paths"), list) else []
        if not trigger_text and prev_user:
            trigger_text = prev_user["content"] or ""
            try:
                pmeta = json.loads(prev_user["meta_json"] or "{}")
                if not image_paths and isinstance(pmeta.get("image_paths"), list):
                    image_paths = pmeta["image_paths"]
            except Exception:
                pass

        stop_ev = asyncio.Event()
        self._stop_events[channel_id] = stop_ev

        async def _run_retry() -> dict[str, Any]:
            result_msg = err_msg
            await self.emit(channel_id, "status", {"running": True, "detail": f"正在重试 {agent['name']}..."})
            await self.emit(
                channel_id,
                "typing",
                {"agent_id": agent["id"], "agent_name": agent["name"], "round": 1},
            )
            try:
                outcome = await self._execute_single_chat_turn(
                    channel_id=channel_id,
                    ch=ch,
                    agent=agent,
                    ordered_members=ordered_members,
                    latest_text=trigger_text or "请重试上一轮回复。",
                    trigger_text=trigger_text or "请重试上一轮回复。",
                    override_engine=override_engine,
                    override_model=override_model,
                    override_effort=override_effort,
                    image_paths=image_paths,
                    must_reply=True,
                    emit_stream=True,
                )
                if stop_ev.is_set():
                    return err_msg
                fin = await self._finalize_chat_turn(channel_id, outcome, agent_map, ordered_members)
                if fin["status"] == "replied":
                    with db_session() as conn:
                        conn.execute(
                            "DELETE FROM messages WHERE channel_id = ? AND id = ?",
                            (channel_id, msg_id),
                        )
                    await self.emit(channel_id, "message_deleted", {"message_id": msg_id})
                result_msg = fin["message"] or err_msg

                # Drain any messages queued by Boss or MCP while this retry was running
                while not stop_ev.is_set():
                    q = self._queued_messages.get(channel_id)
                    if not q:
                        break
                    queued = q.pop(0)
                    await self.emit(
                        channel_id,
                        "status",
                        {
                            "running": True,
                            "queued_count": len(q),
                            "detail": "正在处理排队中的补充消息...",
                        },
                    )
                    await self._run_single_discussion_cycle(
                        channel_id=channel_id,
                        trigger_text=queued["trigger_text"],
                        override_agent_id=queued["override_agent_id"],
                        override_engine=queued["override_engine"],
                        override_model=queued["override_model"],
                        override_effort=queued["override_effort"],
                        max_rounds_override=queued["max_rounds_override"],
                        image_paths=queued["image_paths"],
                        stop_ev=stop_ev,
                    )
                    self._ack_turn(queued)
                return result_msg
            except asyncio.CancelledError:
                return err_msg
            finally:
                cur_task = asyncio.current_task()
                active_task = self._running_tasks.get(channel_id)
                is_current = (self._stop_events.get(channel_id) is stop_ev) and (
                    active_task is None or active_task is cur_task
                )
                if is_current:
                    self._queued_messages.pop(channel_id, None)
                    self._running_tasks.pop(channel_id, None)
                    await self.emit(channel_id, "status", {"running": False, "queued_count": 0, "detail": "idle"})

        task = asyncio.create_task(_run_retry())
        self._running_tasks[channel_id] = task
        if wait_for_completion:
            return await task
        return err_msg

    async def _run_discussion_loop(
        self,
        channel_id: str,
        trigger_text: str,
        override_agent_id: Optional[str],
        override_engine: Optional[str],
        override_model: Optional[str],
        override_effort: Optional[str],
        max_rounds_override: Optional[int],
        image_paths: list[str],
        stop_ev: asyncio.Event,
    ) -> None:
        await self.emit(channel_id, "status", {"running": True, "queued_count": self.get_queue_size(channel_id), "detail": "Agents 思考中..."})
        pending_turn: Optional[dict[str, Any]] = {
            "trigger_text": trigger_text,
            "override_agent_id": override_agent_id,
            "override_engine": override_engine,
            "override_model": override_model,
            "override_effort": override_effort,
            "max_rounds_override": max_rounds_override,
            "image_paths": image_paths,
        }
        try:
            while pending_turn is not None and not stop_ev.is_set():
                current_turn = pending_turn
                cur_trigger = pending_turn["trigger_text"]
                cur_override_agent = pending_turn["override_agent_id"]
                cur_override_engine = pending_turn["override_engine"]
                cur_override_model = pending_turn["override_model"]
                cur_override_effort = pending_turn["override_effort"]
                cur_max_rounds_override = pending_turn["max_rounds_override"]
                cur_image_paths = pending_turn["image_paths"]
                pending_turn = None

                await self._run_single_discussion_cycle(
                    channel_id=channel_id,
                    trigger_text=cur_trigger,
                    override_agent_id=cur_override_agent,
                    override_engine=cur_override_engine,
                    override_model=cur_override_model,
                    override_effort=cur_override_effort,
                    max_rounds_override=cur_max_rounds_override,
                    image_paths=cur_image_paths,
                    stop_ev=stop_ev,
                )

                self._ack_turn(current_turn)
                # Drain any messages queued by the boss while agents were busy
                q = self._queued_messages.get(channel_id)
                if q and not stop_ev.is_set():
                    pending_turn = q.pop(0)
                    await self.emit(
                        channel_id,
                        "status",
                        {
                            "running": True,
                            "queued_count": len(q),
                            "detail": "正在处理排队中的补充消息...",
                        },
                    )
        except asyncio.CancelledError:
            pass
        finally:
            cur_task = asyncio.current_task()
            active_task = self._running_tasks.get(channel_id)
            is_current = (self._stop_events.get(channel_id) is stop_ev) and (
                active_task is None or active_task is cur_task
            )
            if is_current:
                self._queued_messages.pop(channel_id, None)
                self._running_tasks.pop(channel_id, None)
                await self.emit(channel_id, "status", {"running": False, "queued_count": 0, "detail": "idle"})

    async def _run_single_discussion_cycle(
        self,
        channel_id: str,
        trigger_text: str,
        override_agent_id: Optional[str],
        override_engine: Optional[str],
        override_model: Optional[str],
        override_effort: Optional[str],
        max_rounds_override: Optional[int],
        image_paths: list[str],
        stop_ev: asyncio.Event,
    ) -> None:
        with db_session() as conn:
            ch = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
            if not ch:
                return
            member_ids: list[str] = json.loads(ch["member_agent_ids_json"] or "[]")
            if ch["type"] == "dm" and ch["dm_agent_id"]:
                member_ids = [ch["dm_agent_id"]]
            placeholders = ",".join("?" for _ in member_ids) if member_ids else "''"
            agent_rows = (
                conn.execute(
                    f"SELECT * FROM agents WHERE id IN ({placeholders})", member_ids
                ).fetchall()
                if member_ids
                else []
            )

        agent_map = {r["id"]: r for r in agent_rows}
        ordered_members = [agent_map[mid] for mid in member_ids if mid in agent_map]
        if not ordered_members:
            return

        max_rounds = 1 if ch["type"] == "dm" else int(max_rounds_override or ch["max_rounds"] or 4)
        mentioned = self._parse_mentions(trigger_text, ordered_members)
        direct_calls = (
            []
            if (override_agent_id or mentioned or ch["type"] != "group")
            else self._parse_name_calls(trigger_text, ordered_members)
        )
        is_targeted = bool(override_agent_id or mentioned or direct_calls)
        orch_cfg = self._get_orchestrator_config()
        use_llm_router = (
            ch["type"] == "group"
            and orch_cfg.get("mode") == "llm"
            and not is_targeted
        )
        single_owner_mode = False
        # Explicit @mentions in the message text always win over a stale dropdown override_agent_id
        if mentioned:
            speaker_queue = mentioned
        elif override_agent_id and override_agent_id in agent_map:
            speaker_queue = [override_agent_id]
        elif direct_calls:
            speaker_queue = direct_calls
        elif ch["type"] == "group" and not use_llm_router and not _prompt_has_all_call(trigger_text):
            # Solution 2: Zero-token duty-based pre-routing to single best owner (eliminates ~25% [PASS] waste)
            best_owner = _pick_best_owner_agent(trigger_text, ordered_members)
            speaker_queue = [best_owner] if best_owner else [ordered_members[0]["id"]]
            single_owner_mode = True
        else:
            speaker_queue = [m["id"] for m in ordered_members]

        last_speaker: Optional[str] = None
        failed_agents: set[str] = set()
        consecutive_passes = 0
        effective_replies = 0
        safety_cap = max_rounds + max(2, len(ordered_members))
        latest_text = trigger_text

        # Parallel Round 0 when Boss explicitly @mentions / calls 2+ agents at once
        if (
            ch["type"] == "group"
            and is_targeted
            and len(speaker_queue) > 1
            and not stop_ev.is_set()
        ):
            batch_ids = [aid for aid in speaker_queue[:max_rounds] if aid in agent_map]
            speaker_queue = speaker_queue[len(batch_ids) :]
            batch_names = "、".join(agent_map[aid]["name"] for aid in batch_ids)
            await self.emit(
                channel_id,
                "typing",
                {
                    "agent_id": batch_ids[0],
                    "agent_name": f"{batch_names}（并行思考中）",
                    "round": 1,
                },
            )
            raw_outcomes = await asyncio.gather(
                *[
                    self._execute_single_chat_turn(
                        channel_id=channel_id,
                        ch=ch,
                        agent=agent_map[aid],
                        ordered_members=ordered_members,
                        latest_text=latest_text,
                        trigger_text=trigger_text,
                        override_engine=override_engine,
                        override_model=override_model,
                        override_effort=override_effort,
                        image_paths=image_paths,
                        must_reply=True,
                        emit_stream=False,
                    )
                    for aid in batch_ids
                ],
                return_exceptions=True,
            )
            outcomes: list[dict[str, Any]] = []
            for aid, item in zip(batch_ids, raw_outcomes):
                if isinstance(item, asyncio.CancelledError):
                    raise item
                if isinstance(item, BaseException):
                    ag = agent_map[aid]
                    eng = (
                        override_engine
                        if (override_engine is not None and override_engine != "")
                        else ag["engine"]
                    )
                    mod = (
                        override_model
                        if (override_model is not None and override_model != "")
                        else ag["model"]
                    )
                    eff = override_effort or ag["reasoning_effort"] or "low"
                    outcomes.append(
                        {
                            "agent": ag,
                            "res": RunnerResult(
                                ok=False,
                                output="",
                                engine=eng,
                                model_used=mod,
                                effort_used=eff,
                                error=f"并发调用异常: {item}",
                            ),
                            "engine_to_use": eng,
                            "model_to_use": mod,
                            "effort_to_use": eff,
                            "turn_in": 0,
                            "turn_out": 0,
                            "turn_cache": 0,
                            "new_cum_in": 0,
                            "new_cum_out": 0,
                            "new_cum_cache": 0,
                            "latest_text": latest_text,
                            "image_paths": image_paths,
                            "must_reply": True,
                        }
                    )
                else:
                    outcomes.append(item)
            for out in outcomes:
                if stop_ev.is_set():
                    break
                fin = await self._finalize_chat_turn(channel_id, out, agent_map, ordered_members)
                aid = out["agent"]["id"]
                last_speaker = aid
                if fin["status"] == "failed":
                    failed_agents.add(aid)
                elif fin["status"] == "replied":
                    effective_replies += 1
                    latest_text = fin["reply_text"]
                    for tid in fin.get("task_targets", []):
                        if tid not in speaker_queue and tid not in batch_ids:
                            speaker_queue.insert(0, tid)
                    for mid in fin["mentions"]:
                        if mid not in speaker_queue and mid not in batch_ids:
                            speaker_queue.append(mid)
            if not speaker_queue or effective_replies >= max_rounds or stop_ev.is_set():
                return

        for round_idx in range(safety_cap):
            if stop_ev.is_set() or effective_replies >= max_rounds:
                break

            if not speaker_queue:
                if is_targeted or single_owner_mode:
                    break
                if not use_llm_router and effective_replies >= 1:
                    # Solution 2: Natural convergence — stop cleanly instead of probing peers just for [PASS]
                    break
                healthy_members = [m for m in ordered_members if m["id"] not in failed_agents]
                if not healthy_members:
                    break
                if use_llm_router:
                    picked = await self._pick_next_speaker_with_orchestrator(
                        channel_id, healthy_members, last_speaker, latest_text, orch_cfg
                    )
                    if picked == "STOP":
                        break
                    if picked and picked not in failed_agents:
                        speaker_queue = [picked]
                if not speaker_queue:
                    speaker_queue = [m["id"] for m in healthy_members if m["id"] != last_speaker]
                    if not speaker_queue:
                        speaker_queue = [healthy_members[0]["id"]]
            elif use_llm_router and round_idx == 0:
                picked = await self._pick_next_speaker_with_orchestrator(
                    channel_id, ordered_members, None, latest_text, orch_cfg
                )
                if picked == "STOP":
                    break
                if picked:
                    speaker_queue = [picked]

            next_id = speaker_queue.pop(0)
            if next_id in failed_agents:
                continue
            if next_id == last_speaker and len(ordered_members) > 1 and speaker_queue:
                speaker_queue.append(next_id)
                next_id = speaker_queue.pop(0)

            agent = agent_map.get(next_id)
            if not agent:
                continue
            last_speaker = next_id

            await self.emit(
                channel_id,
                "typing",
                {"agent_id": agent["id"], "agent_name": agent["name"], "round": round_idx + 1},
            )

            must_reply = bool((is_targeted and round_idx == 0) or ch["type"] == "dm")
            outcome = await self._execute_single_chat_turn(
                channel_id=channel_id,
                ch=ch,
                agent=agent,
                ordered_members=ordered_members,
                latest_text=latest_text,
                trigger_text=trigger_text,
                override_engine=override_engine,
                override_model=override_model,
                override_effort=override_effort,
                image_paths=image_paths if round_idx == 0 else [],
                must_reply=must_reply,
                emit_stream=True,
            )
            fin = await self._finalize_chat_turn(channel_id, outcome, agent_map, ordered_members)

            if fin["status"] == "failed":
                failed_agents.add(agent["id"])
                if len(failed_agents) >= len(ordered_members):
                    break
                continue

            if fin["status"] == "pass":
                consecutive_passes += 1
                healthy_cnt = max(1, len(ordered_members) - len(failed_agents))
                if consecutive_passes >= healthy_cnt or (
                    effective_replies >= healthy_cnt and consecutive_passes >= 1
                ):
                    break
                continue

            consecutive_passes = 0
            effective_replies += 1
            latest_text = fin["reply_text"]
            for tid in fin.get("task_targets", []):
                if tid not in speaker_queue:
                    speaker_queue.insert(0, tid)
            for mid in fin["mentions"]:
                if mid not in speaker_queue:
                    speaker_queue.append(mid)
        else:
            if max_rounds > 1 and ch["type"] == "group":
                end_text = f"群内自由讨论已满 {max_rounds} 条上限，已自动暂停。"
                asyncio.create_task(
                    notify_external_webhooks(
                        "round_end",
                        "群讨论达到上限",
                        end_text,
                        channel_name=ch["name"],
                    )
                )

    async def execute_task_worker(
        self,
        task_id: str,
        override_model: Optional[str] = None,
        override_effort: Optional[str] = None,
        persistent_mode: bool = False,
        max_iterations: int = 5,
        force: bool = False,
        mission_owner: str = "",
    ) -> dict[str, Any]:
        run_id = uuid.uuid4().hex
        with db_session() as conn:
            task = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
            if not task:
                raise ValueError(f"Task {task_id} not found")
            ch = conn.execute("SELECT * FROM channels WHERE id = ?", (task["channel_id"],)).fetchone()
            agent = conn.execute("SELECT * FROM agents WHERE id = ?", (task["assigned_to_agent_id"],)).fetchone()
            if not ch or not agent:
                raise ValueError("Channel or target agent missing")
            if task["mission_id"] != mission_owner:
                raise ValueError("请从托管审批流程操作")
            if mission_owner:
                m = conn.execute("SELECT status FROM missions WHERE id=?", (mission_owner,)).fetchone()
                pending = conn.execute("""SELECT 1 FROM mission_checkpoints WHERE mission_id=? AND status='pending'
                        AND (task_id=? OR (blocking=1 AND COALESCE(task_id,'')=''))""", (mission_owner,task_id)).fetchone()
                if not m or m["status"] != "running" or pending or task["status"] != "todo":
                    raise ValueError("托管任务尚未获得调度许可")
            if task["race_outcome"] == "archived":
                raise ValueError("该方案已归档")
            if task_id in self._running_work_tasks or task["status"] in ("done", "running"):
                raise ValueError("任务已完成或正在运行")

        if not force:
            unmet = self.get_unmet_dependencies(task_id)
            if unmet:
                desc = ", ".join(f"{d['title']}({d['status']})" for d in unmet)
                raise ValueError(f"前置依赖任务尚未完成: {desc}")

        workspace_path = ch["workspace_path"] or ""
        if not workspace_path:
            raise ValueError("当前群未绑定本地项目目录，请先在成果空间页面配置 workspace_path")

        self._active_task_ids.add(task_id)
        cur_work_task = asyncio.current_task()
        if cur_work_task is not None:
            self._running_work_tasks[task_id] = cur_work_task
        try:
            async with self._get_git_lock(workspace_path):
                branch_name, worktree_path = delivery.prepare(task, workspace_path)
            model_to_use = override_model if (override_model is not None and override_model != "") else agent["model"]
            effort_to_use = override_effort or agent["reasoning_effort"] or "medium"
            now = utc_now()

            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE tasks
                    SET status = 'running', branch_name = ?, worktree_path = ?,
                        engine_used = ?, model_used = ?, effort_used = ?,
                        cli_logs = '', updated_at = ?
                    WHERE id = ?
                    """,
                    (branch_name, worktree_path, agent["engine"], model_to_use, effort_to_use, now, task_id),
                )
                running_row = _enrich_task_row(conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())

            await self.emit(task["channel_id"], "task_updated", {"task": running_row})

            log_buffer: list[str] = []

            async def _on_log(line: str) -> None:
                log_buffer.append(line)
                await self.emit(
                    task["channel_id"],
                    "task_log",
                    {"task_id": task_id, "line": line},
                )

            allow_native = (
                bool(agent["allow_native_skills"])
                if "allow_native_skills" in agent.keys()
                else True
            )
            sandbox_mode = ch["sandbox_mode"] if "sandbox_mode" in ch.keys() else "local_worktree"
            try:
                configured_gates: list[dict[str, Any]] = json.loads(
                    (ch["quality_gates_json"] if "quality_gates_json" in ch.keys() else "[]") or "[]"
                )
            except Exception:
                configured_gates = []
            runner = get_runner(agent["engine"])

            task_stop_ev = asyncio.Event()
            self._task_stop_events[task_id] = task_stop_ev
            total_iters = max(1, min(int(max_iterations), 12)) if persistent_mode else 1

            candidate = ""
            res = None
            git_diff = ""
            gate_results: list[dict[str, Any]] = []
            gates_ok = True
            last_gate_failure = ""
            final_logs_parts: list[str] = []
            total_turn_in = 0
            total_turn_out = 0
            total_turn_cache = 0
            total_duration = 0
            iters_done = 0
            stopped_by_user = False
            injected_comment_sigs: set[str] = set()

            work_scope = f"work:{task_id}"
            async with self._get_worker_lock(task["channel_id"], agent["id"], agent["engine"]):
                (
                    prev_session_id,
                    last_synced_msg_id,
                    prev_cum_in,
                    prev_cum_out,
                    prev_cum_cache,
                    prev_tool_profile,
                    prev_updated_at,
                    prev_turn_in,
                    prev_rules_hash,
                ) = self._get_session(task["channel_id"], agent["id"], agent["engine"], scope=work_scope)
                effective_prev_in = prev_turn_in if prev_turn_in > 0 else prev_cum_in
                if _should_rotate_claude_session(
                    agent["engine"],
                    model_to_use,
                    prev_session_id,
                    effective_prev_in,
                    prev_updated_at,
                    hard_rotate_tokens=CLAUDE_WORK_HARD_ROTATE_TOKENS,
                ):
                    prev_session_id = ""
                    prev_cum_in = 0
                    prev_cum_out = 0
                    prev_cum_cache = 0
                    prev_tool_profile = ""
                    prev_rules_hash = ""
                delta_ctx, latest_msg_id = build_incremental_group_context(
                    task["channel_id"], last_synced_msg_id, exclude_agent_id=agent["id"]
                )
                delta_block = f"{delta_ctx}\n\n" if delta_ctx else ""
                if prev_session_id:
                    work_rules_delta, work_rules_hash = build_resumed_rules_delta(
                        task["channel_id"],
                        agent,
                        prev_rules_hash,
                        prev_updated_at,
                        exclude_pins_after_id=last_synced_msg_id if delta_ctx else 0,
                        workspace_path=workspace_path,
                    )
                    work_rules_block = f"{work_rules_delta}\n\n" if work_rules_delta else ""
                    spec_block = ""  # Handled via `work_rules_delta` (0 tokens when SPEC unchanged; compact diff when changed)
                    work_sys_prompt = agent["system_prompt"]
                else:
                    spec_ctx = get_spec_context_for_work(workspace_path, max_chars=2**31)
                    spec_block = f"{spec_ctx}\n\n" if spec_ctx else ""
                    work_rules_state = compute_session_rules_state(
                        task["channel_id"], agent, workspace_path=workspace_path
                    )
                    work_rules_hash = work_rules_state["rules_hash"]
                    work_rules_block = (
                        f"{work_rules_state['pin_block']}\n\n" if work_rules_state["pin_block"] else ""
                    )
                    work_sys_prompt = (
                        f"{agent['system_prompt']}\n\n{work_rules_state['memory_block']}"
                        if work_rules_state["memory_block"]
                        else agent["system_prompt"]
                    )

                try:
                    for iter_idx in range(1, total_iters + 1):
                        if task_stop_ev.is_set():
                            stopped_by_user = True
                            break

                        iters_done = iter_idx
                        if iter_idx == 1:
                            persistent_note = (
                                "\n\n【持续自主模式已开启】请在编辑代码后务必运行测试/构建验证；"
                                "仅当所有目标与验证全部通过时在最后一行输出 `[TASK_DONE]`；"
                                "若仍有未解决问题需要继续迭代，请在最后一行输出 `[CONTINUE]` 并说明下一步。"
                                if persistent_mode
                                else ""
                            )
                            unresolved_comments: list[dict[str, Any]] = []
                            try:
                                raw_rc = json.loads(
                                    (task["review_comments_json"] if "review_comments_json" in task.keys() else "[]")
                                    or "[]"
                                )
                                if isinstance(raw_rc, list):
                                    unresolved_comments = [
                                        c for c in raw_rc if isinstance(c, dict) and not c.get("resolved")
                                    ]
                            except Exception:
                                unresolved_comments = []
                            review_feedback_block = ""
                            if unresolved_comments:
                                lines_fb = ["【行级 Diff 审查打回批注 — 请优先逐条精准修复】"]
                                for idx_c, c in enumerate(unresolved_comments[:25], 1):
                                    injected_comment_sigs.add(_comment_sig(c))
                                    f_name = str(c.get("file") or "").strip()
                                    l_no = int(c.get("line") or 0)
                                    side = str(c.get("side") or "new")
                                    snip = str(c.get("code_snippet") or "").strip()
                                    body = str(c.get("comment") or "").strip()
                                    if f_name == "(summary)":
                                        loc = "总体修改要求"
                                    else:
                                        loc = f"{f_name}:L{l_no} ({side})" if l_no > 0 else f_name
                                    snip_part = f" | 代码: `{snip[:120]}`" if snip else ""
                                    lines_fb.append(f"{idx_c}. {loc}{snip_part}\n   修改要求: {body}")
                                review_feedback_block = "\n".join(lines_fb) + "\n\n"
                            iter_prompt = (
                                f"{work_rules_block}"
                                f"{spec_block}"
                                f"{delta_block}"
                                f"{review_feedback_block}"
                                f"【工程任务单 {task_id}】\n"
                                f"标题: {task['title']}\n"
                                f"详细要求:\n{task['description']}\n\n"
                                f"工作目录 (Git Worktree 分支 {branch_name}): {worktree_path}\n"
                                "请在当前工作目录内直接修改/创建代码文件，并运行相关测试或构建验证。最后用精炼中文总结修改内容、验证结果与风险。"
                                f"{persistent_note}"
                            )
                            est_in = estimate_tokens(iter_prompt) + (
                                0 if prev_session_id else estimate_tokens(work_sys_prompt)
                            )
                        else:
                            banner = f"\n--- [持续模式 第 {iter_idx}/{total_iters} 轮] 继续自查与推进 ---"
                            await _on_log(banner)
                            final_logs_parts.append(banner)
                            gate_fail_block = (
                                f"\n【零 Token 门禁拦截报错（请优先修复此错误）】\n{last_gate_failure[:1200]}\n"
                                if last_gate_failure
                                else ""
                            )
                            status_summary = _extract_git_status_summary(git_diff, max_chars=900)
                            iter_prompt = (
                                f"【持续模式第 {iter_idx}/{total_iters} 轮自查】\n"
                                f"{gate_fail_block}"
                                f"当前工作区已变更文件清单（完整代码已在会话内，按需查看）：\n{status_summary}\n\n"
                                "请检查并修复上述报错、未实现要点或遗漏边界；"
                                "全部验收通过后请在末尾输出 `[TASK_DONE]`，否则输出 `[CONTINUE]` 并简述原因。"
                            )
                            est_in = estimate_tokens(iter_prompt)

                        res = await runner.run(
                            RunnerRequest(
                                prompt=iter_prompt,
                                system_prompt=work_sys_prompt,
                                mode="work",
                                model=model_to_use,
                                reasoning_effort=effort_to_use,  # type: ignore[arg-type]
                                workdir=worktree_path,
                                timeout_sec=0,
                                allow_native_skills=allow_native,
                                session_id=prev_session_id,
                                session_tool_profile=prev_tool_profile,
                                persist_session=True,
                                remote_agent=(sandbox_mode == "remote_sandbox"),
                                mcp_url=get_hub_mcp_url(),
                            ),
                            on_log=_on_log,
                        )

                        turn_in, turn_out, turn_cache, new_cum_in, new_cum_out, new_cum_cache = (
                            self._compute_turn_usage(
                                res, est_in, prev_session_id, prev_cum_in, prev_cum_out, prev_cum_cache
                            )
                        )
                        total_duration += res.duration_ms or 0
                        total_turn_in += turn_in
                        total_turn_out += turn_out
                        total_turn_cache += turn_cache

                        if res.ok and res.session_id:
                            prev_session_id = res.session_id
                            prev_cum_in, prev_cum_out, prev_cum_cache = new_cum_in, new_cum_out, new_cum_cache
                            if getattr(res, "tool_profile_used", ""):
                                prev_tool_profile = res.tool_profile_used
                            self._save_session(
                                task["channel_id"],
                                agent["id"],
                                agent["engine"],
                                res.session_id,
                                latest_msg_id,
                                new_cum_in,
                                new_cum_out,
                                new_cum_cache,
                                scope=work_scope,
                                tool_profile=prev_tool_profile,
                                last_turn_in=turn_in,
                                rules_hash=work_rules_hash,
                            )
                            await self.emit(
                                task["channel_id"],
                                "session_updated",
                                {"agent_id": agent["id"], "session_id": res.session_id},
                            )
                            # Locked background AGY compaction in work scope (waits for worker lock release)
                            now_mono = time.monotonic()
                            last_c = self._last_compact_ts.get(res.session_id, 0.0)
                            if (
                                agent["engine"] == "antigravity"
                                and "claude" not in (model_to_use or "").lower()
                                and turn_in >= AGY_COMPACT_THRESHOLD_TOKENS
                                and (now_mono - last_c) >= 120.0
                            ):
                                self._last_compact_ts[res.session_id] = now_mono
                                asyncio.create_task(
                                    self._compact_agy_locked(
                                        task["channel_id"], agent["id"], agent["engine"], res.session_id
                                    )
                                )

                        with db_session() as conn:
                            conn.execute(
                                """
                                INSERT INTO usage_logs (
                                    channel_id, agent_id, engine, model, effort, mode,
                                    est_input_tokens, est_output_tokens, cache_read_tokens,
                                    duration_ms, created_at, mission_id, task_id, run_id
                                ) VALUES (?, ?, ?, ?, ?, 'work', ?, ?, ?, ?, ?, ?, ?, ?)
                                """,
                                (
                                    task["channel_id"],
                                    agent["id"],
                                    res.engine or agent["engine"],
                                    res.model_used or model_to_use,
                                    effort_to_use,
                                    turn_in,
                                    turn_out,
                                    turn_cache,
                                    res.duration_ms,
                                    utc_now(), mission_owner, task_id, run_id,
                                ),
                            )

                        if res.logs:
                            final_logs_parts.append(res.logs)
                        if res.error:
                            final_logs_parts.append(f"[ERROR] {res.error}")

                        if not res.ok:
                            git_diff = capture_worktree_diff(worktree_path, workspace_path)
                            break

                        candidate = delivery.freeze(workspace_path, branch_name, worktree_path)
                        git_diff = capture_worktree_diff(worktree_path, workspace_path)
                        sb_ok, sb_out = True, ""
                        if sandbox_mode == "docker_sandbox":
                            sb_ok, sb_out = await run_docker_check(
                                worktree_path,
                                image=ch["sandbox_image"] if "sandbox_image" in ch.keys() else "python:3.12-slim",
                            )
                            final_logs_parts.append(f"\n[Docker Sandbox ok={sb_ok}]\n{sb_out}")
                        elif sandbox_mode == "remote_sandbox":
                            endpoint = ch["sandbox_endpoint"] if "sandbox_endpoint" in ch.keys() else ""
                            if not endpoint:
                                sb_ok, sb_out = False, "未配置远程检查地址"
                            else:
                                sb_ok, sb_out = await dispatch_remote_sandbox(
                                    endpoint,
                                    {"task_id": task_id, "branch": branch_name, "diff_len": len(git_diff)},
                                )
                                final_logs_parts.append(f"\n[Remote Sandbox ok={sb_ok}]\n{sb_out}")

                        if not sb_ok:
                            gates_ok, gate_results = False, []
                            last_gate_failure = "沙箱检查失败：" + sb_out
                            final_logs_parts.append(last_gate_failure)
                            break
                        if configured_gates:
                            gates_ok, gate_results, last_gate_failure = await run_quality_gates(
                                worktree_path, configured_gates
                            )
                            gate_summary = " | ".join(
                                f"{'PASS' if g['ok'] else 'FAIL'} {g['level']}:{g['name']}"
                                for g in gate_results
                            )
                            gate_log = f"\n[质量门禁] {gate_summary}"
                            if not gates_ok and last_gate_failure:
                                gate_log += f"\n{last_gate_failure}"
                            await _on_log(gate_log)
                            final_logs_parts.append(gate_log)
                        else:
                            gates_ok = True
                            gate_results = []
                            last_gate_failure = ""

                        if gates_ok:
                            delivery.ensure_clean(worktree_path, candidate)
                        if not persistent_mode or (res.output.rstrip().endswith("[TASK_DONE]") and gates_ok):
                            break
                except asyncio.CancelledError:
                    if task_stop_ev.is_set():
                        stopped_by_user = True
                        final_logs_parts.append("\n[STOPPED] 用户已手动停止任务执行。")
                    else:
                        raise
                finally:
                    self._task_stop_events.pop(task_id, None)

            if persistent_mode and res and not res.output.rstrip().endswith("[TASK_DONE]"):
                gates_ok = False
                last_gate_failure = last_gate_failure or "持续模式未确认完成，已停止，请检查后续跑"
                final_logs_parts.append(last_gate_failure)
            new_status = "in_review" if (not stopped_by_user and res and res.ok and gates_ok and candidate) else "blocked"
            final_logs = "\n".join(final_logs_parts).strip() or "\n".join(log_buffer)
            handoff = _build_handoff_packet(
                git_diff=git_diff,
                gate_results=gate_results,
                gates_ok=gates_ok,
                res_output=res.output if res else "",
                res_error=(last_gate_failure or (res.error if res else "")),
                new_status=new_status,
            )

            handoff.update(duration_ms=total_duration, input_tokens=total_turn_in,
                           output_tokens=total_turn_out, cache_tokens=total_turn_cache)
            with db_session() as conn:
                conn.execute("UPDATE tasks SET candidate_sha=?, checked_policy=? WHERE id=?",
                             (candidate if new_status == "in_review" else "", delivery.policy(ch), task_id))
                resolved_comments_json = None
                if new_status == "in_review" and injected_comment_sigs:
                    cur_rc_row = conn.execute(
                        "SELECT review_comments_json FROM tasks WHERE id = ?", (task_id,)
                    ).fetchone()
                    try:
                        rc_list = json.loads((cur_rc_row["review_comments_json"] if cur_rc_row else "[]") or "[]")
                        if isinstance(rc_list, list):
                            changed = False
                            for c in rc_list:
                                if isinstance(c, dict) and not c.get("resolved") and _comment_sig(c) in injected_comment_sigs:
                                    c["resolved"] = True
                                    changed = True
                            if changed:
                                resolved_comments_json = json.dumps(rc_list, ensure_ascii=False)
                    except Exception:
                        resolved_comments_json = None
                if resolved_comments_json is not None:
                    conn.execute(
                        """
                        UPDATE tasks
                        SET status = ?, git_diff = ?, cli_logs = ?,
                            gate_results_json = ?, handoff_json = ?, review_comments_json = ?, updated_at = ?
                        WHERE id = ?
                        """,
                        (
                            new_status,
                            git_diff,
                            final_logs[-40000:],
                            json.dumps(gate_results, ensure_ascii=False),
                            json.dumps(handoff, ensure_ascii=False),
                            resolved_comments_json,
                            utc_now(),
                            task_id,
                        ),
                    )
                else:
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
                            final_logs[-40000:],
                            json.dumps(gate_results, ensure_ascii=False),
                            json.dumps(handoff, ensure_ascii=False),
                            utc_now(),
                            task_id,
                        ),
                    )
                updated_row = _enrich_task_row(
                    conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
                )

            await self.emit(task["channel_id"], "task_updated", {"task": updated_row})
            iter_badge = (
                f" · 持续模式 {iters_done}/{total_iters} 轮" + ("（已手动停止）" if stopped_by_user else "")
                if persistent_mode
                else ""
            )
            gate_badge = f"\n- **质量门禁**: {handoff['verification']}" if gate_results else ""
            raw_out = (
                "任务已由老板手动停止。"
                if stopped_by_user
                else ((res.output if (res and res.ok) else (res.error if res else "任务已中止")) or "")
            )
            clean_out = raw_out.replace("[TASK_DONE]", "").replace("[CONTINUE]", "").strip()
            if not gates_ok and last_gate_failure:
                clean_out = f"{last_gate_failure}\n\n{clean_out}".strip()
            summary_text = (
                f"任务 `{task['title']}` ({task_id}) 执行完成，当前状态：**{new_status}**（分支 `{branch_name}`{iter_badge}）。"
                f"{gate_badge}\n{clean_out}"
            )
            msg_rec = self.insert_message(
                channel_id=task["channel_id"],
                sender_type="agent",
                sender_id=agent["id"],
                sender_name=agent["name"],
                content=summary_text,
                model_used=(res.model_used if res else "") or model_to_use,
                effort_used=effort_to_use,
                est_input_tokens=total_turn_in,
                est_output_tokens=total_turn_out,
                cache_read_tokens=total_turn_cache,
                task_id=task_id,
            )
            await self.emit(task["channel_id"], "message", {"message": msg_rec})
            if new_status == "in_review":
                asyncio.create_task(
                    notify_external_webhooks(
                        "approval",
                        f"任务待验收: {task['title']}",
                        summary_text,
                        channel_name=ch["name"],
                    )
                )
        except asyncio.CancelledError:
            with db_session() as conn:
                conn.execute("UPDATE tasks SET status='blocked',candidate_sha='',cli_logs=?,updated_at=? WHERE id=? AND status='running'",
                             ("已取消，请核对工作区后重试", utc_now(), task_id))
            raise
        except Exception as exc:
            with db_session() as conn:
                conn.execute("UPDATE tasks SET status='blocked',candidate_sha='',cli_logs=?,updated_at=? WHERE id=?",
                             (str(exc), utc_now(), task_id))
            raise ValueError(str(exc)) from exc
        finally:
            self._active_task_ids.discard(task_id)
            if self._running_work_tasks.get(task_id) is cur_work_task:
                self._running_work_tasks.pop(task_id, None)

        if task["channel_id"] in self._active_dag_channels:
            if new_status == "in_review" and gates_ok:
                dag_pm, dag_iters = self._active_dag_channels[task["channel_id"]]
                await self.trigger_ready_downstream_tasks(
                    task["channel_id"],
                    persistent_mode=dag_pm,
                    max_iterations=dag_iters,
                )
            else:
                self._cleanup_dag_channel_if_idle(task["channel_id"])
        return updated_row

    def _cleanup_dag_channel_if_idle(self, channel_id: str) -> None:
        with db_session() as conn:
            running_cnt = conn.execute(
                "SELECT COUNT(*) FROM tasks WHERE channel_id = ? AND status = 'running'",
                (channel_id,),
            ).fetchone()[0]
        if int(running_cnt or 0) == 0:
            self._active_dag_channels.pop(channel_id, None)

    async def _run_dag_task_bg(
        self,
        task_id: str,
        persistent_mode: bool = False,
        max_iterations: int = 5,
    ) -> None:
        try:
            await self.execute_task_worker(
                task_id,
                persistent_mode=persistent_mode,
                max_iterations=max_iterations,
            )
        except Exception as exc:
            updated_row = None
            with db_session() as conn:
                row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
                if row:
                    prev_logs = row["cli_logs"] or ""
                    new_logs = (prev_logs + f"\n[DAG ERROR] {exc}").strip()[-40000:]
                    conn.execute(
                        "UPDATE tasks SET status = 'blocked', cli_logs = ?, updated_at = ? WHERE id = ?",
                        (new_logs, utc_now(), task_id),
                    )
                    updated_row = _enrich_task_row(
                        conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
                    )
            if updated_row:
                await self.emit(updated_row["channel_id"], "task_updated", {"task": updated_row})
                self._cleanup_dag_channel_if_idle(updated_row["channel_id"])
        finally:
            self._active_task_ids.discard(task_id)

    async def trigger_ready_downstream_tasks(
        self,
        channel_id: str,
        persistent_mode: bool = False,
        max_iterations: int = 5,
    ) -> dict[str, Any]:
        with db_session() as conn:
            todo_rows = conn.execute(
                "SELECT id FROM tasks WHERE channel_id = ? AND status = 'todo' AND mission_id='' ORDER BY created_at ASC",
                (channel_id,),
            ).fetchall()

        started_ids: list[str] = []
        waiting_ids: list[str] = []
        for r in todo_rows:
            tid = r["id"]
            if tid in self._active_task_ids:
                continue
            if self.get_unmet_dependencies(tid):
                waiting_ids.append(tid)
                continue
            self._active_task_ids.add(tid)
            started_ids.append(tid)
            asyncio.create_task(
                self._run_dag_task_bg(
                    tid,
                    persistent_mode=persistent_mode,
                    max_iterations=max_iterations,
                )
            )

        if not started_ids:
            self._cleanup_dag_channel_if_idle(channel_id)
        return {"started_task_ids": started_ids, "waiting_task_ids": waiting_ids}

    async def cross_review_task(self, task_id: str, reviewer_agent_id: str) -> dict[str, Any]:
        with db_session() as conn:
            task = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
            if not task:
                raise ValueError(f"Task {task_id} not found")
            ch = conn.execute("SELECT * FROM channels WHERE id = ?", (task["channel_id"],)).fetchone()
            reviewer = conn.execute("SELECT * FROM agents WHERE id = ?", (reviewer_agent_id,)).fetchone()
            if not reviewer:
                raise ValueError(f"Reviewer agent {reviewer_agent_id} not found")

        diff_snippet = filter_diff_for_llm(task["git_diff"] or "(暂无代码 Diff)", max_chars=12000)
        try:
            handoff_data = json.loads((task["handoff_json"] if "handoff_json" in task.keys() else "{}") or "{}")
        except Exception:
            handoff_data = {}
        handoff_block = ""
        if handoff_data:
            files_str = ", ".join(handoff_data.get("changed_files") or []) or "未记录"
            verif_str = handoff_data.get("verification") or "无"
            handoff_block = f"交接摘要 · 改动文件: {files_str}\n交接摘要 · 门禁验证: {verif_str}\n\n"
        review_prompt = (
            f"请对以下任务产出做严格 Code Review：\n"
            f"任务: {task['title']} ({task_id})\n"
            f"目标: {task['description']}\n"
            f"分支: {task['branch_name']}\n\n"
            f"{handoff_block}"
            f"代码变更:\n{diff_snippet}\n\n"
            "请直接列出潜在 Bug、边界缺陷、安全/性能风险，以及结论（建议通过 / 需打回修改）。"
        )
        est_in = estimate_tokens(review_prompt) + estimate_tokens(reviewer["system_prompt"])
        allow_native = (
            bool(reviewer["allow_native_skills"])
            if "allow_native_skills" in reviewer.keys()
            else True
        )
        runner = get_runner(reviewer["engine"])
        res = await runner.run(
            RunnerRequest(
                prompt=review_prompt,
                system_prompt=reviewer["system_prompt"],
                mode="chat",
                model=reviewer["model"],
                reasoning_effort=reviewer["reasoning_effort"],  # type: ignore[arg-type]
                workdir=(ch["workspace_path"] if ch else "") or "",
                allow_native_skills=allow_native,
            )
        )
        content = (
            f"【交叉代码审查 · {task['title']}】\n{res.output}"
            if res.ok
            else f"【交叉审查失败】{res.error}"
        )
        turn_in = res.input_tokens or est_in
        est_out = res.output_tokens or estimate_tokens(content)
        turn_cache = res.cache_read_tokens
        with db_session() as conn:
            conn.execute(
                """
                INSERT INTO usage_logs (
                    channel_id, agent_id, engine, model, effort, mode,
                    est_input_tokens, est_output_tokens, cache_read_tokens,
                    duration_ms, created_at
                ) VALUES (?, ?, ?, ?, ?, 'chat', ?, ?, ?, ?, ?)
                """,
                (
                    task["channel_id"],
                    reviewer["id"],
                    res.engine or reviewer["engine"],
                    res.model_used or reviewer["model"],
                    reviewer["reasoning_effort"],
                    turn_in,
                    est_out,
                    turn_cache,
                    res.duration_ms,
                    utc_now(),
                ),
            )
        msg_rec = self.insert_message(
            channel_id=task["channel_id"],
            sender_type="agent",
            sender_id=reviewer["id"],
            sender_name=reviewer["name"],
            content=content,
            model_used=res.model_used or reviewer["model"],
            effort_used=reviewer["reasoning_effort"],
            est_input_tokens=turn_in,
            est_output_tokens=est_out,
            cache_read_tokens=turn_cache,
            task_id=task_id,
        )
        await self.emit(task["channel_id"], "message", {"message": msg_rec})
        return msg_rec


orchestrator = ChannelOrchestrator()
