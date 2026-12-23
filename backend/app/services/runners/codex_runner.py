from __future__ import annotations

import asyncio
import json
import os
import tempfile
import time
import tomllib
from pathlib import Path
from typing import Optional

from ...config import build_subprocess_env, hidden_subprocess_kwargs, resolve_codex_bin
from .base import AgentRunner, LogCallback, RunnerRequest, RunnerResult, kill_process_tree

_HEAVY_MCP_CANDIDATES = ("rea", "node_repl")
# Codex Desktop Electron-only plugins that cannot connect in standalone `codex exec`
_DESKTOP_ONLY_PLUGINS = (
    "browser@openai-bundled",
    "chrome@openai-bundled",
    "computer-use@openai-bundled",
    "unified-computer-use@openai-bundled",
)
# Heavy optional Office plugins disabled per-call unless mentioned in prompt OR matching files exist in workdir
_OFFICE_PLUGIN_MAP: dict[str, tuple[str, tuple[str, ...]]] = {
    "documents": ("documents@openai-primary-runtime", ("word", "docx", ".doc", "公文", "合同文档", "文档排版")),
    "spreadsheets": ("spreadsheets@openai-primary-runtime", ("excel", "xlsx", ".xls", "spreadsheet", "表格", "csv", "透视表")),
    "presentations": ("presentations@openai-primary-runtime", ("ppt", "pptx", "slide", "幻灯片", "演示文稿", "presentation")),
    "pdf": ("pdf@openai-primary-runtime", ("pdf", ".pdf")),
    "template": ("template-creator@openai-primary-runtime", ("template-creator", "模板创建")),
}
_EXT_TO_CAPABILITY: dict[str, str] = {
    ".docx": "documents",
    ".doc": "documents",
    ".xlsx": "spreadsheets",
    ".xls": "spreadsheets",
    ".csv": "spreadsheets",
    ".pptx": "presentations",
    ".ppt": "presentations",
    ".pdf": "pdf",
    ".mp4": "video",
    ".mov": "video",
    ".mkv": "video",
    ".avi": "video",
    ".webm": "video",
}
_SNIFF_SKIP_DIRS = {".git", "node_modules", "dist", "build", ".venv", "venv", "__pycache__", ".next", ".cache"}

_BROWSER_UI_CUES = (
    "browser", "chrome", "playwright", "puppeteer", "selenium",
    "网页", "浏览器", "打开链接", "打开这个链接", "截图", "前端预览",
    "桌面自动化", "computer_use", "http://", "https://",
)
_SHELL_WORK_CUES = (
    "终端", "命令行", "shell", "ffmpeg", "视频", ".mp4", "抽帧",
    "工作区", "目录", "运行", "执行", "脚本", "查看文件", "读文件",
    "代码", "修改", "构建", "测试", "diff", "git", "文件", "src/",
)
# Tighter shell cue set for non-coding roles (e.g. PM/Planner) in chat mode so casual discussion of
# "代码/测试/修改" does not permanently unlock shell_tool + workspace plugins.
_NON_CODER_SHELL_CUES = (
    "终端", "命令行", "shell", "ffmpeg", "视频", ".mp4", "抽帧",
    "查看文件", "读文件", "看下文件", "uploads/",
)
_VIDEO_REMOTE_CUES = (
    "视频", ".mp4", ".mov", ".mkv", "video understanding", "video-understanding", "抽帧", "剪辑", "画面",
)
_PLUGIN_SKILL_CUES = (
    "插件", "skill", "技能", "github", "pdf", "excel", "ppt", "word", "docx", "xlsx", "pptx",
    "spreadsheet", "presentation", "document", "visualize", "video understanding",
)
_REA_CUES = (
    "rea", "逆向", "反编译", "反汇编", "ghidra", "ida", "apk", "ipa",
    "macho", "mach-o", "固件", "二进制", "decompile", "disassemble",
)
_REPL_CUES = ("node_repl", "js_repl", "repl")


def _prompt_has_any(prompt: str, cues: tuple[str, ...]) -> bool:
    low = (prompt or "").lower()
    return any(c in low for c in cues)


