from __future__ import annotations

import asyncio
import json
import os
import time
from pathlib import Path
from typing import Optional

from ...config import build_subprocess_env, hidden_subprocess_kwargs, resolve_agy_bin
from .base import AgentRunner, LogCallback, RunnerRequest, RunnerResult, kill_process_tree


def has_agy_sdk() -> bool:
    try:
        import google.antigravity  # noqa: F401
        return True
    except Exception:
        return False


async def compact_agy_conversation(conversation_id: str) -> bool:
    """Runs `agy conversations compact -y <id>` in background to shrink bloated AGY long sessions."""
    cid = (conversation_id or "").strip()
    agy_bin = resolve_agy_bin()
    if not cid or not agy_bin:
        return False
    try:
        proc = await asyncio.create_subprocess_exec(
            agy_bin,
            "conversations",
            "compact",
            "-y",
            cid,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
            env=build_subprocess_env(),
            **hidden_subprocess_kwargs(),
        )
        try:
            await asyncio.wait_for(proc.wait(), timeout=25)
            return proc.returncode == 0
        except (asyncio.TimeoutError, asyncio.CancelledError):
            await kill_process_tree(proc)
            return False
    except Exception:
        return False


def _normalize_agy_usage(usage: dict) -> tuple[int, int, int]:
    """
    `agy --output-format json` reports non-cached `input_tokens` separately from `cache_read_tokens`
    (with `total_tokens == input_tokens + output_tokens`), whereas Codex `input_tokens` includes cached tokens.
    Normalize `input_tokens` to total input (including cache) so `net = input - cache_read` is consistent across engines.
    """
    in_tok = int(usage.get("input_tokens") or 0)
    out_tok = int(usage.get("output_tokens") or 0)
    cache_tok = int(usage.get("cache_read_tokens") or 0)
    total_tok = int(usage.get("total_tokens") or 0)
    if cache_tok > 0 and (
        in_tok < cache_tok or (total_tok > 0 and abs((in_tok + out_tok) - total_tok) <= 50)
    ):
        in_tok += cache_tok
    return in_tok, out_tok, cache_tok


