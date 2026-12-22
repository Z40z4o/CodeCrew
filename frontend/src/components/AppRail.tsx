import {
  BookOpen,
  CheckSquare,
  Compass,
  FolderGit2,
  Languages,
  MessageSquare,
  Settings,
  Sparkles,
} from "lucide-react";
import { useI18n } from "../i18n";

export type AppView = "messages" | "tasks" | "chief" | "memories" | "artifacts" | "settings";

interface AppRailProps {
  activeView: AppView;
  setActiveView: (v: AppView) => void;
  pendingTasksCount: number;
  pendingCheckpointsCount?: number;
}

export function AppRail({
  activeView,
  setActiveView,
  pendingTasksCount,
  pendingCheckpointsCount = 0,
}: AppRailProps) {
  const { locale, toggleLocale, tr } = useI18n();

  const navItems: Array<{
    id: AppView;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: "messages", label: tr("消息", "Chat"), icon: <MessageSquare className="w-5 h-5" /> },
    {
      id: "tasks",
      label: tr("任务", "Tasks"),
      icon: <CheckSquare className="w-5 h-5" />,
      badge: pendingTasksCount || undefined,
    },
    {
      id: "chief",
      label: tr("总控", "Chief"),
      icon: <Compass className="w-5 h-5" />,
      badge: pendingCheckpointsCount || undefined,
    },
    { id: "memories", label: tr("记忆", "Memory"), icon: <BookOpen className="w-5 h-5" /> },
    { id: "artifacts", label: tr("成果", "Files"), icon: <FolderGit2 className="w-5 h-5" /> },
    { id: "settings", label: tr("设置", "Settings"), icon: <Settings className="w-5 h-5" /> },
  ];

  return (
    <nav className="w-[62px] shrink-0 bg-[#1F2329] text-white flex flex-col items-center py-3.5 select-none">
      <div
        className="w-9 h-9 rounded-xl bg-[#3370FF] flex items-center justify-center shadow-sm mb-5"
        title="AI Company Hub"
      >
        <Sparkles className="w-4 h-4 text-white" />
      </div>

      <div className="flex-1 flex flex-col items-center gap-2 w-full px-1.5">
        {navItems.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveView(item.id)}
              className={`relative w-full py-2 rounded-xl flex flex-col items-center gap-1 transition ${
                active
                  ? "bg-[#3370FF]/20 text-[#689BFF]"
                  : "text-[#A6ABB4] hover:bg-white/5 hover:text-white"
              }`}
            >
              {active && (
                <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r bg-[#3370FF]" />
              )}
              {item.icon}
              <span className="text-[10.5px] font-medium leading-none">{item.label}</span>
              {item.badge !== undefined && (
                <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#F54A45] text-white text-[10px] font-semibold flex items-center justify-center">
                  {item.badge > 99 ? "99+" : item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={toggleLocale}
        title={tr("Switch to English", "切换到简体中文")}
        data-testid="locale-toggle"
        className="mb-3 w-11 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-[#C9CDD4] hover:text-white flex flex-col items-center gap-0.5 transition"
      >
        <Languages className="w-3.5 h-3.5" />
        <span className="text-[10px] font-semibold leading-none">
          {locale === "zh" ? "EN" : "中文"}
        </span>
      </button>

      <div
        className="w-8 h-8 rounded-full bg-[#2B7062] text-white text-[11px] font-semibold flex items-center justify-center"
        title={tr("老板 (You)", "Boss (You)")}
      >
        {tr("老板", "You")}
      </div>
    </nav>
  );
}