def _sniff_workspace_capabilities(workdir: str, max_entries: int = 160) -> set[str]:
    """Fast (<2ms) workspace file-extension sniff prioritizing root & uploads/ so large subdirs never starve uploads."""
    caps: set[str] = set()
    if not workdir:
        return caps
    root = Path(workdir)
    if not root.is_dir():
        return caps
    scanned = 0

    def _scan_dir(folder: Path, limit: int) -> list[Path]:
        nonlocal scanned
        subdirs: list[Path] = []
        count_here = 0
        try:
            entries = list(folder.iterdir())
        except OSError:
            return subdirs
        for entry in entries:
            if scanned >= max_entries or count_here >= limit:
                break
            scanned += 1
            count_here += 1
            name = entry.name
            try:
                if entry.is_dir():
                    if name not in _SNIFF_SKIP_DIRS and not name.startswith("."):
                        subdirs.append(entry)
                else:
                    cap = _EXT_TO_CAPABILITY.get(entry.suffix.lower())
                    if cap:
                        caps.add(cap)
            except OSError:
                continue
        return subdirs

    try:
        # 1. Scan root level first
        top_subdirs = _scan_dir(root, limit=60)
        # 2. Always prioritize `uploads/` next so newly uploaded PDF/Excel/Video files are never starved
        uploads_dir = root / "uploads"
        if uploads_dir.is_dir() and scanned < max_entries:
            _scan_dir(uploads_dir, limit=60)
        # 3. Breadth-first scan remaining top-level subdirectories with a per-directory cap
        for sub in top_subdirs:
            if scanned >= max_entries:
                break
            if sub.name.lower() == "uploads":
                continue
            _scan_dir(sub, limit=25)
    except Exception:
        pass
    return caps


def _configured_heavy_mcps() -> list[str]:
    """Detects heavy MCP servers defined in user's config.toml so we only disable existing entries."""
    candidates: list[Path] = []
    codex_home = os.environ.get("CODEX_HOME", "").strip()
    if codex_home:
        candidates.append(Path(codex_home) / "config.toml")
    candidates.append(Path.home() / ".codex" / "config.toml")

    for cfg_path in candidates:
        if cfg_path.is_file():
            try:
                data = tomllib.loads(cfg_path.read_text(encoding="utf-8", errors="replace"))
                mcp_servers = data.get("mcp_servers") or {}
                if isinstance(mcp_servers, dict):
                    return [name for name in _HEAVY_MCP_CANDIDATES if name in mcp_servers]
            except Exception:
                pass
            break
    return []


def _parse_profile_tokens(profile: str) -> set[str]:
    if not profile or profile == "slim":
        return set()
    return {t.strip() for t in profile.split("+") if t.strip() and t.strip() != "slim"}


