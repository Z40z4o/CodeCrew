from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import sys
import tempfile
import time
from pathlib import Path
from typing import Optional

from ...config import build_subprocess_env, hidden_subprocess_kwargs, resolve_claude_bin
from .base import AgentRunner, LogCallback, RunnerRequest, RunnerResult, kill_process_tree

_CHAT_DISALLOWED_TOOLS = "Write,Edit,MultiEdit,NotebookEdit,Bash"
_CMD_SHIM_JS_RE = re.compile(r'["\']?([^"\'\r\n]+?\.m?c?js)["\']?', re.IGNORECASE)


def _resolve_claude_argv_prefix(claude_bin: str) -> tuple[list[str], bool]:
    """
    On Windows, npm-installed `claude.cmd` invokes `cmd.exe`, which truncates multi-line
    CLI arguments at the first newline and interprets shell metacharacters (`&`, `|`, `%`).
    Prefer resolving the shim to `[node.exe, cli.js]` to bypass `cmd.exe` completely.
    Returns `(argv_prefix, is_cmd_wrapper)`.
    """
    low = (claude_bin or "").lower()
    if sys.platform == "win32" and low.endswith((".cmd", ".bat")):
        shim_path = Path(claude_bin)
        try:
            shim_text = shim_path.read_text(encoding="utf-8", errors="ignore")
            node_exe = (
                str(shim_path.parent / "node.exe")
                if (shim_path.parent / "node.exe").is_file()
                else (shutil.which("node") or "")
            )
            if node_exe:
                for m in _CMD_SHIM_JS_RE.finditer(shim_text):
                    raw_target = m.group(1).strip()
                    cleaned = (
                        raw_target.replace("%dp0%", str(shim_path.parent) + os.sep)
                        .replace("%~dp0", str(shim_path.parent) + os.sep)
                        .replace("$basedir/", str(shim_path.parent) + os.sep)
                    )
                    cand = Path(cleaned)
                    if not cand.is_absolute():
                        cand = shim_path.parent / cand
                    if cand.is_file():
                        return [node_exe, str(cand.resolve())], False
        except OSError:
            pass
        return [claude_bin], True
    return [claude_bin], False


def _map_claude_effort(effort: str) -> str:
    lv = (effort or "").strip().lower()
    if lv in ("low", "medium", "high", "max"):
        return lv
    if lv in ("xhigh", "ultra"):
        return "max"
    return ""


def _extract_claude_content_blocks(content: object) -> tuple[str, list[str]]:
    """Extracts assistant text and tool_use notices from a Claude message content array."""
    if isinstance(content, str):
        return content, []
    if not isinstance(content, list):
        return "", []
    texts: list[str] = []
    tools: list[str] = []
    for blk in content:
        if not isinstance(blk, dict):
            continue
        btype = str(blk.get("type") or "").lower()
        if btype == "text" and isinstance(blk.get("text"), str) and blk["text"]:
            texts.append(blk["text"])
        elif btype == "tool_use":
            name = str(blk.get("name") or "").strip()
            if name:
                tools.append(f"[工具] {name}")
    return "".join(texts), tools


def _normalize_claude_usage(usage: dict) -> tuple[int, int, int]:
    """
    Normalizes Anthropic Claude Code CLI usage to match Hub's cross-engine convention:
    input_tokens = total input including cache_read & cache_creation, so
    net_input = max(0, input_tokens - cache_read_tokens).
    """
    base_in = int(usage.get("input_tokens") or 0)
    cache_read = int(usage.get("cache_read_input_tokens") or usage.get("cache_read_tokens") or 0)
    cache_create = int(usage.get("cache_creation_input_tokens") or 0)
    out_tok = int(usage.get("output_tokens") or 0)
    total_in = base_in + cache_read + cache_create
    return total_in, out_tok, cache_read