def _extract_text_blocks(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for blk in content:
            if isinstance(blk, dict) and blk.get("type") == "text":
                t = blk.get("text")
                if isinstance(t, str) and t:
                    parts.append(t)
        return "".join(parts)
    return ""


def _parse_agy_stream_event(ev: dict) -> dict:
    """Parses one NDJSON event line from `agy --output-format stream-json` (native nested & legacy formats)."""
    ev_name = str(ev.get("event") or "").lower()
    ev_type = str(ev.get("type") or "").lower()
    cid = str(ev.get("conversation_id") or ev.get("session_id") or "").strip()
    usage = ev.get("usage") if isinstance(ev.get("usage"), dict) else None
    final_resp = ""
    text_delta = ""
    tool_notice = ""

    # 1. Native `agy --output-format stream-json` nested schema:
    #    {"event":"init","conversation_id":"...","init":{...}}
    #    {"event":"step_update","step_update":{"conversation_id":"...","step_type":"agent_response","text_delta":"...","usage":{...}}}
    #    {"event":"result","result":{"conversation_id":"...","status":"SUCCESS","response":"...","usage":{...}}}
    if ev_name == "result" and isinstance(ev.get("result"), dict):
        res_obj = ev["result"]
        cid = str(res_obj.get("conversation_id") or cid).strip()
        if isinstance(res_obj.get("response"), str) and res_obj["response"].strip():
            final_resp = res_obj["response"].strip()
        if isinstance(res_obj.get("usage"), dict):
            usage = res_obj["usage"]
        return {
            "text_delta": "",
            "final_response": final_resp,
            "tool_notice": "",
            "conversation_id": cid,
            "usage": usage,
        }

    if ev_name == "step_update" and isinstance(ev.get("step_update"), dict):
        su = ev["step_update"]
        cid = str(su.get("conversation_id") or cid).strip()
        step_type = str(su.get("step_type") or "").lower()
        if step_type == "agent_response" and isinstance(su.get("text_delta"), str):
            text_delta = su["text_delta"]
        elif step_type in ("tool_call", "tool_use", "command"):
            tname = str(su.get("tool_name") or su.get("name") or step_type).strip()
            if tname:
                tool_notice = f"[工具] {tname}"
        return {
            "text_delta": text_delta,
            "final_response": "",
            "tool_notice": tool_notice,
            "conversation_id": cid,
            "usage": None,
        }

    if ev_name == "init":
        init_obj = ev.get("init") if isinstance(ev.get("init"), dict) else {}
        cid = str(ev.get("conversation_id") or init_obj.get("conversation_id") or cid).strip()
        return {
            "text_delta": "",
            "final_response": "",
            "tool_notice": "",
            "conversation_id": cid,
            "usage": None,
        }

    # 2. Legacy / generic stream-json schemas
    if isinstance(ev.get("response"), str) and ev["response"].strip():
        final_resp = ev["response"].strip()
    elif ev_type == "result" and isinstance(ev.get("result"), str) and ev["result"].strip():
        final_resp = ev["result"].strip()

    delta_obj = ev.get("delta")
    if isinstance(delta_obj, str):
        text_delta = delta_obj
    elif isinstance(delta_obj, dict) and isinstance(delta_obj.get("text"), str):
        text_delta = delta_obj["text"]
    elif isinstance(ev.get("text"), str) and ev_type in (
        "text",
        "text_delta",
        "assistant",
        "delta",
        "message",
        "content_block_delta",
        "message_delta",
    ):
        text_delta = ev["text"]
    elif ev_type in ("assistant", "message", "content_block_start") and "content" in ev:
        text_delta = _extract_text_blocks(ev.get("content"))
    elif isinstance(ev.get("message"), dict) and "content" in ev["message"]:
        text_delta = _extract_text_blocks(ev["message"].get("content"))

    if ev_type in ("tool_use", "tool_call"):
        tname = str(ev.get("name") or ev.get("tool_name") or ev.get("tool") or "").strip()
        if tname:
            tool_notice = f"[工具] {tname}"

    return {
        "text_delta": text_delta,
        "final_response": final_resp,
        "tool_notice": tool_notice,
        "conversation_id": cid,
        "usage": usage,
    }


def _parse_agy_json(raw: str) -> tuple[str, str, int, int, int]:
    """Extracts (response_text, conversation_id, total_input_tokens, output_tokens, cache_read_tokens) from `agy --output-format json` or `stream-json`."""
    text = raw.strip()
    if not text:
        return "", "", 0, 0, 0
    for line in reversed(text.splitlines()):
        s = line.strip()
        if s.startswith("{") and s.endswith("}"):
            try:
                data = json.loads(s)
                if isinstance(data, dict) and data.get("event") == "result" and isinstance(data.get("result"), dict):
                    res_obj = data["result"]
                    resp = str(res_obj.get("response") or "").strip()
                    cid = str(res_obj.get("conversation_id") or "").strip()
                    in_tok, out_tok, cache_tok = _normalize_agy_usage(res_obj.get("usage") or {})
                    return resp, cid, in_tok, out_tok, cache_tok
                resp = str(data.get("response") or "").strip()
                cid = str(data.get("conversation_id") or "").strip()
                in_tok, out_tok, cache_tok = _normalize_agy_usage(data.get("usage") or {})
                if resp or cid:
                    return resp, cid, in_tok, out_tok, cache_tok
            except Exception:
                pass
    try:
        data = json.loads(text)
        resp = str(data.get("response") or "").strip()
        cid = str(data.get("conversation_id") or "").strip()
        in_tok, out_tok, cache_tok = _normalize_agy_usage(data.get("usage") or {})
        return resp, cid, in_tok, out_tok, cache_tok
    except Exception:
        return text, "", 0, 0, 0


class AntigravityRunner(AgentRunner):
    """Prioritizes `agy` CLI with native `--resume` long-session support and JSON usage parsing."""

    engine_name = "antigravity"

    async def _exec_cli(
        self,
        agy_bin: str,
        req: RunnerRequest,
        workdir: str,
        resume_id: str,
        on_log: Optional[LogCallback] = None,
    ) -> tuple[int, str, str, str, int, int, int]:
        full_prompt = req.prompt
        valid_imgs = [p for p in (req.images or []) if p and Path(p).is_file()]
        if valid_imgs:
            img_note = "\n".join(f"- {p}" for p in valid_imgs[:4])
            full_prompt = f"【用户附带本地图片文件，请结合图片内容理解需求】\n{img_note}\n\n{full_prompt}"
        # Only prepend system prompt when starting a new session; resumed sessions already carry it
        if req.system_prompt and not resume_id:
            full_prompt = f"<SYSTEM_INSTRUCTIONS>\n{req.system_prompt}\n</SYSTEM_INSTRUCTIONS>\n\n{full_prompt}"

        model_slug = req.model.strip()
        cmd = [
            agy_bin,
            "--output-format",
            "stream-json",
        ]
        if resume_id:
            cmd.extend(["--resume", resume_id])

        if not model_slug.endswith(("-none", "-low", "-medium", "-high", "-xhigh", "-max")):
            eff = "max" if req.reasoning_effort == "ultra" else req.reasoning_effort
            cmd.extend(["--effort", eff])
        if model_slug:
            cmd.extend(["--model", model_slug])

        if req.mode == "chat":
            cmd.append("--disable-slash-commands")
            cmd.append("--sandbox")
        else:
            cmd.extend(["--mode", "accept-edits", "--dangerously-skip-permissions"])
            if req.remote_agent:
                cmd.append("--remote-agent")

        # Guard against Windows CreateProcess ~32KB command-line limit
        if len(full_prompt) > 22000:
            full_prompt = (
                full_prompt[:12000]
                + "\n\n...(中间上下文已截断以适配命令行长度)...\n\n"
                + full_prompt[-9500:]
            )

        cmd.extend(["-p", full_prompt])

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=workdir,
            env=build_subprocess_env(),
            limit=4 * 1024 * 1024,
            **hidden_subprocess_kwargs(),
        )
        assert proc.stdout is not None

        raw_lines: list[str] = []
        stream_chunks: list[str] = []
        final_resp = ""
        cid = resume_id
        in_tok = 0
        out_tok = 0
        cache_tok = 0
        streamed_any = False

        async def _read_stream() -> None:
            nonlocal final_resp, cid, in_tok, out_tok, cache_tok, streamed_any
            while True:
                raw_line = await proc.stdout.readline()
                if not raw_line:
                    break
                line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                if not line:
                    continue
                raw_lines.append(line)
                s = line.strip()
                if s.startswith("{") and s.endswith("}"):
                    try:
                        ev = json.loads(s)
                        if isinstance(ev, dict):
                            parsed = _parse_agy_stream_event(ev)
                            if parsed["conversation_id"]:
                                cid = parsed["conversation_id"]
                            if parsed["usage"]:
                                in_tok, out_tok, cache_tok = _normalize_agy_usage(parsed["usage"])
                            if parsed["final_response"]:
                                final_resp = parsed["final_response"]
                            if parsed["text_delta"]:
                                stream_chunks.append(parsed["text_delta"])
                                if on_log:
                                    streamed_any = True
                                    await on_log(parsed["text_delta"])
                            elif parsed["tool_notice"] and on_log:
                                streamed_any = True
                                await on_log(parsed["tool_notice"])
                            continue
                    except Exception:
                        pass
                if on_log:
                    low_line = s.lower()
                    if low_line.startswith("root agent idle; waiting for"):
                        await on_log("[工具] 等待后台子任务完成...")
                    elif not (
                        low_line.startswith("warning:")
                        or low_line.startswith("info:")
                        or low_line.startswith("debug:")
                    ):
                        streamed_any = True
                        await on_log(line)

        try:
            if req.timeout_sec and req.timeout_sec > 0:
                await asyncio.wait_for(_read_stream(), timeout=req.timeout_sec)
            else:
                await _read_stream()
            await asyncio.wait_for(proc.wait(), timeout=15)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            await kill_process_tree(proc)
            raise

        raw = "\n".join(raw_lines).strip()
        if not final_resp:
            fallback_resp, f_cid, f_in, f_out, f_cache = _parse_agy_json(raw)
            if f_cid:
                cid = f_cid
            if f_in or f_out or f_cache:
                in_tok, out_tok, cache_tok = f_in, f_out, f_cache
            if fallback_resp and not stream_chunks:
                final_resp = fallback_resp

        best_resp = (final_resp or "".join(stream_chunks)).strip()
        if on_log and not streamed_any and (best_resp or raw):
            await on_log(best_resp or raw)
        return proc.returncode or 0, raw, best_resp, cid, in_tok, out_tok, cache_tok

    async def run(
        self,
        req: RunnerRequest,
        on_log: Optional[LogCallback] = None,
    ) -> RunnerResult:
        started = time.monotonic()
        agy_bin = resolve_agy_bin()

        if agy_bin:
            workdir = req.workdir or os.getcwd()
            Path(workdir).mkdir(parents=True, exist_ok=True)
            try:
                rc, raw, resp_text, cid, in_tok, out_tok, cache_tok = await self._exec_cli(
                    agy_bin, req, workdir, req.session_id.strip(), on_log
                )
                # If resume failed (e.g. session cleaned/missing), fall back cleanly once to a new session
                if rc != 0 and req.session_id.strip():
                    rc, raw, resp_text, cid, in_tok, out_tok, cache_tok = await self._exec_cli(
                        agy_bin, req, workdir, "", on_log
                    )

                duration_ms = int((time.monotonic() - started) * 1000)

                if rc != 0:
                    return RunnerResult(
                        ok=False,
                        output="",
                        logs=raw,
                        engine=self.engine_name,
                        model_used=req.model or "agy-cli",
                        effort_used=req.reasoning_effort,
                        duration_ms=duration_ms,
                        error=f"agy CLI 退出码 {rc}: {raw[-1000:]}",
                    )

                return RunnerResult(
                    ok=True,
                    output=resp_text or raw or "(无文本输出)",
                    logs=raw,
                    engine=self.engine_name,
                    model_used=req.model or "agy-cli",
                    effort_used=req.reasoning_effort,
                    duration_ms=duration_ms,
                    session_id=cid or req.session_id.strip(),
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    cache_read_tokens=cache_tok,
                    usage_is_cumulative=True,
                )
            except asyncio.TimeoutError:
                return RunnerResult(
                    ok=False,
                    output="",
                    engine=self.engine_name,
                    model_used=req.model or "agy-cli",
                    effort_used=req.reasoning_effort,
                    duration_ms=int((time.monotonic() - started) * 1000),
                    error=f"agy CLI 无输出超时（>{req.timeout_sec}s 无新进展或超过总时长上限）",
                )
            except Exception as exc:
                return RunnerResult(
                    ok=False,
                    output="",
                    engine=self.engine_name,
                    model_used=req.model or "agy-cli",
                    effort_used=req.reasoning_effort,
                    duration_ms=int((time.monotonic() - started) * 1000),
                    error=f"agy CLI 调用异常: {exc}",
                )

        if has_agy_sdk() and os.environ.get("GEMINI_API_KEY"):
            try:
                from google.antigravity import Agent, CapabilitiesConfig, LocalAgentConfig

                caps = CapabilitiesConfig() if req.mode == "work" else None
                kwargs: dict = {"system_instructions": req.system_prompt or "You are a helpful agent."}
                if caps is not None:
                    kwargs["capabilities"] = caps
                if req.model.strip():
                    kwargs["model"] = req.model.strip()

                try:
                    config = LocalAgentConfig(**kwargs)
                except TypeError:
                    kwargs.pop("model", None)
                    config = LocalAgentConfig(**kwargs)

                chunks: list[str] = []
                async with Agent(config) as agent:
                    prompt = req.prompt
                    if req.workdir and req.mode == "work":
                        prompt = f"[Working directory: {req.workdir}]\n\n{prompt}"
                    if req.timeout_sec and req.timeout_sec > 0:
                        response = await asyncio.wait_for(agent.chat(prompt), timeout=req.timeout_sec)
                    else:
                        response = await agent.chat(prompt)
                    async for token in response:
                        text = str(token)
                        chunks.append(text)
                        if on_log:
                            await on_log(text)

                duration_ms = int((time.monotonic() - started) * 1000)
                return RunnerResult(
                    ok=True,
                    output="".join(chunks).strip() or "(无文本输出)",
                    logs="[google-antigravity SDK] completed",
                    engine=self.engine_name,
                    model_used=req.model or "antigravity-sdk",
                    effort_used=req.reasoning_effort,
                    duration_ms=duration_ms,
                )
            except Exception as sdk_exc:
                return RunnerResult(
                    ok=False,
                    output="",
                    engine=self.engine_name,
                    model_used=req.model or "antigravity-sdk",
                    effort_used=req.reasoning_effort,
                    duration_ms=int((time.monotonic() - started) * 1000),
                    error=f"google-antigravity SDK 执行失败: {sdk_exc}",
                )

        return RunnerResult(
            ok=False,
            output="",
            engine=self.engine_name,
            model_used=req.model or "antigravity",
            effort_used=req.reasoning_effort,
            error="未检测到 agy CLI（可运行 irm https://antigravity.google/cli/install.ps1 | iex 安装），且未设置 GEMINI_API_KEY。",
        )
