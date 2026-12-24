from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


EngineType = Literal["codex", "antigravity", "claude_code", "workbuddy", "openai_compat", "mock"]
EffortType = Literal["minimal", "none", "low", "medium", "high", "xhigh", "max", "ultra"]
ChannelType = Literal["group", "dm"]
SandboxModeType = Literal["local_worktree", "docker_sandbox", "remote_sandbox"]
TaskStatusType = Literal["todo", "running", "in_review", "done", "blocked"]
MemoryCategory = Literal["style", "workflow", "tech", "taboo", "general"]
IntegrationProvider = Literal["feishu", "slack", "discord"]
AutonomyLevelType = Literal["strict", "balanced", "autonomous"]
EffortPolicyType = Literal["auto", "manual"]
MissionStatusType = Literal["planning", "running", "waiting_boss", "paused", "completed", "failed", "stopped"]
CheckpointKindType = Literal["plan_approval", "task_checkpoint", "decision", "circuit_breaker", "final_delivery"]
CheckpointStatusType = Literal["pending", "resolved", "dismissed"]
DeliverableType = Literal["code", "doc", "both"]
ReportStyleType = Literal["concise", "detailed", "executive"]


class AgentBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    role_title: str = Field(..., min_length=1, max_length=80)
    avatar_color: str = "#3370ff"
    avatar_url: str = ""
    system_prompt: str = Field(..., min_length=1)
    engine: EngineType = "codex"
    model: str = ""
    reasoning_effort: EffortType = "low"
    can_execute_code: bool = False
    allow_native_skills: bool = True
    enabled_skills: list[str] = Field(default_factory=list)
    enabled_plugins: list[str] = Field(default_factory=list)


class AgentCreate(AgentBase):
    pass


class AgentUpdate(BaseModel):
    name: Optional[str] = None
    role_title: Optional[str] = None
    avatar_color: Optional[str] = None
    avatar_url: Optional[str] = None
    system_prompt: Optional[str] = None
    engine: Optional[EngineType] = None
    model: Optional[str] = None
    reasoning_effort: Optional[EffortType] = None
    can_execute_code: Optional[bool] = None
    allow_native_skills: Optional[bool] = None
    enabled_skills: Optional[list[str]] = None
    enabled_plugins: Optional[list[str]] = None


class AgentOut(AgentBase):
    id: str
    created_at: str


class AvatarUploadRequest(BaseModel):
    data_url: str = Field(..., min_length=10)


class QualityGate(BaseModel):
    level: str = "L1"
    name: str
    command: str


class ChannelCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    description: str = ""
    max_rounds: int = Field(default=4, ge=1, le=20)
    window_size: int = Field(default=10, ge=4, le=40)
    workspace_path: str = ""
    github_url: str = ""
    drive_sync_path: str = ""
    sandbox_mode: SandboxModeType = "local_worktree"
    sandbox_image: str = "python:3.12-slim"
    sandbox_endpoint: str = ""
    archived: bool = False
    quality_gates: list[QualityGate] = Field(default_factory=list)
    member_agent_ids: list[str] = Field(default_factory=list)


class ChannelUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    max_rounds: Optional[int] = Field(default=None, ge=1, le=20)
    window_size: Optional[int] = Field(default=None, ge=4, le=40)
    workspace_path: Optional[str] = None
    github_url: Optional[str] = None
    drive_sync_path: Optional[str] = None
    sandbox_mode: Optional[SandboxModeType] = None
    sandbox_image: Optional[str] = None
    sandbox_endpoint: Optional[str] = None
    archived: Optional[bool] = None
    quality_gates: Optional[list[QualityGate]] = None
    member_agent_ids: Optional[list[str]] = None


class ChannelOut(BaseModel):
    id: str
    name: str
    type: ChannelType
    dm_agent_id: Optional[str] = None
    description: str
    max_rounds: int
    window_size: int
    rolling_summary: str
    workspace_path: str
    github_url: str
    drive_sync_path: str
    sandbox_mode: SandboxModeType = "local_worktree"
    sandbox_image: str = "python:3.12-slim"
    sandbox_endpoint: str = ""
    archived: bool = False
    quality_gates: list[QualityGate] = Field(default_factory=list)
    member_agent_ids: list[str]
    created_at: str


class SpecUpdateRequest(BaseModel):
    content: str


class SpecAppendRequest(BaseModel):
    text: str = Field(..., min_length=1)
    sender_name: str = ""


