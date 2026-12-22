import type { Agent } from "../types";

export const AVATAR_COLOR_PALETTE = [
  "#2563eb",
  "#7c3aed",
  "#059669",
  "#d97706",
  "#e11d48",
  "#0891b2",
  "#4f46e5",
  "#334155",
];

export const AVATAR_EMOJI_PRESETS = ["🤖", "🧠", "💻", "🔍", "🎨", "📋", "🚀", "🛡️"];

interface AgentAvatarProps {
  agent?: Pick<Agent, "name" | "avatar_color" | "avatar_url"> | null;
  fallbackName?: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
  title?: string;
}

const SIZE_MAP: Record<"xs" | "sm" | "md" | "lg", string> = {
  xs: "w-6 h-6 text-[10px]",
  sm: "w-7 h-7 text-[11px]",
  md: "w-8 h-8 text-[11px]",
  lg: "w-11 h-11 text-[16px]",
};

export function AgentAvatar({
  agent,
  fallbackName = "AI",
  size = "md",
  className = "",
  title,
}: AgentAvatarProps) {
  const name = agent?.name || fallbackName;
  const color = agent?.avatar_color || "#3370FF";
  const url = (agent?.avatar_url || "").trim();
  const sizeCls = SIZE_MAP[size];

  const isImg =
    url.startsWith("/") || url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:");
  const isEmoji = url.startsWith("emoji:");

  if (isImg) {
    return (
      <img
        src={url}
        alt={name}
        title={title}
        className={`${sizeCls} rounded-full object-cover shrink-0 bg-[#F2F3F5] ${className}`}
      />
    );
  }

  return (
    <div
      title={title}
      className={`${sizeCls} rounded-full shrink-0 flex items-center justify-center font-semibold text-white select-none ${className}`}
      style={{ backgroundColor: color }}
    >
      {isEmoji ? (
        <span className="leading-none" style={{ fontSize: size === "lg" ? 20 : size === "xs" ? 13 : 15 }}>
          {url.slice("emoji:".length)}
        </span>
      ) : (
        name.slice(0, size === "xs" ? 1 : 2)
      )}
    </div>
  );
}
