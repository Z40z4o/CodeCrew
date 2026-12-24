export type EngineType = "codex" | "antigravity" | "claude_code" | "workbuddy" | "openai_compat" | "mock";
export type EffortType = "minimal" | "none" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
export type ChannelType = "group" | "dm";
export type SandboxModeType = "local_worktree" | "docker_sandbox" | "remote_sandbox";
export type TaskStatusType = "todo" | "running" | "in_review" | "done" | "blocked";
export type MemoryCategory = "style" | "workflow" | "tech" | "taboo" | "general";
export type IntegrationProvider = "feishu" | "slack" | "discord";
export type AutonomyLevelType = "strict" | "balanced" | "autonomous";
export type EffortPolicyType = "auto" | "manual";
export type MissionStatusType =
  | "planning"
  | "running"
  | "waiting_boss"
  | "paused"
  | "completed"
  | "failed"
  | "stopped";
export type CheckpointKindType =
  | "plan_approval"
  | "task_checkpoint"
  | "decision"
  | "circuit_breaker"
  | "final_delivery";
export type CheckpointStatusType = "pending" | "resolved" | "dismissed";
export type ReportStyleType = "concise" | "detailed" | "executive";

export interface Agent {
  id: string;
  name: string;
  role_title: string;
  avatar_color: string;
  avatar_url?: string;
  system_prompt: string;
  engine: EngineType;
  model: string;
  reasoning_effort: EffortType;
  can_execute_code: boolean;
  allow_native_skills: boolean;
  enabled_skills: string[];
  enabled_plugins: string[];
  created_at: string;
}

export interface QualityGate {
  level: string;
  name: string;
  command: string;
}

export interface GateResultItem {
  level: string;
  name: string;
  command: string;
  ok: boolean;
  exit_code: number;
  duration_ms: number;
  snippet: string;
}

export interface HandoffPacket {
  input_tokens?: number;
  output_tokens?: number;
  cache_tokens?: number;
  duration_ms?: number;
  changed_files?: string[];
  verification?: string;
  risks?: string;
  next_action?: string;
}

export interface MergePreflightResult {
  ok: boolean;
  can_merge: boolean;
  base_branch: string;
  branch_name: string;
  conflicts: string[];
  uncommitted_files: string[];
  summary: string;
  raw_output?: string;
}

export interface StreamingPreview {
  channelId: string;
  agentId: string;
  agentName: string;
  content: string;
}

export interface Channel {
  id: string;
  name: string;
  type: ChannelType;
  dm_agent_id?: string | null;
  description: string;
  max_rounds: number;
  window_size: number;
  rolling_summary: string;
  workspace_path: string;
  github_url: string;
  drive_sync_path: string;
  sandbox_mode: SandboxModeType;
  sandbox_image: string;
  sandbox_endpoint: string;
  archived: boolean;
  quality_gates?: QualityGate[];
  member_agent_ids: string[];
  created_at: string;
}

export interface Message {
  id: number;
  channel_id: string;
  sender_type: "user" | "agent" | "system";
  sender_id: string;
  sender_name: string;
  content: string;
  model_used: string;
  effort_used: string;
  est_input_tokens: number;
  est_output_tokens: number;
  cache_read_tokens?: number;
  is_pinned?: boolean;
  meta?: Record<string, any>;
  task_id?: string | null;
  created_at: string;
  channel_name?: string;
}

export interface DiffCommentItem {
  file: string;
  line: number;
  side: "new" | "old" | "file";
  code_snippet?: string;
  comment: string;
  resolved?: boolean;
  created_at?: string;
}

export interface TaskItem {
  candidate_sha?: string;
  target_branch?: string;
  base_sha?: string;
  race_group_id?: string;
  race_slot?: string;
  race_outcome?: string;
  id: string;
  channel_id: string;
  title: string;
  description: string;
  assigned_by_agent_id: string;
  assigned_to_agent_id: string;
  status: TaskStatusType;
  branch_name: string;
  worktree_path: string;
  git_diff: string;
  cli_logs: string;
  engine_used: string;
  model_used: string;
  effort_used: string;
  gate_results?: GateResultItem[];
  handoff?: HandoffPacket;
  depends_on?: string[];
  review_comments?: DiffCommentItem[];
  mission_id?: string;
  requires_boss_review?: boolean;
  planned_effort?: string;
  reject_count?: number;
  handoff_count?: number;
  deliverable_type?: string;
  created_at: string;
  updated_at: string;
}

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  content: string;
  source_channel_id: string;
  agent_id: string;
  confidence: number;
  pinned: boolean;
  updated_at: string;
}

export interface SessionItem {
  channel_id: string;
  agent_id: string;
  engine: string;
  scope?: string;
  session_id: string;
  last_synced_msg_id: number;
  last_cum_input_tokens?: number;
  last_cum_output_tokens?: number;
  last_cum_cache_read_tokens?: number;
  last_turn_input_tokens?: number;
  updated_at: string;
}

