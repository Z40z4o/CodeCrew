import type {
  Agent,
  AutonomyLevelType,
  Channel,
  DiffCommentItem,
  EffortPolicyType,
  EffortType,
  EngineType,
  IntegrationItem,
  IntegrationProvider,
  ManagerBot,
  ManagerBotPromptDefaults,
  McpInfo,
  McpRegisterResult,
  MemoryCategory,
  MemoryItem,
  MergePreflightResult,
  Message,
  MissionDetail,
  MissionSummary,
  OrchestratorConfig,
  ReportStyleType,
  SandboxModeType,
  SessionItem,
  SystemHealth,
  TaskItem,
  UsageSummary,
} from "./types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json();
}

export const api = {
  // Channels
  listChannels: () => req<Channel[]>("/api/channels"),
  createChannel: (payload: {
    name: string;
    description: string;
    max_rounds: number;
    window_size: number;
    workspace_path: string;
    github_url: string;
    drive_sync_path: string;
    sandbox_mode?: SandboxModeType;
    sandbox_image?: string;
    sandbox_endpoint?: string;
    member_agent_ids: string[];
  }) => req<Channel>("/api/channels", { method: "POST", body: JSON.stringify(payload) }),
  updateChannel: (id: string, payload: Partial<Channel>) =>
    req<Channel>(`/api/channels/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteChannel: (id: string) =>
    req<{ deleted: string }>(`/api/channels/${id}`, { method: "DELETE" }),
  listSessions: (channelId: string) => req<SessionItem[]>(`/api/channels/${channelId}/sessions`),
  resetSessions: (channelId: string, agentId?: string) =>
    req<{ reset_count: number }>(
      `/api/channels/${channelId}/sessions/reset${agentId ? `?agent_id=${encodeURIComponent(agentId)}` : ""}`,
      { method: "POST" }
    ),
  listMessages: (
    channelId: string,
    opts?: { limit?: number; beforeId?: number; aroundId?: number }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.limit) qs.set("limit", String(opts.limit));
    if (opts?.beforeId) qs.set("before_id", String(opts.beforeId));
    if (opts?.aroundId) qs.set("around_id", String(opts.aroundId));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return req<Message[]>(`/api/channels/${channelId}/messages${suffix}`);
  },
  sendMessage: (
    channelId: string,
    payload: {
      content: string;
      override_agent_id?: string | null;
      override_engine?: EngineType | null;
      override_model?: string | null;
      override_effort?: EffortType | null;
      max_rounds?: number | null;
      image_paths?: string[];
      interrupt?: boolean;
    }
  ) =>
    req<Message>(`/api/channels/${channelId}/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  togglePinMessage: (channelId: string, msgId: number) =>
    req<Message>(`/api/channels/${channelId}/messages/${msgId}/pin`, {
      method: "POST",
    }),
  retryFailedMessage: (
    channelId: string,
    msgId: number,
    payload?: {
      override_engine?: EngineType | null;
      override_model?: string | null;
      override_effort?: EffortType | null;
    },
    sync = false
  ) =>
    req<Message>(`/api/channels/${channelId}/messages/${msgId}/retry?sync=${sync ? "true" : "false"}`, {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  uploadWorkspaceFile: async (channelId: string, file: File) => {
    const res = await fetch(
      `/api/channels/${channelId}/workspace-upload?filename=${encodeURIComponent(file.name)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      }
    );
    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || `HTTP ${res.status}`);
    }
    return res.json() as Promise<{
      filename: string;
      rel_path: string;
      abs_path: string;
      size: number;
    }>;
  },
  deleteMessage: (channelId: string, msgId: number) =>
    req<{ deleted: number }>(`/api/channels/${channelId}/messages/${msgId}`, {
      method: "DELETE",
    }),
  clearMessages: (channelId: string) =>
    req<{ cleared: number }>(`/api/channels/${channelId}/messages`, {
      method: "DELETE",
    }),
  uploadAttachment: (channelId: string, data_url: string, filename = "image.png") =>
    req<{ id: string; filename: string; url: string; path: string }>(
      `/api/channels/${channelId}/attachments`,
      {
        method: "POST",
        body: JSON.stringify({ data_url, filename }),
      }
    ),
  stopChannel: (channelId: string) =>
    req<{ stopped: boolean }>(`/api/channels/${channelId}/stop`, { method: "POST" }),
  listArtifacts: (channelId: string) =>
    req<{
      workspace_path: string;
      github_url: string;
      drive_sync_path: string;
      workspace_files: Array<{ path: string; size: number }>;
      drive_files: Array<{ path: string; size: number }>;
    }>(`/api/channels/${channelId}/artifacts`),
  previewFile: (channelId: string, scope: "workspace" | "drive", path: string) =>
    req<{ path: string; scope: string; content: string }>(
      `/api/channels/${channelId}/file-preview?scope=${scope}&path=${encodeURIComponent(path)}`
    ),
  openFolder: (channelId: string, scope: "workspace" | "drive" = "workspace") =>
    req<{ opened: string }>(`/api/channels/${channelId}/open-folder?scope=${scope}`, {
      method: "POST",
    }),
  getSpec: (channelId: string) =>
    req<{ exists: boolean; path: string; content: string; updated_at: string }>(
      `/api/channels/${channelId}/spec`
    ),
  saveSpec: (channelId: string, content: string) =>
    req<{ exists: boolean; path: string; content: string; updated_at: string }>(
      `/api/channels/${channelId}/spec`,
      { method: "PUT", body: JSON.stringify({ content }) }
    ),
  appendSpec: (channelId: string, text: string, sender_name = "") =>
    req<{ exists: boolean; path: string; content: string; updated_at: string }>(
      `/api/channels/${channelId}/spec/append`,
      { method: "POST", body: JSON.stringify({ text, sender_name }) }
    ),

  // Agents
  listAgents: () => req<Agent[]>("/api/agents"),
  createAgent: (payload: Omit<Agent, "id" | "created_at">) =>
    req<Agent>("/api/agents", { method: "POST", body: JSON.stringify(payload) }),
  updateAgent: (id: string, payload: Partial<Agent>) =>
    req<Agent>(`/api/agents/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  uploadAgentAvatar: (id: string, data_url: string) =>
    req<Agent>(`/api/agents/${id}/avatar`, {
      method: "POST",
      body: JSON.stringify({ data_url }),
    }),
  clearAgentAvatar: (id: string) =>
    req<Agent>(`/api/agents/${id}/avatar`, { method: "DELETE" }),
  deleteAgent: (id: string) => req<{ deleted: string }>(`/api/agents/${id}`, { method: "DELETE" }),

  // Tasks
  listTasks: (channelId?: string) =>
    req<TaskItem[]>(channelId ? `/api/tasks?channel_id=${channelId}` : "/api/tasks"),
  createRace: (payload: {channel_id:string; title:string; description:string; agent_a:string; agent_b:string}) =>
    req<TaskItem[]>("/api/tasks/race", {method:"POST", body:JSON.stringify(payload)}),
  createTask: (payload: {
    channel_id: string;
    title: string;
    description: string;
    assigned_to_agent_id: string;
    depends_on?: string[];
    auto_run?: boolean;
  }) => req<TaskItem>("/api/tasks", { method: "POST", body: JSON.stringify(payload) }),
  updateTaskDependencies: (taskId: string, depends_on: string[]) =>
    req<TaskItem>(`/api/tasks/${taskId}/dependencies`, {
      method: "PATCH",
      body: JSON.stringify({ depends_on }),
    }),
  runReadyDag: (channelId: string, persistent_mode = false, max_iterations = 5) =>
    req<{
      ok: boolean;
      channel_id: string;
      started_task_ids: string[];
      waiting_task_ids: string[];
    }>(`/api/tasks/channel/${channelId}/run-ready`, {
      method: "POST",
      body: JSON.stringify({ persistent_mode, max_iterations }),
    }),
  mergePreflight: (taskId: string) =>
    req<MergePreflightResult>(`/api/tasks/${taskId}/merge-preflight`),
  runTask: (
    taskId: string,
    payload?: {
      override_model?: string | null;
      override_effort?: EffortType | null;
      persistent_mode?: boolean;
      max_iterations?: number;
    }
  ) =>
    req<{ started: boolean; task_id: string }>(`/api/tasks/${taskId}/run`, {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  stopTask: (taskId: string) =>
    req<{ stopped: boolean; task_id: string }>(`/api/tasks/${taskId}/stop`, {
      method: "POST",
    }),
  runTaskGates: (taskId: string) =>
    req<TaskItem>(`/api/tasks/${taskId}/run-gates`, {
      method: "POST",
    }),
  crossReviewTask: (taskId: string, reviewerAgentId: string) =>
    req<{ ok: boolean; message: Message }>(`/api/tasks/${taskId}/cross-review`, {
      method: "POST",
      body: JSON.stringify({ reviewer_agent_id: reviewerAgentId }),
    }),
  archiveTaskToDrive: (taskId: string) =>
    req<{ ok: boolean; saved_path: string }>(`/api/tasks/${taskId}/archive-drive`, {
      method: "POST",
    }),
  mergeApproved: (taskId: string, sha: string) =>
    req<{summary: string}>(`/api/tasks/${taskId}/merge-approved?candidate_sha=${encodeURIComponent(sha)}`, {method:"POST"}),
  reviewTask: (
    taskId: string,
    action: "approve" | "approve_merge" | "reject",
    comment: string,
    opts?: {
      candidate_sha?: string;
      comments?: DiffCommentItem[];
      auto_rerun?: boolean;
    }
  ) =>
    req<TaskItem>(`/api/tasks/${taskId}/review`, {
      method: "POST",
      body: JSON.stringify({
        action,
        comment,
        candidate_sha: opts?.candidate_sha,
        comments: opts?.comments || [],
        auto_rerun: Boolean(opts?.auto_rerun),
      }),
    }),

  // Memories
  listMemories: (agentId?: string) =>
    req<MemoryItem[]>(
      agentId !== undefined ? `/api/memories?agent_id=${encodeURIComponent(agentId)}` : "/api/memories"
    ),
  createMemory: (payload: {
    category: MemoryCategory;
    content: string;
    agent_id?: string;
    pinned: boolean;
  }) => req<MemoryItem>("/api/memories", { method: "POST", body: JSON.stringify(payload) }),
  extractMemories: (channelId: string) =>
    req<{ extracted_count: number; items: MemoryItem[] }>(`/api/memories/extract/${channelId}`, {
      method: "POST",
    }),
  updateMemory: (id: string, payload: Partial<MemoryItem>) =>
    req<MemoryItem>(`/api/memories/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteMemory: (id: string) =>
    req<{ deleted: string }>(`/api/memories/${id}`, { method: "DELETE" }),

  // Integrations
  listIntegrations: () => req<IntegrationItem[]>("/api/integrations"),
  createIntegration: (payload: {
    provider: IntegrationProvider;
    name: string;
    webhook_url: string;
    default_channel_id: string;
  }) => req<IntegrationItem>("/api/integrations", { method: "POST", body: JSON.stringify(payload) }),
  updateIntegration: (id: string, payload: Partial<IntegrationItem>) =>
    req<IntegrationItem>(`/api/integrations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteIntegration: (id: string) =>
    req<{ deleted: string }>(`/api/integrations/${id}`, { method: "DELETE" }),
  testIntegration: (id: string) =>
    req<{ ok: boolean; detail: string }>(`/api/integrations/${id}/test`, { method: "POST" }),

  // Usage & Health
  getUsage: () => req<UsageSummary>("/api/usage"),
  clearUsage: () => req<{ deleted: number }>("/api/usage", { method: "DELETE" }),
  updateBudget: (daily_token_budget: number) =>
    req<{ daily_token_budget: number }>("/api/usage/budget", {
      method: "PUT",
      body: JSON.stringify({ daily_token_budget }),
    }),
  getHealth: () => req<SystemHealth>("/api/usage/health"),
  refreshModels: () =>
    req<{
      codex_models: string[];
      codex_model_efforts: Record<string, EffortType[]>;
      agy_models: string[];
      claude_models?: string[];
    }>("/api/usage/refresh-models", { method: "POST" }),
  getOrchestratorConfig: () => req<OrchestratorConfig>("/api/usage/orchestrator"),
  updateOrchestratorConfig: (payload: OrchestratorConfig) =>
    req<OrchestratorConfig>("/api/usage/orchestrator", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  getMcpInfo: () => req<McpInfo>("/api/mcp/info"),
  registerMcpClis: () => req<McpRegisterResult>("/api/mcp/register-clis", { method: "POST" }),

  // System Tools (Local preview, folder picker, team presets, search, web preview)
  getLocalFilePreview: (path: string, channelId = "") =>
    req<{
      path: string;
      name: string;
      ext: string;
      is_image: boolean;
      size: number;
      content: string;
    }>(
      `/api/system/local-file?path=${encodeURIComponent(path)}${
        channelId ? `&channel_id=${encodeURIComponent(channelId)}` : ""
      }`
    ),
  revealLocalFile: (path: string, channelId = "") =>
    req<{ revealed: string }>("/api/system/reveal-file", {
      method: "POST",
      body: JSON.stringify({ path, channel_id: channelId }),
    }),
  pickFolder: (initial_dir = "") =>
    req<{ picked: string }>("/api/system/pick-folder", {
      method: "POST",
      body: JSON.stringify({ initial_dir }),
    }),
  exportTeamPreset: () =>
    req<{
      schema_version: string;
      exported_at: string;
      orchestrator: OrchestratorConfig | null;
      agents: Array<Record<string, any>>;
    }>("/api/system/presets/team"),
  importTeamPreset: (payload: Record<string, any>) =>
    req<{ ok: boolean; created: number; updated: number; total: number }>(
      "/api/system/presets/team",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  searchMessages: (q: string, channelId = "", limit = 40) =>
    req<Message[]>(
      `/api/system/messages/search?q=${encodeURIComponent(q)}${
        channelId ? `&channel_id=${encodeURIComponent(channelId)}` : ""
      }&limit=${limit}`
    ),
  getPreviewStatus: (channelId: string) =>
    req<{
      running: boolean;
      mode: "dev_server" | "static" | "none";
      url: string;
      has_dev_script: boolean;
      is_vite: boolean;
      has_static: boolean;
      static_root: string;
    }>(`/api/system/preview/${channelId}/status`),
  startPreviewServer: (channelId: string) =>
    req<{ ok: boolean; mode: "dev_server" | "static"; url: string }>(
      `/api/system/preview/${channelId}/start`,
      { method: "POST" }
    ),
  stopPreviewServer: (channelId: string) =>
    req<{ ok: boolean; stopped: boolean }>(`/api/system/preview/${channelId}/stop`, {
      method: "POST",
    }),

  // Phase 2: Dedicated Manager Bots (Chief of Staff Entities)
  listManagerBots: () => req<ManagerBot[]>("/api/manager-bots"),
  getManagerPromptDefaults: () => req<ManagerBotPromptDefaults>("/api/manager-bots/prompt-defaults"),
  getManagerBot: (botId: string) => req<ManagerBot>(`/api/manager-bots/${botId}`),
  createManagerBot: (payload: {
    name: string;
    title?: string;
    avatar_color?: string;
    avatar_url?: string;
    engine?: EngineType;
    model?: string;
    reasoning_effort?: EffortType;
    persona_prompt?: string;
    plan_prompt_override?: string;
    review_prompt_override?: string;
    pivot_prompt_override?: string;
    report_style?: ReportStyleType;
    default_autonomy_level?: AutonomyLevelType;
    default_effort_policy?: EffortPolicyType;
    default_effort_ceiling?: EffortType;
    default_manual_effort?: EffortType;
    default_max_reject_per_task?: number;
    default_auto_handoff?: boolean;
    default_token_budget?: number;
    default_max_cycles?: number;
    subordinate_agent_ids?: string[];
    default_channel_id?: string;
  }) =>
    req<ManagerBot>("/api/manager-bots", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateManagerBot: (
    botId: string,
    payload: Partial<{
      name: string;
      title: string;
      avatar_color: string;
      avatar_url: string;
      engine: EngineType;
      model: string;
      reasoning_effort: EffortType;
      persona_prompt: string;
      plan_prompt_override: string;
      review_prompt_override: string;
      pivot_prompt_override: string;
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
    }>
  ) =>
    req<ManagerBot>(`/api/manager-bots/${botId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteManagerBot: (botId: string) =>
    req<{ deleted: string }>(`/api/manager-bots/${botId}`, { method: "DELETE" }),

  // Phase 2: Chief of Staff Missions
  listMissions: (channelId?: string) =>
    req<MissionSummary[]>(
      channelId ? `/api/missions?channel_id=${encodeURIComponent(channelId)}` : "/api/missions"
    ),
  getMission: (missionId: string) => req<MissionDetail>(`/api/missions/${missionId}`),
  createMission: (payload: {
    title: string;
    goal: string;
    chief_agent_id?: string;
    manager_bot_id?: string | null;
    chief_model_override?: string;
    chief_effort_override?: EffortType | null;
    channel_id?: string | null;
    create_new_channel?: boolean;
    new_channel_name?: string;
    member_agent_ids?: string[];
    workspace_path?: string;
    autonomy_level?: AutonomyLevelType;
    effort_policy?: EffortPolicyType;
    effort_ceiling?: EffortType;
    manual_effort?: EffortType;
    max_reject_per_task?: number;
    auto_handoff?: boolean;
    token_budget?: number;
    max_cycles?: number;
    auto_start?: boolean;
  }) =>
    req<MissionDetail>("/api/missions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateMission: (
    missionId: string,
    payload: {
      autonomy_level?: AutonomyLevelType;
      effort_policy?: EffortPolicyType;
      effort_ceiling?: EffortType;
      manual_effort?: EffortType;
      max_reject_per_task?: number;
      auto_handoff?: boolean;
      token_budget?: number;
      chief_model_override?: string;
      chief_effort_override?: string;
    }
  ) =>
    req<MissionDetail>(`/api/missions/${missionId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  resumeMission: (missionId: string) =>
    req<MissionDetail>(`/api/missions/${missionId}/resume`, { method: "POST" }),
  pauseMission: (missionId: string) =>
    req<MissionDetail>(`/api/missions/${missionId}/pause`, { method: "POST" }),
  stopMission: (missionId: string) =>
    req<MissionDetail>(`/api/missions/${missionId}/stop`, { method: "POST" }),
  resolveCheckpoint: (
    missionId: string,
    checkpointId: string,
    payload: {
      selected_option_id: string;
      boss_note?: string;
      remember_preference?: boolean;
      preference_text?: string;
    }
  ) =>
    req<MissionDetail>(`/api/missions/${missionId}/checkpoints/${checkpointId}/resolve`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  pivotMission: (missionId: string, instruction: string, auto_resume = true) =>
    req<MissionDetail>(`/api/missions/${missionId}/pivot`, {
      method: "POST",
      body: JSON.stringify({ instruction, auto_resume }),
    }),
  refreshMissionDigest: (missionId: string) =>
    req<MissionDetail>(`/api/missions/${missionId}/digest`, { method: "POST" }),
  deleteMission: (missionId: string) =>
    req<{ deleted: string }>(`/api/missions/${missionId}`, { method: "DELETE" }),
};
