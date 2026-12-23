import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Compass,
  FolderKanban,
  Home,
  Languages,
  Leaf,
  MessageCircle,
  Moon,
  Plus,
  Search,
  SlidersHorizontal,
  Sun,
  Users,
  Zap,
} from "lucide-react";
import { api } from "../api";
import { useAppData } from "../context/AppDataContext";
import { useTheme } from "../context/ThemeContext";
import { useI18n } from "../i18n";
import type { Message } from "../types";

interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette() {
  const { tr, toggleLocale } = useI18n();
  const { isDark, toggleTheme, isPro, toggleExpMode } = useTheme();
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    groupChannels,
    agents,
    managerBots,
    goHome,
    openProject,
    openDm,
    openTeam,
    openControl,
    setNewGroupOpen,
    openNewAgentModal,
    openNewManagerModal,
    openLaunchMissionModal,
  } = useAppData();

  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [msgHits, setMsgHits] = useState<Message[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery("");
      setActiveIdx(0);
      setMsgHits([]);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [commandPaletteOpen]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    const q = query.trim();
    if (q.length < 2) {
      setMsgHits([]);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .searchMessages(q, "", 12)
        .then(setMsgHits)
        .catch(() => setMsgHits([]));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [commandPaletteOpen, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      setCommandPaletteOpen(false);
      fn();
    };
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [
      {
        id: "act-mission",
        group: tr("快捷动作", "Quick Actions"),
        title: tr("交给大管家发起新目标", "Launch Autopilot Mission"),
        subtitle: tr("自动拆解任务、调度开发与验收", "Auto-plan DAG, delegate & review"),
        icon: <Compass className="w-4 h-4 text-[var(--accent)]" />,
        run: closeAnd(() => openLaunchMissionModal({})),
      },
      {
        id: "act-new-project",
        group: tr("快捷动作", "Quick Actions"),
        title: tr("新建项目空间", "New Project Space"),
        subtitle: tr("绑定代码目录并组建 AI 团队", "Bind workspace folder & pick team"),
        icon: <Plus className="w-4 h-4 text-[var(--accent)]" />,
        run: closeAnd(() => setNewGroupOpen(true)),
      },
      {
        id: "act-new-mgr",
        group: tr("快捷动作", "Quick Actions"),
        title: tr("新建专属大管家（管理 Bot）", "Create Manager Bot"),
        icon: <Bot className="w-4 h-4 text-[var(--active)]" />,
        run: closeAnd(() => openNewManagerModal("delivery")),
      },
      {
        id: "act-new-agent",
        group: tr("快捷动作", "Quick Actions"),
        title: tr("招募新 AI 成员", "Add AI Specialist"),
        icon: <Users className="w-4 h-4 text-[var(--success)]" />,
        run: closeAnd(() => openNewAgentModal(null)),
      },
      {
        id: "act-exp",
        group: tr("偏好切换", "Preferences"),
        title: isPro
          ? tr("切换到「简洁模式」（大众友好）", "Switch to Simple Mode")
          : tr("切换到「专业模式」（开发者全控件）", "Switch to Pro Mode"),
        icon: isPro ? <Leaf className="w-4 h-4 text-[var(--success)]" /> : <Zap className="w-4 h-4 text-[var(--accent)]" />,
        run: closeAnd(toggleExpMode),
      },
      {
        id: "act-theme",
        group: tr("偏好切换", "Preferences"),
        title: isDark ? tr("切换瓷白精工主题（浅色）", "Switch to Porcelain Light Theme") : tr("切换曜石深空主题（深色）", "Switch to Obsidian Dark Theme"),
        icon: isDark ? <Sun className="w-4 h-4 text-[var(--warn)]" /> : <Moon className="w-4 h-4" />,
        run: closeAnd(toggleTheme),
      },
      {
        id: "act-lang",
        group: tr("偏好切换", "Preferences"),
        title: tr("切换中英文界面 (ZH / EN)", "Toggle Language (ZH / EN)"),
        icon: <Languages className="w-4 h-4" />,
        run: closeAnd(toggleLocale),
      },
      {
        id: "nav-home",
        group: tr("页面导航", "Navigation"),
        title: tr("返回首页工作台", "Go to Home Launchpad"),
        icon: <Home className="w-4 h-4" />,
        run: closeAnd(goHome),
      },
      {
        id: "nav-control",
        group: tr("页面导航", "Navigation"),
        title: tr("打开控制台（额度 / 引擎 / MCP）", "Open Control Center"),
        icon: <SlidersHorizontal className="w-4 h-4" />,
        run: closeAnd(() => openControl("costs")),
      },
    ];

    for (const ch of groupChannels) {
      list.push({
        id: `proj-${ch.id}`,
        group: tr("项目空间", "Projects"),
        title: ch.name,
        subtitle: ch.workspace_path || ch.description || tr("进入协作室与推进图", "Open project workspace"),
        icon: <FolderKanban className="w-4 h-4 text-[var(--accent)]" />,
        run: closeAnd(() => openProject(ch.id, "discuss")),
      });
    }

    for (const mb of managerBots) {
      list.push({
        id: `mgr-${mb.id}`,
        group: tr("专属大管家", "Manager Bots"),
        title: mb.name,
        subtitle: `${mb.title} · ${mb.engine}`,
        icon: <Bot className="w-4 h-4 text-[var(--active)]" />,
        run: closeAnd(() => openTeam("managers", mb.id)),
      });
    }

    for (const ag of agents) {
      list.push({
        id: `dm-${ag.id}`,
        group: tr("成员 1v1 私聊", "Direct Chat"),
        title: ag.name,
        subtitle: `${ag.role_title} · ${ag.engine}`,
        icon: <MessageCircle className="w-4 h-4 text-[var(--success)]" />,
        run: closeAnd(() => openDm(ag.id)),
      });
    }

    const filtered = q
      ? list.filter(
          (i) =>
            i.title.toLowerCase().includes(q) ||
            (i.subtitle || "").toLowerCase().includes(q) ||
            i.group.toLowerCase().includes(q)
        )
      : list;

    if (msgHits.length > 0) {
      for (const m of msgHits.slice(0, 6)) {
        filtered.push({
          id: `msg-${m.id}`,
          group: tr("历史消息命中", "Message Matches"),
          title: `${m.sender_name}: ${m.content.replace(/\s+/g, " ").slice(0, 70)}`,
          subtitle: m.channel_name || m.channel_id,
          icon: <Search className="w-4 h-4 text-[var(--ink-muted)]" />,
          run: closeAnd(() => {
            if (m.channel_id.startsWith("dm-")) {
              openDm(m.channel_id.slice(3), m.id);
            } else {
              openProject(m.channel_id, "discuss", { msgId: m.id });
            }
          }),
        });
      }
    }

    return filtered;
  }, [
    agents,
    goHome,
    groupChannels,
    isDark,
    isPro,
    managerBots,
    msgHits,
    openControl,
    openDm,
    openLaunchMissionModal,
    openNewAgentModal,
    openNewManagerModal,
    openProject,
    openTeam,
    query,
    setCommandPaletteOpen,
    setNewGroupOpen,
    toggleExpMode,
    toggleLocale,
    toggleTheme,
    tr,
  ]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!commandPaletteOpen) return null;

  return (
    <div
      data-testid="command-palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) setCommandPaletteOpen(false);
      }}
      className="fixed inset-0 z-[70] bg-black/45 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4 animate-studio-in"
    >
      <div className="w-full max-w-xl rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] shadow-[var(--shadow-float)] overflow-hidden">
        <div className="px-4 h-12 border-b border-[var(--border)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setCommandPaletteOpen(false);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && items[activeIdx]) {
                e.preventDefault();
                items[activeIdx].run();
              }
            }}
            placeholder={tr("输入项目、成员、操作或消息关键词...", "Jump to project, teammate, action, or search messages...")}
            className="flex-1 bg-transparent text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-inset)] border border-[var(--border)] font-mono text-[10px] text-[var(--ink-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1">
          {items.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--ink-muted)]">
              {tr("没有匹配结果", "No matches found")}
            </div>
          ) : (
            items.map((item, idx) => {
              const showGroup = idx === 0 || items[idx - 1].group !== item.group;
              const isSelected = idx === activeIdx;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={item.run}
                    className={`w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left transition-colors ${
                      isSelected
                        ? "bg-[var(--accent-soft)] text-[var(--ink-primary)]"
                        : "hover:bg-[var(--bg-hover)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    <span className="shrink-0">{item.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11.5px] text-[var(--ink-muted)] truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
