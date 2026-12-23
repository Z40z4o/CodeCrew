from __future__ import annotations

import asyncio
import json
import subprocess
from typing import Any, Optional

from ..config import (
    get_hub_mcp_url,
    hidden_subprocess_kwargs,
    resolve_agy_bin,
    resolve_claude_bin,
    resolve_codex_bin,
)
from ..database import db_session
from .orchestrator import _enrich_task_row, orchestrator
from .spec_service import append_to_spec, read_spec, write_spec
from .workspace_service import capture_worktree_diff

MCP_PROTOCOL_VERSION = "2025-03-26"

HUB_MCP_TOOLS: list[dict[str, Any]] = [
    {
        "name": "hub_assign_task",
        "description": "向 AI 虚拟公司团队成员派发结构化工程任务单（支持 DAG 前置依赖校验，替代脆弱的正则标签）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "channel_id": {"type": "string", "description": "所属项目群 ID"},
                "title": {"type": "string", "description": "简短清晰的任务标题"},
                "description": {"type": "string", "description": "详细目标、边界与验收标准"},
                "assigned_to_agent_id": {"type": "string", "description": "执行者角色 ID，例如 coder / qa"},
                "assigned_by_agent_id": {"type": "string", "description": "派单人角色 ID，默认 agent"},
                "depends_on": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "前置依赖任务 ID 列表（DAG）",
                },
                "auto_run": {"type": "boolean", "description": "是否在创建后立即异步执行 CLI 任务"},
            },
            "required": ["channel_id", "title", "assigned_to_agent_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "hub_read_spec",
        "description": "读取指定项目群工作区里的活契约黑板 (.hub/SPEC.md) 全文与元数据。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "channel_id": {"type": "string", "description": "所属项目群 ID"},
            },
            "required": ["channel_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "hub_update_spec",
        "description": "覆写或向项目群活契约黑板 (.hub/SPEC.md) 追加群聊决策与契约变更。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "channel_id": {"type": "string", "description": "所属项目群 ID"},
                "content": {"type": "string", "description": "完整替换 .hub/SPEC.md 的 Markdown 内容"},
                "append_text": {"type": "string", "description": "向 SPEC 决策沉淀区追加的一条记录"},
                "sender_name": {"type": "string", "description": "变更来源署名（如架构师/PM/老板）"},
            },
            "required": ["channel_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "hub_get_diff",
        "description": "获取指定任务最新的 Git Diff、质量门禁实测结果、4栏结构化交接包及 DAG 依赖状态。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "description": "任务 ID（如 task-xxxx）"},
            },
            "required": ["task_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "hub_list_channels",
        "description": "列出所有项目讨论群及其成员列表（用于外部客户端如 WorkBuddy 查找目标群 ID 与成员名）。",
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
    },
    {
        "name": "hub_read_messages",
        "description": "读取指定项目群的最近聊天记录（支持按 channel_id 或群名称 channel_name 查找）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "channel_id": {"type": "string", "description": "项目群 ID（可选，与 channel_name 二选一）"},
                "channel_name": {"type": "string", "description": "项目群名称关键词，例如 demo-project"},
                "limit": {"type": "integer", "description": "返回最近条数，默认 20，最大 60"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "hub_post_message",
        "description": "将外部客户端（如 WorkBuddy）的回复或方案直接同步发送到 AI Company Hub 群聊中；可选触发群内成员继续接话。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "channel_id": {"type": "string", "description": "项目群 ID（可选，与 channel_name 二选一）"},
                "channel_name": {"type": "string", "description": "项目群名称关键词，例如 demo-project"},
                "content": {"type": "string", "description": "要发送到群聊的正文内容（支持 Markdown 及 @成员）"},
                "sender_name": {"type": "string", "description": "显示在群聊里的发信人署名，默认 WorkBuddy"},
                "trigger_reply": {
                    "type": "boolean",
                    "description": "发送后是否自动唤醒群内被 @ 或相关 AI 员工接话，默认 false",
                },
            },
            "required": ["content"],
            "additionalProperties": False,
        },
    },
]


