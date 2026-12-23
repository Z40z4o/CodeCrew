import { useCallback, useEffect, useState } from "react";
import {
  FileCode2,
  FileText,
  FolderOpen,
  Globe,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { api } from "../../../api";
import { useAppData } from "../../../context/AppDataContext";
import { useTheme } from "../../../context/ThemeContext";
import { useI18n } from "../../../i18n";
import type { Channel, QualityGate, SandboxModeType } from "../../../types";
import {
  Badge,
  Button,
  Card,
  Modal,
  studioInputCls,
  studioSelectCls,
  studioTextareaCls,
} from "../../../ui/primitives";

export function DeliverablesTab({
  channel,
  onOpenPreview,
}: {
  channel: Channel;
  onOpenPreview: () => void;
}) {
  const { tr } = useI18n();
  const { isPro } = useTheme();
  const { health, refreshAll, pushToast } = useAppData();

  const [artifacts, setArtifacts] = useState<{
    workspace_path: string;
    github_url: string;
    drive_sync_path: string;
    workspace_files: Array<{ path: string; size: number }>;
    drive_files: Array<{ path: string; size: number }>;
  } | null>(null);
  const [previewFile, setPreviewFile] = useState<{ path: string; content: string } | null>(null);

  // Project Contract SPEC.md
  const [specContent, setSpecContent] = useState("");
  const [specPath, setSpecPath] = useState("");
  const [savingSpec, setSavingSpec] = useState(false);

  // Delivery & Sandbox config
  const [workspacePath, setWorkspacePath] = useState(channel.workspace_path || "");
  const [githubUrl, setGithubUrl] = useState(channel.github_url || "");
  const [drivePath, setDrivePath] = useState(channel.drive_sync_path || "");
  const [sandboxMode, setSandboxMode] = useState<SandboxModeType>(channel.sandbox_mode || "local_worktree");
  const [sandboxImage, setSandboxImage] = useState(channel.sandbox_image || "python:3.12-slim");
  const [sandboxEndpoint, setSandboxEndpoint] = useState(channel.sandbox_endpoint || "");
  const [gates, setGates] = useState<QualityGate[]>(channel.quality_gates || []);
  const [savingConfig, setSavingConfig] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [art, spec] = await Promise.all([
        api.listArtifacts(channel.id),
        api.getSpec(channel.id).catch(() => ({ exists: false, path: "", content: "", updated_at: "" })),
      ]);
      setArtifacts(art);
      setSpecContent(spec.content);
      setSpecPath(spec.path);
    } catch {
      // ignore
    }
  }, [channel.id]);

  useEffect(() => {
    setWorkspacePath(channel.workspace_path || "");
    setGithubUrl(channel.github_url || "");
    setDrivePath(channel.drive_sync_path || "");
    setSandboxMode(channel.sandbox_mode || "local_worktree");
    setSandboxImage(channel.sandbox_image || "python:3.12-slim");
    setSandboxEndpoint(channel.sandbox_endpoint || "");
    setGates(channel.quality_gates || []);
    loadData();
  }, [channel, loadData]);

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    try {
      await api.updateChannel(channel.id, {
        workspace_path: workspacePath.trim(),
        github_url: githubUrl.trim(),
        drive_sync_path: drivePath.trim(),
        sandbox_mode: sandboxMode,
        sandbox_image: sandboxImage.trim(),
        sandbox_endpoint: sandboxEndpoint.trim(),
        quality_gates: gates.filter((g) => g.command.trim()),
      });
      await refreshAll();
      await loadData();
      pushToast(tr("项目交付与门禁配置已保存", "Deliverables & gates saved"), "success");
    } catch (err) {
      pushToast(String(err), "danger");
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div data-testid="deliverables-tab" className="flex-1 overflow-y-auto p-5 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5 animate-studio-in">
        {/* Top Action Strip */}
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--ink-primary)]">
              {tr("本地代码工作区与成品预览", "Workspace Files & Live Preview")}
            </div>
            <div className="text-[12px] font-mono text-[var(--ink-muted)] truncate">
              {artifacts?.workspace_path || tr("尚未绑定目录", "No workspace bound")}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" onClick={onOpenPreview}>
              <Globe className="w-3.5 h-3.5" />
              {tr("一键本地预览", "Live Preview")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => api.openFolder(channel.id, "workspace").catch((e) => pushToast(String(e), "danger"))}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {tr("打开文件夹", "Open Folder")}
            </Button>
            <Button size="sm" variant="ghost" onClick={loadData}>
              <RefreshCw className="w-3.5 h-3.5" />
            </Button>
          </div>
        </Card>

        {/* Workspace & Drive File Lists */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                {tr(`工作区文件 (${artifacts?.workspace_files.length || 0})`, `Workspace Files (${artifacts?.workspace_files.length || 0})`)}
              </span>
            </div>
            <div className="max-h-72 overflow-y-auto space-y-1">
              {(artifacts?.workspace_files || []).length === 0 ? (
                <div className="text-[12px] text-[var(--ink-muted)] py-6 text-center">
                  {tr("暂无文件", "No files yet")}
                </div>
              ) : (
                (artifacts?.workspace_files || []).map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await api.previewFile(channel.id, "workspace", f.path);
                        setPreviewFile({ path: res.path, content: res.content });
                      } catch (err) {
                        pushToast(String(err), "danger");
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 text-[12px] text-left transition"
                  >
                    <span className="inline-flex items-center gap-1.5 font-mono text-[var(--ink-primary)] truncate">
                      <FileCode2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      {f.path}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--ink-muted)] shrink-0">
                      {f.size < 1024 ? `${f.size} B` : `${(f.size / 1024).toFixed(1)} KB`}
                    </span>
                  </button>
                ))
              )}
            </div>
          </Card>

          <Card className="p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                {tr(`归档交付物 (${artifacts?.drive_files.length || 0})`, `Archived Deliverables (${artifacts?.drive_files.length || 0})`)}
              </span>
              {drivePath && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => api.openFolder(channel.id, "drive").catch((e) => pushToast(String(e), "danger"))}
                >
                  {tr("打开目录", "Open")}
                </Button>
              )}
            </div>
            <div className="max-h-72 overflow-y-auto space-y-1">
              {(artifacts?.drive_files || []).length === 0 ? (
                <div className="text-[12px] text-[var(--ink-muted)] py-6 text-center">
                  {tr("任务完成后点击归档会存放在这里", "Archived reports and deliverables appear here")}
                </div>
              ) : (
                (artifacts?.drive_files || []).map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await api.previewFile(channel.id, "drive", f.path);
                        setPreviewFile({ path: res.path, content: res.content });
                      } catch (err) {
                        pushToast(String(err), "danger");
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 text-[12px] text-left transition"
                  >
                    <span className="font-mono text-[var(--ink-primary)] truncate">{f.path}</span>
                    <span className="text-[11px] font-mono text-[var(--ink-muted)] shrink-0">
                      {f.size < 1024 ? `${f.size} B` : `${(f.size / 1024).toFixed(1)} KB`}
                    </span>
                  </button>
                ))
              )}
            </div>
          </Card>
        </div>

        {/* Project Living Contract (.hub/SPEC.md) */}
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[14.5px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[var(--accent)]" />
                {tr("项目方案活契约 (.hub/SPEC.md)", "Living Project Spec (.hub/SPEC.md)")}
              </h3>
              <p className="text-[12px] text-[var(--ink-secondary)]">
                {tr("写清接口约定与设计规范，所有 AI 成员动手改代码前都会自动查阅。", "All coding teammates automatically reference this spec before editing code.")}
              </p>
            </div>
            <Button
              size="sm"
              variant="primary"
              disabled={savingSpec}
              onClick={async () => {
                setSavingSpec(true);
                try {
                  await api.saveSpec(channel.id, specContent);
                  pushToast(tr("项目方案 SPEC 已保存", "SPEC saved"), "success");
                } catch (err) {
                  pushToast(String(err), "danger");
                } finally {
                  setSavingSpec(false);
                }
              }}
            >
              <Save className="w-3.5 h-3.5" />
              {savingSpec ? tr("保存中...", "Saving...") : tr("保存 SPEC", "Save SPEC")}
            </Button>
          </div>
          <textarea
            rows={6}
            value={specContent}
            onChange={(e) => setSpecContent(e.target.value)}
            placeholder={tr("# 项目目标与规范\n- 技术栈...\n- 验收要求...", "# Project Goals & Specs\n- Stack...\n- Acceptance criteria...")}
            className={`${studioTextareaCls} font-mono text-[12.5px]`}
          />
          {specPath && <div className="text-[11px] font-mono text-[var(--ink-muted)]">{specPath}</div>}
        </Card>

        {/* Paths, Sandbox & Quality Gates */}
        <Card className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[14.5px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[var(--accent)]" />
              {tr("目录绑定、运行环境与自动质检门禁", "Paths, Sandbox & Quality Gates")}
            </h3>
            <Button size="sm" variant="primary" disabled={savingConfig} onClick={handleSaveConfig}>
              <Save className="w-3.5 h-3.5" />
              {savingConfig ? tr("保存中...", "Saving...") : tr("保存全部配置", "Save Settings")}
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("本地工作区目录", "Local Workspace Folder")}</span>
              <div className="flex gap-1.5">
                <input
                  value={workspacePath}
                  onChange={(e) => setWorkspacePath(e.target.value)}
                  className={`${studioInputCls} font-mono text-[12px]`}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const res = await api.pickFolder(workspacePath || health?.default_projects_root || "");
                    if (res.picked) setWorkspacePath(res.picked);
                  }}
                >
                  {tr("选择", "Pick")}
                </Button>
              </div>
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">GitHub URL</span>
              <input value={githubUrl} onChange={(e) => setGithubUrl(e.target.value)} className={studioInputCls} />
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("成果归档目录 (Drive)", "Archive Folder (Drive)")}</span>
              <input value={drivePath} onChange={(e) => setDrivePath(e.target.value)} className={`${studioInputCls} font-mono text-[12px]`} />
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] text-[var(--ink-secondary)]">{tr("代码隔离环境", "Sandbox Mode")}</span>
              <select
                value={sandboxMode}
                onChange={(e) => setSandboxMode(e.target.value as SandboxModeType)}
                className={studioSelectCls}
              >
                <option value="local_worktree">{tr("本地安全副本 (Git Worktree)", "Local Safe Copy (Git Worktree)")}</option>
                <option value="docker_sandbox">{tr("本机执行后做 Docker 检查", "Post-run Docker check")}</option>
                <option value="remote_sandbox">{tr("远程回执检查", "Remote receipt check")}</option>
              </select>
            </label>
          </div>

          {(isPro || sandboxMode !== "local_worktree") && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {sandboxMode === "docker_sandbox" && (
                <label className="space-y-1">
                  <span className="text-[11.5px] text-[var(--ink-secondary)]">Docker Image</span>
                  <input value={sandboxImage} onChange={(e) => setSandboxImage(e.target.value)} className={`${studioInputCls} font-mono`} />
                </label>
              )}
              {sandboxMode === "remote_sandbox" && (
                <label className="space-y-1">
                  <span className="text-[11.5px] text-[var(--ink-secondary)]">Remote Endpoint</span>
                  <input value={sandboxEndpoint} onChange={(e) => setSandboxEndpoint(e.target.value)} className={`${studioInputCls} font-mono`} />
                </label>
              )}
            </div>
          )}

          {/* Quality Gates */}
          <div className="space-y-2 pt-2 border-t border-[var(--border)]">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  {tr("自动质检门禁（失败 0 Token 自动打回）", "Quality Gates (0-Token Auto-Reject on Failure)")}
                </span>
                <p className="text-[11.5px] text-[var(--ink-muted)]">
                  {tr("例如：pytest / npm run build，每次代码交付自动运行验收。", "e.g. pytest or npm run build — runs automatically after every code task.")}
                </p>
              </div>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => setGates((prev) => [...prev, { level: "L1", name: "Build / Test", command: "" }])}
              >
                <Plus className="w-3 h-3" />
                {tr("添加门禁", "Add Gate")}
              </Button>
            </div>
            {gates.map((g, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={g.level}
                  onChange={(e) => setGates((prev) => prev.map((x, i) => (i === idx ? { ...x, level: e.target.value } : x)))}
                  className={`${studioSelectCls} col-span-2 !h-8 text-[12px]`}
                >
                  <option value="L1">L1</option>
                  <option value="L2">L2</option>
                  <option value="L3">L3</option>
                </select>
                <input
                  value={g.name}
                  onChange={(e) => setGates((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                  placeholder={tr("名称", "Name")}
                  className={`${studioInputCls} col-span-3 !h-8 text-[12px]`}
                />
                <input
                  value={g.command}
                  onChange={(e) => setGates((prev) => prev.map((x, i) => (i === idx ? { ...x, command: e.target.value } : x)))}
                  placeholder="pytest -q / npm run build"
                  className={`${studioInputCls} col-span-6 !h-8 font-mono text-[12px]`}
                />
                <button
                  type="button"
                  onClick={() => setGates((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 flex justify-center text-[var(--ink-muted)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* File Content Preview Modal */}
      <Modal
        open={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        maxWidth="max-w-3xl"
        title={previewFile && <span className="font-mono text-[14px]">{previewFile.path}</span>}
      >
        {previewFile && (
          <pre className="p-4 text-[12px] font-mono bg-[var(--code-bg)] text-[var(--code-ink)] overflow-x-auto whitespace-pre-wrap leading-relaxed">
            {previewFile.content}
          </pre>
        )}
      </Modal>
    </div>
  );
}
