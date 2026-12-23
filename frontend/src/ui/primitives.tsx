import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { X } from "lucide-react";
import type { StudioToast } from "../context/AppDataContext";

// LIFO Escape stack so nested overlays (e.g. NewManagerBotModal over LaunchMissionModal) close only the topmost one
const _overlayEscStack: Array<{ close: () => void }> = [];
let _escListenerBound = false;

function _handleGlobalOverlayEscape(e: KeyboardEvent) {
  if (e.key !== "Escape" || _overlayEscStack.length === 0) return;
  const top = _overlayEscStack[_overlayEscStack.length - 1];
  e.preventDefault();
  e.stopPropagation();
  top.close();
}

function useOverlayEscape(open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const entry = { close: () => closeRef.current() };
    _overlayEscStack.push(entry);
    if (!_escListenerBound) {
      window.addEventListener("keydown", _handleGlobalOverlayEscape, true);
      _escListenerBound = true;
    }
    return () => {
      const idx = _overlayEscStack.lastIndexOf(entry);
      if (idx >= 0) _overlayEscStack.splice(idx, 1);
      if (_overlayEscStack.length === 0 && _escListenerBound) {
        window.removeEventListener("keydown", _handleGlobalOverlayEscape, true);
        _escListenerBound = false;
      }
    };
  }, [open]);
}

export const STUDIO_AVATAR_COLORS = [
  "#0D9488",
  "#E15A39",
  "#2563EB",
  "#7C3AED",
  "#D97706",
  "#059669",
  "#DB2777",
  "#334155",
];

export const STUDIO_EMOJI_PRESETS = ["🧭", "🤖", "🧠", "💻", "🔍", "🎨", "📋", "🚀", "🛡️", "⚡"];

/* ---------- Hardware-Grade Sculpted Button ---------- */
type BtnVariant = "primary" | "accent" | "secondary" | "ghost" | "danger" | "soft";
type BtnSize = "xs" | "sm" | "md" | "lg";

const BTN_VARIANTS: Record<BtnVariant, string> = {
  primary:
    "bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-ink)] border border-transparent shadow-[var(--shadow-cta)] active:scale-[0.985]",
  accent:
    "bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white border border-transparent shadow-xs active:scale-[0.985]",
  secondary:
    "bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] border border-[var(--border-strong)] shadow-[var(--shadow-xs)] active:scale-[0.99]",
  soft:
    "bg-[var(--accent-soft)] hover:bg-[var(--accent)] hover:text-white text-[var(--accent)] border border-[var(--accent-border)] active:scale-[0.99]",
  ghost:
    "bg-transparent hover:bg-[var(--bg-hover)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] border border-transparent",
  danger:
    "bg-[var(--danger-soft)] hover:bg-[var(--danger)] hover:text-white text-[var(--danger)] border border-[var(--danger-border)]",
};

const BTN_SIZES: Record<BtnSize, string> = {
  xs: "h-7 px-2.5 text-[11.5px] rounded-lg gap-1",
  sm: "h-8 px-3 text-[12.5px] rounded-xl gap-1.5",
  md: "h-9 px-4 text-[13px] rounded-xl gap-1.5",
  lg: "h-10 px-5 text-[13.5px] rounded-xl gap-2",
};

export function Button({
  variant = "secondary",
  size = "sm",
  className = "",
  type = "button",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant;
  size?: BtnSize;
}) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center font-medium transition-all duration-150 disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap shrink-0 ${BTN_VARIANTS[variant]} ${BTN_SIZES[size]} ${className}`}
      {...rest}
    />
  );
}

/* ---------- Crisp Pill Badge ---------- */
export type BadgeTone = "neutral" | "accent" | "brand" | "active" | "warn" | "success" | "danger";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--bg-inset)] text-[var(--ink-secondary)] border-[var(--border)]",
  accent: "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]",
  brand: "bg-[var(--brand-soft)] text-[var(--brand)] border-[var(--brand-border)]",
  active: "bg-[var(--active-soft)] text-[var(--active)] border-[var(--active-border)]",
  warn: "bg-[var(--warn-soft)] text-[var(--warn)] border-[var(--warn-border)]",
  success: "bg-[var(--success-soft)] text-[var(--success)] border-[var(--success-border)]",
  danger: "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger-border)]",
};

export function Badge({
  tone = "neutral",
  className = "",
  children,
  ...rest
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: BadgeTone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border leading-tight whitespace-nowrap shrink-0 ${BADGE_TONES[tone]} ${className}`}
      {...rest}
    >
      {children}
    </span>
  );
}