export interface IntegrationItem {
  id: string;
  provider: IntegrationProvider;
  name: string;
  webhook_url: string;
  enabled: boolean;
  notify_on_task_done: boolean;
  notify_on_approval: boolean;
  notify_on_round_end: boolean;
  default_channel_id: string;
  updated_at: string;
}

export interface UsageSummary {
  totals: {
    calls: number;
    est_input_tokens: number;
    cache_read_tokens?: number;
    net_input_tokens?: number;
    est_output_tokens: number;
    total_duration_ms: number;
  };
  today_tokens: number;
  today_calls?: number;
  today_input?: number;
  today_output?: number;
  today_raw_tokens?: number;
  today_cache_read_tokens?: number;
  daily_token_budget: number;
  by_channel: Array<{
    channel_id: string;
    calls: number;
    est_total_tokens: number;
    cache_read_tokens?: number;
    net_total_tokens?: number;
  }>;
  by_agent: Array<{
    agent_id: string;
    calls: number;
    est_total_tokens: number;
    cache_read_tokens?: number;
    net_total_tokens?: number;
  }>;
}

export interface SystemHealth {
  codex_bin: string | null;
  codex_version?: string | null;
  codex_models?: string[];
  codex_model_efforts?: Record<string, EffortType[]>;
  agy_bin: string | null;
  agy_version?: string | null;
  agy_models?: string[];
  claude_bin?: string | null;
  claude_version?: string | null;
  claude_models?: string[];
  agy_sdk: boolean;
  docker?: { installed: boolean; version: string | null };
  default_projects_root?: string;
  default_drive_root?: string;
}

export interface OrchestratorConfig {
  mode: "rule_based" | "llm";
  engine: EngineType;
  model: string;
  reasoning_effort: EffortType;
}

export interface McpInfo {
  name: string;
  url: string;
  protocol_version: string;
  tools: Array<{
    name: string;
    description: string;
  }>;
}

export interface McpRegisterResult {
  mcp_url: string;
  agy: { installed: boolean; ok: boolean; detail: string };
  codex: { installed: boolean; ok: boolean; detail: string };
  claude?: { installed: boolean; ok: boolean; detail: string };
  port_warning?: string;
}

export interface CheckpointOption {
  id: string;
  label: string;
  description: string;
  recommended?: boolean;
}

export interface MissionCheckpoint {
  id: string;
  mission_id: string;
  channel_id: string;
  task_id: string;
  kind: CheckpointKindType;
  title: string;
  summary: string;
  options: CheckpointOption[];
  blocking: boolean;
  status: CheckpointStatusType;
  selected_option_id: string;
  boss_note: string;
  remember_preference: boolean;
  created_at: string;
  resolved_at: string;
}

export interface MissionEvent {
  id: number;
  mission_id: string;
  channel_id: string;
  task_id: string;
  event_type: string;
  actor: string;
  title: string;
  detail: string;
  meta: Record<string, any>;
  created_at: string;
}

export interface ManagerBot {
  id: string;
  name: string;
  title: string;
  avatar_color: string;
  avatar_url: string;
  engine: EngineType;
  model: string;
  reasoning_effort: EffortType;
  persona_prompt: string;
  plan_prompt_override?: string;
  review_prompt_override?: string;
  pivot_prompt_override?: string;
  report_style: ReportStyleType;
  default_autonomy_level: AutonomyLevelType;
  default_effort_policy: EffortPolicyType;
  default_effort_ceiling: EffortType;
  default_manual_effort: EffortType;
  default_max_reject_per_task: number;
  default_auto_handoff: boolean;
  default_token_budget: number;
  default_max_cycles: number;
  subordinate_agent_ids: string[];
  default_channel_id: string;
  created_at: string;
  updated_at: string;
  active_missions_count: number;
  total_missions_count: number;
  pending_checkpoints_count: number;
}

export interface ManagerBotPromptDefaults {
  persona_prompt: string;
  plan_prompt: string;
  review_prompt: string;
  pivot_prompt: string;
}

export interface MissionSummary {
  id: string;
  channel_id: string;
  title: string;
  goal: string;
  chief_agent_id: string;
  manager_bot_id?: string;
  chief_model_override: string;
  chief_effort_override: string;
  autonomy_level: AutonomyLevelType;
  effort_policy: EffortPolicyType;
  effort_ceiling: EffortType;
  manual_effort: EffortType;
  max_reject_per_task: number;
  auto_handoff: boolean;
  token_budget: number;
  tokens_used: number;
  cycles_done: number;
  max_cycles: number;
  status: MissionStatusType;
  plan_summary: string;
  digest_md: string;
  last_error: string;
  created_at: string;
  updated_at: string;
  pending_checkpoints: number;
  tasks_total: number;
  tasks_done: number;
}

export interface MissionDetail extends MissionSummary {
  tasks: TaskItem[];
  checkpoints: MissionCheckpoint[];
  events: MissionEvent[];
}