def _resolve_channel_row(channel_id: str = "", channel_name: str = ""):
    cid = (channel_id or "").strip()
    cname = (channel_name or "").strip()
    with db_session() as conn:
        if cid:
            ch = conn.execute("SELECT * FROM channels WHERE id = ?", (cid,)).fetchone()
            if ch:
                return ch
        if cname:
            ch = conn.execute(
                "SELECT * FROM channels WHERE type = 'group' AND LOWER(name) = LOWER(?) LIMIT 1",
                (cname,),
            ).fetchone()
            if ch:
                return ch
            ch = conn.execute(
                "SELECT * FROM channels WHERE type = 'group' AND LOWER(name) LIKE LOWER(?) ORDER BY created_at DESC LIMIT 1",
                (f"%{cname}%",),
            ).fetchone()
            if ch:
                return ch
        if not cid and not cname:
            ch = conn.execute(
                "SELECT * FROM channels WHERE type = 'group' AND archived = 0 ORDER BY created_at DESC LIMIT 1"
            ).fetchone()
            if ch:
                return ch
    raise ValueError(f"未找到匹配的项目群 (channel_id={cid!r}, channel_name={cname!r})")


def _get_channel_workspace(channel_id: str) -> str:
    with db_session() as conn:
        ch = conn.execute("SELECT workspace_path FROM channels WHERE id = ?", (channel_id,)).fetchone()
    if not ch:
        raise ValueError(f"Channel {channel_id} not found")
    ws = (ch["workspace_path"] or "").strip()
    if not ws:
        raise ValueError("当前群尚未绑定本地项目工作目录 (workspace_path)")
    return ws