class SendMessageRequest(BaseModel):
    content: str = Field(..., min_length=1)
    override_agent_id: Optional[str] = None
    override_engine: Optional[EngineType] = None
    override_model: Optional[str] = None
    override_effort: Optional[EffortType] = None
    max_rounds: Optional[int] = Field(default=None, ge=1, le=20)
    image_paths: list[str] = Field(default_factory=list)
    interrupt: bool = False


class RetryMessageRequest(BaseModel):
    override_engine: Optional[EngineType] = None
    override_model: Optional[str] = None
    override_effort: Optional[EffortType] = None


class AttachmentUploadRequest(BaseModel):
    data_url: str = Field(..., min_length=10)
    filename: str = "image.png"


class WorkspaceFileUploadRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=180)
    data_base64: str = Field(..., min_length=1)


class MessageOut(BaseModel):
    id: int
    channel_id: str
    sender_type: Literal["user", "agent", "system"]
    sender_id: str
    sender_name: str
    content: str
    model_used: str = ""
    effort_used: str = ""
    est_input_tokens: int = 0
    est_output_tokens: int = 0
    cache_read_tokens: int = 0
    is_pinned: bool = False
    meta: dict = Field(default_factory=dict)
    task_id: Optional[str] = None
    created_at: str


class TaskCreate(BaseModel):
    channel_id: str
    title: str = Field(..., min_length=1, max_length=140)
    description: str = ""
    assigned_by_agent_id: str = "user"
    assigned_to_agent_id: str
    depends_on: list[str] = Field(default_factory=list)
    auto_run: bool = False


class RaceCreate(BaseModel):
    channel_id: str
    title: str = Field(min_length=1, max_length=128)
    description: str = ""
    agent_a: str
    agent_b: str


class TaskDepsUpdateRequest(BaseModel):
    depends_on: list[str] = Field(default_factory=list)


class TaskRunRequest(BaseModel):
    override_model: Optional[str] = None
    override_effort: Optional[EffortType] = None
    persistent_mode: bool = False
    max_iterations: int = Field(default=5, ge=1, le=12)
    force: bool = False


class DiffCommentItem(BaseModel):
    file: str = Field(..., min_length=1, max_length=260)
    line: int = Field(default=1, ge=0)
    side: Literal["new", "old", "file"] = "new"
    code_snippet: str = ""
    comment: str = Field(..., min_length=1, max_length=2000)
    resolved: bool = False
    created_at: str = ""


class TaskReviewRequest(BaseModel):
    candidate_sha: str | None = None
    action: Literal["approve", "approve_merge", "reject"]
    reviewer_id: str = "user"
    comment: str = ""
    comments: list[DiffCommentItem] = Field(default_factory=list)
    auto_rerun: bool = False


class TaskCrossReviewRequest(BaseModel):
    reviewer_agent_id: str = "qa"


class TaskOut(BaseModel):
    id: str
    channel_id: str
    title: str
    description: str
    assigned_by_agent_id: str
    assigned_to_agent_id: str
    status: TaskStatusType
    candidate_sha: str = ""
    target_branch: str = ""
    base_sha: str = ""
    race_group_id: str = ""
    race_slot: str = ""
    race_outcome: str = ""
    branch_name: str
    worktree_path: str
    git_diff: str
    cli_logs: str
    engine_used: str
    model_used: str
    effort_used: str
    gate_results: list[dict] = Field(default_factory=list)
    handoff: dict = Field(default_factory=dict)
    depends_on: list[str] = Field(default_factory=list)
    review_comments: list[dict] = Field(default_factory=list)
    mission_id: str = ""
    requires_boss_review: bool = False
    planned_effort: str = ""
    reject_count: int = 0
    handoff_count: int = 0
    deliverable_type: str = "code"
    created_at: str
    updated_at: str


class MergePreflightOut(BaseModel):
    ok: bool
    can_merge: bool
    base_branch: str
    branch_name: str
    conflicts: list[str] = Field(default_factory=list)
    uncommitted_files: list[str] = Field(default_factory=list)
    summary: str
    raw_output: str = ""


class MemoryCreate(BaseModel):
    category: MemoryCategory = "general"
    content: str = Field(..., min_length=1, max_length=500)
    agent_id: str = ""
    pinned: bool = False
    confidence: float = Field(default=0.9, ge=0.0, le=1.0)


class MemoryUpdate(BaseModel):
    category: Optional[MemoryCategory] = None
    content: Optional[str] = None
    pinned: Optional[bool] = None
    confidence: Optional[float] = None


