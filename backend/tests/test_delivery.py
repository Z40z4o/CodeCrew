"""Integration checks for the review boundary, independent of any account credentials."""
import asyncio
import json
import time
from pathlib import Path
from test_api import client
from test_hub_review import git, hub


def run(client, path):
    response = client.post(path + "/run?sync=true")
    response.raise_for_status()
    return response.json()


def test_stale_ui_and_changed_gate_policy(client, hub):
    project, task, ws, _ = hub
    cid = project()
    a = task(cid)
    current = run(client, a)
    assert current["candidate_sha"]
    for action in ("approve", "approve_merge", "reject"):
        assert client.post(a + "/review", json={"action": action, "candidate_sha": "outdated"}).status_code == 409
    client.patch("/api/channels/"+cid, json={"quality_gates":[{"name":"new", "command":"exit 1"}]}).raise_for_status()
    assert client.post(a+"/review", json={"action":"approve_merge"}).status_code == 409
    assert not (ws/"upstream.txt").exists()


def test_race_all_or_none_and_repeated_title(client, hub):
    project, _, ws, _ = hub
    cid = project()
    body = dict(channel_id=cid, title="repeat", agent_a="coder", agent_b="qa")
    for b in ("coder", "missing"):
        assert client.post("/api/tasks/race", json={**body, "agent_b":b}).status_code == 400
    assert not client.get("/api/tasks?channel_id="+cid).json()
    pairs = [client.post("/api/tasks/race", json=body).json() for _ in range(2)]
    assert pairs[0][0]["race_group_id"] != pairs[1][0]["race_group_id"]
    for a,b in pairs:
        assert a["base_sha"] == b["base_sha"] == git(ws,"rev-parse","HEAD")
        assert a["race_group_id"] == b["race_group_id"] and a["race_slot"] != b["race_slot"]
    for _ in range(250):
        rows = client.get("/api/tasks?channel_id="+cid).json()
        if len(rows)==4 and all(t["status"]=="in_review" for t in rows):
            break
        time.sleep(.06)
    assert len(rows)==4 and all(t["status"]=="in_review" for t in rows)
    a,b = pairs[0]
    def accept(t):
        return client.post("/api/tasks/"+t["id"]+"/review", json={"action":"approve_merge"})
    assert accept(a).is_success
    assert accept(b).status_code == 409
    assert client.post("/api/tasks/"+b["id"]+"/run?sync=true").status_code==409
    rows = client.get("/api/tasks?channel_id="+cid).json()
    assert sorted(t["race_outcome"] for t in rows) == ["","","archived","winner"]


def test_dependency_chain_imports_real_files_and_blocks_unapproved_merge(client, hub):
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner
    project, task, ws, _ = hub
    cid = project(quality_gates=[{"name":"import","command":"python -B -c \"import lib; assert lib.answer()==42\""}])
    a = task(cid)
    b = task(cid, "qa", [a.split("/")[-1]])
    def build(req):
        p = Path(req.workdir)
        if p.name == a.split("/")[-1]:
            (p/"lib.py").write_text("def answer(): return 42\n")
        else:
            assert (p/"lib.py").exists()
            (p/"use.py").write_text("from lib import answer\n")
        return "[TASK_DONE]"
    set_mock_runner(MockRunner(build))
    first, second = run(client, a), run(client, b)
    assert second["base_sha"] == first["candidate_sha"]
    assert second["gate_results"][0]["ok"]
    assert client.post(b+"/review",json={"action":"approve_merge"}).status_code==409
    assert client.post(a+"/review",json={"action":"approve"}).is_success
    assert not (ws/"lib.py").exists()
    assert client.post(b+"/review",json={"action":"approve_merge"}).is_success
    assert (ws/"lib.py").exists() and (ws/"use.py").exists()


def test_atomic_multi_branch_conflict(client,hub):
    from app.services import delivery
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner
    from app.database import db_session
    project,task,ws,_ = hub
    cid = project()
    def conflict(req):
        p = Path(req.workdir)
        (p/"same").write_text(p.name)
        return "[TASK_DONE]"
    set_mock_runner(MockRunner(conflict))
    before = git(ws,"rev-parse","HEAD")
    rows = [run(client,task(cid,actor)) for actor in ("coder","qa")]
    with db_session() as db:
        channel = db.execute("SELECT * FROM channels WHERE id=?", (cid,)).fetchone()
        tasks = db.execute("SELECT * FROM tasks WHERE channel_id=?", (cid,)).fetchall()
    assert len(rows)==2 and all(t["status"]=="in_review" for t in rows)
    try:
        asyncio.run(delivery.integrate(channel,tasks))
    except ValueError as exc:
        assert "merge-tree" in str(exc)
    else:
        raise AssertionError("overlapping add/add unexpectedly accepted")
    assert git(ws,"rev-parse","HEAD")==before and not (ws/"same").exists()


