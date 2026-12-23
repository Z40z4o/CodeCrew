from __future__ import annotations

import asyncio
import re
import time
from pathlib import Path
from typing import Any

from ..config import hidden_subprocess_kwargs
from .runners.base import kill_process_tree

_ANSI_RE = re.compile(r"\x1b\[[0-9;]*[a-zA-Z]")
_KEY_ERROR_RE = re.compile(
    r"(error|exception|failed|failure|traceback|assert|syntaxerror|typeerror|ts\d{4}|fatal|line \d+|:\d+:\d+)",
    re.IGNORECASE,
)


def fold_error_output(raw: str, max_lines: int = 30, max_chars: int = 1800) -> str:
    """
    Compresses verbose test/build failure logs into only actionable error lines + tail
    to avoid burning thousands of tokens when feeding failures back to an agent.
    """
    cleaned = _ANSI_RE.sub("", raw or "").strip()
    if not cleaned:
        return "(无错误输出)"
    lines = [ln.rstrip() for ln in cleaned.splitlines() if ln.strip()]
    if len(lines) <= max_lines and len(cleaned) <= max_chars:
        return "\n".join(lines)

    key_lines = [ln for ln in lines if _KEY_ERROR_RE.search(ln)]
    tail_lines = lines[-12:]
    merged: list[str] = []
    seen: set[str] = set()
    for ln in key_lines[-(max_lines - 10) :] + tail_lines:
        if ln not in seen:
            seen.add(ln)
            merged.append(ln)
    joined = "\n".join(merged[-max_lines:])
    if len(joined) > max_chars:
        joined = "...(已截断前部输出)...\n" + joined[-(max_chars - 30) :]
    return joined


async def run_quality_gates(
    workdir: str,
    gates: list[dict[str, Any]],
    timeout_sec: int = 120,
) -> tuple[bool, list[dict[str, Any]], str]:
    """
    Executes tiered quality gates (L1/L2/L3) in order with fast-fail on first error.
    Returns (all_passed, results_list, folded_failure_summary).
    """
    if not gates:
        return True, [], ""

    if not workdir or not Path(workdir).is_dir():
        return False, [], "门禁工作目录不存在"
    cwd = workdir
    results: list[dict[str, Any]] = []

    for gate in gates:
        level = str(gate.get("level") or "L1").strip()
        name = str(gate.get("name") or gate.get("command") or "检查").strip()
        cmd = str(gate.get("command") or "").strip()
        if not cmd:
            return False, results, "门禁命令为空"

        started = time.monotonic()
        proc = await asyncio.create_subprocess_shell(
            cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=cwd,
            **hidden_subprocess_kwargs(),
        )
        try:
            assert proc.stdout is not None
            out_bytes, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout_sec)
            rc = proc.returncode or 0
            raw_out = out_bytes.decode("utf-8", errors="replace")
        except asyncio.CancelledError:
            await kill_process_tree(proc)
            raise
        except asyncio.TimeoutError:
            await kill_process_tree(proc)
            rc = 124
            raw_out = f"门禁命令执行超时 (>{timeout_sec}s): {cmd}"

        duration_ms = int((time.monotonic() - started) * 1000)
        ok = rc == 0
        snippet = (
            "(通过)"
            if ok
            else fold_error_output(raw_out, max_lines=30, max_chars=1800)
        )
        results.append(
            {
                "level": level,
                "name": name,
                "command": cmd,
                "ok": ok,
                "exit_code": rc,
                "duration_ms": duration_ms,
                "snippet": snippet,
            }
        )
        if not ok:
            failure_msg = (
                f"[{level} · {name}] 门禁未通过 (exit={rc}):\n"
                f"命令: `{cmd}`\n"
                f"关键错误摘要:\n{snippet}"
            )
            return False, results, failure_msg

    return True, results, ""