class MemoryOut(BaseModel):
    id: str
    category: MemoryCategory
    content: str
    source_channel_id: str
    agent_id: str = ""
    confidence: float
    pinned: bool
    updated_at: str


class SessionOut(BaseModel):
    channel_id: str
    agent_id: str
    engine: str
    scope: str = "chat"
    session_id: str
    last_synced_msg_id: int
    last_cum_input_tokens: int = 0
    last_cum_output_tokens: int = 0
    last_cum_cache_read_tokens: int = 0
    last_turn_input_tokens: int = 0
    updated_at: str


class SkillOut(BaseModel):
    id: str
    name: str
    description: str
    source: str
    plugin_name: str = ""
    path: str


class PluginOut(BaseModel):
    id: str
    name: str
    description: str
    path: str
    skills: list[str]
    mcp_servers: list[str]


class IntegrationCreate(BaseModel):
    provider: IntegrationProvider = "feishu"
    name: str = Field(..., min_length=1, max_length=80)
    webhook_url: str = ""
    enabled: bool = True
    notify_on_task_done: bool = True
    notify_on_approval: bool = True
    notify_on_round_end: bool = False
    default_channel_id: str = "proj-demo"


class IntegrationUpdate(BaseModel):
    name: Optional[str] = None
    webhook_url: Optional[str] = None
    enabled: Optional[bool] = None
    notify_on_task_done: Optional[bool] = None
    notify_on_approval: Optional[bool] = None
    notify_on_round_end: Optional[bool] = None
    default_channel_id: Optional[str] = None


class IntegrationOut(IntegrationCreate):
    id: str
    updated_at: str


class BudgetUpdate(BaseModel):
    daily_token_budget: int = Field(..., ge=1000, le=50000000)


class OrchestratorConfig(BaseModel):
    mode: Literal["rule_based", "llm"] = "rule_based"
    engine: EngineType = "antigravity"
    model: str = "gemini-pro-orchestrator-neon"
    reasoning_effort: EffortType = "low"


# ---- Phase 2: Chief of Staff (Autonomous Mission Supervision) ----

class CheckpointOption(BaseModel):
    id: str = Field(..., min_length=1, max_length=60)
    label: str = Field(..., min_length=1, max_length=120)
    description: str = ""
    recommended: bool = False


class ManagerBotCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    title: str = Field(default="总经理助理 · 总控", max_length=80)
    avatar_color: str = "#3370FF"
    avatar_url: str = "emoji:🧭"
    engine: EngineType = "antigravity"
    model: str = ""
    reasoning_effort: EffortType = "low"
    persona_prompt: str = Field(default="", max_length=4000)
    plan_prompt_override: str = Field(default="", max_length=8000)
    review_prompt_override: str = Field(default="", max_length=8000)
    pivot_prompt_override: str = Field(default="", max_length=8000)
    report_style: ReportStyleType = "concise"
    default_autonomy_level: AutonomyLevelType = "balanced"
    default_effort_policy: EffortPolicyType = "auto"
    default_effort_ceiling: EffortType = "high"
    default_manual_effort: EffortType = "medium"
    default_max_reject_per_task: int = Field(default=2, ge=0, le=6)
    default_auto_handoff: bool = True
    default_token_budget: int = Field(default=150000, ge=5000, le=20000000)
    default_max_cycles: int = Field(default=12, ge=1, le=50)
    subordinate_agent_ids: list[str] = Field(default_factory=list)
    default_channel_id: str = ""


class ManagerBotUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=60)
    title: Optional[str] = Field(default=None, max_length=80)
    avatar_color: Optional[str] = None
    avatar_url: Optional[str] = None
    engine: Optional[EngineType] = None
    model: Optional[str] = None
    reasoning_effort: Optional[EffortType] = None
    persona_prompt: Optional[str] = Field(default=None, max_length=4000)
    plan_prompt_override: Optional[str] = Field(default=None, max_length=8000)
    review_prompt_override: Optional[str] = Field(default=None, max_length=8000)
    pivot_prompt_override: Optional[str] = Field(default=None, max_length=8000)
    report_style: Optional[ReportStyleType] = None
    default_autonomy_level: Optional[AutonomyLevelType] = None
    default_effort_policy: Optional[EffortPolicyType] = None
    default_effort_ceiling: Optional[EffortType] = None
    default_manual_effort: Optional[EffortType] = None
    default_max_reject_per_task: Optional[int] = Field(default=None, ge=0, le=6)
    default_auto_handoff: Optional[bool] = None
    default_token_budget: Optional[int] = Field(default=None, ge=5000, le=20000000)
    default_max_cycles: Optional[int] = Field(default=None, ge=1, le=50)
    subordinate_agent_ids: Optional[list[str]] = None
    default_channel_id: Optional[str] = None


