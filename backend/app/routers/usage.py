from __future__ import annotations

import json
import subprocess
import time
from datetime import datetime, timezone

from fastapi import APIRouter

from ..config import (
    DEFAULT_DRIVE_SYNC_ROOT,
    DEFAULT_PROJECTS_ROOT,
    hidden_subprocess_kwargs,
    list_agy_models,
    list_claude_models,
    list_codex_model_efforts,
    list_codex_models,
    refresh_model_caches,
    resolve_agy_bin,
    resolve_claude_bin,
    resolve_codex_bin,
)
from ..database import db_session
from ..models import BudgetUpdate, OrchestratorConfig
from ..services.runners.agy_runner import has_agy_sdk
from ..services.sandbox_service import check_docker_available

router = APIRouter(prefix="/api/usage", tags=["usage"])


@router.get("")
def get_usage_summary():
    today_start_utc = (
        datetime.now()
        .astimezone()
        .replace(hour=0, minute=0, second=0, microsecond=0)
        .astimezone(timezone.utc)
        .isoformat()
    )
    net_in_expr = "CASE WHEN est_input_tokens > cache_read_tokens THEN est_input_tokens - cache_read_tokens ELSE 0 END"
    with db_session() as conn:
        totals = conn.execute(
            f"""
            SELECT
                COUNT(*) AS calls,
                COALESCE(SUM(est_input_tokens), 0) AS est_input_tokens,
                COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                COALESCE(SUM({net_in_expr}), 0) AS net_input_tokens,
                COALESCE(SUM(est_output_tokens), 0) AS est_output_tokens,
                COALESCE(SUM(duration_ms), 0) AS total_duration_ms
            FROM usage_logs
            """
        ).fetchone()
        today_row = conn.execute(
            f"""
            SELECT
                COUNT(*) AS today_calls,
                COALESCE(SUM(est_input_tokens), 0) AS today_input,
                COALESCE(SUM(est_output_tokens), 0) AS today_output,
                COALESCE(SUM({net_in_expr} + est_output_tokens), 0) AS today_tokens,
                COALESCE(SUM(est_input_tokens + est_output_tokens), 0) AS today_raw_tokens,
                COALESCE(SUM(cache_read_tokens), 0) AS today_cache_read_tokens
            FROM usage_logs
            WHERE created_at >= ?
            """,
            (today_start_utc,),
        ).fetchone()
        budget_row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'daily_token_budget'"
        ).fetchone()
        by_channel = conn.execute(
            f"""
            SELECT channel_id,
                   COUNT(*) AS calls,
                   COALESCE(SUM(est_input_tokens + est_output_tokens), 0) AS est_total_tokens,
                   COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                   COALESCE(SUM({net_in_expr} + est_output_tokens), 0) AS net_total_tokens
            FROM usage_logs
            GROUP BY channel_id
            """
        ).fetchall()
        by_agent = conn.execute(
            f"""
            SELECT agent_id,
                   COUNT(*) AS calls,
                   COALESCE(SUM(est_input_tokens + est_output_tokens), 0) AS est_total_tokens,
                   COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                   COALESCE(SUM({net_in_expr} + est_output_tokens), 0) AS net_total_tokens
            FROM usage_logs
            GROUP BY agent_id
            """
        ).fetchall()
    return {
        "totals": dict(totals),
        "today_calls": today_row["today_calls"],
        "today_input": today_row["today_input"],
        "today_output": today_row["today_output"],
        "today_tokens": int(today_row["today_tokens"]) if today_row else 0,
        "today_raw_tokens": int(today_row["today_raw_tokens"]) if today_row else 0,
        "today_cache_read_tokens": int(today_row["today_cache_read_tokens"]) if today_row else 0,
        "daily_token_budget": int(budget_row["value"]) if budget_row else 200000,
        "by_channel": [dict(r) for r in by_channel],
        "by_agent": [dict(r) for r in by_agent],
    }


@router.delete("")
def clear_usage_logs():
    with db_session() as conn:
        cur = conn.execute("DELETE FROM usage_logs")
        deleted = cur.rowcount
    return {"deleted": deleted}


@router.put("/budget")
def update_budget(body: BudgetUpdate):
    with db_session() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('daily_token_budget', ?)",
            (str(body.daily_token_budget),),
        )
    return {"daily_token_budget": body.daily_token_budget}


@router.get("/orchestrator", response_model=OrchestratorConfig)
def get_orchestrator_config():
    with db_session() as conn:
        row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'orchestrator_config_json'"
        ).fetchone()
    if row:
        try:
            return OrchestratorConfig(**json.loads(row["value"]))
        except Exception:
            pass
    return OrchestratorConfig()


@router.put("/orchestrator", response_model=OrchestratorConfig)
def update_orchestrator_config(body: OrchestratorConfig):
    with db_session() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('orchestrator_config_json', ?)",
            (body.model_dump_json(),),
        )
    return body


_HEALTH_PROBE_TTL_SEC = 60.0
_HEALTH_PROBE_CACHE: tuple[float, dict] | None = None


def _probe_cli_versions(force: bool = False) -> dict:
    global _HEALTH_PROBE_CACHE
    now = time.monotonic()
    if not force and _HEALTH_PROBE_CACHE and (now - _HEALTH_PROBE_CACHE[0]) < _HEALTH_PROBE_TTL_SEC:
        return _HEALTH_PROBE_CACHE[1]

    codex_bin = resolve_codex_bin()
    codex_version = None
    if codex_bin:
        try:
            proc = subprocess.run(
                [codex_bin, "--version"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=3,
                **hidden_subprocess_kwargs(),
            )
            if proc.returncode == 0:
                codex_version = proc.stdout.strip()
        except Exception:
            pass
    agy_bin = resolve_agy_bin()
    agy_version = None
    if agy_bin:
        try:
            proc = subprocess.run(
                [agy_bin, "--version"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=3,
                **hidden_subprocess_kwargs(),
            )
            if proc.returncode == 0:
                agy_version = proc.stdout.strip()
        except Exception:
            pass
    claude_bin = resolve_claude_bin()
    claude_version = None
    if claude_bin:
        try:
            proc = subprocess.run(
                [claude_bin, "--version"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=6,
                **hidden_subprocess_kwargs(),
            )
            if proc.returncode == 0:
                claude_version = proc.stdout.strip()
        except Exception:
            pass
    docker_info = check_docker_available()
    data = {
        "codex_bin": codex_bin,
        "codex_version": codex_version,
        "agy_bin": agy_bin,
        "agy_version": agy_version,
        "claude_bin": claude_bin,
        "claude_version": claude_version,
        "docker": docker_info,
    }
    _HEALTH_PROBE_CACHE = (now, data)
    return data


@router.get("/health")
def get_system_health():
    probed = _probe_cli_versions(force=False)
    return {
        **probed,
        "codex_models": list_codex_models(),
        "codex_model_efforts": list_codex_model_efforts(),
        "agy_models": list_agy_models(),
        "claude_models": list_claude_models(),
        "agy_sdk": has_agy_sdk(),
        "default_projects_root": str(DEFAULT_PROJECTS_ROOT),
        "default_drive_root": str(DEFAULT_DRIVE_SYNC_ROOT),
    }


@router.post("/refresh-models")
def post_refresh_models():
    global _HEALTH_PROBE_CACHE
    _HEALTH_PROBE_CACHE = None
    return refresh_model_caches()
