from __future__ import annotations

import asyncio
import shutil
import subprocess
from typing import Any

import httpx

from ..config import hidden_subprocess_kwargs
from .runners.base import kill_process_tree


def check_docker_available() -> dict[str, Any]:
    docker_bin = shutil.which("docker") or shutil.which("docker.exe")
    if not docker_bin:
        return {"installed": False, "version": None}
    try:
        proc = subprocess.run(
            [docker_bin, "--version"],
            capture_output=True,
            text=True,
            timeout=3,
            **hidden_subprocess_kwargs(),
        )
        return {
            "installed": proc.returncode == 0,
            "version": proc.stdout.strip() if proc.returncode == 0 else None,
        }
    except Exception:
        return {"installed": False, "version": None}


async def run_docker_check(
    worktree_path: str,
    image: str = "python:3.12-slim",
    cmd: str = "ls -la && git status --short",
    timeout_sec: int = 60,
) -> tuple[bool, str]:
    docker_bin = shutil.which("docker") or shutil.which("docker.exe")
    if not docker_bin:
        return False, "未找到 docker.exe，无法运行 Docker 沙箱检查。"
    try:
        proc = await asyncio.create_subprocess_exec(
            docker_bin,
            "run",
            "--rm",
            "-v",
            f"{worktree_path}:/workspace",
            "-w",
            "/workspace",
            image or "python:3.12-slim",
            "sh",
            "-lc",
            cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            **hidden_subprocess_kwargs(),
        )
        assert proc.stdout is not None
        try:
            out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout_sec)
        except asyncio.CancelledError:
            await kill_process_tree(proc)
            raise
        except asyncio.TimeoutError:
            await kill_process_tree(proc)
            return False, f"Docker 沙箱执行超时（>{timeout_sec}s）"
        text = out.decode("utf-8", errors="replace").strip()
        return proc.returncode == 0, text[-8000:]
    except Exception as exc:
        return False, f"Docker 沙箱执行失败: {exc}"


async def dispatch_remote_sandbox(endpoint: str, payload: dict[str, Any]) -> tuple[bool, str]:
    url = endpoint.strip()
    if not url:
        return False, "未配置云沙箱 Endpoint URL"
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(url, json=payload)
            return resp.status_code < 400, f"HTTP {resp.status_code}: {resp.text[:1000]}"
    except Exception as exc:
        return False, f"云沙箱请求失败: {exc}"
