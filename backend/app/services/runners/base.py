from __future__ import annotations

import asyncio
import subprocess
import sys
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Awaitable, Callable, Literal, Optional


LogCallback = Callable[[str], Awaitable[None]]


async def kill_process_tree(proc: asyncio.subprocess.Process) -> None:
    """Terminates a subprocess and all of its child processes (critical on Windows where proc.kill() orphans children)."""
    if proc.returncode is not None:
        return
    if sys.platform == "win32" and proc.pid:
        try:
            si = subprocess.STARTUPINFO()
            si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            si.wShowWindow = 0
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                timeout=4,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000),
                startupinfo=si,
            )
        except Exception:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
    else:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
    try:
        await asyncio.wait_for(proc.wait(), timeout=3.0)
    except Exception:
        pass


@dataclass
class RunnerRequest:
    prompt: str
    system_prompt: str = ""
    mode: Literal["chat", "work"] = "chat"
    model: str = ""
    reasoning_effort: Literal["minimal", "none", "low", "medium", "high", "xhigh", "max", "ultra"] = "low"
    workdir: str = ""
    timeout_sec: int = 0  # 0 = no timeout limit; positive = hard timeout in seconds (e.g. fast router calls)
    allow_native_skills: bool = True
    session_id: str = ""
    session_tool_profile: str = ""
    persist_session: bool = False
    remote_agent: bool = False
    mcp_url: str = ""
    images: list[str] = field(default_factory=list)
    capability_hint_text: str = ""
    can_execute_code: bool = True


@dataclass
class RunnerResult:
    ok: bool
    output: str
    logs: str = ""
    engine: str = ""
    model_used: str = ""
    effort_used: str = ""
    duration_ms: int = 0
    session_id: str = ""
    tool_profile_used: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    usage_is_cumulative: bool = False
    error: Optional[str] = None
    metadata: dict = field(default_factory=dict)


class AgentRunner(ABC):
    engine_name: str = "base"

    @abstractmethod
    async def run(
        self,
        req: RunnerRequest,
        on_log: Optional[LogCallback] = None,
    ) -> RunnerResult:
        raise NotImplementedError
