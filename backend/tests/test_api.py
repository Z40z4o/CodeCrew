from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_company.db"
    ws_root = tmp_path / "workspaces"
    drive_root = tmp_path / "drive-sync"
    monkeypatch.setenv("ACH_DB_PATH", str(db_file))
    monkeypatch.setenv("ACH_PROJECTS_ROOT", str(ws_root))
    monkeypatch.setenv("ACH_DRIVE_ROOT", str(drive_root))

    import app.config as cfg
    import app.database as db
    from app.main import app
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    cfg.DB_PATH = db_file
    cfg.DEFAULT_PROJECTS_ROOT = ws_root
    cfg.DEFAULT_DRIVE_SYNC_ROOT = drive_root
    db.DB_PATH = db_file
    db.DEFAULT_PROJECTS_ROOT = ws_root
    db.DEFAULT_DRIVE_SYNC_ROOT = drive_root
    db.init_db(db_file)

    set_mock_runner(MockRunner())

    with TestClient(app) as tc:
        yield tc


def test_seed_channels_agents_and_memories(client: TestClient):
    agents = client.get("/api/agents").json()
    assert len(agents) == 4
    assert all(a["allow_native_skills"] is True for a in agents)
    channels = client.get("/api/channels").json()
    group_chs = [c for c in channels if c["type"] == "group"]
    dm_chs = [c for c in channels if c["type"] == "dm"]
    assert len(group_chs) >= 1
    assert len(dm_chs) == 4

    memories = client.get("/api/memories").json()
    assert len(memories) >= 2
    assert any("工作区" in m["content"] for m in memories)


def test_orchestrator_task_cross_review_merge_and_drive_archive(client: TestClient):
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    calls = {"n": 0}

    def scripted(req):
        calls["n"] += 1
        if calls["n"] == 1:
            return '我先拆解任务。[TASK_ASSIGN]{"to":"coder","title":"实现健康检查","description":"新增 /healthz"}[/TASK_ASSIGN]'
        if req.mode == "work":
            # Write a real file into the git worktree to verify merge!
            p = Path(req.workdir) / "healthz.txt"
            p.write_text("ok\n", encoding="utf-8")
            return "已新增 healthz.txt"
        if "Code Review" in req.prompt:
            return "审查通过：无阻塞风险。"
        return "[PASS]"

    set_mock_runner(MockRunner(script_fn=scripted))

    resp = client.post(
        "/api/channels/proj-demo/messages?sync=true",
        json={"content": "@pm 帮我规划一下健康检查接口", "max_rounds": 4},
    )
    assert resp.status_code == 200

    tasks = client.get("/api/tasks?channel_id=proj-demo").json()
    assert len(tasks) == 1
    tid = tasks[0]["id"]

    # Run task in git worktree
    run_res = client.post(f"/api/tasks/{tid}/run?sync=true", json={})
    assert run_res.status_code == 200
    assert run_res.json()["status"] == "in_review"

    # Cross review
    cr_res = client.post(f"/api/tasks/{tid}/cross-review", json={"reviewer_agent_id": "qa"})
    assert cr_res.status_code == 200
    assert "交叉代码审查" in cr_res.json()["message"]["content"]

    # Archive report to Drive
    arch_res = client.post(f"/api/tasks/{tid}/archive-drive")
    assert arch_res.status_code == 200
    assert Path(arch_res.json()["saved_path"]).exists()

    # Approve & merge worktree branch into main
    rev_res = client.post(
        f"/api/tasks/{tid}/review",
        json={"action": "approve_merge", "comment": "合并主分支"},
    )
    assert rev_res.status_code == 200
    assert rev_res.json()["status"] == "done"

    # File preview check
    prev = client.get("/api/channels/proj-demo/file-preview?scope=workspace&path=healthz.txt")
    assert prev.status_code == 200
    assert "ok" in prev.json()["content"]


def test_context_compression_and_memory_extraction(client: TestClient):
    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    client.post(
        "/api/channels/proj-demo/messages?sync=true",
        json={"content": "以后不要写冗余注释，所有代码默认放工作区目录", "max_rounds": 1},
    )
    mems = client.get("/api/memories").json()
    assert any("冗余注释" in m["content"] for m in mems)

    ch = client.post(
        "/api/channels",
        json={"name": "压缩测试群", "max_rounds": 1, "window_size": 4},
    ).json()
    for i in range(12):
        client.post(
            f"/api/channels/{ch['id']}/messages?sync=true",
            json={"content": f"第 {i} 轮需求讨论内容", "max_rounds": 1},
        )
    channels = client.get("/api/channels").json()
    target = next(c for c in channels if c["id"] == ch["id"])
    assert target["rolling_summary"] != ""


def test_integrations_budget_and_skills(client: TestClient, tmp_path: Path):
    # Feishu challenge verification
    chal = client.post("/api/integrations/feishu/webhook", json={"challenge": "abc-123"})
    assert chal.status_code == 200
    assert chal.json()["challenge"] == "abc-123"

    # Create integration
    created = client.post(
        "/api/integrations",
        json={"provider": "feishu", "name": "飞书研发群", "webhook_url": ""},
    )
    assert created.status_code == 200
    assert len(client.get("/api/integrations").json()) == 1

    # Budget update
    b_res = client.put("/api/usage/budget", json={"daily_token_budget": 350000})
    assert b_res.status_code == 200
    usage = client.get("/api/usage").json()
    assert usage["daily_token_budget"] == 350000

    # Skill discovery without relying on developer machine configuration
    skill = tmp_path / ".agents" / "skills" / "demo" / "SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text("---\nname: demo\ndescription: Fixture\n---\nTest", encoding="utf-8")
    client.post("/api/skills/rescan", params={"workspace_path":str(tmp_path)}).raise_for_status()
    skills = client.get("/api/skills").json()
    assert len(skills) > 0

    # Health includes agy_models and codex_models
    health = client.get("/api/usage/health").json()
    assert len(health["agy_models"]) > 0
    assert len(health["codex_models"]) > 0

    # Group archive and delete
    temp_ch = client.post("/api/channels", json={"name": "临时项目群"}).json()
    assert temp_ch["archived"] is False
    arch = client.patch(f"/api/channels/{temp_ch['id']}", json={"archived": True}).json()
    assert arch["archived"] is True
    unarch = client.patch(f"/api/channels/{temp_ch['id']}", json={"archived": False}).json()
    assert unarch["archived"] is False
    del_res = client.delete(f"/api/channels/{temp_ch['id']}")
    assert del_res.status_code == 200
    assert all(c["id"] != temp_ch["id"] for c in client.get("/api/channels").json())


def test_per_bot_dm_memory_and_persistent_sessions(client: TestClient):
    from app.services.context_manager import build_agent_prompt
    from app.database import db_session

    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    # 1. DM message to PM saves into PM's private memory (`agent_id == "pm"`)
    client.post(
        "/api/channels/dm-pm/messages?sync=true",
        json={"content": "你负责盯紧前端排期，重点关注交互细节"},
    )
    pm_mems = client.get("/api/memories?agent_id=pm").json()
    coder_mems = client.get("/api/memories?agent_id=coder").json()
    assert any("前端排期" in m["content"] for m in pm_mems)
    assert not any("前端排期" in m["content"] for m in coder_mems)

    # Verify PM prompt receives PM private memory while Coder prompt does not
    with db_session() as conn:
        pm_row = conn.execute("SELECT * FROM agents WHERE id='pm'").fetchone()
        coder_row = conn.execute("SELECT * FROM agents WHERE id='coder'").fetchone()
        peers = [pm_row, coder_row]
    pm_sys, _, _ = build_agent_prompt("proj-demo", pm_row, peers)
    coder_sys, _, _ = build_agent_prompt("proj-demo", coder_row, peers)
    assert "前端排期" in pm_sys
    assert "前端排期" not in coder_sys

    # 2. Persistent CLI session created in DM and resettable
    dm_sessions = client.get("/api/channels/dm-pm/sessions").json()
    assert len(dm_sessions) == 1
    assert dm_sessions[0]["session_id"] == "mock-sess-chat"

    reset_res = client.post("/api/channels/dm-pm/sessions/reset").json()
    assert reset_res["reset_count"] == 1
    assert client.get("/api/channels/dm-pm/sessions").json() == []

    # 3. Persistent CLI session in group work task
    t1 = client.post(
        "/api/tasks",
        json={"channel_id": "proj-demo", "title": "长会话任务1", "description": "step 1", "assigned_to_agent_id": "coder"},
    ).json()
    client.post(f"/api/tasks/{t1['id']}/run?sync=true", json={})
    grp_sessions = client.get("/api/channels/proj-demo/sessions").json()
    assert len(grp_sessions) == 1
    assert grp_sessions[0]["agent_id"] == "coder"

    # 4. Orchestrator model configuration API
    orch_default = client.get("/api/usage/orchestrator").json()
    assert orch_default["mode"] == "rule_based"
    orch_upd = client.put(
        "/api/usage/orchestrator",
        json={
            "mode": "llm",
            "engine": "mock",
            "model": "gemini-pro-orchestrator-neon",
            "reasoning_effort": "low",
        },
    )
    assert orch_upd.status_code == 200
    assert client.get("/api/usage/orchestrator").json()["mode"] == "llm"

    # 5. Chinese project name preserved in workspace_path + targeted @mention stops after 1 reply
    cn_ch = client.post("/api/channels", json={"name": "测试项目"}).json()
    assert "测试项目" in cn_ch["workspace_path"]
    assert "测试项目" in cn_ch["drive_sync_path"]

    client.put(
        "/api/usage/orchestrator",
        json={"mode": "rule_based", "engine": "mock", "model": "mock-fast", "reasoning_effort": "low"},
    )
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    reply_counter = {"n": 0}

    def targeted_reply(req):
        reply_counter["n"] += 1
        return f"收到，直接处理完毕 #{reply_counter['n']}"

    set_mock_runner(MockRunner(script_fn=targeted_reply))
    client.post(
        f"/api/channels/{cn_ch['id']}/messages?sync=true",
        json={"content": "@pm 帮我确认一下排期", "max_rounds": 4},
    )
    # Targeted @pm without mentioning peers must only call PM once, not drag in 3 other agents!
    assert reply_counter["n"] == 1

    # 6. Group chat turns also persist long-session state for prefix caching
    cn_sessions = client.get(f"/api/channels/{cn_ch['id']}/sessions").json()
    assert len(cn_sessions) == 1
    assert cn_sessions[0]["agent_id"] == "pm"
    assert cn_sessions[0]["session_id"] == "mock-sess-chat"


def test_usage_cache_delta_and_clear(client: TestClient):
    from app.services.orchestrator import ChannelOrchestrator
    from app.services.runners.base import RunnerResult

    # Cumulative agy usage on same resumed session should subtract prior cumulative counters
    r1 = RunnerResult(
        ok=True,
        output="hi",
        engine="antigravity",
        session_id="agy-s1",
        input_tokens=15400,
        output_tokens=40,
        cache_read_tokens=0,
        usage_is_cumulative=True,
    )
    in1, out1, c1, cin1, cout1, cc1 = ChannelOrchestrator._compute_turn_usage(
        r1, 200, "", 0, 0, 0
    )
    assert (in1, out1, c1) == (15400, 40, 0)
    assert (cin1, cout1, cc1) == (15400, 40, 0)

    r2 = RunnerResult(
        ok=True,
        output="ok",
        engine="antigravity",
        session_id="agy-s1",
        input_tokens=17800,
        output_tokens=100,
        cache_read_tokens=15000,
        usage_is_cumulative=True,
    )
    in2, out2, c2, cin2, cout2, cc2 = ChannelOrchestrator._compute_turn_usage(
        r2, 120, "agy-s1", cin1, cout1, cc1
    )
    assert (in2, out2, c2) == (2400, 60, 15000)

    # Non-cumulative codex usage returns raw turn totals directly
    r3 = RunnerResult(
        ok=True,
        output="done",
        engine="codex",
        session_id="codex-t1",
        input_tokens=4200,
        output_tokens=80,
        cache_read_tokens=3600,
        usage_is_cumulative=False,
    )
    in3, out3, c3, cin3, cout3, cc3 = ChannelOrchestrator._compute_turn_usage(
        r3, 100, "codex-t1", 0, 0, 0
    )
    assert (in3, out3, c3, cin3, cout3, cc3) == (4200, 80, 3600, 0, 0, 0)

    # Usage endpoint exposes cache_read_tokens & net_input_tokens and supports DELETE reset
    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})
    client.post(
        "/api/channels/proj-demo/messages?sync=true",
        json={"content": "@pm 记录一条用量", "max_rounds": 1},
    )
    usage = client.get("/api/usage").json()
    assert "cache_read_tokens" in usage["totals"]
    assert "net_input_tokens" in usage["totals"]
    assert usage["totals"]["calls"] >= 1

    cleared = client.delete("/api/usage")
    assert cleared.status_code == 200
    assert cleared.json()["deleted"] >= 1
    after = client.get("/api/usage").json()
    assert after["totals"]["calls"] == 0


def test_codex_cost_optimization_flags(tmp_path):
    from app.services.runners.base import RunnerRequest
    from app.services.runners.codex_runner import (
        _build_cost_flags,
        _build_cost_flags_with_profile,
    )

    chat_flags, slim_prof = _build_cost_flags_with_profile(RunnerRequest(prompt="hi", mode="chat"))
    assert slim_prof == "slim"
    assert "--dangerously-bypass-approvals-and-sandbox" in chat_flags
    assert "--ignore-user-config" in chat_flags
    assert "--ignore-rules" in chat_flags
    assert "shell_tool" in chat_flags
    assert "memories" in chat_flags
    assert "apps" in chat_flags
    assert "remote_plugin" in chat_flags
    assert "plugins" in chat_flags
    assert "model_auto_compact_token_limit=50000" in chat_flags
    assert "features.respect_system_proxy=true" in chat_flags

    # Chat mode with video/terminal unlocks shell + remote_plugin, while disabling unused Office & desktop-only plugins
    chat_video_flags, vid_prof = _build_cost_flags_with_profile(
        RunnerRequest(prompt="我把视频放工作区里，你用终端看看", mode="chat", allow_native_skills=True)
    )
    assert "shell_tool" not in chat_video_flags
    assert "remote_plugin" not in chat_video_flags
    assert "apps" not in chat_video_flags
    assert "browser_use" in chat_video_flags
    assert 'plugins."documents@openai-primary-runtime".enabled=false' in chat_video_flags
    assert 'plugins."browser@openai-bundled".enabled=false' in chat_video_flags
    assert "video" in vid_prof

    # Plain coding in work mode keeps core plugins/skills enabled while disabling unused Office & remote plugins
    work_flags, work_prof = _build_cost_flags_with_profile(
        RunnerRequest(prompt="fix bug", mode="work", allow_native_skills=True)
    )
    assert "--dangerously-bypass-approvals-and-sandbox" in work_flags
    assert "--ignore-user-config" not in work_flags
    assert "shell_tool" not in work_flags
    assert "memories" in work_flags
    assert "plugins" not in work_flags
    assert "apps" in work_flags
    assert "remote_plugin" in work_flags
    assert 'plugins."pdf@openai-primary-runtime".enabled=false' in work_flags
    assert 'plugins."browser@openai-bundled".enabled=false' in work_flags
    assert "model_auto_compact_token_limit=100000" in work_flags

    # Workspace file sniffing: placing a .pdf in workdir auto-unlocks pdf plugin even when prompt doesn't mention pdf!
    (tmp_path / "spec.pdf").write_bytes(b"%PDF-1.4")
    sniff_flags, sniff_prof = _build_cost_flags_with_profile(
        RunnerRequest(prompt="整理一下工作区里的资料", mode="work", workdir=str(tmp_path), allow_native_skills=True)
    )
    assert 'plugins."pdf@openai-primary-runtime".enabled=false' not in sniff_flags
    assert 'plugins."spreadsheets@openai-primary-runtime".enabled=false' in sniff_flags
    assert "pdf" in sniff_prof

    # Session tool-profile stickiness: hot resumed session keeps pdf enabled to protect prompt prefix cache;
    # fresh session (session_id="") automatically returns to lean profile and closes pdf!
    sticky_flags, sticky_prof = _build_cost_flags_with_profile(
        RunnerRequest(
            prompt="继续下一步",
            mode="chat",
            session_id="thread-1",
            session_tool_profile="pdf+plugins+shell",
            allow_native_skills=True,
        )
    )
    assert 'plugins."pdf@openai-primary-runtime".enabled=false' not in sticky_flags
    assert "pdf" in sticky_prof
    reset_flags, reset_prof = _build_cost_flags_with_profile(
        RunnerRequest(
            prompt="继续下一步",
            mode="chat",
            session_id="",
            session_tool_profile="pdf+plugins+shell",
            allow_native_skills=True,
        )
    )
    assert reset_prof == "slim"
    assert "--ignore-user-config" in reset_flags

    # When allow_native_skills=False, plugins are disabled for strict slimming
    strict_work_flags = _build_cost_flags(
        RunnerRequest(prompt="fix bug", mode="work", allow_native_skills=False)
    )
    assert "--ignore-user-config" in strict_work_flags
    assert "plugins" in strict_work_flags


def test_agy_cache_normalization_scope_isolation_and_channel_safety(client: TestClient):
    import json
    from app.services.runners.agy_runner import _parse_agy_json

    # 1. `_parse_agy_json` normalizes agy's separate cache_read_tokens into total input_tokens
    sample = json.dumps({
        "conversation_id": "conv-123",
        "response": "ok",
        "usage": {
            "input_tokens": 20587,
            "output_tokens": 101,
            "cache_read_tokens": 26381,
            "total_tokens": 20688,
        },
    })
    resp, cid, total_in, out_tok, cache_tok = _parse_agy_json(sample)
    assert resp == "ok" and cid == "conv-123"
    assert total_in == 20587 + 26381
    assert out_tok == 101
    assert cache_tok == 26381
    assert total_in - cache_tok == 20587

    # 2. Duplicate channel names must get distinct workspace paths
    ch_a = client.post("/api/channels", json={"name": "重名项目"}).json()
    ch_b = client.post("/api/channels", json={"name": "重名项目"}).json()
    assert ch_a["workspace_path"] != ch_b["workspace_path"]

    # 3. `chat` and `work` sessions stay isolated under separate scopes, and deleting channel removes them
    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    client.post(
        f"/api/channels/{ch_a['id']}/messages?sync=true",
        json={"content": "@coder 先聊聊需求", "max_rounds": 1},
    )
    t_work = client.post(
        "/api/tasks",
        json={"channel_id": ch_a["id"], "title": "写代码", "description": "demo", "assigned_to_agent_id": "coder"},
    ).json()
    client.post(f"/api/tasks/{t_work['id']}/run?sync=true", json={})

    sessions = client.get(f"/api/channels/{ch_a['id']}/sessions").json()
    scopes = {s["scope"] for s in sessions if s["agent_id"] == "coder"}
    assert scopes == {"chat", f"work:{t_work['id']}"}

    del_res = client.delete(f"/api/channels/{ch_a['id']}")
    assert del_res.status_code == 200
    assert client.get(f"/api/channels/{ch_a['id']}/sessions").json() == []


