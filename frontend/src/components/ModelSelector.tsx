import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import type { EffortType, EngineType } from "../types";

interface ModelSelectorProps {
  engine: EngineType;
  value: string;
  onChange: (val: string) => void;
  agyModels: string[];
  codexModels: string[];
  claudeModels?: string[];
  placeholder?: string;
  className?: string;
}

const DEFAULT_CLAUDE_MODELS = [
  "sonnet",
  "opus",
  "haiku",
  "claude-sonnet-4-6",
  "claude-opus-4-6",
  "claude-haiku-4-5",
];

export function getDefaultModelForEngine(
  engine: EngineType,
  agyModels: string[],
  codexModels: string[],
  claudeModels: string[] = DEFAULT_CLAUDE_MODELS
): string {
  if (engine === "workbuddy") return "auto";
  if (engine === "antigravity") return agyModels[0] || "gemini-4-neon-low";
  if (engine === "codex") return codexModels[0] || "gpt-6-luna";
  if (engine === "claude_code") return claudeModels[0] || "sonnet";
  if (engine === "openai_compat") return "gpt-4o-mini";
  return "mock-fast";
}

export function extractEmbeddedEffort(model: string): EffortType | null {
  const m = model.trim().toLowerCase();
  for (const tier of ["xhigh", "medium", "high", "low", "max", "none"] as EffortType[]) {
    if (m.endsWith(`-${tier}`)) return tier;
  }
  return null;
}

const ORDERED_TIERS: EffortType[] = ["none", "low", "medium", "high", "xhigh", "max"];

export function getAgySiblingTiers(model: string, agyModels: string[]): EffortType[] {
  const embedded = extractEmbeddedEffort(model);
  if (!embedded) return [];
  const base = model.trim().slice(0, -(embedded.length + 1));
  return ORDERED_TIERS.filter((t) => agyModels.includes(`${base}-${t}`));
}

export function switchAgyModelTier(
  model: string,
  newTier: EffortType,
  agyModels: string[]
): string | null {
  const embedded = extractEmbeddedEffort(model);
  if (!embedded) return null;
  const base = model.trim().slice(0, -(embedded.length + 1));
  const candidate = `${base}-${newTier}`;
  return agyModels.includes(candidate) ? candidate : null;
}

export function getAllowedEfforts(
  engine: EngineType | undefined,
  model: string,
  codexModelEfforts: Record<string, EffortType[]> = {}
): EffortType[] {
  if (engine === "workbuddy") return ["minimal","low","medium","high","xhigh","max"];
  if (engine === "antigravity") {
    return ["none", "low", "medium", "high", "xhigh", "max"];
  }
  if (engine === "codex") {
    const specific = model ? codexModelEfforts[model] : undefined;
    return specific?.length ? specific : ["low", "medium", "high", "xhigh", "max", "ultra"];
  }
  if (engine === "claude_code") {
    return ["low", "medium", "high", "max"];
  }
  return ["low", "medium", "high", "xhigh", "max"];
}

