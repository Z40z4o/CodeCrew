"""Shared policy for all task entry points. Never merge mutable worktree contents."""
from __future__ import annotations

import json
import uuid
from pathlib import Path

from ..database import db_session
from . import workspace_service as ws
from .quality_gate_service import run_quality_gates

IDENTITY = ["-c", "user.name=CodeCrew", "-c", "user.email=ai-hub@local"]


def git(root, *args):
    code, result = ws._run_git(Path(root), list(args))
    if code:
        raise ValueError(f"Git {args[0]} 失败：{result[:600]}")
    return result


def head(root):
    return git(root, "rev-parse", "--verify", "HEAD")


def target(root):
    return git(root, "symbolic-ref", "--short", "HEAD")


def check_tree(root, branch, workdir):
    wt = Path(workdir).resolve()
    main = Path(root).resolve()
    if not branch.startswith("agent/") or wt == main or not wt.is_dir():
        raise ValueError("任务工作树无效，已停止执行")
    if wt != main / ".worktrees" / branch.removeprefix("agent/"):
        raise ValueError("工作树目录与任务不匹配")
    if target(wt) != branch or Path(git(wt, "rev-parse", "--show-toplevel")).resolve() != wt:
        raise ValueError("工作树分支发生变化")
    def common(path):
        return Path(git(path, "rev-parse", "--path-format=absolute", "--git-common-dir")).resolve()
    if common(wt) != common(main) or wt not in [
        Path(x[9:]).resolve() for x in git(main, "worktree", "list", "--porcelain").splitlines()
        if x.startswith("worktree ")
    ]:
        raise ValueError("工作树没有在目标仓库登记")


def combine(root, base, revisions):
    """Build immutable integration commits without checking out or altering the user's branch."""
    for rev in dict.fromkeys(revisions):
        if ws._run_git(Path(root), ["merge-base", "--is-ancestor", rev, base])[0] == 0:
            continue
        if ws._run_git(Path(root), ["merge-base", "--is-ancestor", base, rev])[0] == 0:
            base = rev
            continue
        tree = git(root, "merge-tree", "--write-tree", base, rev).splitlines()[0]
        base = git(root, *IDENTITY, "commit-tree", tree, "-p", base, "-p", rev, "-m", "CodeCrew integration")
    return base


def prepare(task, root):
    with db_session() as conn:
        deps = {}
        for tid in json.loads(task["depends_on_json"]):
            row = conn.execute("SELECT * FROM tasks WHERE id=? AND channel_id=?", (tid, task["channel_id"])).fetchone()
            if not row or row["status"] not in ("done", "in_review") or not row["candidate_sha"]:
                raise ValueError("缺少可用的上游提交，请先执行并验收上游任务")
            if row["mission_id"] and row["status"] != "done":
                raise ValueError("上游托管任务尚未批准")
            deps[tid] = row["candidate_sha"]
    ws.ensure_git_repo(root)
    branch = target(root)
    if task["target_branch"] and task["target_branch"] != branch:
        raise ValueError("目标分支已改变，请切回 " + task["target_branch"])
    # Derive the downstream tree from the exact upstream revisions, independent of a moving checkout.
    revisions = list(deps.values())
    baseline = task["base_sha"] or (revisions[0] if revisions else head(root))
    if task["base_sha"] and deps != json.loads(task["dep_shas_json"]):
        raise ValueError("上游版本已变，请基于新版本重建下游任务")
    baseline = combine(root, baseline, revisions)
    name, workdir = ws.prepare_task_worktree(root, task["id"], baseline)
    check_tree(root, name, workdir)
    git(workdir, "merge-base", "--is-ancestor", baseline, "HEAD")
    with db_session() as conn:
        conn.execute("UPDATE tasks SET base_sha=?, target_branch=?, dep_shas_json=?, candidate_sha='' WHERE id=?",
                     (baseline, branch, json.dumps(deps), task["id"]))
    return name, workdir