def test_review_hardening_agent_cleanup_bg_task_and_feishu_token(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    import asyncio
    from app.routers.tasks import _run_task_bg

    # 1. Deleting an agent removes its DM channel, private memories, sessions, and group membership
    new_ag = client.post(
        "/api/agents",
        json={
            "name": "临时评审",
            "role_title": "临时",
            "system_prompt": "hi",
            "engine": "mock",
            "model": "mock-fast",
            "reasoning_effort": "low",
        },
    ).json()
    aid = new_ag["id"]
    ch = client.post(
        "/api/channels",
        json={"name": "清理测试群", "member_agent_ids": ["pm", aid]},
    ).json()
    client.post(
        f"/api/channels/dm-{aid}/messages?sync=true",
        json={"content": "你记住要关注接口幂等性"},
    )
    assert any("幂等性" in m["content"] for m in client.get(f"/api/memories?agent_id={aid}").json())
    assert len(client.get(f"/api/channels/dm-{aid}/sessions").json()) == 1

    del_ag = client.delete(f"/api/agents/{aid}")
    assert del_ag.status_code == 200
    assert client.get(f"/api/memories?agent_id={aid}").json() == []
    assert client.get(f"/api/channels/dm-{aid}/sessions").json() == []
    updated_ch = next(c for c in client.get("/api/channels").json() if c["id"] == ch["id"])
    assert aid not in updated_ch["member_agent_ids"]

    # 2. _run_task_bg catches worker exceptions, marks task blocked, and posts system message
    client.patch(f"/api/channels/{ch['id']}", json={"workspace_path": ""})
    bad_task = client.post(
        "/api/tasks",
        json={
            "channel_id": ch["id"],
            "title": "无工作区失败测试",
            "description": "should fail cleanly",
            "assigned_to_agent_id": "pm",
        },
    ).json()
    asyncio.run(_run_task_bg(bad_task["id"]))
    refetched = next(t for t in client.get(f"/api/tasks?channel_id={ch['id']}").json() if t["id"] == bad_task["id"])
    assert refetched["status"] == "blocked"
    msgs = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert any("启动失败" in m["content"] for m in msgs)

    # 3. Feishu verification token guard when ACH_FEISHU_VERIFICATION_TOKEN is configured
    monkeypatch.setenv("ACH_FEISHU_VERIFICATION_TOKEN", "secret-tok-99")
    bad_f = client.post("/api/integrations/feishu/webhook", json={"challenge": "abc"})
    assert bad_f.status_code == 403
    ok_f = client.post(
        "/api/integrations/feishu/webhook",
        json={"challenge": "abc", "token": "secret-tok-99"},
    )
    assert ok_f.status_code == 200
    assert ok_f.json()["challenge"] == "abc"


def test_desktop_spa_serving_and_api_404(client: TestClient):
    import app.main as main_mod

    if (main_mod.FRONTEND_DIST / "index.html").is_file():
        root_res = client.get("/")
        assert root_res.status_code == 200
        assert '<div id="root">' in root_res.text

    api_miss = client.get("/api/does-not-exist")
    assert api_miss.status_code == 404
    ws_miss = client.get("/ws/does-not-exist")
    assert ws_miss.status_code == 404


def test_codex_63_astra_and_persistent_task_mode(client: TestClient):
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    health = client.get("/api/usage/health").json()
    assert "gpt-6.3-astra" in health["codex_models"]
    assert "ultra" in health["codex_model_efforts"].get("gpt-6.3-astra", [])

    refreshed = client.post("/api/usage/refresh-models").json()
    assert "gpt-6.3-astra" in refreshed["codex_models"]

    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    calls = {"n": 0}

    def persistent_script(req):
        calls["n"] += 1
        if calls["n"] == 1:
            p = Path(req.workdir) / "step1.txt"
            p.write_text("v1\n", encoding="utf-8")
            return "初版已写好，准备运行二轮修复 [CONTINUE]"
        p2 = Path(req.workdir) / "step2.txt"
        p2.write_text("v2\n", encoding="utf-8")
        return "全量验证已通过 [TASK_DONE]"

    set_mock_runner(MockRunner(script_fn=persistent_script))

    t = client.post(
        "/api/tasks",
        json={
            "channel_id": "proj-demo",
            "title": "持续模式验证",
            "description": "自主推进直到通过",
            "assigned_to_agent_id": "coder",
        },
    ).json()
    res = client.post(
        f"/api/tasks/{t['id']}/run?sync=true",
        json={"persistent_mode": True, "max_iterations": 4},
    )
    assert res.status_code == 200
    assert res.json()["status"] == "in_review"
    assert calls["n"] == 2
    assert "持续模式 第 2/4 轮" in res.json()["cli_logs"]

    stop_res = client.post(f"/api/tasks/{t['id']}/stop")
    assert stop_res.status_code == 200
    assert stop_res.json()["task_id"] == t["id"]


def test_agent_avatar_upload_and_mid_group_invite(client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    import app.config as cfg

    monkeypatch.setattr(cfg, "DATA_DIR", tmp_path)

    # 1. Upload valid 1x1 PNG avatar via base64 data URL
    png_1x1_b64 = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
        "+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )
    up = client.post(
        "/api/agents/pm/avatar",
        json={"data_url": f"data:image/png;base64,{png_1x1_b64}"},
    )
    assert up.status_code == 200
    assert up.json()["avatar_url"].startswith("/api/agents/pm/avatar")

    img_res = client.get("/api/agents/pm/avatar")
    assert img_res.status_code == 200
    assert img_res.headers["content-type"].startswith("image/png")

    clr = client.delete("/api/agents/pm/avatar")
    assert clr.status_code == 200
    assert clr.json()["avatar_url"] == ""
    assert client.get("/api/agents/pm/avatar").status_code == 404

    # 2. Mid-group invite updates member list and emits notice message in group
    ch = client.post(
        "/api/channels",
        json={"name": "中途拉人测试群", "member_agent_ids": ["pm"]},
    ).json()
    assert ch["member_agent_ids"] == ["pm"]

    upd = client.patch(
        f"/api/channels/{ch['id']}",
        json={"member_agent_ids": ["pm", "coder"]},
    )
    assert upd.status_code == 200
    assert upd.json()["member_agent_ids"] == ["pm", "coder"]
    msgs = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert any("已邀请" in m["content"] and "Coder-全栈开发" in m["content"] for m in msgs)


def test_batch1_batch2_messages_attachments_and_override_engine(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import app.config as cfg

    monkeypatch.setattr(cfg, "DATA_DIR", tmp_path)
    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    ch = client.post(
        "/api/channels",
        json={"name": "体验升级验证群", "member_agent_ids": ["pm"]},
    ).json()

    # 1. Upload image attachment and fetch it back
    png_1x1_b64 = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
        "+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )
    att = client.post(
        f"/api/channels/{ch['id']}/attachments",
        json={"data_url": f"data:image/png;base64,{png_1x1_b64}", "filename": "shot.png"},
    )
    assert att.status_code == 200
    att_data = att.json()
    assert Path(att_data["path"]).is_file()
    img_get = client.get(att_data["url"])
    assert img_get.status_code == 200
    assert img_get.headers["content-type"].startswith("image/png")

    # 2. Send message with override_engine and image_paths
    sent = client.post(
        f"/api/channels/{ch['id']}/messages?sync=true",
        json={
            "content": f"@pm 看下截图\n\n![shot]({att_data['url']})",
            "override_engine": "mock",
            "image_paths": [att_data["path"]],
            "max_rounds": 1,
        },
    )
    assert sent.status_code == 200
    msgs = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert len(msgs) >= 2

    # 3. Delete single message, then clear remaining messages in channel
    target_id = msgs[0]["id"]
    del_one = client.delete(f"/api/channels/{ch['id']}/messages/{target_id}")
    assert del_one.status_code == 200
    after_one = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert all(m["id"] != target_id for m in after_one)

    clr = client.delete(f"/api/channels/{ch['id']}/messages")
    assert clr.status_code == 200
    assert client.get(f"/api/channels/{ch['id']}/messages").json() == []


def test_phase_a_quality_gates_spec_and_handoff(client: TestClient):
    import sys
    from app.services.runners import set_mock_runner
    from app.services.runners.api_runner import MockRunner

    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    # 1. Create channel with an L1 deterministic quality gate
    gate_cmd = f'"{sys.executable}" -c "from pathlib import Path; assert Path(\'ok.txt\').exists()"'
    ch = client.post(
        "/api/channels",
        json={
            "name": "PhaseA门禁测试群",
            "member_agent_ids": ["coder", "qa"],
            "quality_gates": [{"level": "L1", "name": "检查ok文件", "command": gate_cmd}],
        },
    ).json()
    assert len(ch["quality_gates"]) == 1

    # 2. Live SPEC read/write/append
    spec0 = client.get(f"/api/channels/{ch['id']}/spec").json()
    assert spec0["exists"] is False
    spec1 = client.put(
        f"/api/channels/{ch['id']}/spec",
        json={"content": "# SPEC\n\n## 1. 目标与范围\n- 创建 ok.txt\n\n## 4. 群聊决策沉淀\n"},
    ).json()
    assert spec1["exists"] is True
    spec2 = client.post(
        f"/api/channels/{ch['id']}/spec/append",
        json={"text": "必须通过 L1 门禁检查", "sender_name": "老板"},
    ).json()
    assert "必须通过 L1 门禁检查" in spec2["content"]

    # 3. Persistent mode auto-repairs when L1 gate fails on round 1 even if agent claims [TASK_DONE]
    calls = {"n": 0, "prompts": []}

    def gate_repair_script(req):
        calls["n"] += 1
        calls["prompts"].append(req.prompt)
        if calls["n"] == 1:
            return "初稿已完成 [TASK_DONE]"
        (Path(req.workdir) / "ok.txt").write_text("verified\n", encoding="utf-8")
        return "已补齐 ok.txt 并通过检查 [TASK_DONE]"

    set_mock_runner(MockRunner(script_fn=gate_repair_script))

    t = client.post(
        "/api/tasks",
        json={
            "channel_id": ch["id"],
            "title": "PhaseA闭环验证",
            "description": "生成 ok.txt",
            "assigned_to_agent_id": "coder",
        },
    ).json()
    run_res = client.post(
        f"/api/tasks/{t['id']}/run?sync=true",
        json={"persistent_mode": True, "max_iterations": 3},
    )
    assert run_res.status_code == 200
    task_out = run_res.json()
    assert calls["n"] == 2
    assert "项目活契约 (.hub/SPEC.md)" in calls["prompts"][0]
    assert "零 Token 门禁拦截报错" in calls["prompts"][1]
    assert task_out["status"] == "in_review"
    assert task_out["gate_results"][0]["ok"] is True
    assert "ok.txt" in (task_out["handoff"].get("changed_files") or [])
    assert "L1 检查ok文件" in (task_out["handoff"].get("verification") or "")

    # 4. Manual gate re-run endpoint works cleanly
    rerun = client.post(f"/api/tasks/{t['id']}/run-gates")
    assert rerun.status_code == 200
    assert rerun.json()["status"] == "in_review"
    assert rerun.json()["gate_results"][0]["ok"] is True


def test_phase_b_stream_dag_and_merge_preflight(client: TestClient, tmp_path: Path):
    import subprocess
    import time
    from app.services.orchestrator import _extract_chat_stream_preview
    from app.services.runners import set_mock_runner
    from app.services.runners.agy_runner import _parse_agy_stream_event
    from app.services.runners.api_runner import MockRunner

    # 1. stream-json event parser & chat preview helper (including real agy nested schema)
    p_init = _parse_agy_stream_event(
        {"event": "init", "conversation_id": "conv-real-1", "init": {"model": "gemini-4-neon-high"}}
    )
    assert p_init["conversation_id"] == "conv-real-1" and p_init["text_delta"] == ""
    p_su = _parse_agy_stream_event(
        {
            "event": "step_update",
            "step_update": {
                "conversation_id": "conv-real-1",
                "step_index": 1,
                "state": "ACTIVE",
                "step_type": "agent_response",
                "text_delta": "能说，在的。",
            },
        }
    )
    assert p_su["text_delta"] == "能说，在的。" and p_su["conversation_id"] == "conv-real-1"
    p_res = _parse_agy_stream_event(
        {
            "event": "result",
            "result": {
                "conversation_id": "conv-real-1",
                "status": "SUCCESS",
                "response": "能说，在的。\n",
                "usage": {"input_tokens": 16961, "output_tokens": 709, "cache_read_tokens": 0},
            },
        }
    )
    assert p_res["final_response"] == "能说，在的。"
    assert p_res["conversation_id"] == "conv-real-1"
    assert p_res["usage"]["input_tokens"] == 16961

    p1 = _parse_agy_stream_event({"type": "content_block_delta", "delta": {"text": "你好，"}})
    assert p1["text_delta"] == "你好，"
    p2 = _parse_agy_stream_event({"type": "tool_use", "name": "ReadFile"})
    assert p2["tool_notice"] == "[工具] ReadFile"
    p3 = _parse_agy_stream_event(
        {
            "type": "result",
            "response": "你好，世界",
            "conversation_id": "conv-123",
            "usage": {"input_tokens": 12, "output_tokens": 8, "cache_read_tokens": 40},
        }
    )
    assert p3["final_response"] == "你好，世界"
    assert p3["conversation_id"] == "conv-123"
    assert p3["usage"]["cache_read_tokens"] == 40

    codex_txt, codex_rep = _extract_chat_stream_preview(
        "codex", '{"type":"item.completed","item":{"type":"agent_message","text":"Codex进度"}}'
    )
    assert codex_txt == "Codex进度" and codex_rep is True
    agy_txt, agy_rep = _extract_chat_stream_preview(
        "antigravity", '{"type":"content_block_delta","delta":{"text":"流式片段"}}'
    )
    assert agy_txt == "流式片段" and agy_rep is False

    # 2. Switch agents to mock engine
    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    ch = client.post(
        "/api/channels",
        json={
            "name": "PhaseB-DAG测试群",
            "workspace_path": str(tmp_path / "dag-ws"),
            "member_agent_ids": ["coder", "qa"],
        },
    ).json()

    order: list[str] = []

    def dag_script(req):
        if "标题: 任务A" in req.prompt:
            order.append("A")
            (Path(req.workdir) / "a.txt").write_text("from A\n", encoding="utf-8")
            return "A 完成 [TASK_DONE]"
        order.append("B")
        (Path(req.workdir) / "b.txt").write_text("from B\n", encoding="utf-8")
        return "B 完成 [TASK_DONE]"

    set_mock_runner(MockRunner(script_fn=dag_script))

    t1 = client.post(
        "/api/tasks",
        json={
            "channel_id": ch["id"],
            "title": "任务A",
            "description": "上游任务A",
            "assigned_to_agent_id": "coder",
        },
    ).json()
    t2 = client.post(
        "/api/tasks",
        json={
            "channel_id": ch["id"],
            "title": "任务B",
            "description": "下游任务B",
            "assigned_to_agent_id": "qa",
            "depends_on": [t1["id"]],
        },
    ).json()
    assert t2["depends_on"] == [t1["id"]]

    # Cycle detection rejects t1 -> t2
    cyc = client.patch(f"/api/tasks/{t1['id']}/dependencies", json={"depends_on": [t2["id"]]})
    assert cyc.status_code == 400

    # Running downstream before upstream completes is blocked
    blocked_run = client.post(f"/api/tasks/{t2['id']}/run?sync=true")
    assert blocked_run.status_code == 400

    # Trigger DAG parallel scheduler: t1 starts immediately, then auto-triggers t2 on completion
    dag_start = client.post(f"/api/tasks/channel/{ch['id']}/run-ready")
    assert dag_start.status_code == 200
    assert t1["id"] in dag_start.json()["started_task_ids"]
    assert t2["id"] in dag_start.json()["waiting_task_ids"]

    deadline = time.monotonic() + 10.0
    final_tasks = {}
    while time.monotonic() < deadline:
        rows = client.get(f"/api/tasks?channel_id={ch['id']}").json()
        final_tasks = {r["id"]: r for r in rows}
        if (
            final_tasks[t1["id"]]["status"] == "in_review"
            and final_tasks[t2["id"]]["status"] == "in_review"
        ):
            break
        time.sleep(0.1)

    assert final_tasks[t1["id"]]["status"] == "in_review"
    assert final_tasks[t2["id"]]["status"] == "in_review"
    assert order == ["A", "B"]

    # 3. git merge-tree zero-cost conflict preflight on a real git repository
    gitws = tmp_path / "gitws"
    gitws.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init"], cwd=str(gitws), check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "Tester"], cwd=str(gitws), check=True)
    subprocess.run(["git", "config", "user.email", "tester@local"], cwd=str(gitws), check=True)
    (gitws / "shared.txt").write_text("line1-base\n", encoding="utf-8")
    subprocess.run(["git", "add", "."], cwd=str(gitws), check=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=str(gitws), check=True, capture_output=True)

    ch_git = client.post(
        "/api/channels",
        json={
            "name": "PhaseB-MergePreflight",
            "workspace_path": str(gitws),
            "member_agent_ids": ["coder"],
        },
    ).json()

    def git_script(req):
        wt = Path(req.workdir)
        if "标题: 无冲突分支" in req.prompt:
            (wt / "clean_feature.txt").write_text("clean\n", encoding="utf-8")
        else:
            (wt / "shared.txt").write_text("line1-from-branch\n", encoding="utf-8")
        subprocess.run(["git", "config", "user.name", "Worker"], cwd=str(wt), check=True)
        subprocess.run(["git", "config", "user.email", "worker@local"], cwd=str(wt), check=True)
        subprocess.run(["git", "add", "."], cwd=str(wt), check=True)
        subprocess.run(["git", "commit", "-m", "worker commit"], cwd=str(wt), check=True, capture_output=True)
        return "committed [TASK_DONE]"

    set_mock_runner(MockRunner(script_fn=git_script))

    tc_ok = client.post(
        "/api/tasks",
        json={
            "channel_id": ch_git["id"],
            "title": "无冲突分支",
            "description": "无冲突功能",
            "assigned_to_agent_id": "coder",
        },
    ).json()
    assert client.post(f"/api/tasks/{tc_ok['id']}/run?sync=true").status_code == 200

    tc_bad = client.post(
        "/api/tasks",
        json={
            "channel_id": ch_git["id"],
            "title": "冲突分支",
            "description": "修改 shared.txt",
            "assigned_to_agent_id": "coder",
        },
    ).json()
    assert client.post(f"/api/tasks/{tc_bad['id']}/run?sync=true").status_code == 200

    # Advance main branch on the same line of shared.txt to trigger a real 3-way conflict
    (gitws / "shared.txt").write_text("line1-from-main\n", encoding="utf-8")
    subprocess.run(["git", "add", "shared.txt"], cwd=str(gitws), check=True)
    subprocess.run(["git", "commit", "-m", "main change"], cwd=str(gitws), check=True, capture_output=True)

    pre_ok = client.get(f"/api/tasks/{tc_ok['id']}/merge-preflight")
    assert pre_ok.status_code == 200
    assert pre_ok.json()["can_merge"] is True
    assert pre_ok.json()["conflicts"] == []

    pre_bad = client.get(f"/api/tasks/{tc_bad['id']}/merge-preflight")
    assert pre_bad.status_code == 200
    bad_data = pre_bad.json()
    assert bad_data["can_merge"] is False
    assert any("shared.txt" in c for c in bad_data["conflicts"])
    assert not (gitws / ".git" / "MERGE_HEAD").exists()

    # Approving merge of conflicting branch returns 409 without dirtying main working tree
    merge_fail = client.post(
        f"/api/tasks/{tc_bad['id']}/review",
        json={"action": "approve_merge", "comment": "try merge"},
    )
    assert merge_fail.status_code == 409
    assert not (gitws / ".git" / "MERGE_HEAD").exists()
    st_clean = subprocess.run(
        ["git", "status", "--porcelain", "--", "shared.txt"],
        cwd=str(gitws),
        capture_output=True,
        text=True,
    )
    assert st_clean.stdout.strip() == ""
    assert (gitws / "shared.txt").read_text(encoding="utf-8") == "line1-from-main\n"


def test_phase_c_hub_mcp_protocol_and_tools(client: TestClient, tmp_path: Path):
    import json as _json
    from app.services.runners.base import RunnerRequest
    from app.services.runners.codex_runner import _build_cost_flags

    # 1. Discovery & metadata endpoint
    info = client.get("/api/mcp/info")
    assert info.status_code == 200
    tool_names = [t["name"] for t in info.json()["tools"]]
    assert set(tool_names) == {
        "hub_assign_task",
        "hub_read_spec",
        "hub_update_spec",
        "hub_get_diff",
        "hub_list_channels",
        "hub_read_messages",
        "hub_post_message",
    }

    # 2. JSON-RPC initialize & tools/list
    init_res = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
    assert init_res.status_code == 200
    assert init_res.json()["result"]["serverInfo"]["name"] == "hub-mcp"

    list_res = client.post("/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    assert list_res.status_code == 200
    listed = list_res.json()["result"]["tools"]
    assert len(listed) == 7 and all("inputSchema" in t for t in listed)

    # 3. Call hub_update_spec & hub_read_spec
    ch = client.post(
        "/api/channels",
        json={"name": "PhaseC-MCP群", "workspace_path": str(tmp_path / "mcp-ws")},
    ).json()

    upd_res = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "hub_update_spec",
                "arguments": {"channel_id": ch["id"], "append_text": "MCP契约条目1", "sender_name": "架构师"},
            },
        },
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["result"]["isError"] is False

    read_res = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "hub_read_spec", "arguments": {"channel_id": ch["id"]}},
        },
    )
    assert read_res.status_code == 200
    read_payload = _json.loads(read_res.json()["result"]["content"][0]["text"])
    assert "MCP契约条目1" in read_payload["content"]

    # 4. Call hub_assign_task & hub_get_diff
    t_base = client.post(
        "/api/tasks",
        json={"channel_id": ch["id"], "title": "基础任务", "assigned_to_agent_id": "coder"},
    ).json()
    assign_res = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "hub_assign_task",
                "arguments": {
                    "channel_id": ch["id"],
                    "title": "MCP结构化派单",
                    "description": "强类型工具创建",
                    "assigned_to_agent_id": "coder",
                    "depends_on": [t_base["id"]],
                },
            },
        },
    )
    assert assign_res.status_code == 200
    assign_data = _json.loads(assign_res.json()["result"]["content"][0]["text"])
    created_tid = assign_data["task"]["id"]
    assert assign_data["task"]["depends_on"] == [t_base["id"]]

    diff_res = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {"name": "hub_get_diff", "arguments": {"task_id": created_tid}},
        },
    )
    assert diff_res.status_code == 200
    diff_data = _json.loads(diff_res.json()["result"]["content"][0]["text"])
    assert diff_data["task_id"] == created_tid
    assert diff_data["depends_on"] == [t_base["id"]]

    # 5. Error handling returns isError=True cleanly
    err_res = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {"name": "hub_get_diff", "arguments": {"task_id": "missing-task"}},
        },
    )
    assert err_res.status_code == 200
    assert err_res.json()["result"]["isError"] is True

    # 6. Codex work flags dynamically inject hub_mcp URL when provided
    flags = _build_cost_flags(
        RunnerRequest(prompt="hi", mode="work", mcp_url="http://127.0.0.1:18420/mcp")
    )
    assert any("mcp_servers.hub_mcp.url=" in f for f in flags)

    # 7. Code review regressions: real spec mtime, duplicate run 409, and DAG persistent config
    import time
    from app.services.orchestrator import orchestrator as _orch
    from app.services.spec_service import read_spec as _read_spec

    spec_a = _read_spec(str(tmp_path / "mcp-ws"))["updated_at"]
    time.sleep(0.02)
    spec_b = _read_spec(str(tmp_path / "mcp-ws"))["updated_at"]
    assert spec_a and spec_a == spec_b

    _orch._active_task_ids.add(created_tid)
    try:
        dup_run = client.post(f"/api/tasks/{created_tid}/run?sync=true")
        assert dup_run.status_code == 409
    finally:
        _orch._active_task_ids.discard(created_tid)

    _orch.set_active_dag(ch["id"], True, 7)
    assert _orch._active_dag_channels.get(ch["id"]) == (True, 7)
    _orch._active_dag_channels.pop(ch["id"], None)


