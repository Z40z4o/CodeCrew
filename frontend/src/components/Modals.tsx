import { useEffect, useState } from "react";
import { FolderOpen, Sparkles, X } from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import type { Agent, EffortType, EngineType, SandboxModeType } from "../types";
import { AGENT_ROLE_PRESETS, type AgentPresetId } from "../utils/missionTemplates";
import { AgentAvatar, AVATAR_COLOR_PALETTE, AVATAR_EMOJI_PRESETS } from "./AgentAvatar";
import {
  EffortSelector,
  extractEmbeddedEffort,
  getDefaultModelForEngine,
  ModelSelector,
} from "./ModelSelector";

interface NewGroupModalProps {
  agents: Agent[];
  defaultProjectsRoot?: string;
  defaultDriveRoot?: string;
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    description: string;
    max_rounds: number;
    window_size: number;
    workspace_path: string;
    github_url: string;
    drive_sync_path: string;
    sandbox_mode: SandboxModeType;
    member_agent_ids: string[];
  }) => Promise<void>;
}

export function NewGroupModal({
  agents,
  defaultProjectsRoot,
  defaultDriveRoot,
  onClose,
  onCreate,
}: NewGroupModalProps) {
  const { tr } = useI18n();
  const projRoot = defaultProjectsRoot || "workspaces";
  const driveRoot = defaultDriveRoot || "drive-sync";
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [maxRounds, setMaxRounds] = useState(4);
  const [workspacePath, setWorkspacePath] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [driveSyncPath, setDriveSyncPath] = useState("");
  const [sandboxMode, setSandboxMode] = useState<SandboxModeType>("local_worktree");
  const [members, setMembers] = useState<string[]>(agents.map((a) => a.id));

  const toggleMember = (id: string) => {
    setMembers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onCreate({
      name: name.trim(),
      description: description.trim(),
      max_rounds: maxRounds,
      window_size: 10,
      workspace_path: workspacePath.trim(),
      github_url: githubUrl.trim(),
      drive_sync_path: driveSyncPath.trim(),
      sandbox_mode: sandboxMode,
      member_agent_ids: members,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-lg bg-white border border-[#E5E6EB] rounded-2xl p-5 shadow-xl space-y-3.5"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-[#1F2329]">{tr("新建项目讨论群", "New Project Channel")}</h3>
          <button type="button" onClick={onClose} className="text-[#8F959E] hover:text-[#1F2329]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5 text-[13px]">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("群名称，如：02-量化回测平台", "Channel name, e.g. ai-workflow-studio")}
            className="w-full bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white rounded-lg px-3 py-2 text-[#1F2329] outline-none"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={tr("项目目标描述", "Project goal / description")}
            className="w-full bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white rounded-lg px-3 py-2 text-[#1F2329] outline-none"
          />
          <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] space-y-2">
            <div className="text-[12px] font-semibold text-[#1F2329]">
              {tr("1. Agent 工作区（写代码与执行环境）", "1. Agent Workspace (Coding & Execution)")}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={sandboxMode}
                onChange={(e) => setSandboxMode(e.target.value as SandboxModeType)}
                className="bg-white border border-[#DEE0E3] rounded-lg px-2.5 py-1.5 text-[12px] text-[#1F2329]"
              >
                <option value="local_worktree">{tr("本地工作 · Git Worktree", "Local · Git Worktree")}</option>
                <option value="docker_sandbox">{tr("Docker 容器沙箱", "Docker Sandbox")}</option>
                <option value="remote_sandbox">{tr("云端工作 · Remote Agent", "Cloud · Remote Agent")}</option>
              </select>
              <label className="flex items-center justify-between bg-white border border-[#DEE0E3] rounded-lg px-2.5 py-1.5 text-[12px] text-[#646A73]">
                <span>{tr("自由讨论上限", "Max turns")}</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={maxRounds}
                  onChange={(e) => setMaxRounds(Number(e.target.value) || 4)}
                  className="w-12 bg-[#F5F6F7] border border-[#DEE0E3] rounded px-1 py-0.5 text-center text-[#1F2329]"
                />
              </label>
            </div>
            <div className="flex gap-1.5">
              <input
                value={workspacePath}
                onChange={(e) => setWorkspacePath(e.target.value)}
                placeholder={tr(
                  `工作目录（留空自动建在 ${projRoot}\\${name.trim() || "<群名>"}）`,
                  `Workspace path (blank auto-creates ${projRoot}/${name.trim() || "<name>"})`
                )}
                className="flex-1 bg-white border border-[#DEE0E3] focus:border-[#3370FF] rounded-lg px-3 py-1.5 text-[#1F2329] font-mono text-[12px] outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await api.pickFolder(workspacePath || projRoot).catch(() => ({ picked: "" }));
                  if (res.picked) setWorkspacePath(res.picked);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[#646A73] text-[12px] inline-flex items-center gap-1 shrink-0"
                title={tr("选择本地文件夹", "Select local folder")}
              >
                <FolderOpen className="w-3.5 h-3.5" /> {tr("浏览", "Browse")}
              </button>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] space-y-2">
            <div className="text-[12px] font-semibold text-[#1F2329]">
              {tr("2. 项目成果存放（交付与归档）", "2. Deliverables & Archive Storage")}
            </div>
            <input
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
              placeholder={tr("代码仓库：GitHub URL（可选）", "Code repository: GitHub URL (optional)")}
              className="w-full bg-white border border-[#DEE0E3] focus:border-[#3370FF] rounded-lg px-3 py-1.5 text-[#1F2329] font-mono text-[12px] outline-none"
            />
            <div className="flex gap-1.5">
              <input
                value={driveSyncPath}
                onChange={(e) => setDriveSyncPath(e.target.value)}
                placeholder={tr(
                  `文档/报告归档目录（留空默认 ${driveRoot}\\${name.trim() || "<群名>"}）`,
                  `Docs/report archive folder (blank defaults to ${driveRoot}/${name.trim() || "<name>"})`
                )}
                className="flex-1 bg-white border border-[#DEE0E3] focus:border-[#3370FF] rounded-lg px-3 py-1.5 text-[#1F2329] font-mono text-[12px] outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await api.pickFolder(driveSyncPath || driveRoot).catch(() => ({ picked: "" }));
                  if (res.picked) setDriveSyncPath(res.picked);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[#646A73] text-[12px] inline-flex items-center gap-1 shrink-0"
                title={tr("选择本地文件夹", "Select local folder")}
              >
                <FolderOpen className="w-3.5 h-3.5" /> {tr("浏览", "Browse")}
              </button>
            </div>
          </div>

          <div>
            <div className="text-[12px] text-[#646A73] mb-1.5">{tr("拉入群成员", "Invite Agents")}</div>
            <div className="flex flex-wrap gap-1.5">
              {agents.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => toggleMember(a.id)}
                  className={`px-2.5 py-1 rounded-full text-[12px] border transition ${
                    members.includes(a.id)
                      ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF] font-medium"
                      : "bg-white border-[#DEE0E3] text-[#646A73]"
                  }`}
                >
                  {a.name}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-[#DEE0E3] text-[#646A73] text-[12.5px] hover:bg-[#F5F6F7]"
          >
            {tr("取消", "Cancel")}
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12.5px] font-medium"
          >
            {tr("创建项目群", "Create Channel")}
          </button>
        </div>
      </form>
    </div>
  );
}

interface NewAgentModalProps {
  agyModels: string[];
  codexModels: string[];
  claudeModels?: string[];
  codexModelEfforts: Record<string, EffortType[]>;
  initialPreset?: AgentPresetId | null;
  onClose: () => void;
  onCreate: (payload: Omit<Agent, "id" | "created_at">) => Promise<void>;
}

export function NewAgentModal({
  agyModels,
  codexModels,
  claudeModels = [],
  codexModelEfforts,
  initialPreset = null,
  onClose,
  onCreate,
}: NewAgentModalProps) {
  const { isEn, tr } = useI18n();
  const [name, setName] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLOR_PALETTE[0]);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [engine, setEngine] = useState<EngineType>("antigravity");
  const [model, setModel] = useState(agyModels[0] || "gemini-4-neon-low");
  const [effort, setEffort] = useState<EffortType>("low");
  const [canExec, setCanExec] = useState(false);
  const [allowSkills, setAllowSkills] = useState(true);
  const [activePreset, setActivePreset] = useState<AgentPresetId | null>(null);

  const applyRolePreset = (presetId: AgentPresetId) => {
    const p = AGENT_ROLE_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    setActivePreset(p.id);
    setName(isEn ? p.nameEn : p.nameZh);
    setRoleTitle(isEn ? p.roleTitleEn : p.roleTitleZh);
    setAvatarColor(p.color);
    setAvatarUrl(`emoji:${p.emoji}`);
    setSystemPrompt(isEn ? p.promptEn : p.promptZh);
    setCanExec(p.canExecuteCode);
    setEffort(p.effort);
  };

  useEffect(() => {
    if (initialPreset) {
      applyRolePreset(initialPreset);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPreset]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !systemPrompt.trim()) return;
    await onCreate({
      name: name.trim(),
      role_title: roleTitle.trim() || tr("专家助手", "AI Specialist"),
      avatar_color: avatarColor,
      avatar_url: avatarUrl,
      system_prompt: systemPrompt.trim(),
      engine,
      model: model.trim(),
      reasoning_effort: (engine === "antigravity" && extractEmbeddedEffort(model)) || effort,
      can_execute_code: canExec,
      allow_native_skills: allowSkills,
      enabled_skills: [],
      enabled_plugins: [],
    });
    onClose();
  };

  return (
    <div
      data-testid="new-agent-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <form
        onSubmit={submit}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white border border-[#E5E6EB] rounded-2xl p-5 shadow-xl space-y-3.5"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-[#1F2329]">{tr("新增 AI 员工角色", "New AI Agent")}</h3>
          <button type="button" onClick={onClose} className="text-[#8F959E] hover:text-[#1F2329]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* One-Click Role Presets */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-[#646A73] inline-flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-[#3370FF]" />
            {tr("一键套用岗位模板（自动填好职责、Prompt 与权限）：", "One-click role presets:")}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {AGENT_ROLE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`agent-preset-${p.id}`}
                onClick={() => applyRolePreset(p.id)}
                className={`px-2.5 py-1 rounded-lg border text-[11.5px] transition inline-flex items-center gap-1 ${
                  activePreset === p.id
                    ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF] font-medium"
                    : "bg-[#FAFAFB] border-[#DEE0E3] text-[#4E5969] hover:border-[#3370FF]/60 hover:bg-white"
                }`}
              >
                <span>{p.emoji}</span>
                <span>{isEn ? p.labelEn : p.labelZh}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5 text-[13px]">
          <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB]">
            <AgentAvatar
              agent={{ name: name || "AI", avatar_color: avatarColor, avatar_url: avatarUrl }}
              size="lg"
            />
            <div className="space-y-1.5 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                {AVATAR_COLOR_PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAvatarColor(c)}
                    className={`w-4 h-4 rounded-full border-2 ${
                      avatarColor === c ? "border-[#1F2329] scale-110" : "border-transparent"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setAvatarUrl("")}
                  className={`px-2 h-6 rounded border text-[11px] ${
                    !avatarUrl
                      ? "bg-[#EBF2FF] border-[#3370FF] text-[#3370FF]"
                      : "bg-white border-[#DEE0E3] text-[#646A73]"
                  }`}
                >
                  {tr("文字", "Text")}
                </button>
                {AVATAR_EMOJI_PRESETS.map((em) => {
                  const val = `emoji:${em}`;
                  return (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setAvatarUrl(val)}
                      className={`w-6 h-6 rounded border text-[13px] flex items-center justify-center ${
                        avatarUrl === val
                          ? "bg-[#EBF2FF] border-[#3370FF]"
                          : "bg-white border-[#DEE0E3]"
                      }`}
                    >
                      {em}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("名称，如：Design-UI专家", "Name, e.g. Architect · Claude")}
            className="w-full bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white rounded-lg px-3 py-2 text-[#1F2329] outline-none"
          />
          <input
            value={roleTitle}
            onChange={(e) => setRoleTitle(e.target.value)}
            placeholder={tr("岗位职责，如：前端交互与视觉规范", "Role title, e.g. Frontend & Design Systems")}
            className="w-full bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white rounded-lg px-3 py-2 text-[#1F2329] outline-none"
          />
          <div className="grid grid-cols-3 gap-2">
            <select
              value={engine}
              onChange={(e) => {
                const nextEngine = e.target.value as EngineType;
                setEngine(nextEngine);
                setModel(getDefaultModelForEngine(nextEngine, agyModels, codexModels, claudeModels));
              }}
              className="bg-[#F5F6F7] border border-[#DEE0E3] rounded-lg px-2 py-2 text-[#1F2329] text-[12px]"
            >
              <option value="antigravity">antigravity (agy)</option>
              <option value="codex">codex CLI</option>
              <option value="claude_code">Claude Code CLI</option>
              <option value="openai_compat">OpenAI API</option>
              <option value="mock">{tr("Mock 测试", "Mock (offline)")}</option>
            </select>
            <ModelSelector
              engine={engine}
              value={model}
              onChange={(m) => {
                setModel(m);
                const emb = engine === "antigravity" ? extractEmbeddedEffort(m) : null;
                if (emb) setEffort(emb);
              }}
              agyModels={agyModels}
              codexModels={codexModels}
              claudeModels={claudeModels}
              className="bg-[#F5F6F7] border border-[#DEE0E3] rounded-lg px-2 py-2 text-[#1F2329] text-[12px]"
            />
            <EffortSelector
              engine={engine}
              model={model}
              value={effort}
              onChange={(val) => val && setEffort(val)}
              codexModelEfforts={codexModelEfforts}
              className="bg-[#F5F6F7] border border-[#DEE0E3] rounded-lg px-2 py-2 text-[#1F2329] text-[12px]"
            />
          </div>
          <textarea
            required
            rows={4}
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder={tr("System Prompt（角色身份、原则与输出要求）", "System Prompt (identity, principles & output guidelines)")}
            className="w-full bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white rounded-lg px-3 py-2 text-[#1F2329] text-[12.5px] outline-none"
          />
          <label className="flex items-center gap-2 text-[12.5px] text-[#1F2329]">
            <input
              type="checkbox"
              checked={canExec}
              onChange={(e) => setCanExec(e.target.checked)}
            />
            {tr("允许该角色通过 CLI 执行代码修改任务（Git Worktree）", "Allow executing code tasks via CLI (Git Worktree)")}
          </label>
          <label className="flex items-center gap-2 text-[12.5px] text-[#1F2329]">
            <input
              type="checkbox"
              checked={allowSkills}
              onChange={(e) => setAllowSkills(e.target.checked)}
            />
            {tr("允许原生调用本地 agy / codex / claude CLI 的 Skills 与插件", "Allow native local agy / codex / claude CLI skills & plugins")}
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-[#DEE0E3] text-[#646A73] text-[12.5px] hover:bg-[#F5F6F7]"
          >
            {tr("取消", "Cancel")}
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12.5px] font-medium"
          >
            {tr("创建角色", "Create Agent")}
          </button>
        </div>
      </form>
    </div>
  );
}