def _build_cost_flags_with_profile(req: RunnerRequest) -> tuple[list[str], str]:
    """
    Builds per-call Codex CLI flags balancing minimal token cost, automatic workspace plugin discovery,
    and Prompt Prefix Cache stickiness:
    - Always bypasses broken Windows elevated sandbox helper via `--dangerously-bypass-approvals-and-sandbox`.
    - Always disables the 4 Codex Desktop Electron-only browser/CUA plugins that fail in standalone `codex exec`.
    - Selectively disables heavy Office plugins unless mentioned in prompt OR matching files exist in workdir.
    - Preserves active capabilities on a resumed session (`req.session_tool_profile`) so tool schemas never shrink
      mid-session and invalidate OpenAI's prompt prefix cache; resets cleanly to minimal profile on new sessions.
    """
    flags: list[str] = [
        "--dangerously-bypass-approvals-and-sandbox",
        "-c", "features.respect_system_proxy=true",
        "--disable", "memories",
    ]
    sticky_caps = _parse_profile_tokens(req.session_tool_profile) if req.session_id else set()
    ws_caps = _sniff_workspace_capabilities(req.workdir) if req.allow_native_skills else set()

    if req.mode == "chat":
        # Prefer isolated current-turn trigger text when supplied so historical peer chatter in `delta_ctx`
        # never falsely upgrades a slim chat session to heavy shell/plugin tool profiles.
        prompt_only = (req.capability_hint_text or "").strip() or (req.prompt or "")
        shell_cues = _SHELL_WORK_CUES if req.can_execute_code else _NON_CODER_SHELL_CUES
        caps: set[str] = set(sticky_caps)
        if req.allow_native_skills:
            if _prompt_has_any(prompt_only, shell_cues):
                caps.add("shell")
            if _prompt_has_any(prompt_only, _BROWSER_UI_CUES):
                caps.add("browser")
            if _prompt_has_any(prompt_only, _VIDEO_REMOTE_CUES) or "video" in ws_caps:
                if _prompt_has_any(prompt_only, _VIDEO_REMOTE_CUES) or _prompt_has_any(prompt_only, shell_cues):
                    caps.add("video")
                    caps.add("remote")
            if _prompt_has_any(prompt_only, _PLUGIN_SKILL_CUES):
                caps.add("plugins")
                if "github" in prompt_only.lower():
                    caps.add("remote")
            for cap_key, (_, cues) in _OFFICE_PLUGIN_MAP.items():
                if _prompt_has_any(prompt_only, cues) or (cap_key in ws_caps and "shell" in caps):
                    caps.add(cap_key)
                    caps.add("plugins")
            if _prompt_has_any(prompt_only, _REA_CUES):
                caps.add("rea")
                caps.add("shell")
            if _prompt_has_any(prompt_only, _REPL_CUES):
                caps.add("repl")

        want_shell = "shell" in caps
        want_browser = "browser" in caps
        want_remote = "remote" in caps or "video" in caps
        want_plugins = bool(caps - {"shell"})

        if not want_shell and not want_plugins and not want_browser and not want_remote:
            flags.extend([
                "--ignore-user-config",
                "--ignore-rules",
                "--disable", "apps",
                "--disable", "remote_plugin",
                "--disable", "plugins",
                "--disable", "browser_use",
                "--disable", "computer_use",
                "--disable", "tool_suggest",
                "--disable", "shell_tool",
            ])
            flags.extend(["-c", "model_auto_compact_token_limit=50000"])
            return flags, "slim"

        flags.append("--ignore-rules")
        if not want_remote:
            flags.extend(["--disable", "apps", "--disable", "remote_plugin"])
        if not want_plugins and not want_shell:
            flags.extend(["--disable", "plugins", "--disable", "tool_suggest"])
        elif not want_plugins:
            # Keep local skills/shell lean without full plugin suggest overhead
            flags.extend(["--disable", "tool_suggest"])
        if not want_browser:
            flags.extend(["--disable", "browser_use", "--disable", "computer_use"])
        if not want_shell:
            flags.extend(["--disable", "shell_tool"])

        # Always suppress desktop-only browser/CUA plugins that fail outside Codex Desktop Electron host
        for pid in _DESKTOP_ONLY_PLUGINS:
            flags.extend(["-c", f'plugins."{pid}".enabled=false'])
        # Suppress heavy Office plugins unless matched by prompt or workspace files
        for cap_key, (pid, _) in _OFFICE_PLUGIN_MAP.items():
            if cap_key not in caps:
                flags.extend(["-c", f'plugins."{pid}".enabled=false'])

        for mcp_name in _configured_heavy_mcps():
            if mcp_name == "rea" and "rea" in caps:
                continue
            if mcp_name == "node_repl" and ("repl" in caps or want_browser):
                continue
            flags.extend(["-c", f"mcp_servers.{mcp_name}.enabled=false"])

        flags.extend(["-c", "model_auto_compact_token_limit=50000"])
        profile_str = "+".join(sorted(caps)) if caps else "slim"
        return flags, profile_str

    # Work mode
    if not req.allow_native_skills:
        flags.extend([
            "--ignore-user-config",
            "--disable", "apps",
            "--disable", "remote_plugin",
            "--disable", "plugins",
            "--disable", "browser_use",
            "--disable", "computer_use",
            "--disable", "tool_suggest",
        ])
        profile_str = "work_strict"
    else:
        combined_text = f"{req.system_prompt}\n{req.prompt}"
        caps = set(sticky_caps) | {"work"}
        if _prompt_has_any(combined_text, _BROWSER_UI_CUES):
            caps.add("browser")
        if _prompt_has_any(combined_text, _VIDEO_REMOTE_CUES) or "video" in ws_caps:
            caps.add("video")
            caps.add("remote")
        for cap_key, (_, cues) in _OFFICE_PLUGIN_MAP.items():
            if _prompt_has_any(combined_text, cues) or cap_key in ws_caps:
                caps.add(cap_key)
        if _prompt_has_any(combined_text, _REA_CUES):
            caps.add("rea")
        if _prompt_has_any(combined_text, _REPL_CUES):
            caps.add("repl")

        if "remote" not in caps and "github" not in combined_text.lower():
            flags.extend(["--disable", "apps", "--disable", "remote_plugin"])
        if "browser" not in caps:
            flags.extend(["--disable", "browser_use", "--disable", "computer_use"])
        for pid in _DESKTOP_ONLY_PLUGINS:
            flags.extend(["-c", f'plugins."{pid}".enabled=false'])
        for cap_key, (pid, _) in _OFFICE_PLUGIN_MAP.items():
            if cap_key not in caps:
                flags.extend(["-c", f'plugins."{pid}".enabled=false'])
        for mcp_name in _configured_heavy_mcps():
            if mcp_name == "rea" and "rea" in caps:
                continue
            if mcp_name == "node_repl" and ("repl" in caps or "browser" in caps):
                continue
            flags.extend(["-c", f"mcp_servers.{mcp_name}.enabled=false"])
        profile_str = "+".join(sorted(caps))

    if req.mcp_url:
        flags.extend([
            "-c", f'mcp_servers.hub_mcp.url="{req.mcp_url}"',
            "-c", "mcp_servers.hub_mcp.enabled=true",
        ])
    flags.extend(["-c", "model_auto_compact_token_limit=100000"])
    return flags, profile_str