def parse_claude_stream_event(ev: dict) -> dict:
    """Parses one NDJSON line from `claude -p --output-format stream-json --verbose`."""
    ev_type = str(ev.get("type") or "").lower()
    session_id = str(ev.get("session_id") or "").strip()
    text_delta = ""
    assistant_text = ""
    final_result = ""
    tool_notices: list[str] = []
    usage: Optional[dict] = None
    is_error = bool(ev.get("is_error"))
    error_text = ""

    if ev_type == "system":
        return {
            "session_id": session_id,
            "text_delta": "",
            "assistant_text": "",
            "final_result": "",
            "tool_notices": [],
            "usage": None,
            "is_error": False,
            "error_text": "",
        }

    if ev_type == "stream_event" and isinstance(ev.get("event"), dict):
        inner = ev["event"]
        delta = inner.get("delta")
        if isinstance(delta, dict) and delta.get("type") == "text_delta" and isinstance(delta.get("text"), str):
            text_delta = delta["text"]
        return {
            "session_id": session_id,
            "text_delta": text_delta,
            "assistant_text": "",
            "final_result": "",
            "tool_notices": [],
            "usage": None,
            "is_error": False,
            "error_text": "",
        }

    if ev_type == "assistant" and isinstance(ev.get("message"), dict):
        msg = ev["message"]
        assistant_text, tool_notices = _extract_claude_content_blocks(msg.get("content"))
        if isinstance(msg.get("usage"), dict):
            usage = msg["usage"]
        return {
            "session_id": session_id,
            "text_delta": "",
            "assistant_text": assistant_text,
            "final_result": "",
            "tool_notices": tool_notices,
            "usage": usage,
            "is_error": False,
            "error_text": "",
        }

    if ev_type == "result":
        res_text = ev.get("result")
        if isinstance(res_text, str) and res_text.strip():
            if is_error or str(ev.get("subtype") or "").lower().startswith("error"):
                is_error = True
                error_text = res_text.strip()
            else:
                final_result = res_text.strip()
        if isinstance(ev.get("usage"), dict):
            usage = ev["usage"]
        return {
            "session_id": session_id,
            "text_delta": "",
            "assistant_text": "",
            "final_result": final_result,
            "tool_notices": [],
            "usage": usage,
            "is_error": is_error,
            "error_text": error_text,
        }

    return {
        "session_id": session_id,
        "text_delta": "",
        "assistant_text": "",
        "final_result": "",
        "tool_notices": [],
        "usage": None,
        "is_error": is_error,
        "error_text": "",
    }


