from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

from ..config import hidden_subprocess_kwargs


def _run_git(cwd: Path, args: list[str]) -> tuple[int, str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        **hidden_subprocess_kwargs(),
    )
    out = (proc.stdout or "") + (("\n" + proc.stderr) if proc.stderr else "")
    return proc.returncode, out.strip()


def ensure_git_repo(workspace_path: str) -> Path:
    ws = Path(workspace_path)
    ws.mkdir(parents=True, exist_ok=True)
    if not (ws / ".git").exists():
        _run_git(ws, ["init"])
        _run_git(ws, ["config", "user.name", "AI Company Hub"])
        _run_git(ws, ["config", "user.email", "ai-hub@local"])
        readme = ws / "README.md"
        if not readme.exists():
            readme.write_text("# AI Project Workspace\n", encoding="utf-8")
        _run_git(ws, ["add", "."])
        _run_git(ws, ["commit", "-m", "chore: init workspace"])
    return ws


def prepare_task_worktree(workspace_path: str, task_id: str) -> tuple[str, str]:
    """Creates or reuses an isolated git worktree under <ws>/.worktrees/<task_id>."""
    ws = ensure_git_repo(workspace_path)
    branch_name = f"agent/{task_id}"
    wt_dir = ws / ".worktrees" / task_id
    if wt_dir.exists():
        return branch_name, str(wt_dir)

    wt_dir.parent.mkdir(parents=True, exist_ok=True)
    code, _ = _run_git(ws, ["rev-parse", "--verify", branch_name])
    if code == 0:
        code_wt, _ = _run_git(ws, ["worktree", "add", str(wt_dir), branch_name])
    else:
        code_wt, _ = _run_git(ws, ["worktree", "add", "-b", branch_name, str(wt_dir)])

    if code_wt != 0:
        return "main", str(ws)
    return branch_name, str(wt_dir)


def capture_worktree_diff(worktree_path: str) -> str:
    wt = Path(worktree_path)
    if not wt.exists():
        return ""
    _, status = _run_git(wt, ["status", "--short"])
    _, diff = _run_git(wt, ["diff"])
    parts = []
    if status:
        parts.append("=== GIT STATUS ===\n" + status)
    if diff:
        parts.append("=== GIT DIFF ===\n" + diff[:24000])
    if not parts:
        return "(工作区无代码变更)"
    return "\n\n".join(parts)


def _parse_merge_tree_conflicts(output: str) -> list[str]:
    conflicts: list[str] = []
    for raw_line in (output or "").splitlines():
        line = raw_line.strip()
        if not line.startswith("CONFLICT"):
            continue
        item = ""
        if "Merge conflict in " in line:
            item = line.split("Merge conflict in ", 1)[1].strip()
        elif "): " in line:
            after_colon = line.split("): ", 1)[1].strip()
            if " deleted in " in after_colon:
                item = after_colon.split(" deleted in ", 1)[0].strip()
            else:
                item = after_colon
        if not item:
            item = line
        if item and item not in conflicts:
            conflicts.append(item)
    return conflicts


def _list_uncommitted_files(wt: Path) -> list[str]:
    if not wt.exists():
        return []
    rc, st = _run_git(wt, ["status", "--porcelain"])
    if rc != 0 or not st:
        return []
    files: list[str] = []
    for raw in st.splitlines():
        line = raw.strip()
        if not line:
            continue
        parts = line.split(None, 1)
        if len(parts) < 2:
            continue
        path_part = parts[1].strip()
        if " -> " in path_part:
            path_part = path_part.split(" -> ", 1)[1].strip()
        path_part = path_part.strip('"').replace("\\", "/")
        if path_part and path_part not in files:
            files.append(path_part)
    return files


def preflight_merge_check(
    workspace_path: str,
    branch_name: str,
    worktree_path: str = "",
) -> dict:
    """Zero-cost conflict preflight using `git merge-tree --write-tree` without touching main working tree."""
    ws = Path(workspace_path) if workspace_path else None
    if not ws or not ws.exists() or not (ws / ".git").exists():
        return {
            "ok": False,
            "can_merge": False,
            "base_branch": "",
            "branch_name": branch_name or "",
            "conflicts": [],
            "uncommitted_files": [],
            "summary": "主工作区不是有效 Git 仓库",
            "raw_output": "",
        }

    rc_cur, main_branch = _run_git(ws, ["rev-parse", "--abbrev-ref", "HEAD"])
    if rc_cur != 0 or not main_branch or main_branch == "HEAD":
        main_branch = "master"

    if not branch_name or branch_name == main_branch:
        return {
            "ok": True,
            "can_merge": True,
            "base_branch": main_branch,
            "branch_name": branch_name or main_branch,
            "conflicts": [],
            "uncommitted_files": [],
            "summary": "当前已在主分支，无需合并",
            "raw_output": "",
        }

    rc_ver, _ = _run_git(ws, ["rev-parse", "--verify", branch_name])
    if rc_ver != 0:
        return {
            "ok": False,
            "can_merge": False,
            "base_branch": main_branch,
            "branch_name": branch_name,
            "conflicts": [],
            "uncommitted_files": [],
            "summary": f"目标分支 `{branch_name}` 尚不存在（可能尚未开始执行）",
            "raw_output": "",
        }

    wt = Path(worktree_path) if worktree_path else ws
    uncommitted_files = _list_uncommitted_files(wt) if wt != ws else []

    rc_mt, out_mt = _run_git(ws, ["merge-tree", "--write-tree", main_branch, branch_name])
    conflicts = _parse_merge_tree_conflicts(out_mt) if rc_mt != 0 else []

    if uncommitted_files:
        rc_mb, mb = _run_git(ws, ["merge-base", main_branch, branch_name])
        if rc_mb == 0 and mb:
            rc_mc, main_changed_raw = _run_git(ws, ["diff", "--name-only", f"{mb}..{main_branch}"])
            if rc_mc == 0 and main_changed_raw:
                main_changed = {
                    line.strip().replace("\\", "/")
                    for line in main_changed_raw.splitlines()
                    if line.strip()
                }
                for f in uncommitted_files:
                    if f in main_changed:
                        tag = f"{f} (工作树未提交改动与 {main_branch} 冲突)"
                        if tag not in conflicts:
                            conflicts.append(tag)

    can_merge = (rc_mt == 0) and (len(conflicts) == 0)
    if can_merge:
        if uncommitted_files:
            summary = f"预检通过：`{branch_name}` 可无冲突合入 `{main_branch}`（工作树另有 {len(uncommitted_files)} 个未提交文件将在合并时自动提交）。"
        else:
            summary = f"预检通过：`{branch_name}` 可零冲突直接合入 `{main_branch}`。"
    else:
        detail = ", ".join(conflicts[:8]) if conflicts else (out_mt.splitlines()[-1] if out_mt else "未知冲突")
        summary = f"检测到合并冲突（未污染主工作区）：{detail}"

    return {
        "ok": True,
        "can_merge": can_merge,
        "base_branch": main_branch,
        "branch_name": branch_name,
        "conflicts": conflicts,
        "uncommitted_files": uncommitted_files,
        "summary": summary,
        "raw_output": out_mt[:8000],
    }