def test_group_routing_failure_isolation_and_direct_name_call(client: TestClient):
    from app.services.orchestrator import orchestrator as _orch
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult
    from app.services.runners.codex_runner import _build_cost_flags

    # 1. Codex always bypasses approvals & broken Windows elevated sandbox in non-interactive exec
    flags = _build_cost_flags(RunnerRequest(prompt="hi", mode="chat"))
    assert "--dangerously-bypass-approvals-and-sandbox" in flags

    # 2. Space-separated short name mentions and direct name calls without '@'
    sample_members = [
        {"id": "a1", "name": "策划 Claude "},
        {"id": "a2", "name": "开发 gpt"},
        {"id": "a3", "name": "审查助手"},
    ]
    assert _orch._parse_mentions("@策划 看看", sample_members) == ["a1"]
    assert _orch._parse_name_calls("审查助手能不能说话", sample_members) == ["a3"]

    # 3. Single bot failure does not kill remaining group members' turn
    agents = client.get("/api/agents").json()
    for a in agents:
        client.patch(f"/api/agents/{a['id']}", json={"engine": "mock"})

    ch = client.post(
        "/api/channels",
        json={"name": "容错路由测试群", "member_agent_ids": ["pm", "coder", "qa"], "max_rounds": 3},
    ).json()

    class FlakyMockRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "你的身份: Coder-全栈开发" in req.system_prompt:
                return RunnerResult(ok=False, output="", engine="mock", error="simulated timeout")
            if "你的身份: QA-测试审查" in req.system_prompt:
                return RunnerResult(ok=True, output="QA 正常发言！", engine="mock", session_id="s-qa")
            return RunnerResult(ok=True, output="PM 正常发言！", engine="mock", session_id="s-pm")

    set_mock_runner(FlakyMockRunner())

    res = client.post(
        f"/api/channels/{ch['id']}/messages?sync=true",
        json={"content": "大家打个招呼", "max_rounds": 3},
    )
    assert res.status_code == 200
    msgs = client.get(f"/api/channels/{ch['id']}/messages").json()
    senders = [(m["sender_type"], m["sender_id"]) for m in msgs]
    assert ("agent", "pm") in senders
    assert ("system", "system") in senders
    assert ("agent", "qa") in senders

    # Direct name call without '@' routes straight to QA
    res2 = client.post(
        f"/api/channels/{ch['id']}/messages?sync=true",
        json={"content": "QA能不能说话", "max_rounds": 2},
    )
    assert res2.status_code == 200
    msgs2 = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert msgs2[-1]["sender_id"] == "qa"

    # 4. build_subprocess_env always protects localhost/127.0.0.1 in NO_PROXY
    from app.config import build_subprocess_env

    sub_env = build_subprocess_env()
    assert "127.0.0.1" in sub_env.get("NO_PROXY", "")
    assert "localhost" in sub_env.get("NO_PROXY", "")


def test_p0_p1_p2_upgrades(client: TestClient, tmp_path):
    from app.services.orchestrator import classify_cli_error
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    # 1. Semantic CLI error classification
    assert classify_cli_error("429 Too Many Requests: quota exceeded", "codex")["kind"] == "quota_exhausted"
    assert classify_cli_error("401 Unauthorized: not logged in", "antigravity")["kind"] == "auth_required"
    assert classify_cli_error("Reconnecting... 3/5 (request timed out)", "codex")["kind"] == "network_timeout"
    assert classify_cli_error("unknown model foo-bar", "codex")["kind"] == "model_not_found"

    # 2. Health exposes portable default roots
    health = client.get("/api/usage/health").json()
    assert health.get("default_projects_root")
    assert health.get("default_drive_root")

    # Create a dedicated workspace with a markdown file and static index.html
    ws_dir = tmp_path / "demo_proj"
    ws_dir.mkdir(parents=True, exist_ok=True)
    (ws_dir / "README.md").write_text("# Hello Preview\nKeySpecValue", encoding="utf-8")
    (ws_dir / "index.html").write_text("<html><body>LOCAL_PREVIEW_OK</body></html>", encoding="utf-8")

    for aid in ("pm", "qa"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})

    ch = client.post(
        "/api/channels",
        json={
            "name": "P0P1P2测试群",
            "description": "测试新能力",
            "workspace_path": str(ws_dir),
            "member_agent_ids": ["pm", "qa"],
        },
    ).json()

    # 3. Direct Boss @mention of 2 agents runs in parallel, forbids [PASS], and persists cache_read_tokens
    class UpgradeMockRunner(AgentRunner):
        engine_name = "mock"
        fail_qa_once = True

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "你的身份: QA-测试审查" in req.system_prompt:
                if UpgradeMockRunner.fail_qa_once:
                    UpgradeMockRunner.fail_qa_once = False
                    return RunnerResult(ok=False, output="", engine="mock", error="429 quota exceeded")
                return RunnerResult(
                    ok=True,
                    output="QA 重试成功，已确认通过！",
                    engine="mock",
                    input_tokens=10000,
                    output_tokens=120,
                    cache_read_tokens=9000,
                )
            # PM stubbornly returns [PASS] even when directly @mentioned -> must convert to "收到。"
            return RunnerResult(
                ok=True,
                output="[PASS]",
                engine="mock",
                input_tokens=8000,
                output_tokens=20,
                cache_read_tokens=7200,
            )

    set_mock_runner(UpgradeMockRunner())
    r = client.post(
        f"/api/channels/{ch['id']}/messages?sync=true",
        json={"content": "@pm @qa 不错👍", "max_rounds": 4},
    )
    assert r.status_code == 200
    msgs = client.get(f"/api/channels/{ch['id']}/messages").json()
    pm_msgs = [m for m in msgs if m["sender_id"] == "pm"]
    assert len(pm_msgs) == 1
    assert pm_msgs[0]["content"] == "收到。"
    assert pm_msgs[0]["cache_read_tokens"] == 7200

    err_msgs = [m for m in msgs if m["sender_type"] == "system" and (m.get("meta") or {}).get("is_error")]
    assert len(err_msgs) == 1
    err_msg = err_msgs[0]
    assert err_msg["meta"]["failed_agent_id"] == "qa"
    assert err_msg["meta"]["error_kind"] == "quota_exhausted"

    # 4. Single-agent retry retries ONLY QA and deletes the resolved error bubble
    retry_res = client.post(f"/api/channels/{ch['id']}/messages/{err_msg['id']}/retry", json={})
    assert retry_res.status_code == 200
    assert retry_res.json()["sender_id"] == "qa"
    assert retry_res.json()["cache_read_tokens"] == 9000
    msgs_after = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert not any(m["id"] == err_msg["id"] for m in msgs_after)
    assert len([m for m in msgs_after if m["sender_id"] == "pm"]) == 1  # PM was NOT woken again

    # 5. Pin message + full-text search
    qa_msg_id = retry_res.json()["id"]
    pinned = client.post(f"/api/channels/{ch['id']}/messages/{qa_msg_id}/pin").json()
    assert pinned["is_pinned"] is True
    hits = client.get("/api/system/messages/search", params={"q": "重试成功"}).json()
    assert any(h["id"] == qa_msg_id for h in hits)

    # 6. Local file preview security boundary + static web preview
    f_ok = client.get(
        "/api/system/local-file",
        params={"path": "README.md", "channel_id": ch["id"]},
    )
    assert f_ok.status_code == 200
    assert "KeySpecValue" in f_ok.json()["content"]

    f_blocked = client.get(
        "/api/system/local-file",
        params={"path": str(Path(__file__).resolve()), "channel_id": ch["id"]},
    )
    assert f_blocked.status_code == 403

    prev_status = client.get(f"/api/system/preview/{ch['id']}/status").json()
    assert prev_status["has_static"] is True
    prev_html = client.get(f"/preview-static/{ch['id']}/index.html")
    assert prev_html.status_code == 200
    assert "LOCAL_PREVIEW_OK" in prev_html.text

    # 7. Team Preset export & import
    exported = client.get("/api/system/presets/team").json()
    assert exported["schema_version"] == "ai-company-hub.team-preset.v1"
    assert len(exported["agents"]) >= 2
    imp_res = client.post(
        "/api/system/presets/team",
        json={
            "agents": [
                {
                    "name": "预设测试专家",
                    "role_title": "性能调优",
                    "system_prompt": "专注性能调优",
                    "engine": "mock",
                    "model": "mock-1",
                    "reasoning_effort": "low",
                }
            ]
        },
    )
    assert imp_res.status_code == 200
    assert imp_res.json()["created"] == 1

    # 8. External MCP (WorkBuddy) tools: hub_list_channels, hub_post_message, hub_read_messages
    import json as _json

    r_list = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 101, "method": "tools/call", "params": {"name": "hub_list_channels", "arguments": {}}},
    )
    assert r_list.status_code == 200
    list_data = _json.loads(r_list.json()["result"]["content"][0]["text"])
    assert any(c["channel_id"] == ch["id"] for c in list_data["channels"])

    r_post = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 102,
            "method": "tools/call",
            "params": {
                "name": "hub_post_message",
                "arguments": {
                    "channel_name": "P0P1P2测试群",
                    "sender_name": "WorkBuddy",
                    "content": "来自 WorkBuddy 的架构复核意见：建议加缓存。",
                    "trigger_reply": False,
                },
            },
        },
    )
    assert r_post.status_code == 200
    post_data = _json.loads(r_post.json()["result"]["content"][0]["text"])
    assert post_data["ok"] is True
    assert post_data["channel_id"] == ch["id"]

    r_read = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 103,
            "method": "tools/call",
            "params": {
                "name": "hub_read_messages",
                "arguments": {"channel_name": "P0P1P2测试群", "limit": 10},
            },
        },
    )
    assert r_read.status_code == 200
    read_data = _json.loads(r_read.json()["result"]["content"][0]["text"])
    assert any("来自 WorkBuddy 的架构复核意见" in m["content"] for m in read_data["messages"])


def test_batch1_token_optimizations(client: TestClient):
    from datetime import datetime, timedelta, timezone
    from app.services.context_manager import build_incremental_group_context
    from app.services.orchestrator import (
        _pick_best_owner_agent,
        _should_rotate_claude_session,
        orchestrator as _orch,
    )
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    # 1. Claude 5-min stale cache auto-rotation check
    stale_ts = (datetime.now(timezone.utc) - timedelta(seconds=320)).isoformat()
    fresh_ts = (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat()
    assert _should_rotate_claude_session("antigravity", "claude-opus-5-5-medium", "cid-1", 55000, stale_ts) is True
    assert _should_rotate_claude_session("antigravity", "claude-opus-5-5-medium", "cid-1", 55000, fresh_ts) is False
    assert _should_rotate_claude_session("antigravity", "claude-opus-5-5-medium", "cid-1", 15000, stale_ts) is False
    assert _should_rotate_claude_session("antigravity", "gemini-4-neon-medium", "cid-1", 90000, stale_ts) is False

    # 2. Zero-token duty-based pre-routing avoids waking unrelated agents for [PASS]
    for aid in ("pm", "coder", "qa"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})
    ch = client.post(
        "/api/channels",
        json={"name": "省流路由测试群", "member_agent_ids": ["pm", "coder", "qa"]},
    ).json()

    called_identities: list[str] = []

    class CountingMockRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            for tag in ("Coder-全栈开发", "QA-测试审查", "PM-产品经理"):
                if f"你的身份: {tag}" in req.system_prompt:
                    called_identities.append(tag)
            return RunnerResult(ok=True, output="收到，我来处理这个代码构建问题。", engine="mock", session_id="s-opt")

    set_mock_runner(CountingMockRunner())
    res = client.post(
        f"/api/channels/{ch['id']}/messages?sync=true",
        json={"content": "前端构建报错了，改一下代码并编译测试", "max_rounds": 4},
    )
    assert res.status_code == 200
    # Must wake ONLY Coder (1 call, 0 wasted [PASS] wake-ups for PM & QA!)
    assert called_identities == ["Coder-全栈开发"]

    # 3. Incremental group context collapses verbose System CLI error dumps
    _orch.insert_message(
        channel_id=ch["id"],
        sender_type="system",
        sender_id="system",
        sender_name="System",
        content="[策划] 调用失败: agy CLI 退出码 3: " + ("X" * 800),
    )
    delta, _ = build_incremental_group_context(ch["id"], 0)
    assert "X" * 200 not in delta
    assert "调用失败" in delta


def test_bugfixes_preview_pagination_upload_and_mention_priority(client: TestClient, tmp_path):
    import base64
    import urllib.request
    from app.services.orchestrator import orchestrator as _orch
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    ws_dir = tmp_path / "vite_proj"
    (ws_dir / "dist" / "assets").mkdir(parents=True, exist_ok=True)
    (ws_dir / "dist" / "index.html").write_text(
        '<html><script src="/assets/app.js"></script>VITE_ROOT_OK</html>', encoding="utf-8"
    )
    (ws_dir / "dist" / "assets" / "app.js").write_text("console.log('ASSET_OK');", encoding="utf-8")

    for aid in ("pm", "coder"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})
    ch = client.post(
        "/api/channels",
        json={"name": "BugFix验证群", "workspace_path": str(ws_dir), "member_agent_ids": ["pm", "coder"]},
    ).json()

    # 1. Dedicated static preview server serves Vite `/assets/app.js` cleanly at root `/`
    started = client.post(f"/api/system/preview/{ch['id']}/start")
    assert started.status_code == 200
    url = started.json()["url"]
    assert url.startswith("http://127.0.0.1:")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(url, timeout=2) as r_idx:
            assert "VITE_ROOT_OK" in r_idx.read().decode("utf-8")
        with opener.open(url.rstrip("/") + "/assets/app.js", timeout=2) as r_js:
            assert "ASSET_OK" in r_js.read().decode("utf-8")
    finally:
        stopped = client.post(f"/api/system/preview/{ch['id']}/stop")
        assert stopped.status_code == 200 and stopped.json()["stopped"] is True

    # 2. Message pagination (`before_id` & `around_id`)
    ids = []
    for i in range(1, 9):
        m = _orch.insert_message(ch["id"], "user", "user", "老板", f"hist-{i}")
        ids.append(m["id"])
    page_older = client.get(f"/api/channels/{ch['id']}/messages", params={"limit": 3, "before_id": ids[5]}).json()
    assert [m["content"] for m in page_older] == ["hist-3", "hist-4", "hist-5"]
    around = client.get(f"/api/channels/{ch['id']}/messages", params={"around_id": ids[0]}).json()
    assert any(m["id"] == ids[0] for m in around)

    # 3. Workspace arbitrary file upload saves cleanly to `<ws>/uploads/`
    b64 = base64.b64encode(b"PDF_DEMO_BYTES").decode("ascii")
    up = client.post(
        f"/api/channels/{ch['id']}/workspace-upload",
        json={"filename": "brief.pdf", "data_base64": b64},
    )
    assert up.status_code == 200
    up_data = up.json()
    assert up_data["rel_path"] == "uploads/brief.pdf"
    assert (ws_dir / "uploads" / "brief.pdf").read_bytes() == b"PDF_DEMO_BYTES"

    # 4. `_save_session` resets `tool_profile` when rotating to a new `session_id`
    _orch._save_session(ch["id"], "coder", "codex", "sess-old", 1, 100, 10, 0, scope="chat", tool_profile="pdf+shell")
    _orch._save_session(ch["id"], "coder", "codex", "sess-new", 2, 50, 5, 0, scope="chat", tool_profile="")
    sess_tuple = _orch._get_session(ch["id"], "coder", "codex", scope="chat")
    assert sess_tuple[0] == "sess-new"
    assert sess_tuple[5] == ""

    # 5. Explicit `@pm` in message overrides a stale `override_agent_id="coder"`
    called: list[str] = []

    class PriorityRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "你的身份: PM-产品经理" in req.system_prompt:
                called.append("pm")
            if "你的身份: Coder-全栈开发" in req.system_prompt:
                called.append("coder")
            return RunnerResult(ok=True, output="收到", engine="mock")

    set_mock_runner(PriorityRunner())
    r = client.post(
        f"/api/channels/{ch['id']}/messages?sync=true",
        json={"content": "@pm 确认一下", "override_agent_id": "coder", "max_rounds": 2},
    )
    assert r.status_code == 200
    assert called == ["pm"]


def test_code_review_p0_concurrency_context_and_stop(client: TestClient):
    import asyncio
    from app.services.orchestrator import orchestrator as _orch
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    for aid in ("pm", "coder", "qa"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})

    ch = client.post(
        "/api/channels",
        json={"name": "CR-P0回归测试群", "member_agent_ids": ["pm", "qa", "coder"], "max_rounds": 4},
    ).json()

    # 1. Parallel Round 0 preserves sibling messages in incremental context & isolates unexpected exceptions
    seen_prompts: dict[str, list[str]] = {"pm": [], "qa": []}
    explode_coder = {"boom": True}

    class ParallelContextRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "你的身份: Coder-全栈开发" in req.system_prompt and explode_coder["boom"]:
                explode_coder["boom"] = False
                raise RuntimeError("simulated unexpected boom")
            if "你的身份: PM-产品经理" in req.system_prompt:
                seen_prompts["pm"].append(req.prompt)
                return RunnerResult(
                    ok=True,
                    output="PM_PARALLEL_FACT_ALPHA",
                    engine="mock",
                    session_id="sess-pm-p0",
                    input_tokens=15000,
                    output_tokens=40,
                    usage_is_cumulative=True,
                )
            if "你的身份: QA-测试审查" in req.system_prompt:
                seen_prompts["qa"].append(req.prompt)
                qa_cum = 16000 if len(seen_prompts["qa"]) == 1 else 35000
                return RunnerResult(
                    ok=True,
                    output="QA_PARALLEL_FACT_BETA",
                    engine="mock",
                    session_id="sess-qa-p0",
                    input_tokens=qa_cum,
                    output_tokens=50 * len(seen_prompts["qa"]),
                    usage_is_cumulative=True,
                )
            return RunnerResult(ok=True, output="Coder ok", engine="mock", session_id="sess-coder-p0")

    set_mock_runner(ParallelContextRunner())
    # Round 1: Parallel @pm @qa @coder — Coder throws RuntimeError, PM & QA must still succeed
    r1 = client.post(
        f"/api/channels/{ch['id']}/messages?sync=true",
        json={"content": "@pm @qa @coder 并行同步测试", "max_rounds": 4},
    )
    assert r1.status_code == 200
    msgs1 = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert any("PM_PARALLEL_FACT_ALPHA" in m["content"] for m in msgs1)
    assert any("QA_PARALLEL_FACT_BETA" in m["content"] for m in msgs1)
    assert any("并发调用异常" in (m.get("meta") or {}).get("raw_error", "") for m in msgs1)

    # Round 2: Wake @qa alone — QA MUST see PM's parallel reply (was skipped before P0-1 fix!)
    # and MUST NOT get echoed its own QA_PARALLEL_FACT_BETA reply
    r2 = client.post(
        f"/api/channels/{ch['id']}/messages?sync=true",
        json={"content": "@qa 你看到 PM 刚才说的了吗？", "max_rounds": 2},
    )
    assert r2.status_code == 200
    assert len(seen_prompts["qa"]) == 2
    assert "PM_PARALLEL_FACT_ALPHA" in seen_prompts["qa"][1]
    assert "QA_PARALLEL_FACT_BETA" not in seen_prompts["qa"][1]

    # Verify `last_turn_input_tokens` is tracked cleanly in session table
    qa_sess = _orch._get_session(ch["id"], "qa", "mock", scope="chat")
    assert qa_sess[0] == "sess-qa-p0"
    assert qa_sess[7] > 0  # last_turn_input_tokens recorded

    # 2. Retry drains messages queued while retry is in flight
    err_msg = next(m for m in msgs1 if (m.get("meta") or {}).get("is_error"))
    retry_started = asyncio.Event()
    release_retry = asyncio.Event()

    class SlowRetryRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if not retry_started.is_set():
                retry_started.set()
                await release_retry.wait()
                return RunnerResult(ok=True, output="CODER_RETRY_OK", engine="mock", session_id="s-r1")
            return RunnerResult(ok=True, output="QUEUED_DRAINED_OK", engine="mock", session_id="s-r2")

    set_mock_runner(SlowRetryRunner())

    async def _exercise_retry_drain():
        await _orch.retry_failed_message(ch["id"], err_msg["id"], wait_for_completion=False)
        await asyncio.wait_for(retry_started.wait(), timeout=2.0)
        # Queue a Boss message while retry is running
        await _orch.handle_user_message(ch["id"], "@pm 重试期间排队的补充消息")
        assert _orch.get_queue_size(ch["id"]) == 1
        release_retry.set()
        task = _orch._running_tasks.get(ch["id"])
        assert task is not None
        await asyncio.wait_for(task, timeout=3.0)

    asyncio.run(_exercise_retry_drain())
    msgs_after_retry = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert any("CODER_RETRY_OK" in m["content"] for m in msgs_after_retry)
    assert any("QUEUED_DRAINED_OK" in m["content"] for m in msgs_after_retry)
    assert _orch.get_queue_size(ch["id"]) == 0

    # 3. `stop_task` cancels an in-flight `execute_task_worker` immediately and marks it blocked
    work_started = asyncio.Event()

    class HangingWorkRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            work_started.set()
            await asyncio.sleep(30)
            return RunnerResult(ok=True, output="never reached", engine="mock")

    set_mock_runner(HangingWorkRunner())
    t_hang = client.post(
        "/api/tasks",
        json={
            "channel_id": ch["id"],
            "title": "可取消长任务",
            "description": "hangs until stopped",
            "assigned_to_agent_id": "coder",
        },
    ).json()

    async def _exercise_stop_task():
        wt = asyncio.create_task(_orch.execute_task_worker(t_hang["id"]))
        await asyncio.wait_for(work_started.wait(), timeout=3.0)
        stopped = _orch.stop_task(t_hang["id"])
        assert stopped is True
        res_row = await asyncio.wait_for(wt, timeout=3.0)
        return res_row

    stopped_task = asyncio.run(_exercise_stop_task())
    assert stopped_task["status"] == "blocked"
    assert "手动停止" in stopped_task["cli_logs"]