class ClaudeCodeRunner(AgentRunner):
    """Non-intrusive Anthropic Claude Code CLI (`claude -p`) runner. Never mutates user ~/.claude configs."""

    engine_name = "claude_code"

    def _should_embed_system_prompt(self, claude_bin: str, req: RunnerRequest, resume_id: str) -> bool:
        if not req.system_prompt or resume_id:
            return False
        _, is_cmd_wrapper = _resolve_claude_argv_prefix(claude_bin)
        # Never pass multi-line or huge system prompts as CLI args to a Windows .cmd wrapper
        return is_cmd_wrapper or len(req.system_prompt) > 6000

    def _build_cmd(
        self,
        claude_bin: str,
        req: RunnerRequest,
        resume_id: str,
        *,
        include_effort: bool = True,
        include_tools_disable: bool = True,
        mcp_config_path: str = "",
    ) -> list[str]:
        argv_prefix, is_cmd_wrapper = _resolve_claude_argv_prefix(claude_bin)
        cmd = [
            *argv_prefix,
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
        ]
        if resume_id:
            cmd.extend(["--resume", resume_id])
        if req.model:
            cmd.extend(["--model", req.model])
        effort = _map_claude_effort(req.reasoning_effort) if include_effort else ""
        if effort:
            cmd.extend(["--effort", effort])
        if req.system_prompt and not resume_id and not is_cmd_wrapper and len(req.system_prompt) <= 6000:
            cmd.extend(["--append-system-prompt", req.system_prompt])
        if req.mode == "work":
            cmd.extend(["--permission-mode", "bypassPermissions"])
            if mcp_config_path:
                cmd.extend(["--mcp-config", mcp_config_path])
        else:
            # Chat mode stays non-destructive & read-only without hijacking persona via Plan Mode.
            # When native skills/tools are disabled (e.g. Chief JSON calls, pure text chat), also pass
            # `--tools ""` to strip built-in Claude Code tool schemas (~10k-15k tokens on cold start).
            cmd.extend(["--permission-mode", "default", "--disallowedTools", _CHAT_DISALLOWED_TOOLS])
            if not req.allow_native_skills and include_tools_disable:
                cmd.extend(["--tools", ""])
        if not req.allow_native_skills:
            cmd.append("--strict-mcp-config")
        return cmd

    async def _run_once(
        self,
        claude_bin: str,
        req: RunnerRequest,
        resume_id: str,
        on_log: Optional[LogCallback],
        *,
        include_effort: bool = True,
        include_tools_disable: bool = True,
    ) -> tuple[int, str, str, list[str], str, int, int, int, bool]:
        cwd = req.workdir if (req.workdir and os.path.isdir(req.workdir)) else os.getcwd()
        mcp_tmp_path = ""
        if req.mode == "work" and req.mcp_url:
            try:
                with tempfile.NamedTemporaryFile(
                    mode="w", suffix=".json", prefix="ach_claude_mcp_", delete=False, encoding="utf-8"
                ) as tf:
                    json.dump(
                        {
                            "mcpServers": {
                                "hub-mcp": {
                                    "type": "http",
                                    "url": req.mcp_url,
                                }
                            }
                        },
                        tf,
                        ensure_ascii=False,
                    )
                    mcp_tmp_path = tf.name
            except OSError:
                mcp_tmp_path = ""

        cmd = self._build_cmd(
            claude_bin,
            req,
            resume_id,
            include_effort=include_effort,
            include_tools_disable=include_tools_disable,
            mcp_config_path=mcp_tmp_path,
        )

        full_prompt = req.prompt
        if self._should_embed_system_prompt(claude_bin, req, resume_id):
            full_prompt = f"<SYSTEM_INSTRUCTIONS>\n{req.system_prompt}\n</SYSTEM_INSTRUCTIONS>\n\n{full_prompt}"
        if req.images:
            img_refs = "\n".join(f"- {p}" for p in req.images if Path(p).is_file())
            if img_refs:
                full_prompt = f"{full_prompt}\n\n[Attached local image paths]\n{img_refs}"

        raw_logs: list[str] = []
        streamed_deltas: list[str] = []
        last_assistant_text = ""
        final_result = ""
        session_id = resume_id
        in_tok = 0
        out_tok = 0
        cache_tok = 0
        saw_error_event = False
        error_detail = ""
        proc: Optional[asyncio.subprocess.Process] = None

        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=cwd,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                env=build_subprocess_env(),
                limit=4 * 1024 * 1024,
                **hidden_subprocess_kwargs(),
            )
            assert proc.stdin is not None
            assert proc.stdout is not None
            try:
                proc.stdin.write(full_prompt.encode("utf-8"))
                await proc.stdin.drain()
                proc.stdin.close()
            except Exception:
                pass

            async def _read_stream() -> None:
                nonlocal last_assistant_text, final_result, session_id
                nonlocal in_tok, out_tok, cache_tok, saw_error_event, error_detail
                while True:
                    line_bytes = await proc.stdout.readline()  # type: ignore[union-attr]
                    if not line_bytes:
                        break
                    line = line_bytes.decode("utf-8", errors="replace").rstrip("\r\n")
                    if not line:
                        continue
                    raw_logs.append(line)
                    stripped = line.strip()
                    if stripped.startswith("{") and stripped.endswith("}"):
                        try:
                            ev = json.loads(stripped)
                            if isinstance(ev, dict):
                                parsed = parse_claude_stream_event(ev)
                                if parsed["session_id"]:
                                    session_id = parsed["session_id"]
                                if parsed["text_delta"]:
                                    streamed_deltas.append(parsed["text_delta"])
                                if parsed["assistant_text"]:
                                    last_assistant_text = parsed["assistant_text"]
                                if parsed["final_result"]:
                                    final_result = parsed["final_result"]
                                if parsed["usage"]:
                                    in_tok, out_tok, cache_tok = _normalize_claude_usage(parsed["usage"])
                                if parsed["is_error"]:
                                    saw_error_event = True
                                    if parsed["error_text"]:
                                        error_detail = parsed["error_text"]
                        except Exception:
                            pass
                    if on_log:
                        await on_log(line)

            try:
                if req.timeout_sec and req.timeout_sec > 0:
                    await asyncio.wait_for(_read_stream(), timeout=req.timeout_sec)
                    await asyncio.wait_for(proc.wait(), timeout=10)
                else:
                    await _read_stream()
                    await proc.wait()
            except asyncio.TimeoutError:
                await kill_process_tree(proc)
                return (
                    124,
                    "",
                    f"claude CLI 执行超时 (>{req.timeout_sec}s)",
                    raw_logs,
                    session_id,
                    in_tok,
                    out_tok,
                    cache_tok,
                    True,
                )
            except asyncio.CancelledError:
                await kill_process_tree(proc)
                raise
            except Exception as exc:
                await kill_process_tree(proc)
                return (
                    1,
                    "",
                    f"claude CLI 流读取异常: {exc}",
                    raw_logs,
                    session_id,
                    in_tok,
                    out_tok,
                    cache_tok,
                    True,
                )

            rc = proc.returncode if proc.returncode is not None else 1
            output = (final_result or last_assistant_text or "".join(streamed_deltas)).strip()
            if not output and rc == 0:
                non_json = [ln for ln in raw_logs if not (ln.strip().startswith("{") and ln.strip().endswith("}"))]
                output = "\n".join(non_json).strip()
            return rc, output, error_detail, raw_logs, session_id, in_tok, out_tok, cache_tok, saw_error_event
        finally:
            if mcp_tmp_path:
                try:
                    Path(mcp_tmp_path).unlink(missing_ok=True)
                except OSError:
                    pass

    async def run(
        self,
        req: RunnerRequest,
        on_log: Optional[LogCallback] = None,
    ) -> RunnerResult:
        t0 = time.perf_counter()
        claude_bin = resolve_claude_bin()
        if not claude_bin:
            return RunnerResult(
                ok=False,
                output="",
                engine=self.engine_name,
                model_used=req.model,
                effort_used=req.reasoning_effort,
                duration_ms=int((time.perf_counter() - t0) * 1000),
                error="未检测到本机 `claude` (Claude Code CLI)。请先安装 `@anthropic-ai/claude-code` 并在终端运行 `claude` 登录。",
            )

        try:
            resume_id = (req.session_id or "").strip() if req.persist_session else ""
            include_effort = True
            include_tools_disable = True
            rc, output, err_detail, raw_logs, session_id, in_tok, out_tok, cache_tok, is_err = (
                await self._run_once(
                    claude_bin,
                    req,
                    resume_id,
                    on_log,
                    include_effort=include_effort,
                    include_tools_disable=include_tools_disable,
                )
            )

            # Fallback if an older claude CLI does not recognize `--tools`
            if (rc != 0 or is_err) and req.mode != "work" and not req.allow_native_skills and include_tools_disable:
                joined_tools = (err_detail + "\n" + "\n".join(raw_logs[-8:])).lower()
                if "--tools" in joined_tools and any(
                    k in joined_tools for k in ("unknown option", "unrecognized", "unexpected argument", "invalid option")
                ):
                    include_tools_disable = False
                    rc, output, err_detail, raw_logs, session_id, in_tok, out_tok, cache_tok, is_err = (
                        await self._run_once(
                            claude_bin,
                            req,
                            resume_id,
                            on_log,
                            include_effort=include_effort,
                            include_tools_disable=False,
                        )
                    )

            # Fallback if an older claude CLI does not recognize `--effort`
            if (rc != 0 or is_err) and _map_claude_effort(req.reasoning_effort):
                joined_eff = (err_detail + "\n" + "\n".join(raw_logs[-8:])).lower()
                if "--effort" in joined_eff and any(
                    k in joined_eff for k in ("unknown option", "unrecognized", "unexpected argument", "invalid option")
                ):
                    include_effort = False
                    rc, output, err_detail, raw_logs, session_id, in_tok, out_tok, cache_tok, is_err = (
                        await self._run_once(
                            claude_bin,
                            req,
                            resume_id,
                            on_log,
                            include_effort=False,
                            include_tools_disable=include_tools_disable,
                        )
                    )

            # Auto-fallback to fresh session if `--resume` failed due to stale/expired session ID
            if resume_id and (rc != 0 or is_err):
                joined = (err_detail + "\n" + "\n".join(raw_logs[-8:])).lower()
                if any(k in joined for k in ("session", "resume", "not found", "invalid", "no conversation")):
                    rc, output, err_detail, raw_logs, session_id, in_tok, out_tok, cache_tok, is_err = (
                        await self._run_once(
                            claude_bin,
                            req,
                            "",
                            on_log,
                            include_effort=include_effort,
                            include_tools_disable=include_tools_disable,
                        )
                    )

            dur = int((time.perf_counter() - t0) * 1000)
            ok = (rc == 0) and (not is_err) and bool(output)
            error_msg = None
            if not ok:
                error_msg = err_detail or (
                    f"claude CLI 退出码 {rc}: " + "\n".join(raw_logs[-10:])
                    if rc != 0
                    else "claude CLI 未返回有效文本内容"
                )

            return RunnerResult(
                ok=ok,
                output=output,
                logs="\n".join(raw_logs[-120:]),
                engine=self.engine_name,
                model_used=req.model or "claude-default",
                effort_used=(_map_claude_effort(req.reasoning_effort) if include_effort else "") or req.reasoning_effort,
                duration_ms=dur,
                session_id=session_id,
                tool_profile_used="claude_work" if req.mode == "work" else "claude_chat",
                input_tokens=in_tok,
                output_tokens=out_tok,
                cache_read_tokens=cache_tok,
                usage_is_cumulative=False,
                error=error_msg,
            )
        except Exception as exc:
            return RunnerResult(
                ok=False,
                output="",
                engine=self.engine_name,
                model_used=req.model or "claude-default",
                effort_used=req.reasoning_effort,
                duration_ms=int((time.perf_counter() - t0) * 1000),
                error=f"claude CLI 调用异常: {exc}",
            )