def commit_and_merge_worktree(
    workspace_path: str,
    branch_name: str,
    worktree_path: str,
    commit_msg: str,
) -> tuple[bool, str]:
    ws = Path(workspace_path)
    wt = Path(worktree_path) if worktree_path else ws
    if not ws.exists() or not (ws / ".git").exists():
        return False, "主工作区不是有效 Git 仓库"

    # Commit pending changes in worktree
    if wt.exists():
        _, st = _run_git(wt, ["status", "--porcelain"])
        if st:
            _run_git(wt, ["config", "user.name", "AI Company Hub"])
            _run_git(wt, ["config", "user.email", "ai-hub@local"])
            _run_git(wt, ["add", "."])
            rc_c, out_c = _run_git(wt, ["commit", "-m", commit_msg])
            if rc_c != 0 and "nothing to commit" not in out_c.lower():
                return False, f"提交变更失败: {out_c}"

    if not branch_name or branch_name in ("main", "master"):
        return True, "变更已在主分支直接提交"

    rc_cur, main_branch = _run_git(ws, ["rev-parse", "--abbrev-ref", "HEAD"])
    if rc_cur != 0 or not main_branch or main_branch == "HEAD":
        main_branch = "master"

    # Zero-cost preflight before modifying main working tree
    rc_mt, out_mt = _run_git(ws, ["merge-tree", "--write-tree", main_branch, branch_name])
    if rc_mt != 0:
        conflicts = _parse_merge_tree_conflicts(out_mt)
        conflict_desc = ", ".join(conflicts) if conflicts else out_mt
        return False, f"合并冲突预检拦截（未污染主工作区），冲突文件: {conflict_desc}"

    rc_m, out_m = _run_git(
        ws, ["merge", "--no-ff", branch_name, "-m", f"merge: {branch_name} ({commit_msg})"]
    )
    if rc_m != 0:
        _run_git(ws, ["merge", "--abort"])
        return False, f"合并分支 `{branch_name}` -> `{main_branch}` 冲突或失败:\n{out_m}"
    return True, f"已成功将分支 `{branch_name}` 合并到 `{main_branch}`"


def archive_to_drive(drive_sync_path: str, filename: str, content: str) -> str:
    if not drive_sync_path:
        raise ValueError("当前群未配置 Google Drive 同步目录 (drive_sync_path)")
    root = Path(drive_sync_path)
    root.mkdir(parents=True, exist_ok=True)
    safe_name = Path(filename).name
    target = root / safe_name
    target.write_text(content, encoding="utf-8")
    return str(target)


def read_workspace_file(root_path: str, rel_path: str, max_bytes: int = 40000) -> str:
    if not root_path or not rel_path:
        raise ValueError("路径参数无效")
    root = Path(root_path).resolve()
    target = (root / rel_path).resolve()
    if root not in target.parents and target != root:
        raise ValueError("禁止访问工作区外的文件")
    if not target.exists() or not target.is_file():
        raise FileNotFoundError(f"文件不存在: {rel_path}")
    data = target.read_bytes()[:max_bytes]
    return data.decode("utf-8", errors="replace")


def list_workspace_files(folder_path: str, limit: int = 120) -> list[dict]:
    if not folder_path:
        return []
    root = Path(folder_path)
    if not root.exists():
        return []
    items: list[dict] = []
    for current, dirs, files in os.walk(root):
        dirs[:] = [
            d for d in dirs if d not in (".git", ".worktrees", "node_modules", ".venv", "__pycache__")
        ]
        for f in files:
            p = Path(current) / f
            rel = str(p.relative_to(root))
            try:
                size = p.stat().st_size
            except OSError:
                size = 0
            items.append({"path": rel.replace("\\", "/"), "size": size})
            if len(items) >= limit:
                return items
    return items