def _build_cost_flags(req: RunnerRequest) -> list[str]:
    flags, _ = _build_cost_flags_with_profile(req)
    return flags


class CodexCliRunner(AgentRunner):
    engine_name = "codex"

    async def _run_once(
        self,
        codex_bin: str,
        req: RunnerRequest,
        workdir: str,
        resume_id: str,
        on_log: Optional[LogCallback],
    ) -> tuple[int, str, str, str, int, int, int, str]:
        full_prompt = req.prompt
        if req.system_prompt and not resume_id:
            full_prompt = f"<SYSTEM_INSTRUCTIONS>\n{req.system_prompt}\n</SYSTEM_INSTRUCTIONS>\n\n{req.prompt}"

        with tempfile.NamedTemporaryFile(
            mode="w+", suffix=".txt", delete=False, encoding="utf-8"
        ) as tmp:
            out_file = tmp.name

        cost_flags, profile_used = _build_cost_flags_with_profile(req)
        img_flags: list[str] = []
        for img_path in req.images or []:
            if img_path and Path(img_path).is_file():
                img_flags.extend(["-i", img_path])

        if resume_id:
            cmd = [
                codex_bin,
                "exec",
                "resume",
                "--skip-git-repo-check",
                "--json",
                "-o",
                out_file,
                "-c",
                f'model_reasoning_effort="{req.reasoning_effort}"',
                *cost_flags,
                *img_flags,
            ]
            if req.model.strip():
                cmd.extend(["-m", req.model.strip()])
            cmd.extend([resume_id, "-"])
        else:
            cmd = [
                codex_bin,
                "exec",
                "--skip-git-repo-check",
                "--color",
                "never",
                "--json",
                "-o",
                out_file,
                "-C",
                workdir,
                "-c",
                f'model_reasoning_effort="{req.reasoning_effort}"',
                *cost_flags,
                *img_flags,
            ]
            if req.mode == "chat" and not req.persist_session and not req.session_id:
                # Ephemeral only for one-off calls; persistent group/DM/work sessions keep rollout for resume & cache
                cmd.append("--ephemeral")

            if req.model.strip():
                cmd.extend(["-m", req.model.strip()])
            cmd.append("-")

        logs_lines: list[str] = []
        last_agent_text = ""
        thread_id = resume_id
        in_tok = 0
        out_tok = 0
        cache_read_tok = 0

        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                cwd=workdir,
                env=build_subprocess_env(),
                limit=4 * 1024 * 1024,
                **hidden_subprocess_kwargs(),
            )
            assert proc.stdin is not None
            assert proc.stdout is not None

            proc.stdin.write(full_prompt.encode("utf-8"))
            await proc.stdin.drain()
            proc.stdin.close()

            async def _read_stream() -> None:
                nonlocal last_agent_text, thread_id, in_tok, out_tok, cache_read_tok
                while True:
                    raw_line = await proc.stdout.readline()
                    if not raw_line:
                        break
                    line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                    if not line:
                        continue
                    logs_lines.append(line)
                    if on_log:
                        await on_log(line)
                    if line.startswith("{"):
                        try:
                            ev = json.loads(line)
                            if isinstance(ev, dict):
                                if ev.get("type") == "thread.started" and ev.get("thread_id"):
                                    thread_id = str(ev["thread_id"])
                                if ev.get("type") == "turn.completed" and isinstance(ev.get("usage"), dict):
                                    # Codex CLI emits cumulative thread usage in `turn.completed.usage`;
                                    # overwrite with the latest total so multi-turn/resumed runs never double-count.
                                    in_tok = max(in_tok, int(ev["usage"].get("input_tokens") or 0))
                                    out_tok = max(out_tok, int(ev["usage"].get("output_tokens") or 0))
                                    cache_read_tok = max(
                                        cache_read_tok, int(ev["usage"].get("cached_input_tokens") or 0)
                                    )
                                item = ev.get("item")
                                if isinstance(item, dict) and item.get("type") == "agent_message":
                                    txt = item.get("text") or ""
                                    if txt:
                                        last_agent_text = txt
                        except Exception:
                            pass

            try:
                if req.timeout_sec and req.timeout_sec > 0:
                    await asyncio.wait_for(_read_stream(), timeout=req.timeout_sec)
                else:
                    await _read_stream()
                rc = await asyncio.wait_for(proc.wait(), timeout=15)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                await kill_process_tree(proc)
                raise

            out_text = ""
            out_path = Path(out_file)
            if out_path.exists():
                out_text = out_path.read_text(encoding="utf-8", errors="replace").strip()
            if not out_text:
                out_text = last_agent_text.strip()

            return rc, out_text, "\n".join(logs_lines), thread_id, in_tok, out_tok, cache_read_tok, profile_used
        finally:
            try:
                Path(out_file).unlink(missing_ok=True)
            except OSError:
                pass

    async def run(
        self,
        req: RunnerRequest,
        on_log: Optional[LogCallback] = None,
    ) -> RunnerResult:
        started = time.monotonic()
        codex_bin = resolve_codex_bin()
        if not codex_bin:
            return RunnerResult(
                ok=False,
                output="",
                engine=self.engine_name,
                model_used=req.model,
                effort_used=req.reasoning_effort,
                error="未找到 codex.exe，请检查安装路径或设置环境变量 ACH_CODEX_BIN。",
            )

        workdir = req.workdir or os.getcwd()
        Path(workdir).mkdir(parents=True, exist_ok=True)

        try:
            resume_id = req.session_id.strip()
            rc, out_text, logs, thread_id, in_tok, out_tok, cache_read_tok, profile_used = await self._run_once(
                codex_bin, req, workdir, resume_id, on_log
            )
            # Graceful fallback if stored thread_id no longer exists on disk
            if rc != 0 and not out_text and resume_id:
                fresh_req = RunnerRequest(
                    prompt=req.prompt,
                    system_prompt=req.system_prompt,
                    mode=req.mode,
                    model=req.model,
                    reasoning_effort=req.reasoning_effort,
                    workdir=req.workdir,
                    timeout_sec=req.timeout_sec,
                    allow_native_skills=req.allow_native_skills,
                    session_id="",
                    session_tool_profile="",
                    persist_session=req.persist_session,
                    remote_agent=req.remote_agent,
                    mcp_url=req.mcp_url,
                    images=req.images,
                )
                rc, out_text, logs, thread_id, in_tok, out_tok, cache_read_tok, profile_used = await self._run_once(
                    codex_bin, fresh_req, workdir, "", on_log
                )

            duration_ms = int((time.monotonic() - started) * 1000)
            if rc != 0 and not out_text:
                tail = "\n".join(logs.splitlines()[-15:])
                return RunnerResult(
                    ok=False,
                    output="",
                    logs=logs,
                    engine=self.engine_name,
                    model_used=req.model or "codex-default",
                    effort_used=req.reasoning_effort,
                    duration_ms=duration_ms,
                    error=f"codex exec 退出码 {rc}: {tail}",
                )

            return RunnerResult(
                ok=True,
                output=out_text or "(无文本输出)",
                logs=logs,
                engine=self.engine_name,
                model_used=req.model or "codex-default",
                effort_used=req.reasoning_effort,
                duration_ms=duration_ms,
                session_id=thread_id,
                tool_profile_used=profile_used,
                input_tokens=in_tok,
                output_tokens=out_tok,
                cache_read_tokens=cache_read_tok,
                usage_is_cumulative=True,
            )
        except asyncio.TimeoutError:
            return RunnerResult(
                ok=False,
                output="",
                engine=self.engine_name,
                model_used=req.model or "codex-default",
                effort_used=req.reasoning_effort,
                duration_ms=int((time.monotonic() - started) * 1000),
                error=f"codex exec 无输出超时（>{req.timeout_sec}s 无新进展或超过总时长上限）",
            )
        except Exception as exc:
            return RunnerResult(
                ok=False,
                output="",
                engine=self.engine_name,
                model_used=req.model or "codex-default",
                effort_used=req.reasoning_effort,
                duration_ms=int((time.monotonic() - started) * 1000),
                error=f"codex exec 调用异常: {exc}",
            )