def test_combined_gate_failure_keeps_target_unchanged(client,hub):
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner
    project,task,ws,_ = hub
    cid=project(quality_gates=[dict(name="integrated", command="""python -B -c "import pathlib;assert not (pathlib.Path('left').exists() and pathlib.Path('right').exists())" """)])
    before=git(ws,"rev-parse","HEAD")
    t=task(cid)
    def write(req):
        (Path(req.workdir)/"left").write_text("l")
        return "ok"
    set_mock_runner(MockRunner(write))
    assert run(client,t)["status"]=="in_review"
    (ws/"right").write_text("r")
    git(ws,"add","right")
    git(ws,"commit","-m","independent change")
    new=git(ws,"rev-parse","HEAD")
    assert new!=before
    r=client.post(t+"/review",json={"action":"approve_merge"})
    assert r.status_code==409 and "集成门禁" in r.text
    assert git(ws,"rev-parse","HEAD")==new and not (ws/"left").exists()
    assert "verify-" not in git(ws,"worktree","list")


def test_strict_cannot_run_or_promote_via_other_routes(client,hub):
    project,_,_,calls=hub
    cid=project()
    m=client.post("/api/missions?sync=true",json=dict(channel_id=cid,chief_agent_id="pm",title="strict",goal="implement",autonomy_level="strict",auto_start=True)).json()
    path="/api/tasks/"+m["tasks"][0]["id"]
    for api,data in (("/run",{"force":True}),("/run-gates",{}),("/review",{"action":"approve"}),("/review",{"action":"reject","auto_rerun":True})):
        assert client.post(path+api,json=data).status_code==409
    assert not calls


def test_usage_today_and_run_identity(client,hub):
    from app.database import db_session
    project,task,_,_=hub
    cid=project()
    t=task(cid)
    run(client,t)
    with db_session() as db:
        row=db.execute("SELECT * FROM usage_logs WHERE mode='work' AND channel_id=?",(cid,)).fetchone()
        assert row["run_id"] and row["task_id"]==t.split("/")[-1]
        db.execute("INSERT INTO usage_logs(channel_id,agent_id,engine,created_at,est_input_tokens) VALUES(?,?,?,'2001-01-01',9000)",(cid,"qa","mock"))
    u=client.get("/api/usage").json()
    assert u["totals"]["calls"]==2 and u["today_calls"]==1
    assert u["totals"]["est_input_tokens"]-u["today_input"]==9000


def test_recovery_requires_confirmation_and_is_idempotent(client,hub):
    from app.services.orchestrator import orchestrator
    from app.database import db_session
    project,task,_,calls=hub
    cid=project()
    tid=task(cid).split("/")[-1]
    orchestrator._queue_turn(cid,[],dict(trigger_text="recover-one"))
    with db_session() as db:
        db.execute("UPDATE tasks SET status='running' WHERE id=?",(tid,))
    orchestrator.recover_incomplete()
    orchestrator.recover_incomplete()
    assert not calls
    with db_session() as db:
        assert db.execute("SELECT status FROM tasks WHERE id=?",(tid,)).fetchone()[0]=="blocked"
        assert db.execute("SELECT COUNT(*) FROM messages WHERE content LIKE '%recover-one%'").fetchone()[0]==1


def test_duplicate_approval_during_gate(client,hub,monkeypatch):
    from app.services import delivery
    import threading, concurrent.futures
    project,task,_,_=hub
    path=task(project(quality_gates=[dict(name="gate",command="exit 0")]))
    t=run(client,path)
    waiting,release=threading.Event(),threading.Event()
    async def delayed(*args):
        waiting.set()
        for _ in range(400):
            if release.is_set():
                return True,[],""
            await asyncio.sleep(.02)
        return False,[],"timeout"
    monkeypatch.setattr(delivery,"run_quality_gates", delayed)
    def accept():
        return client.post(path+"/review",json={"action":"approve_merge","candidate_sha":t["candidate_sha"]})
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        first=pool.submit(accept)
        try:
            assert waiting.wait(10)
            assert accept().status_code==409
            assert client.post(path+"/run?sync=true").status_code==409
        finally:
            release.set()
        assert first.result(timeout=10).is_success


def test_separate_approval_then_explicit_merge(client,hub):
    project,task,ws,_=hub
    a=task(project())
    sha=run(client,a)["candidate_sha"]
    merge=a+"/merge-approved?candidate_sha="
    assert client.post(merge+sha).status_code==409
    assert client.post(a+"/review",json={"action":"approve","candidate_sha":sha}).is_success
    assert not (ws/"upstream.txt").exists()
    assert client.post(merge+"stale").status_code==409
    assert client.post(merge+sha).is_success
    assert (ws/"upstream.txt").read_text()=="reviewed"