export function ModelSelector({
  engine,
  value,
  onChange,
  agyModels,
  codexModels,
  claudeModels = DEFAULT_CLAUDE_MODELS,
  placeholder,
  className = "",
}: ModelSelectorProps) {
  const { tr } = useI18n();
  const resolvedPlaceholder = placeholder ?? tr("默认模型", "Default model");
  const [wb,setWb] = useState<{models:Record<string,string>,ready:boolean} | null>(null);
  useEffect(()=>{
    if(engine!=="workbuddy")return;
    const abort=new AbortController();
    fetch("/api/workbuddy",{signal:abort.signal}).then(r=>r.json()).then(x=>{if(x.models&&!abort.signal.aborted)setWb(x)}).catch(()=>{});
    return ()=>abort.abort();
  },[engine]);
  const options = engine === "workbuddy" ? Object.keys(wb?.models || {auto:"Auto"}) :
    engine === "antigravity"
      ? agyModels
      : engine === "codex"
      ? codexModels
      : engine === "claude_code"
      ? claudeModels.length
        ? claudeModels
        : DEFAULT_CLAUDE_MODELS
      : engine === "openai_compat"
      ? ["gpt-4o-mini", "gpt-4o", "o3-mini"]
      : ["mock-fast"];

  const isKnown = value === "" || options.includes(value);
  const optionsKey = options.join("|");
  const [customMode, setCustomMode] = useState(options.length > 0 && !isKnown);

  useEffect(() => {
    setCustomMode(options.length > 0 && value !== "" && !options.includes(value));
    // Re-sync when engine switches or async model list finishes loading
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, optionsKey]);

  if (customMode) {
    return (
      <div className="flex gap-1">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={tr("输入精确模型 slug", "Enter exact model slug")}
          className={`flex-1 min-w-0 font-mono ${className}`}
        />
        <button
          type="button"
          onClick={() => {
            setCustomMode(false);
            if (!options.includes(value)) onChange(options[0] || "");
          }}
          className="px-2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] shrink-0"
        >
          {tr("列表", "List")}
        </button>
      </div>
    );
  }

  return (
    <select
      value={value}
      onChange={(e) => {
        if (e.target.value === "__custom__") {
          setCustomMode(true);
        } else {
          onChange(e.target.value);
        }
      }}
      className={`font-mono ${className}`}
    >
      <option value="">{resolvedPlaceholder}</option>
      {options.map((m) => (
        <option key={m} value={m}>
          {engine==="workbuddy" ? (m==="auto" && wb && !wb.ready ? tr("未检测到大陆版 WorkBuddy · 请安装并登录","Install WorkBuddy CN and sign in") : wb?.models[m] && wb.models[m]!==m ? wb.models[m]+" · "+m : m) : m}
        </option>
      ))}
      <option value="__custom__">{tr("自定义模型 ID...", "Custom model ID...")}</option>
    </select>
  );
}

interface EffortSelectorProps {
  engine?: EngineType;
  model: string;
  value: "" | EffortType;
  onChange: (val: "" | EffortType) => void;
  codexModelEfforts?: Record<string, EffortType[]>;
  allowEmpty?: boolean;
  emptyLabel?: string;
  className?: string;
}

const EFFORT_LABELS_ZH: Record<EffortType, string> = {
  minimal: "minimal (最低)",
  none: "none (关闭思考)",
  low: "low (省流快速)",
  medium: "medium (均衡)",
  high: "high (深度)",
  xhigh: "xhigh (极深)",
  max: "max (最大)",
  ultra: "ultra (极限)",
};

const EFFORT_LABELS_EN: Record<EffortType, string> = {
  minimal: "minimal (minimum)",
  none: "none (no thinking)",
  low: "low (fast & lean)",
  medium: "medium (balanced)",
  high: "high (deep)",
  xhigh: "xhigh (extra deep)",
  max: "max (maximum)",
  ultra: "ultra (extreme)",
};

export function EffortSelector({
  engine,
  model,
  value,
  onChange,
  codexModelEfforts = {},
  allowEmpty = false,
  emptyLabel,
  className = "",
}: EffortSelectorProps) {
  const { isEn, tr } = useI18n();
  const resolvedEmpty = emptyLabel ?? tr("强度 (默认)", "Effort (default)");
  const labels = isEn ? EFFORT_LABELS_EN : EFFORT_LABELS_ZH;
  const embedded = engine === "antigravity" ? extractEmbeddedEffort(model) : null;
  if (embedded) {
    return (
      <div
        title={tr(
          `当前模型 ${model} 已自带 ${embedded} 思考档位`,
          `Model ${model} has built-in "${embedded}" reasoning tier`
        )}
        className={`flex items-center px-2.5 text-[var(--ink-muted)] bg-[var(--bg-inset)] border border-[var(--border)] cursor-not-allowed select-none truncate ${className}`}
      >
        {tr(`模型自带 (${embedded})`, `Built-in (${embedded})`)}
      </div>
    );
  }

  const levels = getAllowedEfforts(engine, model, codexModelEfforts);
  const safeValue =
    value === "" ? (allowEmpty ? "" : levels[0]) : levels.includes(value) ? value : levels[0];

  return (
    <select
      value={safeValue}
      onChange={(e) => onChange(e.target.value as "" | EffortType)}
      className={className}
    >
      {allowEmpty && <option value="">{resolvedEmpty}</option>}
      {levels.map((lv) => (
        <option key={lv} value={lv}>
          {labels[lv] || lv}
        </option>
      ))}
    </select>
  );
}
