import { useMemo, useState } from "react";
import {
  Compass,
  ExternalLink,
  FolderKanban,
  Globe,
  Loader2,
  MessageCircle,
  MessageSquare,
  Package,
  SlidersHorizontal,
  Workflow,
} from "lucide-react";
import { api } from "../../api";
import { useAppData, type ProjectTab } from "../../context/AppDataContext";
import { useI18n } from "../../i18n";
import {
  Badge,
  Button,
  EmptyState,
  Modal,
  StudioAvatar,
} from "../../ui/primitives";
import { AutopilotTab } from "./autopilot/AutopilotTab";
import { DeliverablesTab } from "./deliverables/DeliverablesTab";
import { DiscussTab } from "./discuss/DiscussTab";
import { ProjectToolsDrawer } from "./discuss/ProjectToolsDrawer";
import { FlowTab } from "./flow/FlowTab";

export function ProjectWorkspace() {
  const { tr } = useI18n();
  const {
    activeChannel,
    nav,
    setProjectTab, openProject,
    tasks,
    missions,
    agentMap,
    runningChannels,
    setNewGroupOpen,
    openLaunchMissionModal,
  } = useAppData();

  const [toolsOpen, setToolsOpen] = useState(false);
  const [previewModal, setPreviewModal] = useState<{
    open: boolean;
    loading: boolean;
    url: string;
    error: string;
  }>({ open: false, loading: false, url: "", error: "" });

  const projectMissions = useMemo(
    () => (activeChannel ? missions.filter((m) => m.channel_id === activeChannel.id) : []),
    [activeChannel, missions]
  );

  const pendingTasksCount = useMemo(
    () => tasks.filter((t) => t.status === "todo" || t.status === "running" || t.status === "in_review").length,
    [tasks]
  );
  const pendingCheckpointsCount = useMemo(
    () => projectMissions.reduce((s, m) => s + (m.pending_checkpoints || 0), 0),
    [projectMissions]
  );

  const handleOpenPreview = async () => {
    if (!activeChannel) return;
    setPreviewModal({ open: true, loading: true, url: "", error: "" });
    try {
      const res = await api.startPreviewServer(activeChannel.id);
      setPreviewModal({ open: true, loading: false, url: res.url, error: "" });
    } catch (e) {
      setPreviewModal({
        open: true,
        loading: false,
        url: "",
        error: e instanceof Error ? e.message : tr("无法启动预览服务", "Failed to start preview"),
      });
    }
  };

  if (!activeChannel) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <EmptyState
          icon={<FolderKanban className="w-6 h-6" />}
          title={tr("请选择或创建一个项目空间", "Select or Create a Project")}
          action={
            <Button variant="primary" onClick={() => setNewGroupOpen(true)}>
              {tr("新建项目", "New Project")}
            </Button>
          }
        />
      </div>
    );
  }

  /* ---------- 1-on-1 Member Direct Chat Mode ---------- */
  if (nav.section === "dm" || activeChannel.type === "dm") {
    const dmAgent = activeChannel.dm_agent_id ? agentMap.get(activeChannel.dm_agent_id) : undefined;
    return (
      <div data-testid="dm-workspace" className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <header className="px-5 py-3 border-b border-[var(--border)] bg-[var(--bg-surface)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <StudioAvatar entity={dmAgent} fallbackName={activeChannel.name} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-[15.5px] font-bold text-[var(--ink-primary)] truncate">
                  {dmAgent?.name || activeChannel.name}
                </h1>
                <Badge tone="neutral">
                  <MessageCircle className="w-3 h-3" />
                  {tr("1v1 私聊", "Direct")}
                </Badge>
              </div>
              <p className="text-[12px] text-[var(--ink-secondary)] truncate">
                {dmAgent ? `${dmAgent.role_title} · ${dmAgent.engine} (${dmAgent.model || "default"})` : activeChannel.description}
              </p>
            </div>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setToolsOpen(true)}>
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {tr("会话与模型", "Tune")}
          </Button>
        </header>

        <DiscussTab channel={activeChannel} />
        <ProjectToolsDrawer open={toolsOpen} onClose={() => setToolsOpen(false)} channel={activeChannel} />
      </div>
    );
  }

  /* ---------- Unified Group Project Workspace ---------- */
  const isBusy = Boolean(
    runningChannels[activeChannel.id] ||
      projectMissions.some((m) => m.status === "planning" || m.status === "running")
  );

  const tabs: Array<{ id: ProjectTab; icon: typeof MessageSquare; zh: string; en: string; count?: number; warn?: boolean }> = [
    { id: "discuss", icon: MessageSquare, zh: "协作室", en: "Discuss" },
    { id: "flow", icon: Workflow, zh: "推进图", en: "Flow", count: pendingTasksCount },
    {
      id: "autopilot",
      icon: Compass,
      zh: pendingCheckpointsCount ? "去拍板" : "大管家",
      en: pendingCheckpointsCount ? "Review now" : "Autopilot",
      count: pendingCheckpointsCount || projectMissions.length,
      warn: pendingCheckpointsCount > 0,
    },
    { id: "deliverables", icon: Package, zh: "交付物", en: "Deliverables" },
  ];

  return (
    <div data-testid="project-workspace" className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Unified 3-Zone Studio Project Header */}
      <header className="px-4 sm:px-5 py-2.5 border-b border-[var(--border)] bg-[var(--bg-surface)] shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isBusy ? "bg-[var(--accent)] animate-pulse" : "bg-[var(--ink-primary)]"
            }`}
          />
          <h1 className="text-[15.5px] font-bold tracking-[-0.02em] text-[var(--ink-primary)] truncate">
            {activeChannel.name}
          </h1>
          {isBusy && <Badge tone="accent">{tr("运行中", "Live")}</Badge>}
          {activeChannel.archived && <Badge tone="neutral">{tr("已归档", "Archived")}</Badge>}
        </div>

        {/* Center Segmented Floating Pill Bar */}
        <div className="inline-flex p-1 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] overflow-x-auto max-w-full">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = nav.projectTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-testid={`project-tab-${t.id}`}
                onClick={() => {
                  const pending = projectMissions.find(m => m.pending_checkpoints > 0);
                  if (t.id === "autopilot" && pending) {
                    openProject(activeChannel.id, "autopilot", { missionId: pending.id });
                    if (active && nav.selectedMissionId === pending.id)
                      document.querySelector('[data-testid="checkpoint-cards"]')?.scrollIntoView({block:"start"});
                  } else setProjectTab(t.id);
                }}
                className={`h-7.5 px-3 py-1 rounded-lg text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[var(--shadow-xs)]"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? "text-[var(--accent)]" : ""}`} />
                <span>{tr(t.zh, t.en)}</span>
                {t.count !== undefined && t.count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                      t.warn
                        ? "bg-[var(--brand)] text-white"
                        : active
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "bg-[var(--bg-hover)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button size="xs" variant="secondary" onClick={handleOpenPreview}>
            <Globe className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>{tr("预览", "Preview")}</span>
          </Button>
          <Button
            size="xs"
            variant="primary"
            data-testid="project-header-autopilot-btn"
            onClick={() => openLaunchMissionModal({ channelId: activeChannel.id })}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>{tr("交由大管家", "Autopilot")}</span>
          </Button>
          <Button
            size="xs"
            variant="secondary"
            data-testid="project-tools-btn"
            onClick={() => setToolsOpen(true)}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{tr("工具箱", "Tools")}</span>
          </Button>
        </div>
      </header>

      {/* Active Tab Body */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--bg-canvas)]">
        {nav.projectTab === "discuss" && <DiscussTab channel={activeChannel} />}
        {nav.projectTab === "flow" && <FlowTab channel={activeChannel} />}
        {nav.projectTab === "autopilot" && <AutopilotTab channel={activeChannel} />}
        {nav.projectTab === "deliverables" && (
          <DeliverablesTab channel={activeChannel} onOpenPreview={handleOpenPreview} />
        )}
      </div>

      {/* Right Slide-Over Project Toolbox Drawer */}
      <ProjectToolsDrawer open={toolsOpen} onClose={() => setToolsOpen(false)} channel={activeChannel} />

      {/* Live Web / 3D Preview Modal */}
      <Modal
        open={previewModal.open}
        onClose={() => setPreviewModal((p) => ({ ...p, open: false }))}
        maxWidth="max-w-5xl"
        title={
          <>
            <Globe className="w-4.5 h-4.5 text-[var(--accent)]" />
            {tr(`本地实时预览 · ${activeChannel.name}`, `Live Preview · ${activeChannel.name}`)}
          </>
        }
      >
        <div className="p-4 space-y-3">
          {previewModal.loading ? (
            <div className="h-[60vh] flex flex-col items-center justify-center gap-2 text-[var(--ink-secondary)]">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
              <span className="text-[13px]">{tr("正在启动本地预览服务...", "Starting local preview server...")}</span>
            </div>
          ) : previewModal.error ? (
            <div className="p-6 rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] text-[13px]">
              {previewModal.error}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <code className="px-2.5 py-1 rounded-lg bg-[var(--bg-inset)] font-mono text-[var(--ink-secondary)]">
                  {previewModal.url}
                </code>
                <div className="flex items-center gap-2">
                  <a
                    href={previewModal.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline font-medium"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {tr("新窗口打开", "Open in Tab")}
                  </a>
                  <Button
                    size="xs"
                    variant="danger"
                    onClick={async () => {
                      await api.stopPreviewServer(activeChannel.id);
                      setPreviewModal({ open: false, loading: false, url: "", error: "" });
                    }}
                  >
                    {tr("停止预览", "Stop")}
                  </Button>
                </div>
              </div>
              <iframe
                src={previewModal.url}
                title="Local Preview"
                className="w-full h-[65vh] rounded-xl border border-[var(--border)] bg-white"
              />
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
