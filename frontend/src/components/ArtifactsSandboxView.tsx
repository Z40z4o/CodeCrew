import { useEffect, useState } from "react";
import { ArrowLeft, Cloud, FileText, FolderGit2, FolderOpen, HardDrive, Plus, Save, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import type { Channel, QualityGate, SandboxModeType, SystemHealth } from "../types";

interface ArtifactsSandboxViewProps {
  channel: Channel | null;
  health: SystemHealth | null;
  onRefreshAll: () => Promise<void>;
  onBackToChat?: () => void;
}

export function ArtifactsSandboxView({
  channel,
  health,
  onRefreshAll,
  onBackToChat,
}: ArtifactsSandboxViewProps) {
  const { tr } = useI18n();
  const [wsPath, setWsPath] = useState("");
  const [ghUrl, setGhUrl] = useState("");
  const [drivePath, setDrivePath] = useState("");
  const [sandboxMode, setSandboxMode] = useState<SandboxModeType>("local_worktree");
  const [sandboxImage, setSandboxImage] = useState("python:3.12-slim");
  const [sandboxEndpoint, setSandboxEndpoint] = useState("");
  const [qualityGates, setQualityGates] = useState<QualityGate[]>([]);

  const [artifacts, setArtifacts] = useState<{
    workspace_files: Array<{ path: string; size: number }>;
    drive_files: Array<{ path: string; size: number }>;
  }>({ workspace_files: [], drive_files: [] });
  const [preview, setPreview] = useState<{ path: string; scope: string; content: string } | null>(
    null
  );
  const [savedTip, setSavedTip] = useState<string | null>(null);

  useEffect(() => {
    if (!channel) return;
    let cancelled = false;
    setPreview(null);
    setSavedTip(null);
    setWsPath(channel.workspace_path || "");
    setGhUrl(channel.github_url || "");
    setDrivePath(channel.drive_sync_path || "");
    setSandboxMode(channel.sandbox_mode || "local_worktree");
    setSandboxImage(channel.sandbox_image || "python:3.12-slim");
    setSandboxEndpoint(channel.sandbox_endpoint || "");
    setQualityGates(channel.quality_gates || []);
    api
      .listArtifacts(channel.id)
      .then((res) => {
        if (!cancelled) {
          setArtifacts({ workspace_files: res.workspace_files, drive_files: res.drive_files });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [channel?.id]);

  if (!channel) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F7F8FA] text-[#8F959E] text-sm">
        {tr("请先选择一个项目群", "Select a project channel first")}
      </div>
    );
  }

  const saveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.updateChannel(channel.id, {
      workspace_path: wsPath.trim(),
      github_url: ghUrl.trim(),
      drive_sync_path: drivePath.trim(),
      sandbox_mode: sandboxMode,
      sandbox_image: sandboxImage.trim() || "python:3.12-slim",
      sandbox_endpoint: sandboxEndpoint.trim(),
      quality_gates: qualityGates.filter((g) => g.command.trim() !== ""),
    });
    const res = await api.listArtifacts(channel.id);
    setArtifacts({ workspace_files: res.workspace_files, drive_files: res.drive_files });
    setSavedTip(tr("成果存储与沙箱配置已保存", "Workspace & sandbox settings saved"));
    await onRefreshAll();
  };

  const openFile = async (scope: "workspace" | "drive", path: string) => {
    const res = await api.previewFile(channel.id, scope, path);
    setPreview(res);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F7F8FA] p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            {onBackToChat && (
              <button
                onClick={onBackToChat}
                className="h-8 px-3 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[#1F2329] text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0 mt-0.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> {tr("返回群聊", "Back to Chat")}
              </button>
            )}
            <div>
              <h1 className="text-[19px] font-semibold text-[#1F2329]">
                {tr(`成果空间与执行沙箱 · ${channel.name}`, `Artifacts & Sandbox · ${channel.name}`)}
              </h1>
              <p className="text-[13px] text-[#646A73]">
                {tr(
                  "代码走 GitHub + Git Worktree，非代码报告/文档同步 Google Drive；支持切换 Docker 或远程云沙箱验证。",
                  "Code ships via GitHub + Git Worktree; reports archive to Drive sync folder. Supports Docker or remote cloud sandboxes."
                )}
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-white border border-[#E5E6EB] text-[12px] text-[#646A73]">
            {tr("Docker 状态：", "Docker: ")}
            {health?.docker?.installed ? health.docker.version : tr("未安装", "Not installed")}
          </span>
        </div>

        <form
          onSubmit={saveConfig}
          className="p-5 rounded-2xl bg-white border border-[#E5E6EB] grid grid-cols-1 md:grid-cols-2 gap-4 text-[13px]"
        >
          <div className="space-y-3">
            <div className="font-semibold text-[#1F2329] flex items-center gap-2">
              <FolderGit2 className="w-4 h-4 text-[#3370FF]" /> {tr("代码与 GitHub 仓库", "Code & GitHub Repository")}
            </div>
            <div>
              <label className="text-[12px] text-[#646A73] block mb-1">{tr("本地 Git 工作区", "Local Git Workspace")}</label>
              <div className="flex gap-1.5">
                <input
                  value={wsPath}
                  onChange={(e) => setWsPath(e.target.value)}
                  className="flex-1 h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await api.pickFolder(wsPath).catch(() => ({ picked: "" }));
                    if (res.picked) setWsPath(res.picked);
                  }}
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[#646A73] text-[12px] inline-flex items-center gap-1 shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> {tr("浏览", "Browse")}
                </button>
              </div>
            </div>
            <div>
              <label className="text-[12px] text-[#646A73] block mb-1">{tr("GitHub 仓库 URL", "GitHub Repository URL")}</label>
              <input
                value={ghUrl}
                onChange={(e) => setGhUrl(e.target.value)}
                placeholder="https://github.com/yourname/project"
                className="w-full h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
              />
            </div>
            <div>
              <label className="text-[12px] text-[#646A73] block mb-1">
                {tr("Google Drive / 文档同步目录", "Google Drive / Docs Sync Folder")}
              </label>
              <div className="flex gap-1.5">
                <input
                  value={drivePath}
                  onChange={(e) => setDrivePath(e.target.value)}
                  placeholder={tr("选择本地同步目录", "Select local sync folder")}
                  className="flex-1 h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await api.pickFolder(drivePath).catch(() => ({ picked: "" }));
                    if (res.picked) setDrivePath(res.picked);
                  }}
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[#646A73] text-[12px] inline-flex items-center gap-1 shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> {tr("浏览", "Browse")}
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="font-semibold text-[#1F2329] flex items-center gap-2">
              <Cloud className="w-4 h-4 text-[#3370FF]" /> {tr("执行沙箱模式", "Execution Sandbox Mode")}
            </div>
            <div>
              <label className="text-[12px] text-[#646A73] block mb-1">{tr("沙箱模式", "Sandbox Mode")}</label>
              <select
                value={sandboxMode}
                onChange={(e) => setSandboxMode(e.target.value as SandboxModeType)}
                className="w-full h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[13px]"
              >
                <option value="local_worktree">{tr("本地 Git Worktree（极速默认）", "Local Git Worktree (Fast Default)")}</option>
                <option value="docker_sandbox">{tr("Docker 容器隔离沙箱（任务后自动容器验证）", "Docker Container Sandbox (Post-task verification)")}</option>
                <option value="remote_sandbox">{tr("远程云沙箱 HTTP Worker", "Remote Cloud Sandbox HTTP Worker")}</option>
              </select>
            </div>
            <div>
              <label className="text-[12px] text-[#646A73] block mb-1">{tr("Docker 镜像", "Docker Image")}</label>
              <input
                value={sandboxImage}
                onChange={(e) => setSandboxImage(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
              />
            </div>
            <div>
              <label className="text-[12px] text-[#646A73] block mb-1">{tr("远程云沙箱 Endpoint", "Remote Sandbox Endpoint")}</label>
              <input
                value={sandboxEndpoint}
                onChange={(e) => setSandboxEndpoint(e.target.value)}
                placeholder="https://sandbox.example.com/run"
                className="w-full h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono text-[12px]"
              />
            </div>
          </div>

          <div className="md:col-span-2 pt-3 border-t border-[#F0F1F5] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[#1F2329] flex items-center gap-2 text-[13px]">
                <ShieldCheck className="w-4 h-4 text-[#059669]" />{" "}
                {tr(
                  "零 Token 确定性质量门禁（L1/L2/L3 · 报错自动折叠回喂持续模式）",
                  "Zero-Token Deterministic Quality Gates (L1/L2/L3 · Auto-feeds errors to persistent loops)"
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() =>
                    setQualityGates((prev) => [
                      ...prev,
                      { level: "L2", name: tr("Pytest 单测", "Pytest Suite"), command: "pytest -q" },
                    ])
                  }
                  className="px-2 py-1 rounded bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#1F2329]"
                >
                  {tr("+ Pytest 模板", "+ Pytest Preset")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setQualityGates((prev) => [
                      ...prev,
                      { level: "L1", name: tr("前端构建校验", "Frontend Build"), command: "npm run build" },
                    ])
                  }
                  className="px-2 py-1 rounded bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#1F2329]"
                >
                  {tr("+ Vite Build 模板", "+ Vite Build Preset")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setQualityGates((prev) => [
                      ...prev,
                      {
                        level: prev.length === 0 ? "L1" : prev.length === 1 ? "L2" : "L3",
                        name: tr("自定义检查", "Custom Gate"),
                        command: "",
                      },
                    ])
                  }
                  className="px-2 py-1 rounded bg-[#EBF2FF] hover:bg-[#DCE7FF] text-[#3370FF] inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> {tr("添加门禁", "Add Gate")}
                </button>
              </div>
            </div>

            {qualityGates.length === 0 ? (
              <div className="text-[12px] text-[#8F959E]">
                {tr(
                  "暂未配置自动门禁。添加后，Coder 改完代码会自动在本地跑命令验证；失败则折叠关键报错栈喂给持续模式自修，全绿才允许进入审查。",
                  "No quality gates configured yet. Once added, tasks run these commands automatically; failures feed compact logs back for self-repair before review."
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {qualityGates.map((g, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center text-[12px]">
                    <select
                      value={g.level}
                      onChange={(e) =>
                        setQualityGates((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, level: e.target.value } : x))
                        )
                      }
                      className="col-span-2 h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3]"
                    >
                      <option value="L1">{tr("L1 语法/类型", "L1 Lint/Types")}</option>
                      <option value="L2">{tr("L2 单元测试", "L2 Unit Tests")}</option>
                      <option value="L3">{tr("L3 打包构建", "L3 Build")}</option>
                    </select>
                    <input
                      value={g.name}
                      onChange={(e) =>
                        setQualityGates((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                        )
                      }
                      placeholder={tr("门禁名称", "Gate name")}
                      className="col-span-3 h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3]"
                    />
                    <input
                      value={g.command}
                      onChange={(e) =>
                        setQualityGates((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, command: e.target.value } : x))
                        )
                      }
                      placeholder={tr("命令，如 pytest -q 或 npm run build", "Command, e.g. pytest -q or npm run build")}
                      className="col-span-6 h-8 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setQualityGates((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="col-span-1 h-8 flex items-center justify-center rounded-lg text-[#8F959E] hover:text-[#F54A45] hover:bg-[#FEECEB]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="md:col-span-2 flex items-center justify-between pt-2 border-t border-[#F0F1F5]">
            <span className="text-[12px] text-[#059669]">{savedTip || ""}</span>
            <button
              type="submit"
              className="h-9 px-4 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" /> {tr("保存配置", "Save Settings")}
            </button>
          </div>
        </form>

        {/* Split Explorer + Inline Preview */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-4">
            <div className="p-4 rounded-2xl bg-white border border-[#E5E6EB] space-y-2">
              <div className="text-[13px] font-semibold text-[#1F2329] flex items-center gap-1.5">
                <FolderGit2 className="w-4 h-4 text-[#3370FF]" /> {tr("本地代码工作区", "Local Code Workspace")} (
                {artifacts.workspace_files.length})
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-[#F0F1F5]">
                {artifacts.workspace_files.map((f) => (
                  <button
                    key={f.path}
                    onClick={() => openFile("workspace", f.path)}
                    className="w-full py-1.5 px-2 hover:bg-[#F5F6F7] rounded flex items-center justify-between text-[12px] text-left"
                  >
                    <span className="font-mono text-[#1F2329] truncate">{f.path}</span>
                    <span className="text-[#8F959E] shrink-0">{f.size}B</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white border border-[#E5E6EB] space-y-2">
              <div className="text-[13px] font-semibold text-[#1F2329] flex items-center gap-1.5">
                <HardDrive className="w-4 h-4 text-[#059669]" /> {tr("Google Drive 同步产物", "Drive Sync Artifacts")} (
                {artifacts.drive_files.length})
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-[#F0F1F5]">
                {artifacts.drive_files.length === 0 ? (
                  <div className="text-[12px] text-[#8F959E] py-4 text-center">
                    {tr(
                      "暂无归档文件（在任务看板点击「归档到 Drive」即可同步）",
                      'No archived files yet (click "Archive to Drive" on the Task Board)'
                    )}
                  </div>
                ) : (
                  artifacts.drive_files.map((f) => (
                    <button
                      key={f.path}
                      onClick={() => openFile("drive", f.path)}
                      className="w-full py-1.5 px-2 hover:bg-[#F5F6F7] rounded flex items-center justify-between text-[12px] text-left"
                    >
                      <span className="font-mono text-[#1F2329] truncate">{f.path}</span>
                      <span className="text-[#8F959E] shrink-0">{f.size}B</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 p-4 rounded-2xl bg-white border border-[#E5E6EB] flex flex-col">
            <div className="flex items-center gap-2 pb-2.5 border-b border-[#E5E6EB] text-[13px] font-semibold text-[#1F2329]">
              <FileText className="w-4 h-4 text-[#3370FF]" />
              {preview ? `${preview.scope} / ${preview.path}` : tr("文件在线预览", "Inline File Preview")}
            </div>
            <pre className="flex-1 mt-3 p-3 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] text-[12px] font-mono text-[#1F2329] max-h-[380px] overflow-auto whitespace-pre-wrap">
              {preview ? preview.content : tr("点击左侧任意文件即可在线预览内容。", "Click any file on the left to preview it here.")}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