def test_code_review_p1_p2_paths_uploads_sniff_and_migration(client: TestClient, tmp_path: Path):
    import sqlite3
    from app.database import init_db
    from app.routers.system_tools import _PREVIEW_SERVERS, _normalize_local_path
    from app.services.orchestrator import orchestrator as _orch
    from app.services.runners.base import RunnerRequest
    from app.services.runners.codex_runner import (
        _build_cost_flags_with_profile,
        _sniff_workspace_capabilities,
    )

    ws_dir = tmp_path / "cr_ws"
    (ws_dir / "dist").mkdir(parents=True, exist_ok=True)
    (ws_dir / "dist" / "index.html").write_text("<html>CR_STATIC_OK</html>", encoding="utf-8")
    (ws_dir / "README.md").write_text("# Demo", encoding="utf-8")

    ch_a = client.post(
        "/api/channels",
        json={"name": "CR-P1群A", "workspace_path": str(ws_dir), "member_agent_ids": ["pm"]},
    ).json()
    ch_b = client.post(
        "/api/channels",
        json={"name": "CR-P1群B", "member_agent_ids": ["pm"]},
    ).json()

    # 1. `around_id` pagination still fetches prior messages in ch_a even when 40 messages from ch_b interleave
    a1 = _orch.insert_message(ch_a["id"], "user", "user", "老板", "A-early-1")
    a2 = _orch.insert_message(ch_a["id"], "user", "user", "老板", "A-early-2")
    for i in range(40):
        _orch.insert_message(ch_b["id"], "user", "user", "老板", f"B-noise-{i}")
    a3 = _orch.insert_message(ch_a["id"], "user", "user", "老板", "A-target-3")
    around_rows = client.get(
        f"/api/channels/{ch_a['id']}/messages", params={"around_id": a3["id"]}
    ).json()
    around_ids = [m["id"] for m in around_rows]
    assert a1["id"] in around_ids and a2["id"] in around_ids and a3["id"] in around_ids

    # 2. Two-slash `file://D:/...` path normalization preserves drive letter on Windows
    readme_abs = (ws_dir / "README.md").resolve()
    two_slash_uri = "file://" + str(readme_abs).replace("\\", "/")
    assert _normalize_local_path(two_slash_uri, channel_id=ch_a["id"]) == readme_abs

    # 3. Streaming binary workspace upload + Windows reserved filename sanitization
    up_bin = client.post(
        f"/api/channels/{ch_a['id']}/workspace-upload",
        params={"filename": "CON.txt"},
        headers={"Content-Type": "application/octet-stream"},
        content=b"STREAMED_BINARY_OK",
    )
    assert up_bin.status_code == 200
    up_info = up_bin.json()
    assert up_info["filename"].startswith("_CON")
    assert Path(up_info["abs_path"]).read_bytes() == b"STREAMED_BINARY_OK"

    # 4. Codex workspace sniffer prioritizes `uploads/` even when another dir has >160 files
    assets_dir = ws_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    for i in range(180):
        (assets_dir / f"tile_{i:03d}.txt").write_text("x", encoding="utf-8")
    (ws_dir / "uploads").mkdir(parents=True, exist_ok=True)
    (ws_dir / "uploads" / "report.pdf").write_bytes(b"%PDF-1.4")
    assert "pdf" in _sniff_workspace_capabilities(str(ws_dir))

    # Chat mode mentioning `github` unlocks remote plugins (does not pass `--disable remote_plugin`)
    gh_flags, gh_prof = _build_cost_flags_with_profile(
        RunnerRequest(prompt="帮我用 github 插件看一下 PR", mode="chat", allow_native_skills=True)
    )
    assert "remote" in gh_prof
    assert "remote_plugin" not in gh_flags

    # 5. Deleting a channel stops its active preview server automatically
    st = client.post(f"/api/system/preview/{ch_a['id']}/start")
    assert st.status_code == 200
    assert ch_a["id"] in _PREVIEW_SERVERS
    del_ch = client.delete(f"/api/channels/{ch_a['id']}")
    assert del_ch.status_code == 200
    assert ch_a["id"] not in _PREVIEW_SERVERS

    # 6. Legacy pre-scope `channel_agent_sessions` DB migration keeps `tool_profile` & `last_turn_input_tokens`
    legacy_db = tmp_path / "legacy_pre_scope.db"
    conn = sqlite3.connect(str(legacy_db))
    conn.execute(
        """
        CREATE TABLE channel_agent_sessions (
            channel_id TEXT NOT NULL,
            agent_id TEXT NOT NULL,
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL DEFAULT '',
            last_synced_msg_id INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (channel_id, agent_id, engine)
        )
        """
    )
    conn.execute(
        "INSERT INTO channel_agent_sessions VALUES ('ch1', 'pm', 'codex', 's-old', 5, '2026-01-01T00:00:00+00:00')"
    )
    conn.commit()
    conn.close()

    init_db(legacy_db)
    conn2 = sqlite3.connect(str(legacy_db))
    cols = {r[1] for r in conn2.execute("PRAGMA table_info(channel_agent_sessions)").fetchall()}
    row = conn2.execute(
        "SELECT scope, session_id, tool_profile, last_turn_input_tokens, rules_hash FROM channel_agent_sessions WHERE channel_id='ch1'"
    ).fetchone()
    conn2.close()
    assert {"scope", "tool_profile", "last_turn_input_tokens", "rules_hash"}.issubset(cols)
    assert row == ("chat", "s-old", "", 0, "")


def test_windows_no_console_window_guard():
    import ast
    import subprocess
    import sys
    from app.config import hidden_subprocess_kwargs

    if sys.platform == "win32":
        kw = hidden_subprocess_kwargs()
        assert kw.get("creationflags") == subprocess.CREATE_NO_WINDOW
        assert kw.get("startupinfo") is not None

    # Static guard: every subprocess call in backend/app must suppress CMD console windows on Windows
    # (only GUI file-manager openers like explorer.exe / open / xdg-open are exempt).
    app_root = Path(__file__).resolve().parents[1] / "app"
    exempt_gui = {"explorer.exe", "open", "xdg-open"}
    offenders: list[str] = []
    for py_file in app_root.rglob("*.py"):
        src = py_file.read_text(encoding="utf-8")
        tree = ast.parse(src, filename=str(py_file))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            func_name = ""
            if isinstance(node.func, ast.Attribute):
                func_name = node.func.attr
            if func_name not in {"run", "Popen", "create_subprocess_exec", "create_subprocess_shell"}:
                continue
            # Filter out runner.run(...) and non-subprocess calls
            if func_name == "run":
                if not (isinstance(node.func.value, ast.Name) and node.func.value.id == "subprocess"):
                    continue
            if func_name == "Popen":
                if not (isinstance(node.func.value, ast.Name) and node.func.value.id == "subprocess"):
                    continue
            # Check if exempt GUI shell opener (first list element is explorer.exe / open / xdg-open)
            if node.args and isinstance(node.args[0], ast.List) and node.args[0].elts:
                first = node.args[0].elts[0]
                if isinstance(first, ast.Constant) and str(first.value) in exempt_gui:
                    continue
            has_guard = False
            for kw_arg in node.keywords:
                if kw_arg.arg == "creationflags":
                    has_guard = True
                if kw_arg.arg is None and "hidden_subprocess_kwargs" in ast.unparse(kw_arg.value):
                    has_guard = True
            if not has_guard:
                offenders.append(f"{py_file.name}:{node.lineno} ({func_name})")
    assert offenders == [], f"Subprocess calls missing Windows CREATE_NO_WINDOW guard: {offenders}"


def test_context_middle_compression_pinned_and_rules_delta(client: TestClient):
    from app.database import db_session
    from app.services.context_manager import (
        build_agent_prompt,
        build_incremental_group_context,
    )
    from app.services.orchestrator import orchestrator as _orch
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    for aid in ("pm", "coder"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})

    ch = client.post(
        "/api/channels",
        json={"name": "上下文升级测试群", "window_size": 4, "member_agent_ids": ["pm", "coder"]},
    ).json()

    # 1. Incremental context compresses middle chatter & folds short acks while preserving newest trigger & pinned middle item
    _orch.insert_message(ch["id"], "agent", "pm", "PM-产品经理", "收到")
    _orch.insert_message(ch["id"], "agent", "pm", "PM-产品经理", "好的👍")
    mid_pin = _orch.insert_message(
        ch["id"], "user", "user", "老板 (You)", "MIDDLE_PINNED_ARCH_DECISION：核心接口必须幂等", is_pinned=True
    )
    for i in range(10):
        _orch.insert_message(
            ch["id"],
            "agent",
            "pm",
            "PM-产品经理",
            f"第{i}段中间讨论详情：" + ("方案分析细节" * 28),
        )
    _orch.insert_message(ch["id"], "agent", "pm", "PM-产品经理", "明白！")
    _orch.insert_message(
        ch["id"],
        "user",
        "user",
        "老板 (You)",
        "@coder FINAL_TRIGGER_COMMAND_XYZ 请立即按最新结论实现接口",
    )

    delta, latest_id = build_incremental_group_context(
        ch["id"], last_synced_msg_id=0, max_chars=1200, exclude_agent_id="coder"
    )
    assert latest_id > mid_pin["id"]
    assert "FINAL_TRIGGER_COMMAND_XYZ" in delta
    assert "中间讨论压缩摘要" in delta
    assert "已折叠" in delta
    assert "MIDDLE_PINNED_ARCH_DECISION" in delta
    assert len(delta) <= 1350

    # 2. Cold-start `build_agent_prompt` keeps pinned message alive even after rolling out of `window_size=4`
    with db_session() as conn:
        coder_row = conn.execute("SELECT * FROM agents WHERE id='coder'").fetchone()
        pm_row = conn.execute("SELECT * FROM agents WHERE id='pm'").fetchone()
    _, cold_user_prompt, _ = build_agent_prompt(ch["id"], coder_row, [pm_row, coder_row])
    assert "【群置顶关键信息（长期保活）】" in cold_user_prompt
    assert "MIDDLE_PINNED_ARCH_DECISION" in cold_user_prompt

    # 3. Resumed long-session spends 0 extra tokens when rules unchanged, and immediately injects deltas when prompt/memory/pin change
    ch2 = client.post(
        "/api/channels",
        json={"name": "热会话规则同步群", "window_size": 4, "member_agent_ids": ["pm"]},
    ).json()
    captured_prompts: list[str] = []

    class CaptureRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            captured_prompts.append(req.prompt)
            return RunnerResult(
                ok=True,
                output=f"收到第{len(captured_prompts)}轮",
                engine="mock",
                session_id="sess-rules-sync",
                input_tokens=1000 * len(captured_prompts),
                output_tokens=20,
                usage_is_cumulative=True,
            )

    set_mock_runner(CaptureRunner())
    # Turn 1: cold start
    m1 = client.post(
        f"/api/channels/{ch2['id']}/messages?sync=true",
        json={"content": "@pm 第一轮启动", "max_rounds": 1},
    ).json()
    # Turn 2: resumed with NO changes -> zero rule delta headers
    client.post(
        f"/api/channels/{ch2['id']}/messages?sync=true",
        json={"content": "@pm 第二轮无变更", "max_rounds": 1},
    )
    assert len(captured_prompts) == 2
    assert "【角色设定已更新" not in captured_prompts[1]
    assert "【记忆库已更新" not in captured_prompts[1]
    assert "【群置顶关键信息" not in captured_prompts[1]

    # Now mutate system_prompt, memory, AND pin m1 WITHOUT resetting session!
    client.patch("/api/agents/pm", json={"system_prompt": "UPDATED_PROMPT_RULE_777：输出不超过三行"})
    client.post(
        "/api/memories",
        json={"category": "style", "content": "LIVE_MEMORY_RULE_888：结论放最前面", "agent_id": "pm", "pinned": True},
    )
    client.post(f"/api/channels/{ch2['id']}/messages/{m1['id']}/pin")

    # Turn 3: resumed -> all 3 updates must be injected immediately!
    client.post(
        f"/api/channels/{ch2['id']}/messages?sync=true",
        json={"content": "@pm 第三轮验证即时生效", "max_rounds": 1},
    )
    assert len(captured_prompts) == 3
    assert "【角色设定已更新" in captured_prompts[2]
    assert "UPDATED_PROMPT_RULE_777" in captured_prompts[2]
    assert "【记忆库已更新" in captured_prompts[2]
    assert "LIVE_MEMORY_RULE_888" in captured_prompts[2]
    assert "【群置顶关键信息（长期保活）】" in captured_prompts[2]

    # Turn 4: resumed again with NO further changes -> back to 0 extra rule tokens!
    client.post(
        f"/api/channels/{ch2['id']}/messages?sync=true",
        json={"content": "@pm 第四轮恢复零增量", "max_rounds": 1},
    )
    assert len(captured_prompts) == 4
    assert "【角色设定已更新" not in captured_prompts[3]
    assert "【记忆库已更新" not in captured_prompts[3]
    assert "【群置顶关键信息" not in captured_prompts[3]

    # Turn 5: pinning a brand-new message already inside delta_ctx does NOT duplicate it in rules_delta
    fresh_msg = _orch.insert_message(ch2["id"], "user", "user", "老板 (You)", "FRESH_PIN_SINGLE_COPY", is_pinned=True)
    assert fresh_msg["is_pinned"] is True
    client.post(
        f"/api/channels/{ch2['id']}/messages?sync=true",
        json={"content": "@pm 第五轮验证新置顶不重复", "max_rounds": 1},
    )
    assert len(captured_prompts) == 5
    assert captured_prompts[4].count("FRESH_PIN_SINGLE_COPY") == 1


def test_phase1_claude_code_runner_parsing_and_api(client: TestClient):
    import json as _json
    from app.services.orchestrator import _extract_chat_stream_preview, classify_cli_error
    from app.services.runners import get_runner
    from app.services.runners.base import RunnerRequest
    from app.services.runners.claude_code_runner import (
        ClaudeCodeRunner,
        _normalize_claude_usage,
        parse_claude_stream_event,
    )

    runner = get_runner("claude_code")
    assert isinstance(runner, ClaudeCodeRunner)

    # 1. Verify non-intrusive CLI command construction (fresh chat vs resumed work)
    cmd_chat = runner._build_cmd(
        "claude",
        RunnerRequest(
            prompt="hello",
            system_prompt="Be concise",
            mode="chat",
            model="sonnet",
            reasoning_effort="medium",
            allow_native_skills=False,
        ),
        resume_id="",
    )
    assert "-p" in cmd_chat and "stream-json" in cmd_chat and "--verbose" in cmd_chat
    assert "--include-partial-messages" in cmd_chat
    assert "--model" in cmd_chat and "sonnet" in cmd_chat
    assert "--effort" in cmd_chat and "medium" in cmd_chat
    assert "--append-system-prompt" in cmd_chat
    assert "--permission-mode" in cmd_chat and "default" in cmd_chat
    assert "--disallowedTools" in cmd_chat
    assert "--strict-mcp-config" in cmd_chat
    assert "--resume" not in cmd_chat

    cmd_work_resume = runner._build_cmd(
        "claude",
        RunnerRequest(
            prompt="fix bug",
            system_prompt="Be concise",
            mode="work",
            model="opus",
            reasoning_effort="xhigh",
        ),
        resume_id="claude-sess-99",
        mcp_config_path="/tmp/hub_mcp.json",
    )
    assert "--resume" in cmd_work_resume and "claude-sess-99" in cmd_work_resume
    assert "--append-system-prompt" not in cmd_work_resume  # avoids busting prompt cache on resume
    assert "bypassPermissions" in cmd_work_resume
    assert "--mcp-config" in cmd_work_resume and "/tmp/hub_mcp.json" in cmd_work_resume
    assert "max" in cmd_work_resume  # xhigh maps cleanly to max

    # 2. Verify NDJSON stream parsing & Anthropic cache token normalization
    ev_sys = parse_claude_stream_event({"type": "system", "subtype": "init", "session_id": "cs-1"})
    assert ev_sys["session_id"] == "cs-1"

    ev_delta = parse_claude_stream_event(
        {"type": "stream_event", "event": {"delta": {"type": "text_delta", "text": "Hello "}}}
    )
    assert ev_delta["text_delta"] == "Hello "

    ev_asst = parse_claude_stream_event(
        {
            "type": "assistant",
            "session_id": "cs-1",
            "message": {
                "content": [
                    {"type": "text", "text": "Checking files"},
                    {"type": "tool_use", "name": "Read"},
                ]
            },
        }
    )
    assert ev_asst["assistant_text"] == "Checking files"
    assert ev_asst["tool_notices"] == ["[工具] Read"]

    ev_res = parse_claude_stream_event(
        {
            "type": "result",
            "subtype": "success",
            "session_id": "cs-1",
            "result": "All done!",
            "usage": {
                "input_tokens": 500,
                "cache_read_input_tokens": 4000,
                "cache_creation_input_tokens": 300,
                "output_tokens": 120,
            },
        }
    )
    assert ev_res["final_result"] == "All done!"
    in_tok, out_tok, cache_tok = _normalize_claude_usage(ev_res["usage"])
    assert (in_tok, out_tok, cache_tok) == (4800, 120, 4000)

    # 3. Stream preview & error classification for claude_code
    prev_txt, replace_mode = _extract_chat_stream_preview(
        "claude_code",
        _json.dumps({"type": "result", "subtype": "success", "result": "Final Answer"}),
    )
    assert prev_txt == "Final Answer" and replace_mode is True
    err_cls = classify_cli_error("401 unauthorized: please log in", engine="claude_code")
    assert err_cls["kind"] == "auth_required" and "`claude`" in err_cls["hint"]

    # 4. API accepts `engine="claude_code"` & `/api/usage/health` exposes `claude_models`
    ag = client.post(
        "/api/agents",
        json={
            "name": "Claude Code Engineer",
            "role_title": "CLI Coder",
            "system_prompt": "Write clean code",
            "engine": "claude_code",
            "model": "sonnet",
            "reasoning_effort": "medium",
            "can_execute_code": True,
        },
    )
    assert ag.status_code == 200
    assert ag.json()["engine"] == "claude_code"

    health = client.get("/api/usage/health").json()
    assert "claude_models" in health and "sonnet" in health["claude_models"]