def freeze(root, branch, workdir):
    check_tree(root, branch, workdir)
    if git(workdir, "status", "--porcelain"):
        git(workdir, "add", "-A", "--", ".")
        if ws._run_git(Path(workdir), ["diff", "--cached", "--quiet"])[0] == 1:
            git(workdir, *IDENTITY, "commit", "-m", "CodeCrew candidate " + branch)
    sha = head(workdir)
    ensure_clean(workdir, sha)
    return sha


def ensure_clean(workdir, sha):
    if not sha or head(workdir) != sha or git(workdir, "status", "--porcelain"):
        raise ValueError("候选版本发生变化，请重新运行并审核")


def policy(channel):
    return json.dumps([json.loads(channel["quality_gates_json"] or "[]"), channel["sandbox_mode"],
                       channel["sandbox_image"], channel["sandbox_endpoint"]], ensure_ascii=False)


def validate(task, channel, expected="in_review"):
    if task["status"] != expected or not task["candidate_sha"]:
        raise ValueError("没有已验证的候选版本，请重新执行任务")
    if policy(channel) != task["checked_policy"]:
        raise ValueError("检查配置已经更新，请重新执行任务")
    gates = json.loads(task["gate_results_json"])
    configured = json.loads(channel["quality_gates_json"])
    if len(gates) != len(configured) or any(g.get("ok") is not True for g in gates):
        raise ValueError("质量门禁未全部通过")
    check_tree(channel["workspace_path"], task["branch_name"], task["worktree_path"])
    ensure_clean(task["worktree_path"], task["candidate_sha"])
    git(task["worktree_path"], "merge-base", "--is-ancestor", task["base_sha"], task["candidate_sha"])
    with db_session() as conn:
        for tid, sha in json.loads(task["dep_shas_json"]).items():
            row = conn.execute("SELECT status,candidate_sha FROM tasks WHERE id=?", (tid,)).fetchone()
            if not row or row["status"] != "done" or row["candidate_sha"] != sha:
                raise ValueError("上游版本尚未批准或已经变化")


async def integrate(channel, rows, expected="in_review"):
    """All branches or none. Verify a combined result in a disposable worktree first."""
    root = Path(channel["workspace_path"]).resolve()
    branch, start = target(root), head(root)
    if not rows:
        raise ValueError("缺少要合并的候选版本")
    for task in rows:
        validate(task, channel, expected)
        if branch != task["target_branch"]:
            raise ValueError("合并目标已改变，请切回 " + task["target_branch"])
    if git(root, "diff", "--cached", "--name-only") or git(root, "diff", "--name-only"):
        raise ValueError("目标工作区有未提交的跟踪文件，请先保存")
    merged = combine(root, start, [t["candidate_sha"] for t in rows])
    gates = json.loads(channel["quality_gates_json"])
    if merged != start and gates:
        tmp = root / ".worktrees" / ("v-" + uuid.uuid4().hex[:16])
        git(root, "worktree", "add", "--detach", str(tmp), merged)
        try:
            ok, _, why = await run_quality_gates(str(tmp), gates)
            if not ok:
                raise ValueError("集成门禁失败：" + why[:500])
            ensure_clean(tmp, merged)
        finally:
            git(root, "worktree", "remove", "--force", str(tmp))
    with db_session() as conn:
        fresh = conn.execute("SELECT * FROM channels WHERE id=?", (channel["id"],)).fetchone()
        if not fresh or fresh["workspace_path"] != channel["workspace_path"] or policy(fresh) != policy(channel):
            raise ValueError("项目配置已改变，请重新审核")
        for t in rows:
            row = conn.execute("SELECT * FROM tasks WHERE id=?", (t["id"],)).fetchone()
            if not row or row["candidate_sha"] != t["candidate_sha"]:
                raise ValueError("候选版本已改变")
            validate(row, fresh, expected)
    if target(root) != branch or head(root) != start:
        raise ValueError("目标分支在检查期间发生变化")
    if merged != start:
        if git(root, "diff", "--cached", "--name-only") or git(root, "diff", "--name-only"):
            raise ValueError("集成检查期间工作区已改变，未执行合并")
        git(root, *IDENTITY, "merge", "--ff-only", merged)
        if head(root) != merged:
            raise ValueError("合并后的提交与预期不符，请检查工作区")
    return f"已合入 {branch} · {merged[:12]}"
