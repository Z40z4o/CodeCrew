from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

from ..config import hidden_subprocess_kwargs


def _run_git(cwd: Path, args: list[str], *, include_stderr: bool = True) -> tuple[int, str]:
    proc = subprocess.run(
        ["git", "-c", "core.quotepath=false", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        **hidden_subprocess_kwargs(),
    )
    if not include_stderr:
        return proc.returncode, (proc.stdout or "").rstrip("\r\n")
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


_SKIP_UNTRACKED_DIRS = {".git", ".worktrees", "node_modules", ".venv", "__pycache__", "dist", "build"}


def _detect_base_branch(wt: Path, base_workspace_path: str = "") -> str:
    if base_workspace_path:
        ws = Path(base_workspace_path)
        if ws.exists() and (ws / ".git").exists():
            rc, name = _run_git(ws, ["rev-parse", "--abbrev-ref", "HEAD"])
            if rc == 0 and name and name != "HEAD":
                return name
    for cand in ("main", "master"):
        rc, _ = _run_git(wt, ["rev-parse", "--verify", cand])
        if rc == 0:
            return cand
    return ""


def _synthesize_untracked_file_diff(wt: Path, rel_path: str, max_file_bytes: int = 65536) -> str:
    target = wt / rel_path
    if not target.is_file():
        return ""
    norm = rel_path.replace("\\", "/")
    parts_set = set(norm.split("/"))
    if parts_set & _SKIP_UNTRACKED_DIRS:
        return ""
    try:
        raw = target.read_bytes()
    except OSError:
        return ""
    if b"\x00" in raw[:4096]:
        return (
            f"diff --git a/{norm} b/{norm}\n"
            f"new file mode 100644\n"
            f"Binary file ({len(raw)} bytes)\n"
        )
    truncated = len(raw) > max_file_bytes
    text = raw[:max_file_bytes].decode("utf-8", errors="replace")
    lines = text.splitlines()
    if truncated:
        lines.append(f"... (truncated at {max_file_bytes} bytes)")
    if not lines:
        return (
            f"diff --git a/{norm} b/{norm}\n"
            f"new file mode 100644\n"
            f"--- /dev/null\n"
            f"+++ b/{norm}\n"
        )
    body = "\n".join(f"+{ln}" for ln in lines)
    return (
        f"diff --git a/{norm} b/{norm}\n"
        f"new file mode 100644\n"
        f"--- /dev/null\n"
        f"+++ b/{norm}\n"
        f"@@ -0,0 +1,{len(lines)} @@\n"
        f"{body}\n"
    )


def capture_worktree_diff(worktree_path: str, base_workspace_path: str = "") -> str:
    """
    Captures full unified diff for a task worktree against the merge-base with the main branch,
    covering committed branch changes, staged/unstaged working-tree edits, AND newly created untracked files.
    """
    wt = Path(worktree_path)
    if not wt.exists():
        return ""

    status_lines: list[str] = []
    diff_chunks: list[str] = []

    base_branch = _detect_base_branch(wt, base_workspace_path)
    rc_cur, cur_branch = _run_git(wt, ["rev-parse", "--abbrev-ref", "HEAD"])
    base_ref = ""
    if base_branch and rc_cur == 0 and cur_branch and cur_branch != base_branch:
        rc_mb, mb = _run_git(wt, ["merge-base", base_branch, "HEAD"])
        if rc_mb == 0 and mb:
            base_ref = mb

    if base_ref:
        rc_ns, ns_out = _run_git(wt, ["diff", "--name-status", base_ref], include_stderr=False)
        if rc_ns == 0 and ns_out:
            for ln in ns_out.splitlines():
                if ln.strip():
                    status_lines.append(ln.strip())
        rc_d, d_out = _run_git(wt, ["diff", "--no-color", base_ref], include_stderr=False)
        if rc_d == 0 and d_out:
            diff_chunks.append(d_out)
    else:
        rc_st, st = _run_git(wt, ["status", "--short"], include_stderr=False)
        if rc_st == 0 and st:
            for ln in st.splitlines():
                if ln.strip() and not ln.strip().startswith("??"):
                    status_lines.append(ln.strip())
        rc_head, d_head = _run_git(wt, ["diff", "--no-color", "HEAD"], include_stderr=False)
        if rc_head == 0 and d_head:
            diff_chunks.append(d_head)
        else:
            rc_cached, d_cached = _run_git(wt, ["diff", "--no-color", "--cached"], include_stderr=False)
            if rc_cached == 0 and d_cached:
                diff_chunks.append(d_cached)
            rc_wt, d_wt = _run_git(wt, ["diff", "--no-color"], include_stderr=False)
            if rc_wt == 0 and d_wt:
                diff_chunks.append(d_wt)

    # Include newly created untracked files as proper unified diffs so reviewers can annotate them line-by-line
    rc_un, un_out = _run_git(wt, ["ls-files", "--others", "--exclude-standard"], include_stderr=False)
    if rc_un == 0 and un_out:
        for rel in un_out.splitlines():
            rel = rel.strip().strip('"').replace("\\", "/")
            if not rel:
                continue
            if set(rel.split("/")) & _SKIP_UNTRACKED_DIRS:
                continue
            status_lines.append(f"?? {rel}")
            synth = _synthesize_untracked_file_diff(wt, rel)
            if synth:
                diff_chunks.append(synth)

    dedup_status = list(dict.fromkeys(status_lines))
    combined_diff = "\n".join(c.rstrip("\n") for c in diff_chunks if c.strip())

    parts: list[str] = []
    if dedup_status:
        parts.append("=== GIT STATUS ===\n" + "\n".join(dedup_status))
    if combined_diff:
        max_diff_chars = 80000
        if len(combined_diff) > max_diff_chars:
            diff_body = combined_diff[:max_diff_chars].rstrip("\n") + (
                f"\n... (diff truncated at {max_diff_chars} chars; total {len(combined_diff)} chars)"
            )
        else:
            diff_body = combined_diff
        parts.append("=== GIT DIFF ===\n" + diff_body)
    if not parts:
        return "(工作区无代码变更)"
    return "\n\n".join(parts)


_NOISY_DIFF_BASENAMES = {
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lockb",
    "bun.lock",
    "uv.lock",
    "poetry.lock",
    "pipfile.lock",
    "cargo.lock",
    "go.sum",
    "composer.lock",
    "gemfile.lock",
    "podfile.lock",
    "flake.lock",
}
_NOISY_DIFF_SUFFIXES = (
    ".min.js",
    ".min.css",
    ".bundle.js",
    ".chunk.js",
    ".map",
    ".snap",
    ".pb.go",
    ".generated.ts",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".gif",
    ".ico",
    ".pdf",
    ".zip",
    ".glb",
    ".gltf",
)
_NOISY_DIFF_DIRS = {"dist", "build", "node_modules", ".next", "vendor", "coverage"}
_DIFF_BLOCK_PATH_RE = re.compile(r'^diff --git "?a/(.+?)"? "?b/(.+?)"?$')


def _is_noisy_diff_path(rel_path: str) -> bool:
    norm = (rel_path or "").strip().strip('"').replace("\\", "/").lower()
    if not norm:
        return False
    parts = norm.split("/")
    base = parts[-1]
    if base in _NOISY_DIFF_BASENAMES:
        return True
    if any(base.endswith(suf) for suf in _NOISY_DIFF_SUFFIXES):
        return True
    if any(seg in _NOISY_DIFF_DIRS for seg in parts[:-1]):
        return True
    return False


def filter_diff_for_llm(raw_diff: str, max_chars: int = 7000) -> str:
    """
    Prepares a high-signal git diff view for LLM reviewers (Chief Review / Cross Review) without altering
    the lossless `tasks.git_diff` stored for the UI Diff Viewer:
    - Always keeps `=== GIT STATUS ===` so reviewers see every touched file.
    - Strips diff bodies of lockfiles, minified/generated artifacts, build outputs, and binary files so
      a single dependency bump never starves real source-code hunks of the char budget.
    """
    text = (raw_diff or "").strip()
    if not text:
        return ""
    if "diff --git " not in text:
        return text[:max_chars]

    status_block = ""
    diff_section = text
    marker = "=== GIT DIFF ==="
    if marker in text:
        head, tail = text.split(marker, 1)
        status_block = head.strip()
        diff_section = tail.strip()

    # Split into individual `diff --git ...` file blocks
    blocks: list[tuple[str, str]] = []
    cur_path = ""
    cur_lines: list[str] = []
    for line in diff_section.splitlines():
        if line.startswith("diff --git "):
            if cur_lines:
                blocks.append((cur_path, "\n".join(cur_lines)))
            m = _DIFF_BLOCK_PATH_RE.match(line.strip())
            cur_path = (m.group(2) if m else "").strip()
            cur_lines = [line]
        else:
            cur_lines.append(line)
    if cur_lines:
        blocks.append((cur_path, "\n".join(cur_lines)))

    kept_blocks: list[str] = []
    skipped_files: list[str] = []
    for fpath, body in blocks:
        is_binary = "Binary file" in body[:500] or "GIT binary patch" in body[:500]
        if _is_noisy_diff_path(fpath) or is_binary:
            label = fpath or "(binary/generated)"
            if label not in skipped_files:
                skipped_files.append(label)
        else:
            kept_blocks.append(body)

    out_parts: list[str] = []
    budget = max_chars
    if status_block:
        status_cap = min(1500, max(400, max_chars // 3))
        if len(status_block) > status_cap:
            status_block = status_block[:status_cap].rstrip("\n") + "\n...(状态列表已截断)"
        out_parts.append(status_block)
        budget -= len(status_block) + 2

    skip_note = ""
    if skipped_files:
        shown = ", ".join(skipped_files[:8])
        more = f" 等共 {len(skipped_files)} 个" if len(skipped_files) > 8 else f"（共 {len(skipped_files)} 个）"
        skip_note = f"[已自动过滤锁文件/产物/二进制 Diff 细节{more}，完整列表见顶部 GIT STATUS: {shown}]"
        budget -= len(skip_note) + 4

    diff_budget = max(300, budget - len(marker) - 4)
    packed: list[str] = []
    used = 0
    for blk in kept_blocks:
        if used + len(blk) + 1 <= diff_budget:
            packed.append(blk)
            used += len(blk) + 1
        else:
            remain = diff_budget - used
            if remain > 180:
                packed.append(blk[:remain].rstrip("\n") + "\n...(剩余 Diff 已截断)")
            break

    if packed:
        out_parts.append(f"{marker}\n" + "\n".join(packed))
    if skip_note:
        out_parts.append(skip_note)
    elif not packed and status_block:
        out_parts.append("(无源码正文 Diff)")

    return "\n\n".join(out_parts)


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


def is_branch_merged_into_main(
    workspace_path: str,
    branch_name: str,
    worktree_path: str = "",
) -> bool:
    """Returns True when `branch_name` has no uncommitted worktree edits and is already an ancestor of main."""
    ws = Path(workspace_path) if workspace_path else None
    if not ws or not ws.exists() or not (ws / ".git").exists():
        return False
    if not branch_name:
        return False
    rc_cur, main_branch = _run_git(ws, ["rev-parse", "--abbrev-ref", "HEAD"])
    if rc_cur != 0 or not main_branch or main_branch == "HEAD":
        main_branch = "master"
    if branch_name == main_branch:
        return True
    rc_ver, _ = _run_git(ws, ["rev-parse", "--verify", branch_name])
    if rc_ver != 0:
        return False
    wt = Path(worktree_path) if worktree_path else None
    if wt and wt != ws and wt.exists() and _list_uncommitted_files(wt):
        return False
    rc_anc, _ = _run_git(ws, ["merge-base", "--is-ancestor", branch_name, main_branch])
    return rc_anc == 0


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