def test_phase1_complete_worktree_diff_and_line_comment_reject(client: TestClient, tmp_path: Path):
    import subprocess
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult
    from app.services.workspace_service import capture_worktree_diff, prepare_task_worktree

    # 1. Verify `capture_worktree_diff` captures committed branch edits + untracked new files + binary safely
    ws = tmp_path / "diff_repo"
    branch, wt_str = prepare_task_worktree(str(ws), "t-diff-check")
    assert branch == "agent/t-diff-check"
    wt = Path(wt_str)

    # Commit a change to tracked README.md inside the worktree branch
    (wt / "README.md").write_text("# AI Project Workspace\nUpdated line on branch\n", encoding="utf-8")
    subprocess.run(["git", "config", "user.name", "Tester"], cwd=str(wt), check=True)
    subprocess.run(["git", "config", "user.email", "test@local"], cwd=str(wt), check=True)
    subprocess.run(["git", "add", "README.md"], cwd=str(wt), check=True)
    subprocess.run(["git", "commit", "-m", "feat: update readme"], cwd=str(wt), check=True)

    # Create a brand-new untracked text file and a binary file
    (wt / "src").mkdir(parents=True, exist_ok=True)
    (wt / "src" / "helper.py").write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")
    (wt / "blob.bin").write_bytes(b"\x00\x01\x02\x03")

    full_diff = capture_worktree_diff(str(wt), str(ws))
    assert "diff --git a/README.md b/README.md" in full_diff
    assert "+Updated line on branch" in full_diff
    assert "diff --git a/src/helper.py b/src/helper.py" in full_diff
    assert "new file mode 100644" in full_diff
    assert "+def add(a, b):" in full_diff
    assert "Binary file" in full_diff

    # 2. End-to-end line-level Diff comment reject -> injects comments into next run prompt -> marks resolved!
    client.patch("/api/agents/coder", json={"engine": "mock"})
    ch = client.post(
        "/api/channels",
        json={
            "name": "DiffReviewGroup",
            "workspace_path": str(ws),
            "member_agent_ids": ["coder"],
        },
    ).json()

    work_prompts: list[str] = []

    class DiffFixMockRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            work_prompts.append(req.prompt)
            return RunnerResult(ok=True, output="Fixed according to review comments.", engine="mock", session_id="s-diff-fix")

    set_mock_runner(DiffFixMockRunner())
    task = client.post(
        "/api/tasks",
        json={
            "channel_id": ch["id"],
            "title": "Implement helper module",
            "description": "Add helper.py with validation",
            "assigned_to_agent_id": "coder",
        },
    ).json()

    r_run1 = client.post(f"/api/tasks/{task['id']}/run?sync=true")
    assert r_run1.status_code == 200
    assert r_run1.json()["status"] == "in_review"
    assert len(work_prompts) == 1

    # Reject with structured line-level comments (auto_rerun=False so we can inspect persisted state & trigger sync run)
    r_rej = client.post(
        f"/api/tasks/{task['id']}/review",
        json={
            "action": "reject",
            "comment": "Please guard against None inputs",
            "auto_rerun": False,
            "comments": [
                {
                    "file": "src/helper.py",
                    "line": 2,
                    "side": "new",
                    "code_snippet": "return a + b",
                    "comment": "Check a is not None and b is not None before adding",
                }
            ],
        },
    )
    assert r_rej.status_code == 200
    rej_data = r_rej.json()
    assert rej_data["status"] == "todo"
    assert len(rej_data["review_comments"]) == 2
    assert rej_data["review_comments"][0]["file"] == "src/helper.py"
    assert rej_data["review_comments"][0]["line"] == 2
    assert rej_data["review_comments"][0]["resolved"] is False
    assert rej_data["review_comments"][1]["file"] == "(summary)"
    assert "None inputs" in rej_data["review_comments"][1]["comment"]

    # Chat message mentions the anchored file:line comment
    msgs = client.get(f"/api/channels/{ch['id']}/messages").json()
    assert any("src/helper.py:L2" in m["content"] for m in msgs)

    # Re-run task synchronously: runner MUST receive both line comment and overall summary, and resolve them on success!
    r_run2 = client.post(f"/api/tasks/{task['id']}/run?sync=true")
    assert r_run2.status_code == 200
    assert len(work_prompts) == 2
    assert "行级 Diff 审查打回批注" in work_prompts[1]
    assert "src/helper.py:L2" in work_prompts[1]
    assert "Check a is not None" in work_prompts[1]
    assert "Please guard against None inputs" in work_prompts[1]
    run2_data = r_run2.json()
    assert run2_data["status"] == "in_review"
    assert all(c["resolved"] is True for c in run2_data["review_comments"])


def test_phase1_code_review_regressions(client: TestClient, tmp_path: Path):
    import asyncio
    import json as _json
    import subprocess
    import sys
    from app.database import db_session
    from app.services.orchestrator import orchestrator as _orch
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult
    from app.services.runners.claude_code_runner import (
        ClaudeCodeRunner,
        _resolve_claude_argv_prefix,
    )
    from app.services.workspace_service import capture_worktree_diff, prepare_task_worktree

    # 1. Chinese / non-ASCII filenames in git worktree diff must NOT be mangled by core.quotepath
    ws_zh = tmp_path / "zh_repo"
    branch, wt_str = prepare_task_worktree(str(ws_zh), "t-zh-files")
    wt = Path(wt_str)
    (wt / "文档").mkdir(parents=True, exist_ok=True)
    (wt / "文档" / "设计方案.md").write_text("# 架构\n第一行\n", encoding="utf-8")
    diff_zh = capture_worktree_diff(str(wt), str(ws_zh))
    assert "diff --git a/文档/设计方案.md b/文档/设计方案.md" in diff_zh
    assert "+# 架构" in diff_zh
    assert "/346/" not in diff_zh

    # Unborn HEAD repo must NOT leak `fatal: ambiguous argument 'HEAD'` into GIT DIFF
    empty_git = tmp_path / "unborn_repo"
    empty_git.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init"], cwd=str(empty_git), check=True, capture_output=True)
    (empty_git / "notes.txt").write_text("hello unborn\n", encoding="utf-8")
    diff_unborn = capture_worktree_diff(str(empty_git), "")
    assert "fatal:" not in diff_unborn.lower()
    assert "diff --git a/notes.txt b/notes.txt" in diff_unborn

    # 2. Windows `.cmd` shim resolution & multiline system_prompt safety
    runner = ClaudeCodeRunner()
    fake_cmd = tmp_path / "claude.cmd"
    fake_cmd.write_text("@echo off\r\necho dummy\r\n", encoding="utf-8")
    req_multi = RunnerRequest(
        prompt="hi",
        system_prompt="Line 1\nLine 2 & pipe | test",
        mode="chat",
        model="sonnet",
        reasoning_effort="low",
    )
    if sys.platform == "win32":
        # Unresolvable .cmd must embed system prompt into stdin instead of passing `--append-system-prompt`
        assert runner._should_embed_system_prompt(str(fake_cmd), req_multi, "") is True
        cmd_for_wrapper = runner._build_cmd(str(fake_cmd), req_multi, "")
        assert "--append-system-prompt" not in cmd_for_wrapper

        # Resolvable npm shim resolves directly to [node, cli.js] when node is installed
        js_entry = tmp_path / "node_modules" / "@anthropic-ai" / "claude-code" / "cli.js"
        js_entry.parent.mkdir(parents=True, exist_ok=True)
        js_entry.write_text("console.log('ok');\n", encoding="utf-8")
        npm_cmd = tmp_path / "npm_claude.cmd"
        npm_cmd.write_text(
            '@echo off\r\n"%dp0%\\node.exe" "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n',
            encoding="utf-8",
        )
        prefix, is_wrap = _resolve_claude_argv_prefix(str(npm_cmd))
        import shutil

        if shutil.which("node"):
            assert is_wrap is False
            assert len(prefix) == 2 and prefix[1].endswith("cli.js")

    # Huge system_prompt (>6000 chars) also embeds in stdin on all platforms
    req_huge = RunnerRequest(prompt="hi", system_prompt="A" * 7000, mode="chat")
    assert runner._should_embed_system_prompt("claude", req_huge, "") is True
    assert "--append-system-prompt" not in runner._build_cmd("claude", req_huge, "")

    # 3. `/review` and `/run-gates` return 409 when task is running; `auto_rerun=True` returns 400 without workspace_path
    client.patch("/api/agents/coder", json={"engine": "mock"})
    ch_no_ws = client.post(
        "/api/channels",
        json={"name": "NoWsGroup", "workspace_path": "", "member_agent_ids": ["coder"]},
    ).json()
    with db_session() as conn:
        conn.execute("UPDATE channels SET workspace_path = '' WHERE id = ?", (ch_no_ws["id"],))
    t_no_ws = client.post(
        "/api/tasks",
        json={"channel_id": ch_no_ws["id"], "title": "No WS Task", "assigned_to_agent_id": "coder"},
    ).json()

    r_bad_rerun = client.post(
        f"/api/tasks/{t_no_ws['id']}/review",
        json={
            "action": "reject",
            "auto_rerun": True,
            "comments": [{"file": "a.py", "line": 1, "side": "new", "comment": "fix"}],
        },
    )
    assert r_bad_rerun.status_code == 400

    _orch._active_task_ids.add(t_no_ws["id"])
    try:
        r_rev_409 = client.post(
            f"/api/tasks/{t_no_ws['id']}/review",
            json={"action": "approve", "comment": "ok"},
        )
        assert r_rev_409.status_code == 409
        r_gate_409 = client.post(f"/api/tasks/{t_no_ws['id']}/run-gates")
        assert r_gate_409.status_code == 409
    finally:
        _orch._active_task_ids.discard(t_no_ws["id"])

    # 4. Precise comment resolution snapshot: comment inserted mid-run must remain unresolved!
    ch_snap = client.post(
        "/api/channels",
        json={"name": "SnapshotGroup", "workspace_path": str(ws_zh), "member_agent_ids": ["coder"]},
    ).json()
    t_snap = client.post(
        "/api/tasks",
        json={"channel_id": ch_snap["id"], "title": "Snapshot Task", "assigned_to_agent_id": "coder"},
    ).json()

    # Seed 1 initial unresolved comment
    client.post(
        f"/api/tasks/{t_snap['id']}/review",
        json={
            "action": "reject",
            "auto_rerun": False,
            "comments": [{"file": "a.py", "line": 5, "side": "new", "comment": "old comment"}],
        },
    )

    class MidRunMutatingRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            # Simulate a brand-new comment appearing in DB while worker is mid-execution
            with db_session() as conn:
                cur_row = conn.execute(
                    "SELECT review_comments_json FROM tasks WHERE id = ?", (t_snap["id"],)
                ).fetchone()
                arr = _json.loads(cur_row["review_comments_json"] or "[]")
                arr.append(
                    {
                        "id": "late-999",
                        "file": "b.py",
                        "line": 9,
                        "side": "new",
                        "comment": "late concurrent comment",
                        "resolved": False,
                        "created_at": "2099-01-01T00:00:00Z",
                    }
                )
                conn.execute(
                    "UPDATE tasks SET review_comments_json = ? WHERE id = ?",
                    (_json.dumps(arr), t_snap["id"]),
                )
            return RunnerResult(ok=True, output="Fixed old comment.", engine="mock", session_id="s-snap")

    set_mock_runner(MidRunMutatingRunner())
    res_snap = client.post(f"/api/tasks/{t_snap['id']}/run?sync=true")
    assert res_snap.status_code == 200
    rc_after = res_snap.json()["review_comments"]
    old_c = next(c for c in rc_after if c["comment"] == "old comment")
    late_c = next(c for c in rc_after if c["comment"] == "late concurrent comment")
    assert old_c["resolved"] is True
    assert late_c["resolved"] is False

    # 5. MCP `hub_get_diff` passes base_workspace_path even when base branch is custom (`develop`)
    ws_dev = tmp_path / "dev_repo"
    ws_dev.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-b", "develop"], cwd=str(ws_dev), check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "Tester"], cwd=str(ws_dev), check=True)
    subprocess.run(["git", "config", "user.email", "t@local"], cwd=str(ws_dev), check=True)
    (ws_dev / "app.py").write_text("x = 1\n", encoding="utf-8")
    subprocess.run(["git", "add", "."], cwd=str(ws_dev), check=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=str(ws_dev), check=True, capture_output=True)

    ch_dev = client.post(
        "/api/channels",
        json={"name": "DevelopBranchGroup", "workspace_path": str(ws_dev), "member_agent_ids": ["coder"]},
    ).json()
    t_dev = client.post(
        "/api/tasks",
        json={"channel_id": ch_dev["id"], "title": "Develop Diff", "assigned_to_agent_id": "coder"},
    ).json()
    b_dev, wt_dev_str = prepare_task_worktree(str(ws_dev), t_dev["id"])
    wt_dev = Path(wt_dev_str)
    (wt_dev / "app.py").write_text("x = 2\n", encoding="utf-8")
    subprocess.run(["git", "config", "user.name", "Tester"], cwd=str(wt_dev), check=True)
    subprocess.run(["git", "config", "user.email", "t@local"], cwd=str(wt_dev), check=True)
    subprocess.run(["git", "add", "app.py"], cwd=str(wt_dev), check=True)
    subprocess.run(["git", "commit", "-m", "feat: x=2"], cwd=str(wt_dev), check=True, capture_output=True)
    with db_session() as conn:
        conn.execute(
            "UPDATE tasks SET branch_name = ?, worktree_path = ? WHERE id = ?",
            (b_dev, wt_dev_str, t_dev["id"]),
        )
    mcp_diff_res = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 901,
            "method": "tools/call",
            "params": {"name": "hub_get_diff", "arguments": {"task_id": t_dev["id"]}},
        },
    )
    assert mcp_diff_res.status_code == 200
    mcp_payload = _json.loads(mcp_diff_res.json()["result"]["content"][0]["text"])
    assert "+x = 2" in mcp_payload["git_diff"]


def test_phase2_chief_of_staff_full_lifecycle(client: TestClient, tmp_path: Path):
    import json as _json
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    for aid in ("pm", "architect", "coder", "qa"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})

    state = {"t1_runs": 0, "t1_reviews": 0, "t1_prompts": [], "efforts_seen": []}

    class ChiefLifecycleRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            # 1. Chief planning call
            if "需要把老板目标拆解" in req.prompt or "需要将老板目标拆解" in req.prompt:
                plan = {
                    "summary": "两阶段落地：先由 Coder 写核心服务，再由 QA 补测试并由老板验收。",
                    "tasks": [
                        {
                            "key": "t1",
                            "title": "实现核心服务",
                            "description": "创建 core.py 并返回状态",
                            "assigned_to": "coder",
                            "depends_on_keys": [],
                            "effort": "xhigh",  # should be clamped by ceiling='medium'
                            "requires_boss_review": False,
                            "deliverable_type": "code",
                        },
                        {
                            "key": "t2",
                            "title": "补充验收文档与测试",
                            "description": "输出验收用例并等待老板终审",
                            "assigned_to": "qa",
                            "depends_on_keys": ["t1"],
                            "effort": "low",
                            "requires_boss_review": True,
                            "deliverable_type": "both",
                        },
                    ],
                }
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(plan, ensure_ascii=False),
                    engine="mock",
                    input_tokens=600,
                    output_tokens=150,
                )

            # 2. Chief autonomous review call for t1
            if "严格审查子任务交付成果" in req.prompt:
                state["t1_reviews"] += 1
                if state["t1_reviews"] == 1:
                    verdict = {
                        "verdict": "reject",
                        "summary": "缺少空值保护，请补齐后重测",
                        "comments": [
                            {"file": "core.py", "line": 2, "side": "new", "comment": "Guard against None"}
                        ],
                        "next_effort": "high",
                    }
                else:
                    verdict = {
                        "verdict": "approve",
                        "summary": "空值保护已补齐，代码清晰通过。",
                        "comments": [],
                    }
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(verdict, ensure_ascii=False),
                    engine="mock",
                    input_tokens=500,
                    output_tokens=90,
                )

            # 3. Worker task execution
            state["efforts_seen"].append(req.reasoning_effort)
            if "标题: 实现核心服务" in req.prompt:
                state["t1_runs"] += 1
                state["t1_prompts"].append(req.prompt)
                if req.workdir:
                    (Path(req.workdir) / "core.py").write_text(
                        f"def run(v):\n    return v or 'ok-{state['t1_runs']}'\n",
                        encoding="utf-8",
                    )
                return RunnerResult(
                    ok=True,
                    output=f"core.py updated (attempt {state['t1_runs']})",
                    engine="mock",
                    input_tokens=800,
                    output_tokens=100,
                )

            if req.workdir:
                (Path(req.workdir) / "TEST_REPORT.md").write_text("# QA Passed\n", encoding="utf-8")
            return RunnerResult(
                ok=True,
                output="QA verification report written.",
                engine="mock",
                input_tokens=700,
                output_tokens=80,
            )

    set_mock_runner(ChiefLifecycleRunner())

    # Launch mission with one-click new channel spin-up, balanced autonomy, ceiling='medium'
    ws_dir = tmp_path / "chief_ws"
    r_create = client.post(
        "/api/missions?sync=true",
        json={
            "title": "总控端到端演练",
            "goal": "实现核心服务并输出验收报告",
            "chief_agent_id": "pm",
            "create_new_channel": True,
            "new_channel_name": "总控自动拉群",
            "member_agent_ids": ["pm", "coder", "qa"],
            "workspace_path": str(ws_dir),
            "autonomy_level": "balanced",
            "effort_policy": "auto",
            "effort_ceiling": "medium",
            "max_reject_per_task": 2,
            "token_budget": 200000,
            "auto_start": True,
        },
    )
    assert r_create.status_code == 200
    m = r_create.json()
    assert m["status"] == "waiting_boss"
    assert m["tasks_total"] == 2
    assert m["tasks_done"] == 1  # t1 auto-reviewed, rejected once, fixed, then approved!
    assert state["t1_runs"] == 2
    assert "Guard against None" in state["t1_prompts"][1]
    assert all(e in ("low", "medium") for e in state["efforts_seen"])  # ceiling='medium' strictly enforced!
    assert m["tokens_used"] > 0

    # Pending non-blocking checkpoint for t2 (requires_boss_review=True)
    pending_cps = [c for c in m["checkpoints"] if c["status"] == "pending"]
    assert len(pending_cps) == 1
    cp_t2 = pending_cps[0]
    assert cp_t2["kind"] == "task_checkpoint"
    assert cp_t2["blocking"] is False

    # Boss resolves t2 checkpoint AND checks `remember_preference=True`
    r_res1 = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_t2['id']}/resolve?sync=true",
        json={
            "selected_option_id": "approve",
            "boss_note": "报告格式简洁清晰，以后都保持这个模板",
            "remember_preference": True,
        },
    )
    assert r_res1.status_code == 200
    m2 = r_res1.json()
    # Balanced mode raises final_delivery checkpoint before merging branches, with digest ready
    assert m2["status"] == "waiting_boss"
    assert m2["tasks_done"] == 2
    assert "1 分钟高管简报" in m2["digest_md"]
    assert (ws_dir / ".hub" / f"MISSION-{m['id']}-DIGEST.md").is_file()

    # Verify Boss preference was persisted to user_memories!
    mems = client.get("/api/memories").json()
    assert any("报告格式简洁清晰" in item["content"] for item in mems)

    # Boss resolves final_delivery -> completed
    cp_final = next(c for c in m2["checkpoints"] if c["status"] == "pending" and c["kind"] == "final_delivery")
    r_res2 = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_final['id']}/resolve?sync=true",
        json={"selected_option_id": "complete_no_merge", "boss_note": "先保留分支"},
    )
    assert r_res2.status_code == 200
    assert r_res2.json()["status"] == "completed"


def test_phase2_chief_auto_handoff_pivot_strict_and_breakers(client: TestClient, tmp_path: Path):
    import json as _json
    from app.database import db_session
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    for aid in ("pm", "coder", "qa"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})

    ws_dir = tmp_path / "handoff_ws"
    ch = client.post(
        "/api/channels",
        json={
            "name": "换将与熔断测试群",
            "workspace_path": str(ws_dir),
            "member_agent_ids": ["pm", "coder", "qa"],
        },
    ).json()

    owners_executed: list[str] = []
    worker_tasks = []

    class HandoffAndPivotRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "需要将老板目标拆解" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "summary": "单任务测试换将机制",
                            "tasks": [
                                {
                                    "key": "t1",
                                    "title": "攻克疑难模块",
                                    "description": "修复边界 Bug",
                                    "assigned_to": "coder",
                                    "depends_on_keys": [],
                                    "effort": "low",
                                    "requires_boss_review": False,
                                }
                            ],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                    input_tokens=300,
                    output_tokens=80,
                )
            if "老板中途补充/变更指令" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "action": "append_task",
                            "rationale": "不影响已完成模块，追加导出能力子任务",
                            "new_tasks": [
                                {
                                    "title": "新增 CSV 导出",
                                    "description": "实现 CSV 导出接口",
                                    "assigned_to": "coder",
                                    "effort": "low",
                                }
                            ],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                    input_tokens=250,
                    output_tokens=60,
                )
            if "严格审查子任务交付成果" in req.prompt:
                # Reject while assigned to coder; approve once handed off to qa!
                if owners_executed and owners_executed[-1] == "qa":
                    return RunnerResult(
                        ok=True,
                        output=_json.dumps({"verdict": "approve", "summary": "换将后修复通过"}),
                        engine="mock",
                        input_tokens=200,
                        output_tokens=40,
                    )
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"verdict": "reject", "summary": "仍有边界异常"}),
                    engine="mock",
                    input_tokens=200,
                    output_tokens=40,
                )

            worker_tasks.append(Path(req.workdir).name)
            # Worker execution: detect who is running from system_prompt
            if "QA" in req.system_prompt or "验收专家" in req.system_prompt:
                owners_executed.append("qa")
            else:
                owners_executed.append("coder")
            return RunnerResult(ok=True, output="Attempt finished.", engine="mock", input_tokens=400, output_tokens=50)

    set_mock_runner(HandoffAndPivotRunner())

    # 1. Autonomous mission with max_reject_per_task=1 + auto_handoff=True -> coder fails twice -> auto-handoff to qa -> completes!
    r_auto = client.post(
        "/api/missions?sync=true",
        json={
            "title": "自动换将演练",
            "goal": "攻克疑难边界问题",
            "chief_agent_id": "pm",
            "channel_id": ch["id"],
            "autonomy_level": "autonomous",
            "effort_policy": "manual",
            "manual_effort": "low",
            "max_reject_per_task": 1,
            "auto_handoff": True,
            "token_budget": 100000,
            "auto_start": True,
        },
    )
    assert r_auto.status_code == 200
    m_auto = r_auto.json()
    assert m_auto["status"] == "completed"
    assert owners_executed == ["coder", "coder", "qa"]
    assert any(ev["event_type"] == "task_handoff" for ev in m_auto["events"])
    assert m_auto["tasks"][0]["assigned_to_agent_id"] == "qa"
    assert m_auto["tasks"][0]["handoff_count"] == 1

    # 2. Mid-flight Pivot appends new task without disturbing completed task
    r_piv = client.post(
        f"/api/missions/{m_auto['id']}/pivot?sync=false",
        json={"instruction": "再补一个 CSV 导出功能", "auto_resume": False},
    )
    assert r_piv.status_code == 200
    m_piv = r_piv.json()
    assert m_piv["tasks_total"] == 2
    assert any("CSV 导出" in t["title"] for t in m_piv["tasks"])
    assert any(ev["event_type"] == "pivot_applied" for ev in m_piv["events"])

    # 3. Token budget circuit breaker triggers cleanly & increase_budget unblocks
    with db_session() as conn:
        conn.execute(
            "UPDATE missions SET token_budget = 5000, tokens_used = 8000, status = 'paused' WHERE id = ?",
            (m_auto["id"],),
        )
    r_brk = client.post(f"/api/missions/{m_auto['id']}/resume?sync=true")
    assert r_brk.status_code == 200
    m_brk = r_brk.json()
    assert m_brk["status"] == "waiting_boss"
    cp_brk = next(c for c in m_brk["checkpoints"] if c["status"] == "pending" and c["kind"] == "circuit_breaker")
    r_unbrk = client.post(
        f"/api/missions/{m_auto['id']}/checkpoints/{cp_brk['id']}/resolve?sync=false",
        json={"selected_option_id": "increase_budget"},
    )
    assert r_unbrk.status_code == 200
    assert r_unbrk.json()["token_budget"] >= 108000

    # 4. Strict autonomy pauses immediately at plan_approval BEFORE running any worker
    r_strict = client.post(
        "/api/missions?sync=true",
        json={
            "title": "严格步步审批演练",
            "goal": "先出方案给老板看",
            "chief_agent_id": "pm",
            "channel_id": ch["id"],
            "autonomy_level": "strict",
            "auto_start": True,
        },
    )
    assert r_strict.status_code == 200
    m_strict = r_strict.json()
    assert m_strict["status"] == "waiting_boss"
    assert m_strict["tasks"] and not {t["id"] for t in m_strict["tasks"]}.intersection(worker_tasks)
    assert any(c["kind"] == "plan_approval" and c["status"] == "pending" for c in m_strict["checkpoints"])


