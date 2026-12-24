import { useEffect, useState } from "react";
import { FolderOpen, FolderPlus, Sparkles, UserPlus } from "lucide-react";
import { api } from "../../api";
import { useAppData } from "../../context/AppDataContext";
import { useTheme } from "../../context/ThemeContext";
import { useI18n } from "../../i18n";
import {
  EffortSelector,
  extractEmbeddedEffort,
  getDefaultModelForEngine,
  ModelSelector,
} from "../../components/ModelSelector";
import type { EffortType, EngineType, SandboxModeType } from "../../types";
import { AGENT_ROLE_PRESETS, type AgentRolePreset } from "../../utils/missionTemplates";
import {
  Button,
  Modal,
  STUDIO_AVATAR_COLORS,
  STUDIO_EMOJI_PRESETS,
  StudioAvatar,
  studioInputCls,
  studioSelectCls,
  studioTextareaCls,
} from "../../ui/primitives";

/* ==========================================================================
   New Project Modal
   ========================================================================== */
export function NewProjectModal() {
  const { tr } = useI18n();
  const { isPro } = useTheme();
  const {
    newGroupOpen,
    setNewGroupOpen,
    agents,
    health,
    refreshGlobals,
    openProject,
    pushToast,
  } = useAppData();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [driveSyncPath, setDriveSyncPath] = useState("");
  const [sandboxMode, setSandboxMode] = useState<SandboxModeType>("local_worktree");
  const [maxRoundsInput, setMaxRoundsInput] = useState("4");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (newGroupOpen) {
      setName("");
      setDescription("");
      setWorkspacePath("");
      setGithubUrl("");
      setDriveSyncPath("");
      setSandboxMode("local_worktree");
      setMaxRoundsInput("4");
      setMemberIds(agents.map((a) => a.id));
      setShowAdvanced(isPro);
      setErr(null);
    }
  }, [agents, isPro, newGroupOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    const parsedRounds = parseInt(maxRoundsInput, 10);
    const safeRounds = Number.isNaN(parsedRounds) ? 4 : Math.max(1, Math.min(20, parsedRounds));
    setSubmitting(true);
    setErr(null);
    try {
      const ch = await api.createChannel({
        name: name.trim(),
        description: description.trim(),
        max_rounds: safeRounds,
        window_size: 10,
        workspace_path: workspacePath.trim(),
        github_url: githubUrl.trim(),
        drive_sync_path: driveSyncPath.trim(),
        sandbox_mode: sandboxMode,
        member_agent_ids: memberIds,
      });
      await refreshGlobals();
      setNewGroupOpen(false);
      openProject(ch.id, "discuss");
      pushToast(tr(`项目空间「${ch.name}」已创建`, `Project "${ch.name}" created`), "success");
    } catch (e2) {
      setErr(String(e2));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={newGroupOpen}
      onClose={() => setNewGroupOpen(false)}
      testId="new-project-modal"
      title={
        <>
          <FolderPlus className="w-4.5 h-4.5 text-[var(--accent)]" />
          {tr("新建项目空间", "Create New Project")}
        </>
      }
      subtitle={tr(
        "一个项目空间自动整合对话协作、任务流程图、大管家托管与本地文件预览。",
        "A unified space for team discussion, task flow, autopilot missions, and local deliverables."
      )}
    >
      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="space-y-1.5">
          <label className="text-[12px] font-medium text-[var(--ink-secondary)]">
            {tr("项目名称", "Project Name")} *
          </label>
          <input
            required
            data-testid="new-project-name-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("例如：个人作品集网站 / 客户报销审批系统", "e.g. Personal Portfolio / Expense Portal")}
            className={studioInputCls}
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-[12px] font-medium text-[var(--ink-secondary)]">
            {tr("一句话说明（可选）", "Short Description (optional)")}
          </label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={tr("让团队成员一进来就明白项目目标", "Help AI teammates understand the project context")}
            className={studioInputCls}
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-[12px] font-medium text-[var(--ink-secondary)]">
            {tr("本地项目文件夹（留空则自动建新目录）", "Local Folder (leave blank to auto-create)")}
          </label>
          <div className="flex gap-2">
            <input
              value={workspacePath}
              onChange={(e) => setWorkspacePath(e.target.value)}
              placeholder={health?.default_projects_root || tr("自动创建在默认工作区下", "Auto-created under default workspace")}
              className={`${studioInputCls} font-mono text-[12px]`}
            />
            <Button
              variant="secondary"
              size="md"
              onClick={async () => {
                try {
                  const res = await api.pickFolder(workspacePath || health?.default_projects_root || "");
                  if (res.picked) setWorkspacePath(res.picked);
                } catch {
                  // user cancelled
                }
              }}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {tr("选文件夹", "Browse")}
            </Button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-[12px] font-medium text-[var(--ink-secondary)]">
            {tr("加入本项目的 AI 成员", "Project Team Members")}
          </label>
          <div className="flex flex-wrap gap-1.5">
            {agents.map((a) => {
              const picked = memberIds.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    setMemberIds((prev) =>
                      picked ? prev.filter((id) => id !== a.id) : [...prev, a.id]
                    )
                  }
                  className={`px-2.5 py-1 rounded-full text-[12px] border inline-flex items-center gap-1.5 transition ${
                    picked
                      ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                      : "bg-[var(--bg-inset)] border-[var(--border)] text-[var(--ink-secondary)]"
                  }`}
                >
                  <StudioAvatar entity={a} size="xs" />
                  <span>{a.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="text-[12px] text-[var(--ink-muted)] hover:text-[var(--accent)] transition"
        >
          {showAdvanced
            ? tr("▾ 收起进阶设置（GitHub / 沙箱 / 轮次）", "▾ Hide advanced options")
            : tr("▸ 展开进阶设置（GitHub / 沙箱 / 轮次）", "▸ Advanced options (GitHub / Sandbox / Turns)")}
        </button>

        {showAdvanced && (
          <div className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">GitHub URL</span>
              <input
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://github.com/..."
                className={studioInputCls}
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">
                {tr("成果同步目录 (Drive)", "Deliverables Sync Folder")}
              </span>
              <input
                value={driveSyncPath}
                onChange={(e) => setDriveSyncPath(e.target.value)}
                placeholder={health?.default_drive_root || ""}
                className={studioInputCls}
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">
                {tr("代码运行隔离方式", "Execution Environment")}
              </span>
              <select
                value={sandboxMode}
                onChange={(e) => setSandboxMode(e.target.value as SandboxModeType)}
                className={studioSelectCls}
              >
                <option value="local_worktree">{tr("本地安全副本 (Git Worktree)", "Local Safe Copy (Worktree)")}</option>
                <option value="docker_sandbox">{tr("本机执行后做 Docker 检查", "Post-run Docker check")}</option>
                <option value="remote_sandbox">{tr("远程回执检查", "Remote receipt check")}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">
                {tr("群内自动讨论上限轮次", "Max Auto-Discussion Turns")}
              </span>
              <input
                type="number"
                min={1}
                max={20}
                value={maxRoundsInput}
                onChange={(e) => setMaxRoundsInput(e.target.value)}
                onBlur={() => {
                  const n = parseInt(maxRoundsInput, 10);
                  setMaxRoundsInput(String(Number.isNaN(n) ? 4 : Math.max(1, Math.min(20, n))));
                }}
                className={`${studioInputCls} font-mono`}
              />
            </label>
          </div>
        )}

        {err && (
          <div className="px-3 py-2 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-border)] text-[var(--danger)] text-[12px]">
            {err}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
          <Button variant="ghost" onClick={() => setNewGroupOpen(false)}>
            {tr("取消", "Cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={submitting || !name.trim()}>
            {submitting ? tr("创建中...", "Creating...") : tr("创建并进入项目", "Create Project")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ==========================================================================
   New AI Specialist Modal
   ========================================================================== */
export function NewSpecialistModal() {
  const { isEn, tr } = useI18n();
  const {
    newAgentModal,
    closeNewAgentModal,
    health,
    refreshGlobals,
    pushToast,
  } = useAppData();

  const agyModels = health?.agy_models || [];
  const codexModels = health?.codex_models || [];
  const claudeModels = health?.claude_models || [];
  const codexModelEfforts = health?.codex_model_efforts || {};

  const [name, setName] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [avatarColor, setAvatarColor] = useState(STUDIO_AVATAR_COLORS[0]);
  const [avatarUrl, setAvatarUrl] = useState("emoji:💻");
  const [engine, setEngine] = useState<EngineType>("codex");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState<EffortType>("low");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [canExecuteCode, setCanExecuteCode] = useState(true);
  const [allowNativeSkills, setAllowNativeSkills] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const applyPreset = (p: AgentRolePreset) => {
    const nextEngine: EngineType = p.canExecuteCode
      ? codexModels.length > 0
        ? "codex"
        : "antigravity"
      : agyModels.length > 0
      ? "antigravity"
      : "codex";
    const nextModel = getDefaultModelForEngine(nextEngine, agyModels, codexModels, claudeModels);
    setName(isEn ? p.nameEn : p.nameZh);
    setRoleTitle(isEn ? p.roleTitleEn : p.roleTitleZh);
    setAvatarColor(p.color);
    setAvatarUrl(`emoji:${p.emoji}`);
    setEngine(nextEngine);
    setModel(nextModel);
    setEffort((nextEngine === "antigravity" && extractEmbeddedEffort(nextModel)) || p.effort || "low");
    setSystemPrompt(isEn ? p.promptEn : p.promptZh);
    setCanExecuteCode(p.canExecuteCode);
  };

  useEffect(() => {
    if (!newAgentModal.open) return;
    setErr(null);
    const preset =
      (newAgentModal.preset && AGENT_ROLE_PRESETS.find((x) => x.id === newAgentModal.preset)) ||
      AGENT_ROLE_PRESETS[0];
    applyPreset(preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newAgentModal.open, newAgentModal.preset]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    setErr(null);
    try {
      const created = await api.createAgent({
        name: name.trim(),
        role_title: roleTitle.trim() || tr("全栈工程师", "Engineer"),
        avatar_color: avatarColor,
        avatar_url: avatarUrl,
        system_prompt: systemPrompt.trim() || tr("务实高效地完成团队分配的任务。", "Deliver assigned tasks clearly and reliably."),
        engine,
        model: model.trim(),
        reasoning_effort: (engine === "antigravity" && extractEmbeddedEffort(model)) || effort,
        can_execute_code: canExecuteCode,
        allow_native_skills: allowNativeSkills,
        enabled_skills: [],
        enabled_plugins: [],
      });
      await refreshGlobals();
      closeNewAgentModal();
      pushToast(tr(`新成员「${created.name}」已加入团队`, `"${created.name}" joined your team`), "success");
    } catch (e2) {
      setErr(String(e2));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={newAgentModal.open}
      onClose={closeNewAgentModal}
      zIndex="z-[60]"
      testId="new-agent-modal"
      title={
        <>
          <UserPlus className="w-4.5 h-4.5 text-[var(--accent)]" />
          {tr("招募新 AI 成员", "Add AI Specialist")}
        </>
      }
      subtitle={tr(
        "选一个岗位模板自动配好角色提示词与权限，创建后即可拉进项目或一对一私聊。",
        "Pick a role preset to prefill prompt & permissions — ready for projects and direct chat."
      )}
    >
      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="space-y-1.5">
          <div className="text-[11.5px] font-medium text-[var(--ink-secondary)] inline-flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            {tr("一键岗位模板", "Quick Role Presets")}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {AGENT_ROLE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                className="p-2.5 rounded-xl bg-[var(--bg-inset)] hover:bg-[var(--accent-soft)] border border-[var(--border)] hover:border-[var(--accent-border)] text-left transition"
              >
                <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  {p.emoji} {isEn ? p.nameEn : p.nameZh}
                </div>
                <div className="text-[10.5px] text-[var(--ink-muted)] truncate mt-0.5">
                  {isEn ? p.roleTitleEn : p.roleTitleZh}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)]">
          <StudioAvatar entity={{ name: name || "AI", avatar_color: avatarColor, avatar_url: avatarUrl }} size="lg" />
          <div className="flex-1 min-w-[200px] space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {STUDIO_AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAvatarColor(c)}
                  className={`w-5 h-5 rounded-full transition ${avatarColor === c ? "ring-2 ring-offset-2 ring-[var(--accent)]" : ""}`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {STUDIO_EMOJI_PRESETS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setAvatarUrl(`emoji:${em}`)}
                  className={`w-7 h-7 rounded-lg text-[14px] border flex items-center justify-center transition ${
                    avatarUrl === `emoji:${em}`
                      ? "bg-[var(--accent-soft)] border-[var(--accent)]"
                      : "bg-[var(--bg-surface)] border-[var(--border)]"
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("成员名称", "Name")} *</span>
            <input
              required
              data-testid="new-agent-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={studioInputCls}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("岗位职责", "Role Title")}</span>
            <input value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} className={studioInputCls} />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("底层引擎", "Engine")}</span>
            <select
              value={engine}
              onChange={(e) => {
                const next = e.target.value as EngineType;
                setEngine(next);
                setModel(getDefaultModelForEngine(next, agyModels, codexModels, claudeModels));
              }}
              className={studioSelectCls}
            >
              <option value="antigravity">antigravity (agy)</option>
              <option value="codex">codex CLI</option>
              <option value="workbuddy">WorkBuddy CLI · 中国大陆</option><option value="claude_code">Claude Code CLI</option>
              <option value="openai_compat">OpenAI API</option>
              <option value="mock">Mock</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("模型", "Model")}</span>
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
              className={studioSelectCls}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{tr("思考深度", "Effort")}</span>
            <EffortSelector
              engine={engine}
              model={model}
              value={effort}
              onChange={(v) => v && setEffort(v)}
              codexModelEfforts={codexModelEfforts}
              className={studioSelectCls}
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[12px] text-[var(--ink-secondary)]">{tr("工作风格与提示词", "Role Prompt")}</span>
          <textarea
            rows={3}
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            className={studioTextareaCls}
          />
        </label>

        <div className="flex flex-wrap gap-5 text-[12.5px] text-[var(--ink-primary)]">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={canExecuteCode}
              onChange={(e) => setCanExecuteCode(e.target.checked)}
              className="rounded accent-[var(--accent)]"
            />
            {tr("允许直接动手修改代码文件", "Can execute & edit code files")}
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowNativeSkills}
              onChange={(e) => setAllowNativeSkills(e.target.checked)}
              className="rounded accent-[var(--accent)]"
            />
            {tr("允许调用本机 Skills / 插件", "Allow native CLI skills & plugins")}
          </label>
        </div>

        {err && (
          <div className="px-3 py-2 rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] text-[12px]">{err}</div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
          <Button variant="ghost" onClick={closeNewAgentModal}>
            {tr("取消", "Cancel")}
          </Button>
          <Button type="submit" variant="primary" data-testid="new-agent-submit-btn" disabled={submitting || !name.trim()}>
            {submitting ? tr("创建中...", "Adding...") : tr("加入团队", "Add to Team")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
