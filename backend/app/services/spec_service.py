from __future__ import annotations

import difflib
import hashlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..database import utc_now

DEFAULT_SPEC_TEMPLATE = """# 项目活契约 (SPEC)

> 本文件作为工作区 `.hub/SPEC.md` 持久化保存，是群聊拍板与编码执行之间的唯一真相源。

## 1. 目标与范围
- 待补充核心目标与边界

## 2. 接口与数据契约
- 待补充关键数据结构、接口或模块划分

## 3. 验收标准
- 待补充可测试、可验证的完成标准

## 4. 群聊决策沉淀
"""


def _spec_paths(workspace_path: str) -> tuple[Path, Path]:
    ws = Path(workspace_path)
    hub_dir = ws / ".hub"
    return hub_dir / "SPEC.md", hub_dir / ".spec_prev.md"


def read_spec(workspace_path: str) -> dict[str, Any]:
    if not workspace_path:
        return {
            "exists": False,
            "path": "",
            "content": DEFAULT_SPEC_TEMPLATE,
            "updated_at": "",
        }
    spec_file, _ = _spec_paths(workspace_path)
    if spec_file.is_file():
        mtime_iso = datetime.fromtimestamp(
            spec_file.stat().st_mtime, tz=timezone.utc
        ).isoformat()
        return {
            "exists": True,
            "path": str(spec_file),
            "content": spec_file.read_text(encoding="utf-8", errors="replace"),
            "updated_at": mtime_iso,
        }
    return {
        "exists": False,
        "path": str(spec_file),
        "content": DEFAULT_SPEC_TEMPLATE,
        "updated_at": "",
    }


def write_spec(workspace_path: str, content: str) -> dict[str, Any]:
    if not workspace_path:
        raise ValueError("当前群未绑定本地项目工作区，无法保存 SPEC.md")
    spec_file, prev_file = _spec_paths(workspace_path)
    spec_file.parent.mkdir(parents=True, exist_ok=True)
    if spec_file.is_file():
        old_text = spec_file.read_text(encoding="utf-8", errors="replace")
        if old_text != content:
            prev_file.write_text(old_text, encoding="utf-8")
    spec_file.write_text(content, encoding="utf-8")
    return {
        "exists": True,
        "path": str(spec_file),
        "content": content,
        "updated_at": utc_now(),
    }


def append_to_spec(workspace_path: str, text: str, sender_name: str = "") -> dict[str, Any]:
    cur = read_spec(workspace_path)
    base = cur["content"].rstrip()
    clean = " ".join(text.strip().splitlines())
    if len(clean) > 400:
        clean = clean[:400] + "…"
    stamp = utc_now()[:16].replace("T", " ")
    who = f"[{sender_name}] " if sender_name else ""
    bullet = f"- ({stamp}) {who}{clean}"
    if "## 4. 群聊决策沉淀" not in base:
        base += "\n\n## 4. 群聊决策沉淀"
    updated = f"{base}\n{bullet}\n"
    return write_spec(workspace_path, updated)


def get_spec_context_for_work(workspace_path: str, max_chars: int = 2400) -> str:
    if not workspace_path:
        return ""
    spec_file, prev_file = _spec_paths(workspace_path)
    if not spec_file.is_file():
        return ""
    content = spec_file.read_text(encoding="utf-8", errors="replace").strip()
    if not content:
        return ""
    snippet = content[:max_chars] + ("\n...(SPEC 已截断)..." if len(content) > max_chars else "")

    diff_block = ""
    if prev_file.is_file():
        prev_text = prev_file.read_text(encoding="utf-8", errors="replace")
        if prev_text != content:
            diff_lines = list(
                difflib.unified_diff(
                    prev_text.splitlines(),
                    content.splitlines(),
                    fromfile="SPEC.prev",
                    tofile="SPEC.md",
                    lineterm="",
                    n=1,
                )
            )
            if diff_lines:
                diff_block = "\n\n【SPEC 最近变更摘要】\n" + "\n".join(diff_lines[:25])

    return f"【项目活契约 (.hub/SPEC.md)】\n{snippet}{diff_block}"


def get_spec_hash(workspace_path: str) -> str:
    """Returns a stable 8-char hash of `.hub/SPEC.md` so resumed work sessions skip unchanged specs (0 tokens)."""
    if not workspace_path:
        return hashlib.sha256(b"").hexdigest()[:8]
    spec_file, _ = _spec_paths(workspace_path)
    if not spec_file.is_file():
        return hashlib.sha256(b"").hexdigest()[:8]
    content = spec_file.read_text(encoding="utf-8", errors="replace").strip()
    return hashlib.sha256(content.encode("utf-8")).hexdigest()[:8]


def get_spec_delta_for_resumed_work(workspace_path: str, max_chars: int = 1200) -> str:
    """Returns only the compact SPEC diff (or bounded snippet if no `.spec_prev.md`) for a resumed work session."""
    if not workspace_path:
        return ""
    spec_file, prev_file = _spec_paths(workspace_path)
    if not spec_file.is_file():
        return "【项目活契约 (.hub/SPEC.md) 已移除或清空】"
    content = spec_file.read_text(encoding="utf-8", errors="replace").strip()
    if not content:
        return "【项目活契约 (.hub/SPEC.md) 已清空】"

    if prev_file.is_file():
        prev_text = prev_file.read_text(encoding="utf-8", errors="replace").strip()
        if prev_text and prev_text != content:
            diff_lines = list(
                difflib.unified_diff(
                    prev_text.splitlines(),
                    content.splitlines(),
                    fromfile="SPEC.prev",
                    tofile="SPEC.md",
                    lineterm="",
                    n=1,
                )
            )
            if diff_lines:
                diff_body = "\n".join(diff_lines)
                if len(diff_body) > max_chars:
                    diff_body = diff_body[:max_chars].rstrip("\n") + "\n...(SPEC 变更已截断)..."
                return f"【项目活契约 (.hub/SPEC.md) 已更新 — 仅附变更 Diff】\n{diff_body}"

    snippet = content[:max_chars] + ("\n...(SPEC 已截断)..." if len(content) > max_chars else "")
    return f"【项目活契约 (.hub/SPEC.md) 已更新】\n{snippet}"