/* ---------- Elevated Porcelain Card ---------- */
export function Card({
  className = "",
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`rounded-2xl bg-[var(--bg-surface)] border border-[var(--border)] shadow-[var(--shadow-card)] ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

/* ---------- SVG Circular Progress Ring ---------- */
export function ProgressRing({
  value,
  size = 54,
  stroke = 5,
  color = "var(--accent)",
  trackColor = "var(--border-strong)",
  label,
}: {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  trackColor?: string;
  label?: React.ReactNode;
}) {
  const pct = Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (pct / 100) * circ;
  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={trackColor} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)" }}
        />
      </svg>
      {label !== undefined && (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] font-bold font-mono tabular-nums text-[var(--ink-primary)]">
          {label}
        </div>
      )}
    </div>
  );
}

/* ---------- Avatar ---------- */
export interface AvatarEntity {
  name: string;
  avatar_color?: string;
  avatar_url?: string;
}

const AVATAR_SIZES = {
  xs: "w-6 h-6 text-[10px]",
  sm: "w-7 h-7 text-[11px]",
  md: "w-8 h-8 text-[12px]",
  lg: "w-11 h-11 text-[16px]",
  xl: "w-14 h-14 text-[20px]",
};

export function StudioAvatar({
  entity,
  fallbackName = "AI",
  size = "md",
  className = "",
  title,
  ring = false,
  onlineDot = false,
}: {
  entity?: AvatarEntity | null;
  fallbackName?: string;
  size?: keyof typeof AVATAR_SIZES;
  className?: string;
  title?: string;
  ring?: boolean;
  onlineDot?: boolean;
}) {
  const name = entity?.name || fallbackName;
  const color = entity?.avatar_color || "#0D9488";
  const url = (entity?.avatar_url || "").trim();
  const sz = AVATAR_SIZES[size];
  const ringCls = ring ? "ring-2 ring-[var(--bg-surface)]" : "";

  const isImg =
    url.startsWith("/") || url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:");
  const isEmoji = url.startsWith("emoji:");

  const inner = isImg ? (
    <img
      src={url}
      alt={name}
      title={title}
      className={`${sz} rounded-full object-cover shrink-0 bg-[var(--bg-inset)] ${ringCls} ${className}`}
    />
  ) : (
    <div
      title={title}
      className={`${sz} rounded-full shrink-0 flex items-center justify-center font-semibold text-white select-none shadow-xs ${ringCls} ${className}`}
      style={{
        background: `linear-gradient(145deg, ${color}, ${color}dd)`,
      }}
    >
      {isEmoji ? (
        <span
          className="leading-none"
          style={{ fontSize: size === "xl" ? 24 : size === "lg" ? 19 : size === "xs" ? 12 : 15 }}
        >
          {url.slice("emoji:".length)}
        </span>
      ) : (
        name.slice(0, size === "xs" ? 1 : 2)
      )}
    </div>
  );

  if (!onlineDot) return inner;
  return (
    <span className="relative inline-flex shrink-0">
      {inner}
      <span className="w-2.5 h-2.5 rounded-full bg-[var(--success)] ring-2 ring-[var(--bg-surface)] absolute -bottom-0.5 -right-0.5" />
    </span>
  );
}

/* ---------- Modal ---------- */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = "max-w-2xl",
  zIndex = "z-50",
  testId,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  maxWidth?: string;
  zIndex?: string;
  testId?: string;
  children: React.ReactNode;
}) {
  useOverlayEscape(open, onClose);

  if (!open) return null;

  return createPortal(
    <div
      data-testid={testId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`fixed inset-0 ${zIndex} bg-slate-950/50 backdrop-blur-[4px] flex items-center justify-center p-4 animate-studio-in`}
    >
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-[var(--shadow-float)] overflow-hidden`}
      >
        {(title || subtitle) && (
          <div className="px-5 py-4 border-b border-[var(--border)] flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0">
              {title && (
                <h3 className="text-[16px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)] flex items-center gap-2">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="text-[12.5px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
                  {subtitle}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body
  );
}

/* ---------- Slide-Over Drawer ---------- */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  width = "w-full max-w-[480px]",
  testId,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  width?: string;
  testId?: string;
  children: React.ReactNode;
}) {
  useOverlayEscape(open, onClose);

  if (!open) return null;

  return createPortal(
    <div
      data-testid={testId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 bg-slate-950/35 backdrop-blur-[2px] flex justify-end"
    >
      <div
        className={`${width} h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] shadow-[var(--shadow-float)] flex flex-col animate-drawer-in`}
      >
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)] flex items-center gap-2">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>,
    document.body
  );
}

/* ---------- Empty State ---------- */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 max-w-md mx-auto space-y-3">
      <div className="w-12 h-12 rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center">
        {icon}
      </div>
      <div className="space-y-1">
        <div className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
          {title}
        </div>
        {description && (
          <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">{description}</p>
        )}
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

/* ---------- Markdown Prose ---------- */
export function MarkdownProse({
  content,
  className = "",
}: {
  content: string;
  className?: string;
}) {
  return (
    <div className={`studio-prose ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}

/* ---------- Toast Stack ---------- */
export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: StudioToast[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  const toneCls: Record<StudioToast["tone"], string> = {
    info: "bg-[var(--cta-bg)] border-transparent text-[var(--cta-ink)]",
    success: "bg-[var(--bg-surface)] border-[var(--success-border)] text-[var(--success)]",
    warn: "bg-[var(--bg-surface)] border-[var(--warn-border)] text-[var(--warn)]",
    danger: "bg-[var(--bg-surface)] border-[var(--danger-border)] text-[var(--danger)]",
  };
  return (
    <div className="fixed bottom-5 right-5 z-[80] flex flex-col gap-2 max-w-sm pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          data-testid="studio-toast"
          className={`pointer-events-auto px-4 py-2.5 rounded-xl border shadow-[var(--shadow-float)] text-[12.5px] font-medium flex items-center justify-between gap-3 animate-studio-in ${toneCls[t.tone]}`}
        >
          <span className="leading-snug">{t.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="opacity-65 hover:opacity-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ---------- Crisp Form Input Primitives ---------- */
export const studioInputCls =
  "w-full h-9 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-all";

export const studioSelectCls =
  "w-full h-9 px-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] text-[12.5px] text-[var(--ink-primary)] outline-none transition-all cursor-pointer";

export const studioTextareaCls =
  "w-full p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-all leading-relaxed";