class ManagerBotOut(ManagerBotCreate):
    id: str
    created_at: str
    updated_at: str
    active_missions_count: int = 0
    total_missions_count: int = 0
    pending_checkpoints_count: int = 0


class ManagerBotPromptDefaultsOut(BaseModel):
    persona_prompt: str
    plan_prompt: str
    review_prompt: str
    pivot_prompt: str


class MissionCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    goal: str = Field(..., min_length=1, max_length=6000)
    chief_agent_id: str = ""
    manager_bot_id: Optional[str] = None
    chief_model_override: str = ""
    chief_effort_override: Optional[EffortType] = None
    channel_id: Optional[str] = None
    create_new_channel: bool = False
    new_channel_name: str = ""
    member_agent_ids: list[str] = Field(default_factory=list)
    workspace_path: str = ""
    autonomy_level: AutonomyLevelType = "balanced"
    effort_policy: EffortPolicyType = "auto"
    effort_ceiling: EffortType = "high"
    manual_effort: EffortType = "medium"
    max_reject_per_task: int = Field(default=2, ge=0, le=6)
    auto_handoff: bool = True
    token_budget: int = Field(default=150000, ge=5000, le=20000000)
    max_cycles: int = Field(default=12, ge=1, le=50)
    auto_start: bool = True


class MissionUpdateRequest(BaseModel):
    autonomy_level: Optional[AutonomyLevelType] = None
    effort_policy: Optional[EffortPolicyType] = None
    effort_ceiling: Optional[EffortType] = None
    manual_effort: Optional[EffortType] = None
    max_reject_per_task: Optional[int] = Field(default=None, ge=0, le=6)
    auto_handoff: Optional[bool] = None
    token_budget: Optional[int] = Field(default=None, ge=5000, le=20000000)
    chief_model_override: Optional[str] = None
    chief_effort_override: Optional[EffortType | Literal[""]] = None


class CheckpointResolveRequest(BaseModel):
    selected_option_id: str = Field(..., min_length=1, max_length=60)
    boss_note: str = ""
    remember_preference: bool = False
    preference_text: str = ""


class MissionPivotRequest(BaseModel):
    instruction: str = Field(..., min_length=1, max_length=4000)
    auto_resume: bool = True


class MissionCheckpointOut(BaseModel):
    id: str
    mission_id: str
    channel_id: str
    task_id: str = ""
    kind: CheckpointKindType
    title: str
    summary: str = ""
    options: list[CheckpointOption] = Field(default_factory=list)
    blocking: bool = True
    status: CheckpointStatusType = "pending"
    selected_option_id: str = ""
    boss_note: str = ""
    remember_preference: bool = False
    created_at: str
    resolved_at: str = ""


class MissionEventOut(BaseModel):
    id: int
    mission_id: str
    channel_id: str
    task_id: str = ""
    event_type: str
    actor: str = "chief"
    title: str
    detail: str = ""
    meta: dict = Field(default_factory=dict)
    created_at: str


class MissionOut(BaseModel):
    id: str
    channel_id: str
    title: str
    goal: str
    chief_agent_id: str
    manager_bot_id: str = ""
    chief_model_override: str = ""
    chief_effort_override: str = ""
    autonomy_level: AutonomyLevelType = "balanced"
    effort_policy: EffortPolicyType = "auto"
    effort_ceiling: EffortType = "high"
    manual_effort: EffortType = "medium"
    max_reject_per_task: int = 2
    auto_handoff: bool = True
    token_budget: int = 150000
    tokens_used: int = 0
    cycles_done: int = 0
    max_cycles: int = 12
    status: MissionStatusType = "planning"
    plan_summary: str = ""
    digest_md: str = ""
    last_error: str = ""
    created_at: str
    updated_at: str
    pending_checkpoints: int = 0
    tasks_total: int = 0
    tasks_done: int = 0


class MissionDetailOut(MissionOut):
    tasks: list[TaskOut] = Field(default_factory=list)
    checkpoints: list[MissionCheckpointOut] = Field(default_factory=list)
    events: list[MissionEventOut] = Field(default_factory=list)