def test_phase2_cr_p0_deps_fail_closed_pause_and_merge_conflicts(client: TestClient, tmp_path: Path):
    import asyncio
    import json as _json
    import subprocess
    from app.database import db_session
    from app.services.chief_of_staff_service import chief_of_staff as _cos
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    for aid in ("pm", "coder", "qa"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})

    # 1. Unbound channel without workspace_path must be rejected immediately (HTTP 400)
    ch_no_ws = client.post(
        "/api/channels",
        json={"name": "无目录群", "workspace_path": "", "member_agent_ids": ["pm", "coder"]},
    ).json()
    with db_session() as conn:
        conn.execute("UPDATE channels SET workspace_path = '' WHERE id = ?", (ch_no_ws["id"],))
    r_no_ws = client.post(
        "/api/missions?sync=true",
        json={
            "title": "无目录测试",
            "goal": "应当直接拦截",
            "chief_agent_id": "pm",
            "channel_id": ch_no_ws["id"],
            "auto_start": True,
        },
    )
    assert r_no_ws.status_code == 400
    assert "workspace_path" in r_no_ws.json()["detail"]

    # 2. Out-of-order DAG deps + strict `done` upstream gate + fail-closed Chief review + retry_review
    ws_dir = tmp_path / "cr_p0_ws"
    ch = client.post(
        "/api/channels",
        json={
            "name": "CR-P0-总控回归群",
            "workspace_path": str(ws_dir),
            "member_agent_ids": ["pm", "coder", "qa"],
        },
    ).json()
    state = {"t1_runs": 0, "t2_runs": 0, "t2_reviews": 0}

    class DepsAndFailClosedRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "需要将老板目标拆解" in req.prompt:
                # Deliberately put t2 BEFORE t1 to test 2-pass out-of-order dependency wiring!
                plan = {
                    "summary": "测试逆序依赖与失败封闭审查",
                    "tasks": [
                        {
                            "key": "t2",
                            "title": "下游集成",
                            "description": "必须等上游审批完成才能执行",
                            "assigned_to": "qa",
                            "depends_on_keys": ["t1"],
                            "effort": "low",
                            "requires_boss_review": False,
                        },
                        {
                            "key": "t1",
                            "title": "上游基础库",
                            "description": "需要老板拍板验收",
                            "assigned_to": "coder",
                            "depends_on_keys": [],
                            "effort": "low",
                            "requires_boss_review": True,
                        },
                    ],
                }
                return RunnerResult(ok=True, output=_json.dumps(plan, ensure_ascii=False), engine="mock")

            if "严格审查子任务交付成果" in req.prompt:
                state["t2_reviews"] += 1
                if state["t2_reviews"] == 1:
                    # Simulate CLI timeout / failure — MUST fail-closed, NOT rubber-stamp approve!
                    return RunnerResult(ok=False, output="", error="simulated chief timeout", engine="mock")
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"verdict": "approve", "summary": "重试审查通过"}, ensure_ascii=False),
                    engine="mock",
                )

            if "标题: 上游基础库" in req.prompt:
                state["t1_runs"] += 1
                if req.workdir:
                    (Path(req.workdir) / "shared.txt").write_text("from-t1\n", encoding="utf-8")
                return RunnerResult(ok=True, output="t1 done", engine="mock")

            state["t2_runs"] += 1
            if req.workdir:
                (Path(req.workdir) / "downstream.txt").write_text("from-t2\n", encoding="utf-8")
            return RunnerResult(ok=True, output="t2 done", engine="mock")

    set_mock_runner(DepsAndFailClosedRunner())
    r_m = client.post(
        "/api/missions?sync=true",
        json={
            "title": "依赖阻断与审查防漏",
            "goal": "验证上游未拍板下游绝不抢跑",
            "chief_agent_id": "pm",
            "channel_id": ch["id"],
            "autonomy_level": "balanced",
            "auto_start": True,
        },
    )
    assert r_m.status_code == 200
    m = r_m.json()
    t1 = next(t for t in m["tasks"] if t["title"] == "上游基础库")
    t2 = next(t for t in m["tasks"] if t["title"] == "下游集成")
    # Out-of-order depends_on_keys must have wired t2 -> [t1.id]
    assert t2["depends_on"] == [t1["id"]]
    # t1 is in_review waiting on Boss; t2 MUST NOT have started!
    assert t1["status"] == "in_review"
    assert t2["status"] == "todo"
    assert state["t1_runs"] == 1
    assert state["t2_runs"] == 0

    # Create a real git conflict on `main` touching `shared.txt`, then test `approve_merge` rejects with 409!
    (ws_dir / "shared.txt").write_text("conflicting-main-content\n", encoding="utf-8")
    subprocess.run(["git", "add", "shared.txt"], cwd=str(ws_dir), check=True, capture_output=True)
    subprocess.run(
        ["git", "-c", "user.name=Test", "-c", "user.email=test@local", "commit", "-m", "conflict on main"],
        cwd=str(ws_dir),
        check=True,
        capture_output=True,
    )
    cp_t1 = next(c for c in m["checkpoints"] if c["status"] == "pending" and c["task_id"] == t1["id"])
    r_bad_opt = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_t1['id']}/resolve?sync=true",
        json={"selected_option_id": "nonexistent_option"},
    )
    assert r_bad_opt.status_code == 400

    r_conflict = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_t1['id']}/resolve?sync=true",
        json={"selected_option_id": "approve_merge"},
    )
    assert r_conflict.status_code == 409
    # Checkpoint MUST remain pending and task MUST remain in_review (never silently marked done!)
    m_after_conflict = client.get(f"/api/missions/{m['id']}").json()
    assert any(c["id"] == cp_t1["id"] and c["status"] == "pending" for c in m_after_conflict["checkpoints"])
    assert next(t for t in m_after_conflict["tasks"] if t["id"] == t1["id"])["status"] == "in_review"

    # Now Boss chooses `approve` (without merge) -> unlocks t2 -> t2 runs -> Chief review FAILS -> fail-closed checkpoint!
    r_approve_t1 = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_t1['id']}/resolve?sync=true",
        json={"selected_option_id": "approve"},
    )
    assert r_approve_t1.status_code == 200
    m_t2_fail = r_approve_t1.json()
    assert state["t2_runs"] == 1
    assert next(t for t in m_t2_fail["tasks"] if t["id"] == t2["id"])["status"] == "in_review"
    cp_review_fail = next(
        c for c in m_t2_fail["checkpoints"] if c["status"] == "pending" and c["task_id"] == t2["id"]
    )
    assert cp_review_fail["kind"] == "decision"
    assert any(o["id"] == "retry_review" for o in cp_review_fail["options"])

    # Boss picks `retry_review` -> re-runs Chief review ONLY (t2_runs stays 1!) -> passes -> raises final_delivery
    r_retry_rev = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_review_fail['id']}/resolve?sync=true",
        json={"selected_option_id": "retry_review"},
    )
    assert r_retry_rev.status_code == 200
    assert state["t2_runs"] == 1
    assert state["t2_reviews"] == 2
    m_final = r_retry_rev.json()
    assert m_final["status"] == "waiting_boss"
    assert m_final["tasks_done"] == 2

    # Resume while blocking `final_delivery` checkpoint is pending must return 409
    r_res_blocked = client.post(f"/api/missions/{m['id']}/resume?sync=true")
    assert r_res_blocked.status_code == 409

    # Final delivery `approve_merge_all` must ALSO reject 409 because t1 conflicts, keeping mission NOT completed!
    cp_final = next(c for c in m_final["checkpoints"] if c["status"] == "pending" and c["kind"] == "final_delivery")
    r_merge_all_fail = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_final['id']}/resolve?sync=true",
        json={"selected_option_id": "approve_merge_all"},
    )
    assert r_merge_all_fail.status_code == 409
    m_still_wait = client.get(f"/api/missions/{m['id']}").json()
    assert m_still_wait["status"] == "waiting_boss"
    assert any(c["id"] == cp_final["id"] and c["status"] == "pending" for c in m_still_wait["checkpoints"])

    # Boss picks `complete_no_merge` -> mission completes, and subsequent `/resume` returns 409
    r_done = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_final['id']}/resolve?sync=true",
        json={"selected_option_id": "complete_no_merge"},
    )
    assert r_done.status_code == 200
    assert r_done.json()["status"] == "completed"
    assert client.post(f"/api/missions/{m['id']}/resume?sync=true").status_code == 409

    # 3. Live Pause during in-flight worker resets task back to `todo` (zero zombie `running`, zero reject penalty)
    worker_started = asyncio.Event()

    class PauseTestRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "需要将老板目标拆解" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "summary": "暂停恢复验证",
                            "tasks": [{"key": "p1", "title": "长耗时任务", "description": "sleep", "assigned_to": "coder"}],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                )
            if "严格审查子任务交付成果" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"verdict": "approve", "summary": "ok"}),
                    engine="mock",
                )
            if not worker_started.is_set():
                worker_started.set()
                await asyncio.sleep(30)
            return RunnerResult(ok=True, output="completed after resume", engine="mock")

    set_mock_runner(PauseTestRunner())
    ws_pause = tmp_path / "pause_ws"
    ch_pause = client.post(
        "/api/channels",
        json={"name": "暂停测试群", "workspace_path": str(ws_pause), "member_agent_ids": ["pm", "coder"]},
    ).json()

    async def _exercise_live_pause_and_resume():
        from app.models import MissionCreateRequest

        created = await _cos.create_mission(
            MissionCreateRequest(
                title="暂停不死锁演练",
                goal="验证暂停时清理 running 状态",
                chief_agent_id="pm",
                channel_id=ch_pause["id"],
                autonomy_level="autonomous",
                auto_start=True,
            ),
            sync=False,
        )
        await asyncio.wait_for(worker_started.wait(), timeout=5.0)
        paused = await _cos.pause_or_stop_mission(created["id"], mode="paused")
        assert paused["status"] == "paused"
        assert paused["tasks"][0]["status"] == "todo"
        assert paused["tasks"][0]["reject_count"] == 0
        # Also verify zombie `running` recovery on resume
        with db_session() as conn:
            conn.execute("UPDATE tasks SET status = 'running' WHERE id = ?", (paused["tasks"][0]["id"],))
            conn.execute("UPDATE missions SET status = 'running' WHERE id = ?", (created["id"],))
        await asyncio.wait_for(_cos._run_mission_loop(created["id"]), timeout=5.0)
        final_d = _cos.get_mission_detail(created["id"])
        assert final_d is not None and final_d["status"] == "completed"

    asyncio.run(_exercise_live_pause_and_resume())


def test_phase2_cr_p1_p2_pivot_resume_usage_isolation_abort_digest_and_indexes(
    client: TestClient, tmp_path: Path
):
    import json as _json
    import sqlite3
    from app.database import db_session, init_db, utc_now
    from app.services.chief_of_staff_service import chief_of_staff as _cos
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    for aid in ("pm", "coder", "qa"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})

    ws_dir = tmp_path / "cr_p1_ws"
    ch = client.post(
        "/api/channels",
        json={"name": "CR-P1-回归群", "workspace_path": str(ws_dir), "member_agent_ids": ["pm", "coder", "qa"]},
    ).json()

    class PivotAndUsageRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "需要将老板目标拆解" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "summary": "初始单任务",
                            "tasks": [{"key": "a1", "title": "基础能力", "description": "done", "assigned_to": "coder"}],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                    input_tokens=100,
                    output_tokens=20,
                )
            if "老板中途补充/变更指令" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "action": "append_task",
                            "rationale": "追加导出任务并立刻恢复执行",
                            "new_tasks": [{"title": "追加导出", "description": "export", "assigned_to": "coder"}],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                    input_tokens=100,
                    output_tokens=20,
                )
            if "严格审查子任务交付成果" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"verdict": "approve", "summary": "通过"}, ensure_ascii=False),
                    engine="mock",
                    input_tokens=100,
                    output_tokens=20,
                )
            return RunnerResult(ok=True, output="work ok", engine="mock", input_tokens=200, output_tokens=50)

    set_mock_runner(PivotAndUsageRunner())

    # 1. Completed mission -> apply_pivot(auto_resume=True) MUST flip status to running and actually execute new task!
    r_m = client.post(
        "/api/missions?sync=true",
        json={
            "title": "Pivot恢复演练",
            "goal": "先完成基础能力",
            "chief_agent_id": "pm",
            "channel_id": ch["id"],
            "autonomy_level": "autonomous",
            "auto_start": True,
        },
    )
    assert r_m.status_code == 200
    m = r_m.json()
    assert m["status"] == "completed"
    assert m["tasks_done"] == 1

    r_piv = client.post(
        f"/api/missions/{m['id']}/pivot?sync=true",
        json={"instruction": "补一个导出模块", "auto_resume": True},
    )
    assert r_piv.status_code == 200
    m_piv = r_piv.json()
    assert m_piv["status"] == "completed"
    assert m_piv["tasks_total"] == 2
    assert m_piv["tasks_done"] == 2

    # 2. `_sum_usage_since` isolates `mode='work'` only (never double-counts `chief` or leaks `chat`)
    before_id = _cos._latest_usage_log_id()
    with db_session() as conn:
        now = utc_now()
        conn.execute(
            """
            INSERT INTO usage_logs (channel_id, agent_id, engine, model, effort, mode, est_input_tokens, est_output_tokens, cache_read_tokens, duration_ms, created_at)
            VALUES (?, 'pm', 'mock', 'm', 'low', 'chat', 5000, 1000, 0, 10, ?),
                   (?, 'pm', 'mock', 'm', 'low', 'chief', 4000, 500, 0, 10, ?),
                   (?, 'coder', 'mock', 'm', 'low', 'work', 1200, 300, 200, 10, ?)
            """,
            (ch["id"], now, ch["id"], now, ch["id"], now),
        )
    # Net work tokens = (1200 - 200) + 300 = 1300; chat(6000) & chief(4500) MUST be excluded!
    assert _cos._sum_usage_since(before_id, ch["id"], agent_ids=["coder"]) == 1300

    # 3. Circuit breaker `abort` ("停止并出简报") generates digest_md and dismisses pending checkpoints
    with db_session() as conn:
        conn.execute(
            "UPDATE missions SET token_budget = 5000, tokens_used = 9000, status = 'paused', digest_md = '' WHERE id = ?",
            (m["id"],),
        )
    r_brk = client.post(f"/api/missions/{m['id']}/resume?sync=true")
    assert r_brk.status_code == 200
    cp_brk = next(c for c in r_brk.json()["checkpoints"] if c["status"] == "pending" and c["kind"] == "circuit_breaker")
    r_abort = client.post(
        f"/api/missions/{m['id']}/checkpoints/{cp_brk['id']}/resolve?sync=true",
        json={"selected_option_id": "abort"},
    )
    assert r_abort.status_code == 200
    m_aborted = r_abort.json()
    assert m_aborted["status"] == "stopped"
    assert "1 分钟高管简报" in m_aborted["digest_md"]
    assert m_aborted["pending_checkpoints"] == 0

    # 4. MissionUpdateRequest rejects bogus chief_effort_override (422) and accepts "" or valid effort
    assert client.patch(f"/api/missions/{m['id']}", json={"chief_effort_override": "bogus"}).status_code == 422
    assert client.patch(f"/api/missions/{m['id']}", json={"chief_effort_override": ""}).status_code == 200
    assert client.patch(f"/api/missions/{m['id']}", json={"chief_effort_override": "medium"}).status_code == 200

    # 4b. max_reject_per_task=0 must escalate/circuit-break on FIRST rejection (never fall back to 2!)
    class AlwaysRejectRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "需要将老板目标拆解" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "summary": "零重试熔断验证",
                            "tasks": [{"key": "z1", "title": "零重试任务", "description": "test", "assigned_to": "coder"}],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                )
            if "严格审查子任务交付成果" in req.prompt:
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"verdict": "reject", "summary": "首次即打回"}, ensure_ascii=False),
                    engine="mock",
                )
            return RunnerResult(ok=True, output="attempt", engine="mock")

    set_mock_runner(AlwaysRejectRunner())
    r_z0 = client.post(
        "/api/missions?sync=true",
        json={
            "title": "零重试熔断演练",
            "goal": "验证 max_reject_per_task=0 首次打回直接熔断",
            "chief_agent_id": "pm",
            "channel_id": ch["id"],
            "autonomy_level": "autonomous",
            "max_reject_per_task": 0,
            "auto_handoff": False,
            "auto_start": True,
        },
    )
    assert r_z0.status_code == 200
    mz0 = r_z0.json()
    assert mz0["status"] == "waiting_boss"
    assert mz0["tasks"][0]["reject_count"] == 1
    assert any(c["kind"] == "circuit_breaker" and c["status"] == "pending" for c in mz0["checkpoints"])
    set_mock_runner(PivotAndUsageRunner())

    # 5. Deleting a Chief agent cleanly pauses active missions they lead
    temp_ag = client.post(
        "/api/agents",
        json={"name": "临时总控", "role_title": "临时", "system_prompt": "temp", "engine": "mock"},
    ).json()
    r_m2 = client.post(
        "/api/missions?sync=false",
        json={
            "title": "删角色联动测试",
            "goal": "测试删除总控角色",
            "chief_agent_id": temp_ag["id"],
            "channel_id": ch["id"],
            "auto_start": False,
        },
    )
    assert r_m2.status_code == 200
    m2_id = r_m2.json()["id"]
    with db_session() as conn:
        conn.execute("UPDATE missions SET status = 'running' WHERE id = ?", (m2_id,))
    assert client.delete(f"/api/agents/{temp_ag['id']}").status_code == 200
    m2_after = client.get(f"/api/missions/{m2_id}").json()
    assert m2_after["status"] == "paused"
    assert "原总控角色已删除" in m2_after["last_error"]

    # 6. Legacy DB without Phase 2 columns upgrades and creates all 3 Phase 2 indexes cleanly
    legacy_db = tmp_path / "legacy_pre_p2.db"
    c_leg = sqlite3.connect(str(legacy_db))
    c_leg.executescript(
        """
        CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, role_title TEXT NOT NULL, avatar_color TEXT NOT NULL DEFAULT '#6366f1', system_prompt TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'codex', model TEXT NOT NULL DEFAULT '', reasoning_effort TEXT NOT NULL DEFAULT 'low', can_execute_code INTEGER NOT NULL DEFAULT 0, enabled_skills_json TEXT NOT NULL DEFAULT '[]', enabled_plugins_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
        CREATE TABLE channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'group', dm_agent_id TEXT, description TEXT NOT NULL DEFAULT '', max_rounds INTEGER NOT NULL DEFAULT 4, window_size INTEGER NOT NULL DEFAULT 10, rolling_summary TEXT NOT NULL DEFAULT '', summary_msg_id INTEGER NOT NULL DEFAULT 0, workspace_path TEXT NOT NULL DEFAULT '', github_url TEXT NOT NULL DEFAULT '', drive_sync_path TEXT NOT NULL DEFAULT '', member_agent_ids_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
        CREATE TABLE tasks (id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', assigned_by_agent_id TEXT NOT NULL DEFAULT 'user', assigned_to_agent_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', branch_name TEXT NOT NULL DEFAULT '', worktree_path TEXT NOT NULL DEFAULT '', git_diff TEXT NOT NULL DEFAULT '', cli_logs TEXT NOT NULL DEFAULT '', engine_used TEXT NOT NULL DEFAULT '', model_used TEXT NOT NULL DEFAULT '', effort_used TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL, sender_type TEXT NOT NULL, sender_id TEXT NOT NULL, sender_name TEXT NOT NULL, content TEXT NOT NULL, model_used TEXT NOT NULL DEFAULT '', effort_used TEXT NOT NULL DEFAULT '', est_input_tokens INTEGER NOT NULL DEFAULT 0, est_output_tokens INTEGER NOT NULL DEFAULT 0, task_id TEXT, created_at TEXT NOT NULL);
        CREATE TABLE user_memories (id TEXT PRIMARY KEY, category TEXT NOT NULL DEFAULT 'general', content TEXT NOT NULL, source_channel_id TEXT NOT NULL DEFAULT '', confidence REAL NOT NULL DEFAULT 0.9, pinned INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
        CREATE TABLE usage_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL, agent_id TEXT NOT NULL, engine TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT 'low', mode TEXT NOT NULL DEFAULT 'chat', est_input_tokens INTEGER NOT NULL DEFAULT 0, est_output_tokens INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
        CREATE TABLE channel_agent_sessions (channel_id TEXT NOT NULL, agent_id TEXT NOT NULL, engine TEXT NOT NULL, session_id TEXT NOT NULL DEFAULT '', last_synced_msg_id INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (channel_id, agent_id, engine));
        """
    )
    c_leg.close()
    init_db(legacy_db)
    c_chk = sqlite3.connect(str(legacy_db))
    idxs = {r[0] for r in c_chk.execute("SELECT name FROM sqlite_master WHERE type='index'").fetchall()}
    c_chk.close()
    assert "idx_tasks_mission_id" in idxs
    assert "idx_mission_checkpoints_mid_status" in idxs
    assert "idx_mission_events_mission_id" in idxs


