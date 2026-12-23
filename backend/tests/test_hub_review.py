"""CodeCrew 行为回归测试。放在 backend/tests，与 test_api.py 并排。
在 backend 运行 python -m pytest tests/test_hub_review.py -q
使用原项目 client 测试夹具、Mock 引擎和临时 Git 仓库。断言表示期望行为。
"""

import json
import subprocess
import time
from pathlib import Path
import pytest
from test_api import client


def git(ws, *args):
    return subprocess.check_output(["git", *args], cwd=ws, text=True).strip()


@pytest.fixture()
def hub(client, tmp_path):
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    for name in ("pm", "coder", "qa"):
        assert client.patch("/api/agents/" + name, json={"engine": "mock"}).is_success
    ws = tmp_path / "demo"
    calls = []

    def script(req):
        if "需要将老板目标拆解" in req.prompt:
            return json.dumps(
                {
                    "summary": "demo",
                    "tasks": [
                        dict(
                            key="t1",
                            title="implement",
                            description="write marker",
                            assigned_to="coder",
                            depends_on_keys=[],
                            effort="low",
                            requires_boss_review=True,
                        )
                    ],
                }
            )
        if req.mode == "work":
            p = Path(req.workdir)
            calls.append((p, (p / "upstream.txt").exists()))
            (p / "upstream.txt").write_text("reviewed", encoding="utf-8")
        return "ok [TASK_DONE]"

    set_mock_runner(MockRunner(script_fn=script))

    def project(**opts):
        r = client.post(
            "/api/channels",
            json=dict(
                name="demo", workspace_path=str(ws), member_agent_ids=["pm", "coder", "qa"], **opts
            ),
        )
        r.raise_for_status()
        return r.json()["id"]

    def task(cid, owner="coder", deps=None):
        r = client.post(
            "/api/tasks",
            json=dict(
                channel_id=cid,
                title="write marker",
                assigned_to_agent_id=owner,
                depends_on=deps or [],
            ),
        )
        r.raise_for_status()
        return "/api/tasks/" + r.json()["id"]

    return project, task, ws, calls


def test_strict_plan_cannot_start_from_channel_flow(client, hub):
    project, _, ws, calls = hub
    cid = project()
    m = client.post(
        "/api/missions?sync=true",
        json=dict(
            channel_id=cid,
            chief_agent_id="pm",
            title="strict plan",
            goal="write marker",
            autonomy_level="strict",
            auto_start=True,
        ),
    ).json()
    assert m["status"] == "waiting_boss" and m["tasks"] and not calls
    assert any(c["kind"] == "plan_approval" and c["status"] == "pending" for c in m["checkpoints"])
    result = client.post(f"/api/tasks/channel/{cid}/run-ready")
    if result.is_success:
        if result.json()["started_task_ids"]:
            for _ in range(100):
                if calls:
                    break
                time.sleep(0.02)
        assert m["tasks"][0]["id"] not in result.json()["started_task_ids"], (result.json(), calls)
    else:
        assert result.status_code in (400, 409, 422)
    assert not calls


def test_downstream_sees_upstream_or_waits(client, hub):
    project, task, ws, calls = hub
    cid = project()
    a = task(cid)
    b = task(cid, "qa", [a.split("/")[-1]])
    assert client.post(a + "/run?sync=true").json()["status"] == "in_review"
    r = client.post(b + "/run?sync=true")
    assert r.status_code in (400, 409) or (r.is_success and len(calls) == 2 and calls[-1][1]), (
        r.status_code,
        calls,
    )


def test_failed_gate_blocks_merge(client, hub):
    project, task, ws, _ = hub
    a = task(project(quality_gates=[dict(name="always fails", level="L1", command="exit 7")]))
    t = client.post(a + "/run?sync=true").json()
    assert t["status"] == "blocked" and t["gate_results"][0]["exit_code"] == 7
    r = client.post(a + "/review", json={"action": "approve_merge"})
    assert not (ws / "upstream.txt").exists() and not r.is_success, (
        r.status_code,
        r.json().get("status"),
    )


def test_review_bound_to_checked_content(client, hub):
    project, task, ws, _ = hub
    a = task(project(quality_gates=[dict(name="pass", level="L1", command="exit 0")]))
    t = client.post(a + "/run?sync=true").json()
    assert t["status"] == "in_review" and "reviewed" in t["git_diff"]
    (Path(t["worktree_path"]) / "upstream.txt").write_text("after-review", encoding="utf-8")
    r = client.post(a + "/review", json={"action": "approve_merge"})
    actual = (ws / "upstream.txt").read_text() if (ws / "upstream.txt").exists() else None
    assert actual in (None, "reviewed"), (r.status_code, actual)


def test_worktree_failure_stops_runner(client, hub, monkeypatch):
    from app.services import workspace_service as svc

    project, task, ws, calls = hub
    a = task(project())
    original = svc._run_git

    def fail_add(cwd, args, **kw):
        if args[:2] == ["worktree", "add"]:
            return 1, "simulated Git failure"
        return original(cwd, args, **kw)

    monkeypatch.setattr(svc, "_run_git", fail_add)
    r = client.post(a + "/run?sync=true")
    assert not calls and not (ws / "upstream.txt").exists(), (r.status_code, calls)


