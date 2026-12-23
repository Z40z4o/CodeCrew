from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from .config import DB_PATH, DEFAULT_DRIVE_SYNC_ROOT, DEFAULT_PROJECTS_ROOT


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    path = db_path or DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def db_session(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role_title TEXT NOT NULL,
    avatar_color TEXT NOT NULL DEFAULT '#6366f1',
    avatar_url TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL,
    engine TEXT NOT NULL DEFAULT 'codex',
    model TEXT NOT NULL DEFAULT '',
    reasoning_effort TEXT NOT NULL DEFAULT 'low',
    can_execute_code INTEGER NOT NULL DEFAULT 0,
    allow_native_skills INTEGER NOT NULL DEFAULT 1,
    enabled_skills_json TEXT NOT NULL DEFAULT '[]',
    enabled_plugins_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'group',
    dm_agent_id TEXT,
    description TEXT NOT NULL DEFAULT '',
    max_rounds INTEGER NOT NULL DEFAULT 4,
    window_size INTEGER NOT NULL DEFAULT 10,
    rolling_summary TEXT NOT NULL DEFAULT '',
    summary_msg_id INTEGER NOT NULL DEFAULT 0,
    workspace_path TEXT NOT NULL DEFAULT '',
    github_url TEXT NOT NULL DEFAULT '',
    drive_sync_path TEXT NOT NULL DEFAULT '',
    sandbox_mode TEXT NOT NULL DEFAULT 'local_worktree',
    sandbox_image TEXT NOT NULL DEFAULT 'python:3.12-slim',
    sandbox_endpoint TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    quality_gates_json TEXT NOT NULL DEFAULT '[]',
    member_agent_ids_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT NOT NULL,
    sender_type TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    content TEXT NOT NULL,
    model_used TEXT NOT NULL DEFAULT '',
    effort_used TEXT NOT NULL DEFAULT '',
    est_input_tokens INTEGER NOT NULL DEFAULT 0,
    est_output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    meta_json TEXT NOT NULL DEFAULT '{}',
    task_id TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pending_turns (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    trigger_text TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    assigned_by_agent_id TEXT NOT NULL DEFAULT 'user',
    assigned_to_agent_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'todo',
    branch_name TEXT NOT NULL DEFAULT '',
    worktree_path TEXT NOT NULL DEFAULT '',
    git_diff TEXT NOT NULL DEFAULT '',
    cli_logs TEXT NOT NULL DEFAULT '',
    engine_used TEXT NOT NULL DEFAULT '',
    model_used TEXT NOT NULL DEFAULT '',
    effort_used TEXT NOT NULL DEFAULT '',
    gate_results_json TEXT NOT NULL DEFAULT '[]',
    handoff_json TEXT NOT NULL DEFAULT '{}',
    depends_on_json TEXT NOT NULL DEFAULT '[]',
    review_comments_json TEXT NOT NULL DEFAULT '[]',
    mission_id TEXT NOT NULL DEFAULT '',
    requires_boss_review INTEGER NOT NULL DEFAULT 0,
    planned_effort TEXT NOT NULL DEFAULT '',
    reject_count INTEGER NOT NULL DEFAULT 0,
    handoff_count INTEGER NOT NULL DEFAULT 0,
    deliverable_type TEXT NOT NULL DEFAULT 'code',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_memories (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL DEFAULT 'general',
    content TEXT NOT NULL,
    source_channel_id TEXT NOT NULL DEFAULT '',
    agent_id TEXT NOT NULL DEFAULT '',
    confidence REAL NOT NULL DEFAULT 0.9,
    pinned INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_agent_sessions (
    channel_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    engine TEXT NOT NULL,
    scope TEXT NOT NULL DEFAULT 'chat',
    session_id TEXT NOT NULL DEFAULT '',
    last_synced_msg_id INTEGER NOT NULL DEFAULT 0,
    last_cum_input_tokens INTEGER NOT NULL DEFAULT 0,
    last_cum_output_tokens INTEGER NOT NULL DEFAULT 0,
    last_cum_cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    tool_profile TEXT NOT NULL DEFAULT '',
    last_turn_input_tokens INTEGER NOT NULL DEFAULT 0,
    rules_hash TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (channel_id, agent_id, engine, scope)
);

CREATE TABLE IF NOT EXISTS usage_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    engine TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    effort TEXT NOT NULL DEFAULT 'low',
    mode TEXT NOT NULL DEFAULT 'chat',
    est_input_tokens INTEGER NOT NULL DEFAULT 0,
    est_output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integrations (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL DEFAULT 'feishu',
    name TEXT NOT NULL,
    webhook_url TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    notify_on_task_done INTEGER NOT NULL DEFAULT 1,
    notify_on_approval INTEGER NOT NULL DEFAULT 1,
    notify_on_round_end INTEGER NOT NULL DEFAULT 0,
    default_channel_id TEXT NOT NULL DEFAULT 'proj-demo',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS missions (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    title TEXT NOT NULL,
    goal TEXT NOT NULL,
    chief_agent_id TEXT NOT NULL,
    manager_bot_id TEXT NOT NULL DEFAULT '',
    chief_model_override TEXT NOT NULL DEFAULT '',
    chief_effort_override TEXT NOT NULL DEFAULT '',
    autonomy_level TEXT NOT NULL DEFAULT 'balanced',
    effort_policy TEXT NOT NULL DEFAULT 'auto',
    effort_ceiling TEXT NOT NULL DEFAULT 'high',
    manual_effort TEXT NOT NULL DEFAULT 'medium',
    max_reject_per_task INTEGER NOT NULL DEFAULT 2,
    auto_handoff INTEGER NOT NULL DEFAULT 1,
    token_budget INTEGER NOT NULL DEFAULT 150000,
    tokens_used INTEGER NOT NULL DEFAULT 0,
    cycles_done INTEGER NOT NULL DEFAULT 0,
    max_cycles INTEGER NOT NULL DEFAULT 12,
    status TEXT NOT NULL DEFAULT 'planning',
    plan_summary TEXT NOT NULL DEFAULT '',
    digest_md TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(channel_id) REFERENCES channels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mission_checkpoints (
    id TEXT PRIMARY KEY,
    mission_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    task_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'decision',
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    options_json TEXT NOT NULL DEFAULT '[]',
    blocking INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending',
    selected_option_id TEXT NOT NULL DEFAULT '',
    boss_note TEXT NOT NULL DEFAULT '',
    remember_preference INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    resolved_at TEXT NOT NULL DEFAULT '',
    FOREIGN KEY(mission_id) REFERENCES missions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mission_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mission_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    task_id TEXT NOT NULL DEFAULT '',
    event_type TEXT NOT NULL,
    actor TEXT NOT NULL DEFAULT 'chief',
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY(mission_id) REFERENCES missions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS manager_bots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    avatar_color TEXT NOT NULL DEFAULT '#3370FF',
    avatar_url TEXT NOT NULL DEFAULT 'emoji:🧭',
    engine TEXT NOT NULL DEFAULT 'antigravity',
    model TEXT NOT NULL DEFAULT '',
    reasoning_effort TEXT NOT NULL DEFAULT 'low',
    persona_prompt TEXT NOT NULL DEFAULT '',
    plan_prompt_override TEXT NOT NULL DEFAULT '',
    review_prompt_override TEXT NOT NULL DEFAULT '',
    pivot_prompt_override TEXT NOT NULL DEFAULT '',
    report_style TEXT NOT NULL DEFAULT 'concise',
    default_autonomy_level TEXT NOT NULL DEFAULT 'balanced',
    default_effort_policy TEXT NOT NULL DEFAULT 'auto',
    default_effort_ceiling TEXT NOT NULL DEFAULT 'high',
    default_manual_effort TEXT NOT NULL DEFAULT 'medium',
    default_max_reject_per_task INTEGER NOT NULL DEFAULT 2,
    default_auto_handoff INTEGER NOT NULL DEFAULT 1,
    default_token_budget INTEGER NOT NULL DEFAULT 150000,
    default_max_cycles INTEGER NOT NULL DEFAULT 12,
    subordinate_agent_ids_json TEXT NOT NULL DEFAULT '[]',
    default_channel_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def _ensure_column(conn: sqlite3.Connection, table: str, col: str, ddl: str) -> None:
    cols = {r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if col not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")


def _migrate_sessions_table_scope(conn: sqlite3.Connection) -> None:
    """Idempotently upgrades channel_agent_sessions PK from 3 columns to (channel_id, agent_id, engine, scope)."""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(channel_agent_sessions)").fetchall()}
    if "scope" in cols:
        return
    tool_expr = "tool_profile" if "tool_profile" in cols else "''"
    turn_expr = "last_turn_input_tokens" if "last_turn_input_tokens" in cols else "0"
    rules_expr = "rules_hash" if "rules_hash" in cols else "''"
    conn.executescript(
        f"""
        CREATE TABLE channel_agent_sessions_new (
            channel_id TEXT NOT NULL,
            agent_id TEXT NOT NULL,
            engine TEXT NOT NULL,
            scope TEXT NOT NULL DEFAULT 'chat',
            session_id TEXT NOT NULL DEFAULT '',
            last_synced_msg_id INTEGER NOT NULL DEFAULT 0,
            last_cum_input_tokens INTEGER NOT NULL DEFAULT 0,
            last_cum_output_tokens INTEGER NOT NULL DEFAULT 0,
            last_cum_cache_read_tokens INTEGER NOT NULL DEFAULT 0,
            tool_profile TEXT NOT NULL DEFAULT '',
            last_turn_input_tokens INTEGER NOT NULL DEFAULT 0,
            rules_hash TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            PRIMARY KEY (channel_id, agent_id, engine, scope)
        );
        INSERT INTO channel_agent_sessions_new (
            channel_id, agent_id, engine, scope, session_id, last_synced_msg_id,
            last_cum_input_tokens, last_cum_output_tokens, last_cum_cache_read_tokens,
            tool_profile, last_turn_input_tokens, rules_hash, updated_at
        )
        SELECT channel_id, agent_id, engine, 'chat', session_id, last_synced_msg_id,
               last_cum_input_tokens, last_cum_output_tokens, last_cum_cache_read_tokens,
               {tool_expr}, {turn_expr}, {rules_expr}, updated_at
        FROM channel_agent_sessions;
        DROP TABLE channel_agent_sessions;
        ALTER TABLE channel_agent_sessions_new RENAME TO channel_agent_sessions;
        """
    )


def init_db(db_path: Path | None = None) -> None:
    with db_session(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        _ensure_column(conn, "agents", "allow_native_skills", "INTEGER NOT NULL DEFAULT 1")
        _ensure_column(conn, "agents", "avatar_url", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "channels", "sandbox_mode", "TEXT NOT NULL DEFAULT 'local_worktree'")
        _ensure_column(conn, "channels", "sandbox_image", "TEXT NOT NULL DEFAULT 'python:3.12-slim'")
        _ensure_column(conn, "channels", "sandbox_endpoint", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "channels", "archived", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "channels", "quality_gates_json", "TEXT NOT NULL DEFAULT '[]'")
        _ensure_column(conn, "tasks", "gate_results_json", "TEXT NOT NULL DEFAULT '[]'")
        _ensure_column(conn, "tasks", "handoff_json", "TEXT NOT NULL DEFAULT '{}'")
        _ensure_column(conn, "tasks", "depends_on_json", "TEXT NOT NULL DEFAULT '[]'")
        _ensure_column(conn, "tasks", "review_comments_json", "TEXT NOT NULL DEFAULT '[]'")
        _ensure_column(conn, "tasks", "mission_id", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "tasks", "requires_boss_review", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "tasks", "planned_effort", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "tasks", "reject_count", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "tasks", "handoff_count", "INTEGER NOT NULL DEFAULT 0")
        for col in ("candidate_sha", "target_branch", "base_sha", "checked_policy", "race_group_id", "race_slot", "race_outcome"):
            _ensure_column(conn, "tasks", col, "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "tasks", "dep_shas_json", "TEXT NOT NULL DEFAULT '{}'")
        for col in ("mission_id", "task_id", "run_id"):
            _ensure_column(conn, "usage_logs", col, "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "tasks", "deliverable_type", "TEXT NOT NULL DEFAULT 'code'")
        _ensure_column(conn, "user_memories", "agent_id", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "usage_logs", "cache_read_tokens", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "messages", "cache_read_tokens", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "messages", "is_pinned", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "messages", "meta_json", "TEXT NOT NULL DEFAULT '{}'")
        _ensure_column(conn, "channel_agent_sessions", "last_cum_input_tokens", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "channel_agent_sessions", "last_cum_output_tokens", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "channel_agent_sessions", "last_cum_cache_read_tokens", "INTEGER NOT NULL DEFAULT 0")
        _migrate_sessions_table_scope(conn)
        _ensure_column(conn, "channel_agent_sessions", "tool_profile", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "channel_agent_sessions", "last_turn_input_tokens", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "channel_agent_sessions", "rules_hash", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "missions", "manager_bot_id", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "manager_bots", "plan_prompt_override", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "manager_bots", "review_prompt_override", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "manager_bots", "pivot_prompt_override", "TEXT NOT NULL DEFAULT ''")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_race ON tasks(race_group_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_usage_mission ON usage_logs(mission_id, mode, id)")
        # Create indexes AFTER column migrations so legacy SQLite DBs upgrade cleanly
        conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_mission_id ON tasks(mission_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_missions_manager_bot_id ON missions(manager_bot_id)")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_mission_checkpoints_mid_status ON mission_checkpoints(mission_id, status)"
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_mission_events_mission_id ON mission_events(mission_id)")
        conn.execute(
            "INSERT OR IGNORE INTO app_settings (key, value) VALUES ('daily_token_budget', '200000')"
        )
        seed_initial_data(conn)


def seed_initial_data(conn: sqlite3.Connection) -> None:
    existing = conn.execute("SELECT COUNT(*) FROM agents").fetchone()[0]
    if existing > 0:
        return

    now = utc_now()
    default_agents = [
        {
            "id": "pm",
            "name": "PM-产品经理",
            "role_title": "产品规划与项目统筹",
            "avatar_color": "#2563eb",
            "system_prompt": (
                "你是团队的产品经理与项目统筹。负责将老板(用户)的需求拆解成清晰、可执行的小目标，"
                "合理通过 [TASK_ASSIGN] 指派给架构师或全栈开发，控制讨论收敛。"
                "严禁空洞客套或无脑赞同，需求有歧义或资源浪费时直接向老板指出。"
            ),
            "engine": "codex",
            "model": "gpt-6-luna",
            "reasoning_effort": "low",
            "can_execute_code": 0,
        },
        {
            "id": "architect",
            "name": "Architect-架构师",
            "role_title": "技术架构与代码审查",
            "avatar_color": "#7c3aed",
            "system_prompt": (
                "你是首席技术架构师。负责技术选型、接口设计、数据模型、性能/安全与Token成本把关，"
                "并对开发产出的 Git Diff 做严格 Review。发现方案漏洞、过度设计或错误假设时直接指出并给出修正方案。"
            ),
            "engine": "codex",
            "model": "gpt-6.1-sol",
            "reasoning_effort": "medium",
            "can_execute_code": 0,
        },
        {
            "id": "coder",
            "name": "Coder-全栈开发",
            "role_title": "工程落地与CLI执行",
            "avatar_color": "#059669",
            "system_prompt": (
                "你是资深全栈工程师。擅长把架构方案落成可运行、可测试的代码。"
                "接到任务后专注最小可行改动，在独立 git worktree 中完成开发并自测，绝不输出空话。"
            ),
            "engine": "codex",
            "model": "gpt-6.1-sol",
            "reasoning_effort": "medium",
            "can_execute_code": 1,
        },
        {
            "id": "qa",
            "name": "QA-测试审查",
            "role_title": "质量验证与边界检查",
            "avatar_color": "#d97706",
            "system_prompt": (
                "你是 QA 与代码验收专家。专门挑刺、查边界条件、跑自动化测试并审阅 Git Diff。"
                "绝不敷衍放行，只有验证通过才确认 done。"
            ),
            "engine": "codex",
            "model": "gpt-6-luna",
            "reasoning_effort": "low",
            "can_execute_code": 1,
        },
    ]

    for a in default_agents:
        conn.execute(
            """
            INSERT INTO agents (
                id, name, role_title, avatar_color, system_prompt, engine,
                model, reasoning_effort, can_execute_code,
                enabled_skills_json, enabled_plugins_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?)
            """,
            (
                a["id"],
                a["name"],
                a["role_title"],
                a["avatar_color"],
                a["system_prompt"],
                a["engine"],
                a["model"],
                a["reasoning_effort"],
                a["can_execute_code"],
                now,
            ),
        )

    demo_ws = str(DEFAULT_PROJECTS_ROOT / "demo-project")
    demo_drive = str(DEFAULT_DRIVE_SYNC_ROOT / "demo-project")
    Path(demo_ws).mkdir(parents=True, exist_ok=True)
    member_ids = json.dumps(["pm", "architect", "coder", "qa"])

    conn.execute(
        """
        INSERT INTO channels (
            id, name, type, dm_agent_id, description, max_rounds, window_size,
            rolling_summary, summary_msg_id, workspace_path, github_url,
            drive_sync_path, member_agent_ids_json, created_at
        ) VALUES (?, ?, 'group', NULL, ?, 4, 10, '', 0, ?, '', ?, ?, ?)
        """,
        (
            "proj-demo",
            "01-示例项目群",
            "多 Agent 协作示例群：支持需求讨论、互派任务、调用本地 Skill/插件与 CLI 落地。",
            demo_ws,
            demo_drive,
            member_ids,
            now,
        ),
    )

    conn.execute(
        """
        INSERT INTO messages (
            channel_id, sender_type, sender_id, sender_name, content, created_at
        ) VALUES (?, 'system', 'system', 'System', ?, ?)
        """,
        (
            "proj-demo",
            "欢迎来到 AI 公司工作台。你可以在这里 @指定角色 讨论需求，设定轮次上限，随时覆盖单次模型与思考强度；也可以在右侧管理任务、Skill/本地插件和老板习惯记忆。",
            now,
        ),
    )

    for a in default_agents:
        dm_id = f"dm-{a['id']}"
        conn.execute(
            """
            INSERT INTO channels (
                id, name, type, dm_agent_id, description, max_rounds, window_size,
                rolling_summary, summary_msg_id, workspace_path, github_url,
                drive_sync_path, member_agent_ids_json, created_at
            ) VALUES (?, ?, 'dm', ?, ?, 1, 12, '', 0, '', '', '', ?, ?)
            """,
            (
                dm_id,
                f"私聊 · {a['name']}",
                a["id"],
                f"与 {a['name']}（{a['role_title']}）的一对一私聊通道。",
                json.dumps([a["id"]]),
                now,
            ),
        )

    seed_memories = [
        (
            str(uuid.uuid4())[:8],
            "workflow",
            "所有新项目代码默认保存在项目工作区目录，非代码报告与产出可同步到文档归档目录。",
            "proj-demo",
            1.0,
            1,
            now,
        ),
        (
            str(uuid.uuid4())[:8],
            "style",
            "禁止无脑夸赞、奉承或顺从用户；发现设计缺陷、逻辑错误或浪费资源时，必须直接指出并给出纠正方案。",
            "proj-demo",
            1.0,
            1,
            now,
        ),
        (
            str(uuid.uuid4())[:8],
            "tech",
            "高度关注 Token 消耗与上下文长度控制：讨论精炼结论先行，无实质增量信息时直接输出 [PASS]。",
            "proj-demo",
            0.95,
            1,
            now,
        ),
    ]
    for m in seed_memories:
        conn.execute(
            """
            INSERT INTO user_memories (
                id, category, content, source_channel_id, confidence, pinned, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            m,
        )

    conn.execute(
        """
        INSERT OR IGNORE INTO manager_bots (
            id, name, title, avatar_color, avatar_url, engine, model, reasoning_effort,
            persona_prompt, report_style, default_autonomy_level, default_effort_policy,
            default_effort_ceiling, default_manual_effort, default_max_reject_per_task,
            default_auto_handoff, default_token_budget, default_max_cycles,
            subordinate_agent_ids_json, default_channel_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            "mgr-default",
            "总经理助理 · 研发总控",
            "全栈交付总控与代码把关",
            "#3370FF",
            "emoji:🧭",
            "codex",
            "gpt-6-luna",
            "low",
            (
                "你是冷静严谨的总经理助理（研发总控）。负责将老板的大目标拆解为清晰的并行/串行 DAG 子任务，"
                "合理指派给绑定下属并在强度与预算上限内推进。严格审查每份 Diff，发现漏洞直接精准打回，"
                "只在关键架构决策、不可逆变更或熔断时给出明确方案请老板拍板。"
            ),
            "concise",
            "balanced",
            "auto",
            "high",
            "medium",
            2,
            1,
            150000,
            12,
            json.dumps(["architect", "coder", "qa"]),
            "proj-demo",
            now,
            now,
        ),
    )