async def execute_mcp_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name == "hub_assign_task":
        channel_id = str(arguments.get("channel_id") or "").strip()
        title = str(arguments.get("title") or "").strip()
        assigned_to = str(arguments.get("assigned_to_agent_id") or "").strip()
        if not channel_id or not title or not assigned_to:
            raise ValueError("hub_assign_task 需要提供 channel_id, title 与 assigned_to_agent_id")
        description = str(arguments.get("description") or title).strip()
        assigned_by = str(arguments.get("assigned_by_agent_id") or "agent").strip() or "agent"
        raw_deps = arguments.get("depends_on")
        depends_on = [str(d).strip() for d in raw_deps] if isinstance(raw_deps, list) else []
        auto_run = bool(arguments.get("auto_run", False))

        with db_session() as conn:
            ch = conn.execute("SELECT id FROM channels WHERE id = ?", (channel_id,)).fetchone()
            if not ch:
                raise ValueError(f"Channel {channel_id} not found")
            ag = conn.execute("SELECT id FROM agents WHERE id = ?", (assigned_to,)).fetchone()
            if not ag:
                raise ValueError(f"Agent {assigned_to} not found")

        rec = orchestrator.create_task_record(
            channel_id=channel_id,
            title=title,
            description=description,
            assigned_by_agent_id=assigned_by,
            assigned_to_agent_id=assigned_to,
            depends_on=depends_on,
        )
        if auto_run:
            orchestrator._active_task_ids.add(rec["id"])
            asyncio.create_task(orchestrator._run_dag_task_bg(rec["id"]))
        await orchestrator.emit(channel_id, "task_created", {"task": rec})
        return {"ok": True, "task": rec}

    if name == "hub_read_spec":
        channel_id = str(arguments.get("channel_id") or "").strip()
        if not channel_id:
            raise ValueError("hub_read_spec 需要提供 channel_id")
        ws = _get_channel_workspace(channel_id)
        return {"ok": True, **read_spec(ws)}

    if name == "hub_update_spec":
        channel_id = str(arguments.get("channel_id") or "").strip()
        if not channel_id:
            raise ValueError("hub_update_spec 需要提供 channel_id")
        ws = _get_channel_workspace(channel_id)
        append_text = str(arguments.get("append_text") or "").strip()
        sender_name = str(arguments.get("sender_name") or "").strip()
        if append_text:
            res = append_to_spec(ws, append_text, sender_name=sender_name)
        elif "content" in arguments and arguments["content"] is not None:
            res = write_spec(ws, str(arguments["content"]))
        else:
            raise ValueError("hub_update_spec 必须提供 content 或 append_text")
        return {
            "ok": True,
            "path": res["path"],
            "updated_at": res["updated_at"],
            "content_len": len(res.get("content") or ""),
        }

    if name == "hub_get_diff":
        task_id = str(arguments.get("task_id") or "").strip()
        if not task_id:
            raise ValueError("hub_get_diff 需要提供 task_id")
        with db_session() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
            ch_row = (
                conn.execute("SELECT workspace_path FROM channels WHERE id = ?", (row["channel_id"],)).fetchone()
                if row
                else None
            )
        if not row:
            raise ValueError(f"Task {task_id} not found")
        task = _enrich_task_row(row)
        base_ws = (ch_row["workspace_path"] or "") if ch_row else ""
        live_diff = (
            capture_worktree_diff(task["worktree_path"], base_ws)
            if task.get("worktree_path")
            else (task.get("git_diff") or "")
        )
        return {
            "ok": True,
            "task_id": task["id"],
            "title": task["title"],
            "status": task["status"],
            "branch_name": task.get("branch_name") or "",
            "git_diff": live_diff or task.get("git_diff") or "",
            "gate_results": task.get("gate_results") or [],
            "handoff": task.get("handoff") or {},
            "depends_on": task.get("depends_on") or [],
        }

    if name == "hub_list_channels":
        with db_session() as conn:
            ch_rows = conn.execute(
                "SELECT id, name, description, workspace_path, archived, member_agent_ids_json FROM channels WHERE type = 'group' ORDER BY archived ASC, created_at ASC"
            ).fetchall()
            ag_rows = conn.execute("SELECT id, name, role_title, engine, model FROM agents").fetchall()
        ag_map = {r["id"]: dict(r) for r in ag_rows}
        channels_out = []
        for r in ch_rows:
            mids = json.loads(r["member_agent_ids_json"] or "[]")
            channels_out.append(
                {
                    "channel_id": r["id"],
                    "name": r["name"],
                    "description": r["description"] or "",
                    "workspace_path": r["workspace_path"] or "",
                    "archived": bool(r["archived"]),
                    "members": [ag_map[mid] for mid in mids if mid in ag_map],
                }
            )
        return {"ok": True, "channels": channels_out}

    if name == "hub_read_messages":
        ch = _resolve_channel_row(
            str(arguments.get("channel_id") or ""),
            str(arguments.get("channel_name") or ""),
        )
        limit = max(1, min(int(arguments.get("limit") or 20), 60))
        with db_session() as conn:
            rows = conn.execute(
                """
                SELECT * FROM (
                    SELECT id, sender_type, sender_id, sender_name, content, model_used, created_at
                    FROM messages
                    WHERE channel_id = ?
                      AND NOT (sender_type = 'system' AND content LIKE '%[PASS]%')
                    ORDER BY id DESC
                    LIMIT ?
                ) sub ORDER BY id ASC
                """,
                (ch["id"], limit),
            ).fetchall()
        return {
            "ok": True,
            "channel_id": ch["id"],
            "channel_name": ch["name"],
            "workspace_path": ch["workspace_path"] or "",
            "messages": [dict(r) for r in rows],
        }

    if name == "hub_post_message":
        content = str(arguments.get("content") or "").strip()
        if not content:
            raise ValueError("hub_post_message 需要提供非空的 content")
        ch = _resolve_channel_row(
            str(arguments.get("channel_id") or ""),
            str(arguments.get("channel_name") or ""),
        )
        sender_name = str(arguments.get("sender_name") or "WorkBuddy").strip() or "WorkBuddy"
        trigger_reply = bool(arguments.get("trigger_reply", False))

        msg_rec = orchestrator.insert_message(
            channel_id=ch["id"],
            sender_type="agent",
            sender_id="external-workbuddy",
            sender_name=sender_name,
            content=content,
            model_used="WorkBuddy MCP",
            effort_used="external",
        )
        await orchestrator.emit(ch["id"], "message", {"message": msg_rec})

        triggered = False
        if trigger_reply:
            triggered = await orchestrator.enqueue_or_start_discussion(
                channel_id=ch["id"],
                trigger_text=content,
            )

        return {
            "ok": True,
            "channel_id": ch["id"],
            "channel_name": ch["name"],
            "message_id": msg_rec["id"],
            "sender_name": sender_name,
            "triggered_group_reply": triggered,
        }

    raise ValueError(f"Unknown MCP tool: {name}")