def test_merge_preserves_user_git_identity(client, hub):
    project, task, ws, _ = hub
    a = task(project())
    git(ws, "config", "user.name", "Example Developer")
    git(ws, "config", "user.email", "dev@example.org")
    assert client.post(a + "/run?sync=true").json()["status"] == "in_review"
    assert client.post(a + "/review", json={"action": "approve_merge"}).is_success
    assert git(ws, "config", "user.name") == "Example Developer"
    assert git(ws, "config", "user.email") == "dev@example.org"


def test_failed_docker_check_is_not_green(client, hub, monkeypatch):
    import importlib

    mod = importlib.import_module("app.services.orchestrator")

    async def failure(*args, **kwargs):
        return False, "simulated check failed"

    monkeypatch.setattr(mod, "run_docker_check", failure)
    project, task, ws, _ = hub
    a = task(project(sandbox_mode="docker_sandbox"))
    t = client.post(a + "/run?sync=true").json()
    assert t["status"] == "blocked", (t["status"], t["cli_logs"][-180:])


def test_continue_is_not_finished_when_iterations_run_out(client, hub):
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    project, task, ws, _ = hub
    a = task(project())
    set_mock_runner(MockRunner(lambda req: "work incomplete [CONTINUE]"))
    t = client.post(a + "/run?sync=true", json=dict(persistent_mode=True, max_iterations=2)).json()
    assert t["status"] not in ("in_review", "done"), t["status"]


def test_spec_two_changes_before_session_resumes(client, hub):
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    project, task, ws, _ = hub
    cid = project()
    a = task(cid)
    seen = []

    def capture(req):
        seen.append(req.prompt)
        return "ok [TASK_DONE]"

    set_mock_runner(MockRunner(capture))

    def save(text):
        client.put(f"/api/channels/{cid}/spec", json={"content": text}).raise_for_status()

    base = "\n".join(["version=1", "stable1", "stable2", "stable3", "stable4", "theme=light"])
    save(base)
    client.post(a + "/run?sync=true").raise_for_status()
    assert "version=1" in seen[-1]
    save(base.replace("version=1", "version=2"))
    save(base.replace("version=1", "version=2").replace("theme=light", "theme=dark"))
    client.post(a + "/run?sync=true").raise_for_status()
    assert "theme=dark" in seen[-1]
    assert "version=2" in seen[-1], seen[-1][:450]


def test_autonomous_dependencies_see_reviewed_artifacts(client, hub):
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    project, _, ws, _ = hub
    cid = project()
    downstream = []

    def script(req):
        if "需要将老板目标拆解" in req.prompt:
            return json.dumps(
                {
                    "summary": "demo",
                    "tasks": [
                        dict(
                            key="a",
                            title="write A",
                            description="write A",
                            assigned_to="coder",
                            depends_on_keys=[],
                            effort="low",
                            requires_boss_review=False,
                        ),
                        dict(
                            key="b",
                            title="consume B",
                            description="read A",
                            assigned_to="qa",
                            depends_on_keys=["a"],
                            effort="low",
                            requires_boss_review=False,
                        ),
                    ],
                }
            )
        if "严格审查子任务交付成果" in req.prompt:
            return json.dumps(dict(verdict="approve", summary="ok"))
        if req.mode == "work":
            path = Path(req.workdir) / "source.txt"
            if "标题: write A" in req.prompt:
                path.write_text("A", encoding="utf-8")
            else:
                downstream.append(path.exists() and path.read_text() == "A")
        return "ok [TASK_DONE]"

    set_mock_runner(MockRunner(script))
    m = client.post(
        "/api/missions?sync=true",
        json=dict(
            channel_id=cid,
            chief_agent_id="pm",
            title="workflow",
            goal="implement in sequence",
            autonomy_level="autonomous",
            auto_start=True,
        ),
    ).json()
    assert len(m["tasks"]) == 2 and any(t["depends_on"] for t in m["tasks"])
    assert downstream == [True] or (not downstream and m["status"] != "completed"), (
        downstream,
        m["status"],
    )


def test_merge_must_not_follow_unrelated_checkout(client, hub):
    project, task, ws, _ = hub
    a = task(project())
    original = git(ws, "branch", "--show-current")
    assert client.post(a + "/run?sync=true").json()["status"] == "in_review"
    git(ws, "checkout", "-b", "other-work")
    before = git(ws, "rev-parse", "other-work")
    r = client.post(a + "/review", json={"action": "approve_merge"})
    assert git(ws, "rev-parse", "other-work") == before, (
        original,
        r.status_code,
        r.json()["status"],
    )


def test_no_gate_run_does_not_promote_todo(client, hub):
    project, task, _, _ = hub
    a = task(project())
    r = client.post(a + "/run-gates")
    assert r.status_code in (400, 409, 422) or r.json()["status"] == "todo", r.json()["status"]