def test_phase2_dedicated_manager_bot_crud_inheritance_and_lifecycle(client: TestClient, tmp_path: Path):
    import json as _json
    from app.database import db_session
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    for aid in ("pm", "coder", "qa"):
        client.patch(f"/api/agents/{aid}", json={"engine": "mock"})

    # 1. Seeded default Manager Bot exists on fresh DB
    r_list0 = client.get("/api/manager-bots")
    assert r_list0.status_code == 200
    assert any(b["id"] == "mgr-default" for b in r_list0.json())

    # 2. Reject binding DM channel as default_channel_id (HTTP 400)
    r_bad_ch = client.post(
        "/api/manager-bots",
        json={"name": "非法绑定测试", "engine": "mock", "default_channel_id": "dm-pm"},
    )
    assert r_bad_ch.status_code == 400

    # 3. Create dedicated Manager Bot with custom persona, strict defaults, bound subordinate ["qa"] & default channel
    ws_dir = tmp_path / "mgr_bot_ws"
    ch = client.post(
        "/api/channels",
        json={
            "name": "管理Bot专属群",
            "workspace_path": str(ws_dir),
            "member_agent_ids": ["pm", "coder", "qa"],
        },
    ).json()

    r_create = client.post(
        "/api/manager-bots",
        json={
            "name": "安全审计总控官",
            "title": "安全与合规把关",
            "engine": "mock",
            "model": "mock-chief-v1",
            "reasoning_effort": "medium",
            "persona_prompt": "UNIQUE_SECURITY_PERSONA_MARKER: 严查越权与空指针",
            "report_style": "detailed",
            "default_autonomy_level": "autonomous",
            "default_effort_policy": "auto",
            "default_effort_ceiling": "high",
            "default_manual_effort": "medium",
            "default_max_reject_per_task": 1,
            "default_auto_handoff": False,
            "default_token_budget": 88000,
            "default_max_cycles": 9,
            "subordinate_agent_ids": ["qa", "nonexistent_id"],
            "default_channel_id": ch["id"],
        },
    )
    assert r_create.status_code == 200
    mgr = r_create.json()
    assert mgr["subordinate_agent_ids"] == ["qa"]  # invalid ID cleanly filtered
    assert mgr["default_token_budget"] == 88000
    assert mgr["default_channel_id"] == ch["id"]

    # 4. Launch Mission using ONLY `manager_bot_id` -> must inherit all Manager Bot defaults,
    #    inject custom persona & report_style into Chief LLM system prompt, and strictly scope tasks to bound subordinate `qa`!
    seen_sys_prompts: list[str] = []
    seen_plan_prompts: list[str] = []

    class ManagerBotVerifyRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "需要将老板目标拆解" in req.prompt:
                seen_sys_prompts.append(req.system_prompt)
                seen_plan_prompts.append(req.prompt)
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "summary": "仅派给绑定下属 qa",
                            "tasks": [
                                {
                                    "key": "s1",
                                    "title": "安全基线检查",
                                    "description": "核对安全用例",
                                    "assigned_to": "coder",  # NOT in bound subordinates -> must remap to `qa`!
                                    "effort": "low",
                                }
                            ],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                )
            if "严格审查子任务交付成果" in req.prompt:
                seen_sys_prompts.append(req.system_prompt)
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"verdict": "approve", "summary": "基线检查通过"}),
                    engine="mock",
                )
            return RunnerResult(ok=True, output="qa security check ok", engine="mock")

    set_mock_runner(ManagerBotVerifyRunner())
    r_msn = client.post(
        "/api/missions?sync=true",
        json={
            "title": "管理Bot继承演练",
            "goal": "检查全部鉴权入口",
            "manager_bot_id": mgr["id"],
            "auto_start": True,
        },
    )
    assert r_msn.status_code == 200
    m = r_msn.json()
    assert m["manager_bot_id"] == mgr["id"]
    assert m["channel_id"] == ch["id"]  # inherited default_channel_id!
    assert m["autonomy_level"] == "autonomous"  # inherited!
    assert m["effort_ceiling"] == "high"
    assert m["max_reject_per_task"] == 1
    assert m["auto_handoff"] is False
    assert m["token_budget"] == 88000
    assert m["max_cycles"] == 9
    assert m["status"] == "completed"
    # Subordinate scoping: `coder` was remapped to bound subordinate `qa`, and roster only listed `qa`!
    assert m["tasks"][0]["assigned_to_agent_id"] == "qa"
    assert "id=`qa`" in seen_plan_prompts[0]
    assert "id=`coder`" not in seen_plan_prompts[0]
    # Manager Bot custom persona & detailed report style injected into Chief LLM calls!
    assert any("UNIQUE_SECURITY_PERSONA_MARKER" in sp and "详尽审计" in sp for sp in seen_sys_prompts)

    # Manager Bot stats updated accurately
    mgr_after = client.get(f"/api/manager-bots/{mgr['id']}").json()
    assert mgr_after["total_missions_count"] == 1
    assert mgr_after["active_missions_count"] == 0

    # 5. Update Manager Bot & test deleting subordinate agent strips it from subordinate_agent_ids
    temp_sub = client.post(
        "/api/agents",
        json={"name": "临时下属", "role_title": "开发", "system_prompt": "sub", "engine": "mock", "can_execute_code": True},
    ).json()
    r_patch = client.patch(
        f"/api/manager-bots/{mgr['id']}",
        json={"subordinate_agent_ids": ["qa", temp_sub["id"]], "report_style": "executive"},
    )
    assert r_patch.status_code == 200
    assert temp_sub["id"] in r_patch.json()["subordinate_agent_ids"]
    assert client.delete(f"/api/agents/{temp_sub['id']}").status_code == 200
    assert client.get(f"/api/manager-bots/{mgr['id']}").json()["subordinate_agent_ids"] == ["qa"]

    # 6. Deleting a Manager Bot pauses its active missions cleanly with clear last_error
    r_m2 = client.post(
        "/api/missions?sync=false",
        json={
            "title": "删管理Bot联动验证",
            "goal": "测试删除管理Bot",
            "manager_bot_id": mgr["id"],
            "auto_start": False,
        },
    )
    assert r_m2.status_code == 200
    m2_id = r_m2.json()["id"]
    with db_session() as conn:
        conn.execute("UPDATE missions SET status = 'running' WHERE id = ?", (m2_id,))
    assert client.delete(f"/api/manager-bots/{mgr['id']}").status_code == 200
    m2_after = client.get(f"/api/missions/{m2_id}").json()
    assert m2_after["status"] == "paused"
    assert "原管理 Bot 已删除" in m2_after["last_error"]

    # 7. Deleting a channel clears `default_channel_id` on Manager Bots pointing to it
    mgr_ch_test = client.post(
        "/api/manager-bots",
        json={"name": "群清理测试总控", "engine": "mock", "default_channel_id": ch["id"]},
    ).json()
    assert client.delete(f"/api/channels/{ch['id']}").status_code == 200
    assert client.get(f"/api/manager-bots/{mgr_ch_test['id']}").json()["default_channel_id"] == ""


def test_phase2_global_review_p1_regressions(client: TestClient, tmp_path: Path):
    """Covers P1 fixes from global code review:
    1) ConnectionManager.broadcast('__all__', ...) deduplicates targets (no double WS delivery);
    2) Whitespace-only manager bot names are rejected (400) on create & update;
    3) Deleting a channel emits mission_deleted & manager_bot_updated, and deleting an agent emits manager_bot_updated.
    """
    import asyncio
    from app.main import ConnectionManager
    from app.services.orchestrator import orchestrator as _orch

    # 1. ConnectionManager deduplication on channel_id == "__all__"
    cm = ConnectionManager()
    received: list[dict] = []

    class FakeWS:
        async def accept(self):
            return None

        async def send_json(self, payload):
            received.append(payload)

    fake_ws = FakeWS()

    async def _check_dedup():
        await cm.connect("__all__", fake_ws)  # type: ignore[arg-type]
        await cm.broadcast("__all__", {"type": "manager_bot_updated", "id": "mgr-1"})
        await cm.broadcast("proj-1", {"type": "mission_updated", "id": "msn-1"})

    asyncio.run(_check_dedup())
    assert len(received) == 2
    assert received[0]["type"] == "manager_bot_updated"
    assert received[1]["type"] == "mission_updated"

    # 2. Whitespace-only Manager Bot name rejected on create and update
    r_blank_create = client.post(
        "/api/manager-bots",
        json={"name": "   \t  ", "engine": "mock"},
    )
    assert r_blank_create.status_code == 400

    mgr = client.post(
        "/api/manager-bots",
        json={"name": "校验总控", "engine": "mock"},
    ).json()
    r_blank_patch = client.patch(
        f"/api/manager-bots/{mgr['id']}",
        json={"name": "   "},
    )
    assert r_blank_patch.status_code == 400
    assert client.get(f"/api/manager-bots/{mgr['id']}").json()["name"] == "校验总控"

    # 3. Cascade WS events on delete_channel and delete_agent
    ws_dir = tmp_path / "ws_cascade"
    ws_dir.mkdir(parents=True, exist_ok=True)
    ch = client.post(
        "/api/channels",
        json={"name": "级联广播群", "workspace_path": str(ws_dir), "member_agent_ids": ["coder"]},
    ).json()
    temp_ag = client.post(
        "/api/agents",
        json={"name": "级联临时工", "role_title": "开发", "system_prompt": "x", "engine": "mock", "can_execute_code": True},
    ).json()
    client.patch(
        f"/api/manager-bots/{mgr['id']}",
        json={"subordinate_agent_ids": ["coder", temp_ag["id"]], "default_channel_id": ch["id"]},
    )
    msn = client.post(
        "/api/missions?sync=false",
        json={"title": "级联清理目标", "goal": "测试删群广播", "manager_bot_id": mgr["id"], "auto_start": False},
    ).json()

    emitted: list[tuple[str, dict]] = []
    orig_broadcaster = _orch._broadcast

    async def _capture(cid: str, payload: dict) -> None:
        emitted.append((cid, payload))
        if orig_broadcaster:
            await orig_broadcaster(cid, payload)

    _orch.set_broadcaster(_capture)
    try:
        # Delete subordinate agent -> emits manager_bot_updated with agent stripped
        assert client.delete(f"/api/agents/{temp_ag['id']}").status_code == 200
        mgr_events_after_ag = [
            p for _, p in emitted if p.get("type") == "manager_bot_updated" and p["manager_bot"]["id"] == mgr["id"]
        ]
        assert len(mgr_events_after_ag) >= 1
        assert temp_ag["id"] not in mgr_events_after_ag[-1]["manager_bot"]["subordinate_agent_ids"]

        emitted.clear()
        # Delete channel -> emits mission_deleted AND manager_bot_updated with default_channel_id cleared
        assert client.delete(f"/api/channels/{ch['id']}").status_code == 200
        assert any(
            p.get("type") == "mission_deleted" and p.get("mission_id") == msn["id"]
            for _, p in emitted
        )
        mgr_events_after_ch = [
            p for _, p in emitted if p.get("type") == "manager_bot_updated" and p["manager_bot"]["id"] == mgr["id"]
        ]
        assert len(mgr_events_after_ch) >= 1
        assert mgr_events_after_ch[-1]["manager_bot"]["default_channel_id"] == ""
        assert mgr_events_after_ch[-1]["manager_bot"]["total_missions_count"] == 0
    finally:
        _orch.set_broadcaster(orig_broadcaster)


def test_manager_bot_custom_stage_prompts_and_default_fallback(client: TestClient, tmp_path: Path):
    """Verifies Manager Bots always carry built-in fixed stage prompts AND support human-editable overrides
    (plan / review / pivot / persona) with clean fallback to defaults when cleared."""
    import json as _json
    from app.services.chief_of_staff_service import (
        DEFAULT_CHIEF_PERSONA_PROMPT,
        DEFAULT_CHIEF_PIVOT_PROMPT,
        DEFAULT_CHIEF_PLAN_PROMPT,
        DEFAULT_CHIEF_REVIEW_PROMPT,
    )
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult

    # 1. Endpoint exposes built-in fixed defaults
    r_def = client.get("/api/manager-bots/prompt-defaults")
    assert r_def.status_code == 200
    defs = r_def.json()
    assert defs["persona_prompt"] == DEFAULT_CHIEF_PERSONA_PROMPT
    assert defs["plan_prompt"] == DEFAULT_CHIEF_PLAN_PROMPT
    assert defs["review_prompt"] == DEFAULT_CHIEF_REVIEW_PROMPT
    assert defs["pivot_prompt"] == DEFAULT_CHIEF_PIVOT_PROMPT

    ws_dir = tmp_path / "ws_prompt_override"
    ws_dir.mkdir(parents=True, exist_ok=True)
    client.patch("/api/agents/coder", json={"engine": "mock"})
    ch = client.post(
        "/api/channels",
        json={"name": "大管家Prompt测试群", "workspace_path": str(ws_dir), "member_agent_ids": ["coder"]},
    ).json()

    # 2. Create Manager Bot with custom stage overrides
    r_mgr = client.post(
        "/api/manager-bots",
        json={
            "name": "可定制Prompt总控",
            "engine": "mock",
            "persona_prompt": "CUSTOM_PERSONA_RULE_V1",
            "plan_prompt_override": "CUSTOM_PLAN_RULE_V1: 每个子任务必须带验收指标",
            "review_prompt_override": "CUSTOM_REVIEW_RULE_V1: 重点核查空指针和错误吞没",
            "pivot_prompt_override": "CUSTOM_PIVOT_RULE_V1: 优先保留已完成交付并追加轻量补丁",
            "default_autonomy_level": "autonomous",
            "subordinate_agent_ids": ["coder"],
            "default_channel_id": ch["id"],
        },
    )
    assert r_mgr.status_code == 200
    mgr = r_mgr.json()
    assert mgr["plan_prompt_override"].startswith("CUSTOM_PLAN_RULE_V1")
    assert mgr["review_prompt_override"].startswith("CUSTOM_REVIEW_RULE_V1")
    assert mgr["pivot_prompt_override"].startswith("CUSTOM_PIVOT_RULE_V1")

    captured: list[tuple[str, str, str]] = []

    class CapturePromptRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "需要将老板目标拆解" in req.prompt:
                captured.append(("plan", req.system_prompt, req.prompt))
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "summary": "定制拆解完成",
                            "tasks": [
                                {
                                    "key": "p1",
                                    "title": "实现核心模块",
                                    "description": "完成最小闭环实现",
                                    "assigned_to": "coder",
                                    "effort": "low",
                                }
                            ],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                )
            if "严格审查子任务交付成果" in req.prompt:
                captured.append(("review", req.system_prompt, req.prompt))
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"verdict": "approve", "summary": "通过"}),
                    engine="mock",
                )
            if "评估该变更影响" in req.prompt:
                captured.append(("pivot", req.system_prompt, req.prompt))
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "action": "note_only",
                            "rationale": "记录为备注",
                            "new_tasks": [],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                )
            return RunnerResult(ok=True, output="coder work done", engine="mock")

    set_mock_runner(CapturePromptRunner())

    # 3. Mission plan + review + pivot must all receive the custom prompt overrides
    r_m1 = client.post(
        "/api/missions?sync=true",
        json={
            "title": "自定义Prompt演练",
            "goal": "落地支付风控模块",
            "manager_bot_id": mgr["id"],
            "auto_start": True,
        },
    )
    assert r_m1.status_code == 200
    m1 = r_m1.json()
    assert m1["status"] == "completed"

    r_p1 = client.post(
        f"/api/missions/{m1['id']}/pivot",
        json={"instruction": "补充一条告警日志", "auto_resume": False},
    )
    assert r_p1.status_code == 200

    plan_calls = [c for c in captured if c[0] == "plan"]
    review_calls = [c for c in captured if c[0] == "review"]
    pivot_calls = [c for c in captured if c[0] == "pivot"]
    assert len(plan_calls) == 1
    assert len(review_calls) == 1
    assert len(pivot_calls) == 1
    assert "CUSTOM_PERSONA_RULE_V1" in plan_calls[0][1]
    assert "CUSTOM_PLAN_RULE_V1" in plan_calls[0][2]
    assert DEFAULT_CHIEF_PLAN_PROMPT not in plan_calls[0][2]
    assert "CUSTOM_REVIEW_RULE_V1" in review_calls[0][2]
    assert DEFAULT_CHIEF_REVIEW_PROMPT not in review_calls[0][2]
    assert "CUSTOM_PIVOT_RULE_V1" in pivot_calls[0][2]
    assert DEFAULT_CHIEF_PIVOT_PROMPT not in pivot_calls[0][2]

    # 4. Clearing overrides + persona back to "" seamlessly falls back to built-in fixed defaults
    r_reset = client.patch(
        f"/api/manager-bots/{mgr['id']}",
        json={
            "persona_prompt": "",
            "plan_prompt_override": "",
            "review_prompt_override": "",
            "pivot_prompt_override": "",
        },
    )
    assert r_reset.status_code == 200
    reset_mgr = r_reset.json()
    assert reset_mgr["plan_prompt_override"] == ""
    assert reset_mgr["review_prompt_override"] == ""
    assert reset_mgr["pivot_prompt_override"] == ""

    captured.clear()
    r_m2 = client.post(
        "/api/missions?sync=true",
        json={
            "title": "默认Prompt回退演练",
            "goal": "落地指标导出",
            "manager_bot_id": mgr["id"],
            "auto_start": True,
        },
    )
    assert r_m2.status_code == 200
    m2 = r_m2.json()
    assert m2["status"] == "completed"

    r_p2 = client.post(
        f"/api/missions/{m2['id']}/pivot",
        json={"instruction": "增加 CSV 表头", "auto_resume": False},
    )
    assert r_p2.status_code == 200

    plan_def = [c for c in captured if c[0] == "plan"][0]
    review_def = [c for c in captured if c[0] == "review"][0]
    pivot_def = [c for c in captured if c[0] == "pivot"][0]
    assert DEFAULT_CHIEF_PERSONA_PROMPT in plan_def[1]
    assert DEFAULT_CHIEF_PLAN_PROMPT in plan_def[2]
    assert DEFAULT_CHIEF_REVIEW_PROMPT in review_def[2]
    assert DEFAULT_CHIEF_PIVOT_PROMPT in pivot_def[2]