async def handle_mcp_jsonrpc(payload: dict[str, Any]) -> tuple[int, Optional[dict[str, Any]]]:
    req_id = payload.get("id")
    method = str(payload.get("method") or "").strip()
    params = payload.get("params") if isinstance(payload.get("params"), dict) else {}

    if method == "notifications/initialized" or (method.startswith("notifications/") and req_id is None):
        return 202, None

    if method == "initialize":
        return 200, {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "hub-mcp", "version": "1.0.0"},
            },
        }

    if method == "ping":
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": {"tools": HUB_MCP_TOOLS}}

    if method == "tools/call":
        tool_name = str(params.get("name") or "").strip()
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        try:
            result = await execute_mcp_tool(tool_name, args)
            return 200, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [
                        {"type": "text", "text": json.dumps(result, ensure_ascii=False, indent=2)}
                    ],
                    "isError": False,
                },
            }
        except Exception as exc:
            return 200, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": str(exc)}],
                    "isError": True,
                },
            }

    return 400, {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def _run_cli_register(cmd: list[str]) -> tuple[bool, str]:
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            **hidden_subprocess_kwargs(),
        )
        out = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
        return proc.returncode == 0, (out[-400:] if out else f"exit={proc.returncode}")
    except Exception as exc:
        return False, str(exc)


def register_hub_mcp_in_clis(mcp_url: Optional[str] = None) -> dict[str, Any]:
    url = (mcp_url or get_hub_mcp_url()).strip()
    agy_bin = resolve_agy_bin()
    codex_bin = resolve_codex_bin()
    claude_bin = resolve_claude_bin()

    if agy_bin:
        agy_ok, agy_detail = _run_cli_register(
            [agy_bin, "mcp", "add", "--type", "http", "hub-mcp", url]
        )
        agy_info = {"installed": True, "ok": agy_ok, "detail": agy_detail}
    else:
        agy_info = {"installed": False, "ok": False, "detail": "未检测到 agy CLI"}

    if codex_bin:
        # Remove existing entry first so re-registration stays idempotent when port changes
        _run_cli_register([codex_bin, "mcp", "remove", "hub-mcp"])
        codex_ok, codex_detail = _run_cli_register(
            [codex_bin, "mcp", "add", "hub-mcp", "--url", url]
        )
        codex_info = {"installed": True, "ok": codex_ok, "detail": codex_detail}
    else:
        codex_info = {"installed": False, "ok": False, "detail": "未检测到 codex CLI"}

    if claude_bin:
        _run_cli_register([claude_bin, "mcp", "remove", "--scope", "user", "hub-mcp"])
        claude_ok, claude_detail = _run_cli_register(
            [claude_bin, "mcp", "add", "--scope", "user", "--transport", "http", "hub-mcp", url]
        )
        claude_info = {"installed": True, "ok": claude_ok, "detail": claude_detail}
    else:
        claude_info = {"installed": False, "ok": False, "detail": "未检测到 claude CLI"}

    port_warning = ""
    if ":18420/" not in url:
        port_warning = (
            f"注意：当前运行在备用端口（{url}），而非默认 18420；"
            "建议关闭旧窗口并在默认端口重启后再点一次注册。"
        )
    return {
        "mcp_url": url,
        "agy": agy_info,
        "codex": codex_info,
        "claude": claude_info,
        "port_warning": port_warning,
    }
