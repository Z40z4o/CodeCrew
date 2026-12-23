import { useMemo, useState } from "react";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Compass,
  FolderKanban,
  Home,
  Languages,
  Leaf,
  Menu,
  MessageCircle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { useTheme } from "../context/ThemeContext";
import { useI18n } from "../i18n";
import { StudioAvatar, ToastStack } from "../ui/primitives";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { tr, locale, toggleLocale } = useI18n();
  const { isDark, toggleTheme, isPro, setExpMode } = useTheme();
  const {
    groupChannels,
    agents,
    missions,
    nav,
    goHome,
    openProject,
    openDm,
    openTeam,
    openControl,
    runningChannels,
    unreadCounts,
    pendingCheckpointsCount,
    activeMissionsCount,
    setCommandPaletteOpen,
    setNewGroupOpen,
    toasts,
    dismissToast,
  } = useAppData();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const activeProjects = useMemo(
    () => groupChannels.filter((c) => !c.archived),
    [groupChannels]
  );
  const archivedProjects = useMemo(
    () => groupChannels.filter((c) => c.archived),
    [groupChannels]
  );

  const projectPendingMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of missions) {
      if (m.pending_checkpoints > 0) {
        map.set(m.channel_id, (map.get(m.channel_id) || 0) + m.pending_checkpoints);
      }
    }
    return map;
  }, [missions]);

  const projectAutopilotRunning = useMemo(() => {
    const set = new Set<string>();
    for (const m of missions) {
      if (m.status === "planning" || m.status === "running") set.add(m.channel_id);
    }
    return set;
  }, [missions]);

  const closeMobile = () => setMobileOpen(false);

  const renderSidebarInner = (compact: boolean) => (
    <div className="h-full flex flex-col bg-[var(--bg-sidebar)] border-r border-[var(--border)] select-none">
      {/* Brand Row */}
      <div className={`h-14 px-3 flex items-center ${compact ? "justify-center" : "justify-between"} shrink-0`}>
        <button
          type="button"
          onClick={() => {
            goHome();
            closeMobile();
          }}
          className="flex items-center gap-2.5 min-w-0 group"
          title="AI Company Hub"
        >
          <div className="w-8 h-8 rounded-xl bg-[var(--accent)] text-white flex items-center justify-center shadow-sm shrink-0 group-hover:scale-[1.03] transition-transform">
            <Sparkles className="w-4 h-4" />
          </div>
          {!compact && (
            <div className="min-w-0 text-left">
              <div className="text-[14px] font-bold tracking-[-0.02em] text-[var(--ink-primary)] truncate">
                AI Company Hub
              </div>
              <div className="text-[10.5px] text-[var(--ink-muted)] truncate">
                {tr("智能协作工作室", "Personal AI Studio")}
              </div>
            </div>
          )}
        </button>
        {!compact && (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title={tr("收起侧边栏", "Collapse sidebar")}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Quick Search / Command Palette Trigger */}
      <div className={`px-3 pb-2.5 shrink-0 ${compact ? "flex justify-center" : ""}`}>
        <button
          type="button"
          data-testid="open-command-palette-btn"
          onClick={() => {
            setCommandPaletteOpen(true);
            closeMobile();
          }}
          title={tr("快捷搜索与指令 (Ctrl+K)", "Quick search & commands (Ctrl+K)")}
          className={
            compact
              ? "w-9 h-9 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] flex items-center justify-center transition"
              : "w-full h-9 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] flex items-center justify-between gap-2 text-[12.5px] transition"
          }
        >
          <span className="inline-flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 shrink-0" />
            {!compact && <span>{tr("快速跳转 / 搜消息...", "Jump or search...")}</span>}
          </span>
          {!compact && (
            <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-inset)] border border-[var(--border)] font-mono text-[10px] text-[var(--ink-muted)] shrink-0">
              Ctrl K
            </kbd>
          )}
        </button>
      </div>

      {/* Primary Pillars */}
      <nav className="px-2.5 space-y-1 shrink-0">
        {[
          {
            id: "home" as const,
            testId: "nav-home",
            icon: Home,
            zh: "工作台",
            en: "Home",
            badge: pendingCheckpointsCount,
            badgeTone: "warn" as const,
            onClick: () => {
              goHome();
              closeMobile();
            },
          },
          {
            id: "team" as const,
            testId: "nav-team",
            icon: Users,
            zh: "AI 团队",
            en: "AI Team",
            badge: 0,
            badgeTone: "neutral" as const,
            onClick: () => {
              openTeam();
              closeMobile();
            },
          },
          {
            id: "control" as const,
            testId: "nav-control",
            icon: SlidersHorizontal,
            zh: "控制台",
            en: "Control",
            badge: 0,
            badgeTone: "neutral" as const,
            onClick: () => {
              openControl();
              closeMobile();
            },
          },
        ].map((item) => {
          const Icon = item.icon;
          const active = nav.section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={item.testId}
              onClick={item.onClick}
              title={compact ? tr(item.zh, item.en) : undefined}
              className={`w-full h-9 ${compact ? "justify-center px-0" : "px-2.5 justify-between"} rounded-xl flex items-center gap-2 text-[13px] font-medium transition-colors relative ${
                active
                  ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs border border-[var(--border)]"
                  : "text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] border border-transparent"
              }`}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                {!compact && <span className="truncate">{tr(item.zh, item.en)}</span>}
              </span>
              {item.badge > 0 && (
                <span
                  className={`${
                    compact ? "absolute -top-1 -right-1" : ""
                  } min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--warn)] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums`}
                >
                  {item.badge > 99 ? "99+" : item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Scrollable Projects & Direct Chat List */}
      <div className="flex-1 overflow-y-auto px-2.5 pt-4 pb-3 space-y-4">
        {/* Projects Section */}
        <div className="space-y-1">
          {!compact ? (
            <div className="px-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <FolderKanban className="w-3.5 h-3.5" />
                {tr("项目空间", "Projects")}
                {activeMissionsCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-[var(--active-soft)] text-[var(--active)] text-[9.5px] normal-case font-medium">
                    {activeMissionsCount} {tr("托管中", "auto")}
                  </span>
                )}
              </span>
              <button
                type="button"
                data-testid="sidebar-new-project-btn"
                onClick={() => {
                  setNewGroupOpen(true);
                  closeMobile();
                }}
                title={tr("新建项目空间", "New project")}
                className="p-1 rounded-md hover:bg-[var(--bg-hover)] text-[var(--ink-secondary)] hover:text-[var(--accent)] transition"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setNewGroupOpen(true)}
                title={tr("新建项目空间", "New project")}
                className="w-9 h-9 rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeProjects.map((ch) => {
            const selected = nav.section === "project" && nav.projectId === ch.id;
            const isBusy = Boolean(runningChannels[ch.id] || projectAutopilotRunning.has(ch.id));
            const pendingCp = projectPendingMap.get(ch.id) || 0;
            const unread = unreadCounts[ch.id] || 0;
            return (
              <button
                key={ch.id}
                type="button"
                data-testid={`sidebar-project-${ch.id}`}
                onClick={() => {
                  openProject(ch.id, pendingCp > 0 ? "autopilot" : "discuss");
                  closeMobile();
                }}
                title={ch.name}
                className={`w-full h-9 ${compact ? "justify-center px-0" : "px-2.5 justify-between"} rounded-xl flex items-center gap-2 text-[13px] transition-colors relative ${
                  selected
                    ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] font-semibold border border-[var(--border)] shadow-xs"
                    : "text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] border border-transparent"
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isBusy
                        ? "bg-[var(--active)] animate-pulse"
                        : pendingCp > 0
                        ? "bg-[var(--warn)]"
                        : selected
                        ? "bg-[var(--accent)]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  />
                  {!compact && <span className="truncate">{ch.name}</span>}
                </span>
                {!compact && (pendingCp > 0 || unread > 0) && (
                  <span className="flex items-center gap-1 shrink-0">
                    {pendingCp > 0 && (
                      <span
                        title={tr(`${pendingCp} 项待拍板`, `${pendingCp} pending sign-off`)}
                        className="px-1.5 py-0.2 rounded-full bg-[var(--warn-soft)] text-[var(--warn)] text-[10px] font-semibold tabular-nums"
                      >
                        {pendingCp}
                      </span>
                    )}
                    {unread > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-[var(--accent)] text-white text-[10px] font-semibold tabular-nums">
                        {unread}
                      </span>
                    )}
                  </span>
                )}
              </button>
            );
          })}

          {!compact && archivedProjects.length > 0 && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className="w-full px-2 py-1 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] flex items-center gap-1"
              >
                {showArchived ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                <Archive className="w-3 h-3" />
                <span>{tr(`已归档 (${archivedProjects.length})`, `Archived (${archivedProjects.length})`)}</span>
              </button>
              {showArchived && (
                <div className="pl-2 space-y-0.5 mt-0.5">
                  {archivedProjects.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        openProject(ch.id, "discuss");
                        closeMobile();
                      }}
                      className={`w-full h-8 px-2 rounded-lg text-[12px] text-left truncate transition ${
                        nav.section === "project" && nav.projectId === ch.id
                          ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium"
                          : "text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      {ch.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Direct 1-on-1 Chat Section */}
        <div className="space-y-1">
          {!compact && (
            <div className="px-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <MessageCircle className="w-3.5 h-3.5" />
                {tr("成员私聊", "Direct Chat")}
              </span>
            </div>
          )}
          {agents.map((ag) => {
            const selected = nav.section === "dm" && nav.dmAgentId === ag.id;
            const dmCid = `dm-${ag.id}`;
            const unread = unreadCounts[dmCid] || 0;
            const busy = Boolean(runningChannels[dmCid]);
            return (
              <button
                key={ag.id}
                type="button"
                data-testid={`sidebar-dm-${ag.id}`}
                onClick={() => {
                  openDm(ag.id);
                  closeMobile();
                }}
                title={`${ag.name} · ${ag.role_title}`}
                className={`w-full h-8.5 py-1 ${compact ? "justify-center px-0" : "px-2 justify-between"} rounded-xl flex items-center gap-2 text-[12.5px] transition-colors ${
                  selected
                    ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] font-semibold border border-[var(--border)] shadow-xs"
                    : "text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] border border-transparent"
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <StudioAvatar entity={ag} size="xs" />
                  {!compact && <span className="truncate">{ag.name}</span>}
                </span>
                {!compact && (
                  <span className="flex items-center gap-1 shrink-0">
                    {busy && <span className="w-1.5 h-1.5 rounded-full bg-[var(--active)] animate-pulse" />}
                    {unread > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-[var(--accent)] text-white text-[10px] font-semibold">
                        {unread}
                      </span>
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Studio Controls: Simple/Pro Mode + Theme + Locale */}
      <div className="p-2.5 border-t border-[var(--border)] space-y-2 shrink-0">
        {!compact ? (
          <>
            <div
              data-testid="exp-mode-toggle"
              className="grid grid-cols-2 p-0.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] text-[11.5px]"
            >
              <button
                type="button"
                data-testid="mode-simple-btn"
                onClick={() => setExpMode("simple")}
                className={`h-7 rounded-lg font-medium inline-flex items-center justify-center gap-1 transition-all ${
                  !isPro
                    ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Leaf className="w-3 h-3" />
                {tr("简洁", "Simple")}
              </button>
              <button
                type="button"
                data-testid="mode-pro-btn"
                onClick={() => setExpMode("pro")}
                className={`h-7 rounded-lg font-medium inline-flex items-center justify-center gap-1 transition-all ${
                  isPro
                    ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Zap className="w-3 h-3" />
                {tr("专业", "Pro")}
              </button>
            </div>
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                data-testid="theme-toggle"
                onClick={toggleTheme}
                className="flex-1 h-8 px-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center justify-center gap-1.5 transition"
              >
                {isDark ? <Sun className="w-3.5 h-3.5 text-[var(--warn)]" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{isDark ? tr("晨光", "Light") : tr("深夜", "Dark")}</span>
              </button>
              <button
                type="button"
                data-testid="lang-toggle"
                onClick={toggleLocale}
                className="h-8 px-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 transition"
              >
                <Languages className="w-3.5 h-3.5" />
                <span>{locale === "zh" ? "EN" : "中"}</span>
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              title={tr("展开侧边栏", "Expand sidebar")}
              className="w-9 h-9 rounded-xl hover:bg-[var(--bg-hover)] text-[var(--ink-secondary)] flex items-center justify-center"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setExpMode(isPro ? "simple" : "pro")}
              title={isPro ? tr("切回简洁模式", "Switch to Simple") : tr("切到专业模式", "Switch to Pro")}
              className="w-9 h-9 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--accent)] flex items-center justify-center"
            >
              {isPro ? <Zap className="w-4 h-4" /> : <Leaf className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? tr("切换晨光模式", "Light theme") : tr("切换深夜模式", "Dark theme")}
              className="w-9 h-9 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-secondary)] flex items-center justify-center"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-200 ${
          collapsed ? "w-[68px]" : "w-[244px]"
        }`}
      >
        {renderSidebarInner(collapsed)}
      </aside>

      {/* Mobile / Narrow Split-Pane Drawer */}
      {mobileOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
          className="fixed inset-0 z-50 lg:hidden bg-black/40 backdrop-blur-[1px] flex"
        >
          <div className="w-[260px] h-full shadow-2xl relative">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute top-3.5 right-3 z-10 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-secondary)]"
            >
              <X className="w-4 h-4" />
            </button>
            {renderSidebarInner(false)}
          </div>
        </div>
      )}

      {/* Main Content Stage */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Compact Mobile / Split-Pane Top Bar (visible < lg) */}
        <div className="lg:hidden h-12 px-3 border-b border-[var(--border)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="p-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-primary)]"
          >
            <Menu className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={goHome}
            className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Compass className="w-4 h-4 text-[var(--accent)]" />
            <span>AI Company Hub</span>
          </button>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="p-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--ink-secondary)]"
          >
            <Search className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
      </div>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