def test_batch2_token_optimizations_all_six(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """End-to-end regression suite covering all 6 Batch-2 token optimizations."""
    import asyncio
    import json as _json
    from datetime import datetime, timedelta, timezone

    from app.database import db_session
    from app.services.chief_of_staff_service import chief_of_staff
    from app.services.context_manager import build_agent_prompt
    from app.services.orchestrator import (
        CLAUDE_HARD_ROTATE_TOKENS,
        _should_rotate_claude_session,
        orchestrator as _orch,
    )
    from app.services.runners import set_mock_runner
    from app.services.runners.base import AgentRunner, RunnerRequest, RunnerResult
    from app.services.runners.claude_code_runner import ClaudeCodeRunner
    from app.services.runners.codex_runner import _build_cost_flags_with_profile
    from app.services.workspace_service import filter_diff_for_llm

    # ------------------------------------------------------------------
    # #1. Chief of Staff persistent scoped session + clean scratch cwd +
    #     exact cumulative delta usage + persona-change rotation + cleanup
    # ------------------------------------------------------------------
    ws_chief = tmp_path / "ws_chief_opt"
    ws_chief.mkdir(parents=True, exist_ok=True)
    # Place a giant fake repo CLAUDE.md inside ws_chief to verify Chief NEVER uses ws_chief as cwd
    (ws_chief / "CLAUDE.md").write_text("GIANT_REPO_RULES " * 500, encoding="utf-8")
    client.patch("/api/agents/coder", json={"engine": "mock"})
    ch_chief = client.post(
        "/api/channels",
        json={"name": "Batch2-总控省流群", "workspace_path": str(ws_chief), "member_agent_ids": ["coder"]},
    ).json()
    mgr = client.post(
        "/api/manager-bots",
        json={
            "name": "省流总控官",
            "engine": "mock",
            "persona_prompt": "PERSONA_ALPHA_V1",
            "default_autonomy_level": "autonomous",
            "subordinate_agent_ids": ["coder"],
            "default_channel_id": ch_chief["id"],
        },
    ).json()

    chief_calls: list[dict] = []

    class ChiefOptRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            if "需要将老板目标拆解" in req.prompt:
                chief_calls.append(
                    {
                        "stage": "plan",
                        "workdir": req.workdir,
                        "persist": req.persist_session,
                        "in_sid": req.session_id,
                        "allow_skills": req.allow_native_skills,
                    }
                )
                return RunnerResult(
                    ok=True,
                    output=_json.dumps(
                        {
                            "summary": "拆解 1 项核心任务",
                            "tasks": [
                                {
                                    "key": "t1",
                                    "title": "写工具函数",
                                    "description": "新增 util.py",
                                    "assigned_to": "coder",
                                    "effort": "low",
                                }
                            ],
                        },
                        ensure_ascii=False,
                    ),
                    engine="mock",
                    session_id="chief-sess-1",
                    input_tokens=4000,
                    output_tokens=200,
                    cache_read_tokens=0,
                    usage_is_cumulative=True,
                )
            if "严格审查子任务交付成果" in req.prompt:
                chief_calls.append(
                    {
                        "stage": "review",
                        "workdir": req.workdir,
                        "persist": req.persist_session,
                        "in_sid": req.session_id,
                        "allow_skills": req.allow_native_skills,
                    }
                )
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"verdict": "approve", "summary": "实现干净通过"}),
                    engine="mock",
                    session_id="chief-sess-1",
                    input_tokens=7200,  # cumulative: delta = 3200
                    output_tokens=300,  # cumulative: delta = 100
                    cache_read_tokens=3000,  # cumulative: delta = 3000 -> net = 200 + 100 = 300
                    usage_is_cumulative=True,
                )
            if "评估该变更影响" in req.prompt:
                chief_calls.append(
                    {
                        "stage": "pivot",
                        "workdir": req.workdir,
                        "persist": req.persist_session,
                        "in_sid": req.session_id,
                        "allow_skills": req.allow_native_skills,
                    }
                )
                return RunnerResult(
                    ok=True,
                    output=_json.dumps({"action": "note_only", "rationale": "仅备注", "new_tasks": []}),
                    engine="mock",
                    session_id="chief-sess-2",
                    input_tokens=1500,
                    output_tokens=80,
                    cache_read_tokens=0,
                    usage_is_cumulative=True,
                )
            # Coder work turn
            if req.workdir:
                (Path(req.workdir) / "util.py").write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")
            return RunnerResult(
                ok=True,
                output="done",
                engine="mock",
                session_id="work-s1",
                input_tokens=500,
                output_tokens=50,
            )

    set_mock_runner(ChiefOptRunner())
    m = client.post(
        "/api/missions?sync=true",
        json={"title": "总控缓存测试", "goal": "新增 util.py", "manager_bot_id": mgr["id"], "auto_start": True},
    ).json()
    assert m["status"] == "completed"
    assert len(chief_calls) == 2
    assert chief_calls[0]["stage"] == "plan"
    assert chief_calls[0]["persist"] is True and chief_calls[0]["in_sid"] == ""
    assert chief_calls[0]["allow_skills"] is False
    assert Path(chief_calls[0]["workdir"]).name == "chief_scratch"
    assert Path(chief_calls[0]["workdir"]).resolve() != ws_chief.resolve()
    assert chief_calls[1]["stage"] == "review"
    assert chief_calls[1]["in_sid"] == "chief-sess-1"  # Reused mission-scoped session!

    with db_session() as conn:
        chief_logs = conn.execute(
            "SELECT est_input_tokens, est_output_tokens, cache_read_tokens FROM usage_logs WHERE channel_id = ? AND mode = 'chief' ORDER BY id ASC",
            (ch_chief["id"],),
        ).fetchall()
    assert len(chief_logs) == 2
    assert (chief_logs[0]["est_input_tokens"], chief_logs[0]["est_output_tokens"]) == (4000, 200)
    # Exact per-turn delta (NOT double-counted 7200!)
    assert (
        chief_logs[1]["est_input_tokens"],
        chief_logs[1]["est_output_tokens"],
        chief_logs[1]["cache_read_tokens"],
    ) == (3200, 100, 3000)

    # Mutating Manager Bot persona rotates Chief session cleanly on next call (Pivot)
    client.patch(f"/api/manager-bots/{mgr['id']}", json={"persona_prompt": "PERSONA_BETA_V2"})
    client.post(f"/api/missions/{m['id']}/pivot", json={"instruction": "记录下规范", "auto_resume": False})
    assert len(chief_calls) == 3 and chief_calls[2]["stage"] == "pivot"
    assert chief_calls[2]["in_sid"] == ""  # Rotated due to persona hash change!

    # Deleting mission cleans up its `chief:<mission_id>` session row
    del_m = client.delete(f"/api/missions/{m['id']}")
    assert del_m.status_code == 200
    with db_session() as conn:
        rem = conn.execute(
            "SELECT COUNT(*) AS c FROM channel_agent_sessions WHERE scope = ?", (f"chief:{m['id']}",)
        ).fetchone()
    assert rem["c"] == 0

    # ------------------------------------------------------------------
    # #2. Claude Code `--tools ""` pruning + fallback & AGY work compaction
    # ------------------------------------------------------------------
    cr = ClaudeCodeRunner()
    cmd_no_tools = cr._build_cmd(
        "claude",
        RunnerRequest(prompt="json only", mode="chat", allow_native_skills=False),
        resume_id="",
    )
    assert "--tools" in cmd_no_tools
    assert cmd_no_tools[cmd_no_tools.index("--tools") + 1] == ""

    cmd_with_skills = cr._build_cmd(
        "claude",
        RunnerRequest(prompt="check file", mode="chat", allow_native_skills=True),
        resume_id="",
    )
    assert "--tools" not in cmd_with_skills

    cmd_work = cr._build_cmd(
        "claude",
        RunnerRequest(prompt="code", mode="work", allow_native_skills=False),
        resume_id="",
    )
    assert "--tools" not in cmd_work

    # Fallback retry when older claude CLI rejects `--tools`
    fallback_calls: list[bool] = []

    async def _fake_claude_run_once(
        claude_bin, req, resume_id, on_log, *, include_effort=True, include_tools_disable=True
    ):
        fallback_calls.append(include_tools_disable)
        if include_tools_disable:
            return (1, "", "error: unknown option '--tools'", ["error: unknown option '--tools'"], "", 0, 0, 0, True)
        return (0, "fallback_ok", "", ["fallback_ok"], "cs-fb", 200, 30, 0, False)

    monkeypatch.setattr("app.services.runners.claude_code_runner.resolve_claude_bin", lambda: "claude")
    monkeypatch.setattr(cr, "_run_once", _fake_claude_run_once)
    fb_res = asyncio.run(cr.run(RunnerRequest(prompt="hi", mode="chat", allow_native_skills=False)))
    assert fb_res.ok is True and fb_res.output == "fallback_ok"
    assert fallback_calls == [True, False]

    # AGY work scope auto-compaction hook
    compacted_ids: list[str] = []

    async def _fake_compact(sid: str):
        compacted_ids.append(sid)
        return True

    class FakeAgyWorkRunner(AgentRunner):
        engine_name = "antigravity"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            return RunnerResult(
                ok=True,
                output="work done",
                engine="antigravity",
                model_used="gemini-4-neon-medium",
                session_id="agy-work-heavy-1",
                input_tokens=135_000,
                output_tokens=200,
                usage_is_cumulative=True,
            )

    ws_agy = tmp_path / "ws_agy_compact"
    ws_agy.mkdir(parents=True, exist_ok=True)
    client.patch("/api/agents/coder", json={"engine": "antigravity", "model": "gemini-4-neon-medium"})
    ch_agy = client.post(
        "/api/channels",
        json={"name": "AGY压缩验证群", "workspace_path": str(ws_agy), "member_agent_ids": ["coder"]},
    ).json()
    t_agy = client.post(
        "/api/tasks",
        json={"channel_id": ch_agy["id"], "title": "大上下文任务", "description": "test", "assigned_to_agent_id": "coder"},
    ).json()
    orig_get_runner = __import__("app.services.orchestrator", fromlist=["get_runner"]).get_runner
    monkeypatch.setattr(
        "app.services.orchestrator.get_runner",
        lambda eng: FakeAgyWorkRunner() if eng == "antigravity" else orig_get_runner(eng),
    )
    monkeypatch.setattr("app.services.orchestrator.compact_agy_conversation", _fake_compact)

    async def _run_and_wait_compact():
        await _orch.execute_task_worker(t_agy["id"])
        await asyncio.sleep(0.05)

    asyncio.run(_run_and_wait_compact())
    assert "agy-work-heavy-1" in compacted_ids
    client.patch("/api/agents/coder", json={"engine": "mock"})

    # ------------------------------------------------------------------
    # #3. Per-task `work:<task_id>` isolation + SPEC hash delta sync +
    #     lean persistent-mode iter-2 prompt
    # ------------------------------------------------------------------
    ws_work = tmp_path / "ws_work_iso"
    ws_work.mkdir(parents=True, exist_ok=True)
    ch_work = client.post(
        "/api/channels",
        json={"name": "Work隔离验证群", "workspace_path": str(ws_work), "member_agent_ids": ["coder"]},
    ).json()
    client.put(
        f"/api/channels/{ch_work['id']}/spec",
        json={"content": "# SPEC\n- REQUIREMENT_INIT_SPEC_111\n"},
    )

    work_log: list[dict] = []

    class WorkIsoRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            work_log.append({"in_sid": req.session_id, "prompt": req.prompt, "workdir": req.workdir})
            idx = len(work_log)
            if "持续模式" in req.prompt and idx == 5:
                (Path(req.workdir) / "big_file.py").write_text(
                    "\n".join(f"# UNIQUE_DIFF_PAYLOAD_999 line {i}" for i in range(120)),
                    encoding="utf-8",
                )
                return RunnerResult(ok=True, output="first pass [CONTINUE]", engine="mock", session_id="sess-persist-c")
            if "持续模式" in req.prompt and idx == 6:
                return RunnerResult(ok=True, output="all verified [TASK_DONE]", engine="mock", session_id="sess-persist-c")
            sid = req.session_id or f"work-sess-{idx}"
            return RunnerResult(ok=True, output="ok", engine="mock", session_id=sid)

    set_mock_runner(WorkIsoRunner())

    t_a = client.post(
        "/api/tasks",
        json={"channel_id": ch_work["id"], "title": "任务A", "description": "做A", "assigned_to_agent_id": "coder"},
    ).json()
    # Run A #1 (cold): full SPEC injected
    client.post(f"/api/tasks/{t_a['id']}/run?sync=true", json={})
    assert work_log[0]["in_sid"] == ""
    assert "【项目活契约 (.hub/SPEC.md)】" in work_log[0]["prompt"]
    assert "REQUIREMENT_INIT_SPEC_111" in work_log[0]["prompt"]

    # Run A #2 (retry with unchanged SPEC): resumes same session AND 0 SPEC repeated!
    client.post(f"/api/tasks/{t_a['id']}/run?sync=true", json={})
    assert work_log[1]["in_sid"] == "work-sess-1"
    assert "SPEC.md" not in work_log[1]["prompt"]
    assert "REQUIREMENT_INIT_SPEC_111" not in work_log[1]["prompt"]

    # Update SPEC -> Run A #3: resumes same session AND injects ONLY compact SPEC diff!
    client.put(
        f"/api/channels/{ch_work['id']}/spec",
        json={"content": "# SPEC\n- REQUIREMENT_INIT_SPEC_111\n- REQUIREMENT_DELTA_SPEC_222\n"},
    )
    client.post(f"/api/tasks/{t_a['id']}/run?sync=true", json={})
    assert work_log[2]["in_sid"] == "work-sess-1"
    assert "【项目活契约 (.hub/SPEC.md) 已更新 — 仅附变更 Diff】" in work_log[2]["prompt"]
    assert "+- REQUIREMENT_DELTA_SPEC_222" in work_log[2]["prompt"]

    # Brand-new Task B on SAME channel & SAME coder starts FRESH (isolated scope `work:<t_b>`)
    t_b = client.post(
        "/api/tasks",
        json={"channel_id": ch_work["id"], "title": "任务B", "description": "做B", "assigned_to_agent_id": "coder"},
    ).json()
    client.post(f"/api/tasks/{t_b['id']}/run?sync=true", json={})
    assert work_log[3]["in_sid"] == ""  # Must NOT inherit Task A's session!

    # Persistent mode iter 2 sends compact GIT STATUS (not 4,000 chars of full diff body!)
    t_c = client.post(
        "/api/tasks",
        json={"channel_id": ch_work["id"], "title": "持续模式省流", "description": "做C", "assigned_to_agent_id": "coder"},
    ).json()
    client.post(f"/api/tasks/{t_c['id']}/run?sync=true", json={"persistent_mode": True, "max_iterations": 3})
    assert len(work_log) == 6
    assert "big_file.py" in work_log[5]["prompt"]
    assert "UNIQUE_DIFF_PAYLOAD_999" not in work_log[5]["prompt"]

    # ------------------------------------------------------------------
    # #4. Smart diff noise filter + Zero-token empty-diff fast-reject
    # ------------------------------------------------------------------
    noisy_raw_diff = (
        "=== GIT STATUS ===\n"
        "M package-lock.json\n"
        "M dist/bundle.min.js\n"
        "M assets/logo.png\n"
        "M src/auth.py\n\n"
        "=== GIT DIFF ===\n"
        "diff --git a/package-lock.json b/package-lock.json\n"
        + ("+\"lock-noise-entry\": \"1.0.0\",\n" * 400)
        + "diff --git a/dist/bundle.min.js b/dist/bundle.min.js\n"
        + ("+var x=1;\n" * 100)
        + "diff --git a/assets/logo.png b/assets/logo.png\n"
        "Binary file (4096 bytes)\n"
        "diff --git a/src/auth.py b/src/auth.py\n"
        "--- a/src/auth.py\n"
        "+++ b/src/auth.py\n"
        "@@ -1,2 +1,3 @@\n"
        "+def verify_token(tok: str) -> bool:\n"
        "+    return bool(tok and len(tok) > 8)\n"
    )
    filtered = filter_diff_for_llm(noisy_raw_diff, max_chars=1800)
    assert "=== GIT STATUS ===" in filtered
    assert "M package-lock.json" in filtered  # Status header preserved
    assert "def verify_token" in filtered  # Real source hunk preserved!
    assert "lock-noise-entry" not in filtered  # Lockfile body stripped!
    assert "var x=1;" not in filtered  # Minified bundle stripped!
    assert "已自动过滤锁文件/产物/二进制 Diff 细节" in filtered

    # Zero-token empty-diff fast-reject for real-engine code task (0 Chief LLM calls!)
    chief_review_calls = {"n": 0}

    class CountingChiefRunner(AgentRunner):
        engine_name = "mock"

        async def run(self, req: RunnerRequest, on_log=None) -> RunnerResult:
            chief_review_calls["n"] += 1
            return RunnerResult(ok=True, output=_json.dumps({"verdict": "approve", "summary": "ok"}), engine="mock")

    set_mock_runner(CountingChiefRunner())
    m_empty = client.post(
        "/api/missions?sync=true",
        json={"title": "空Diff快拒测试", "goal": "验证空Diff", "manager_bot_id": mgr["id"], "auto_start": False},
    ).json()
    t_empty_code = _orch.create_task_record(
        channel_id=ch_chief["id"],
        title="未改代码的编码任务",
        description="新增 foo.py",
        assigned_by_agent_id=mgr["id"],
        assigned_to_agent_id="coder",
        mission_id=m_empty["id"],
        deliverable_type="code",
    )
    t_empty_doc = _orch.create_task_record(
        channel_id=ch_chief["id"],
        title="纯文档任务",
        description="输出架构分析",
        assigned_by_agent_id=mgr["id"],
        assigned_to_agent_id="coder",
        mission_id=m_empty["id"],
        deliverable_type="doc",
    )
    with db_session() as conn:
        conn.execute(
            "UPDATE tasks SET status = 'in_review', engine_used = 'codex', git_diff = '(工作区无代码变更)' WHERE id IN (?, ?)",
            (t_empty_code["id"], t_empty_doc["id"]),
        )
        ch_row = conn.execute("SELECT * FROM channels WHERE id = ?", (ch_chief["id"],)).fetchone()
        m_row = conn.execute("SELECT * FROM missions WHERE id = ?", (m_empty["id"],)).fetchone()
        chief_dict = chief_of_staff._resolve_mission_chief(conn, m_row)
    detail_empty = chief_of_staff.get_mission_detail(m_empty["id"])
    t_code_d = next(t for t in detail_empty["tasks"] if t["id"] == t_empty_code["id"])
    t_doc_d = next(t for t in detail_empty["tasks"] if t["id"] == t_empty_doc["id"])

    asyncio.run(chief_of_staff._review_completed_task(detail_empty, chief_dict, ch_row, t_code_d))
    assert chief_review_calls["n"] == 0  # Zero Chief tokens spent!
    t_code_after = next(
        t for t in chief_of_staff.get_mission_detail(m_empty["id"])["tasks"] if t["id"] == t_empty_code["id"]
    )
    assert t_code_after["status"] == "todo" and t_code_after["reject_count"] == 1

    # Doc deliverable with empty git_diff still invokes Chief normally (not falsely fast-rejected)
    asyncio.run(chief_of_staff._review_completed_task(detail_empty, chief_dict, ch_row, t_doc_d))
    assert chief_review_calls["n"] == 1

    # ------------------------------------------------------------------
    # #5. Codex chat capability sniffing precision (delta_ctx isolation &
    #     non-coder shell cue gating)
    # ------------------------------------------------------------------
    flags_delta, prof_delta = _build_cost_flags_with_profile(
        RunnerRequest(
            prompt="【群聊历史】Coder: 刚才改了 src/app.ts 代码并跑了 git diff 和测试\n\n老板：好的，辛苦了",
            capability_hint_text="好的，辛苦了",
            mode="chat",
            allow_native_skills=True,
            can_execute_code=True,
        )
    )
    assert prof_delta == "slim"
    assert "shell_tool" in flags_delta and "--ignore-user-config" in flags_delta

    flags_pm, prof_pm = _build_cost_flags_with_profile(
        RunnerRequest(
            prompt="这个代码模块的测试风险大吗？",
            capability_hint_text="这个代码模块的测试风险大吗？",
            mode="chat",
            allow_native_skills=True,
            can_execute_code=False,
        )
    )
    assert prof_pm == "slim"
    assert "shell_tool" in flags_pm

    flags_pm_file, prof_pm_file = _build_cost_flags_with_profile(
        RunnerRequest(
            prompt="请用终端查看文件 uploads/demo.mp4",
            capability_hint_text="请用终端查看文件 uploads/demo.mp4",
            mode="chat",
            allow_native_skills=True,
            can_execute_code=False,
        )
    )
    assert "shell" in prof_pm_file and "shell_tool" not in flags_pm_file

    # ------------------------------------------------------------------
    # #6. DM lean protocol + no phantom hub-mcp in chat + Claude active ceiling
    # ------------------------------------------------------------------
    with db_session() as conn:
        pm_row = conn.execute("SELECT * FROM agents WHERE id = 'pm'").fetchone()
        coder_row = conn.execute("SELECT * FROM agents WHERE id = 'coder'").fetchone()

    dm_sys, dm_user, dm_est = build_agent_prompt("dm-pm", pm_row, [pm_row])
    grp_sys, grp_user, grp_est = build_agent_prompt("proj-demo", pm_row, [pm_row, coder_row])

    assert "【1v1 私聊规范】" in dm_sys
    assert "【群聊协作规范】" not in dm_sys
    dm_proto = dm_sys.split("【1v1 私聊规范】", 1)[1].split("\n\n", 1)[0]
    assert "[PASS]" not in dm_proto and "[PASS]" not in dm_user
    assert "[TASK_ASSIGN]" not in dm_proto
    assert "群里其他同事" not in dm_sys
    assert "hub-mcp" not in dm_sys and "hub_assign_task" not in dm_sys
    assert "你的身份: PM-产品经理" in dm_sys

    assert "【群聊协作规范】" in grp_sys
    assert "hub-mcp" not in grp_sys and "hub_assign_task" not in grp_sys
    assert "[TASK_ASSIGN]" in grp_sys
    assert dm_est < grp_est

    # Active continuous Claude session rotates once hitting hard ceiling even when idle < 5 min
    fresh_ts = (datetime.now(timezone.utc) - timedelta(seconds=20)).isoformat()
    assert _should_rotate_claude_session("claude_code", "sonnet", "cs-active", CLAUDE_HARD_ROTATE_TOKENS + 5000, fresh_ts) is True
    assert _should_rotate_claude_session("antigravity", "claude-opus-5-5", "ag-active", CLAUDE_HARD_ROTATE_TOKENS + 1000, fresh_ts) is True
    assert _should_rotate_claude_session("claude_code", "sonnet", "cs-active", 55_000, fresh_ts) is False
    assert _should_rotate_claude_session("antigravity", "gemini-4-neon-medium", "ag-gem", 180_000, fresh_ts) is False














