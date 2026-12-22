import { useEffect, useState } from "react";
import { Bot, Copy, Download, Gauge, PlugZap, Plus, RefreshCw, Save, Send, Trash2, Upload, Webhook } from "lucide-react";
import { api } from "../api";
import { AgentAvatar, AVATAR_COLOR_PALETTE, AVATAR_EMOJI_PRESETS } from "./AgentAvatar";
import {
  EffortSelector,
  extractEmbeddedEffort,
  getDefaultModelForEngine,
  ModelSelector,
} from "./ModelSelector";
import type {
  Agent,
  Channel,
  EffortType,
  EngineType,
  IntegrationItem,
  IntegrationProvider,
  McpInfo,
  McpRegisterResult,
  OrchestratorConfig,
  SystemHealth,
  UsageSummary,
} from "../types";

interface SettingsUsageViewProps {
  agents: Agent[];
  channels: Channel[];
  integrations: IntegrationItem[];
  usage: UsageSummary | null;
  health: SystemHealth | null;
  orchestratorConfig: OrchestratorConfig;
  onRefreshAll: () => Promise<void>;
  onOpenNewAgent: () => void;
  onDeleteAgent?: (agentId: string) => Promise<boolean | void>;
}

export function SettingsUsageView({
  agents,
  channels,
  integrations,
  usage,
  health,
  orchestratorConfig,
  onRefreshAll,
  onOpenNewAgent,
  onDeleteAgent,
}: SettingsUsageViewProps) {
  const [editing, setEditing] = useState<Agent | null>(null);
  const [orch, setOrch] = useState<OrchestratorConfig>(orchestratorConfig);
  const [budgetInput, setBudgetInput] = useState<number>(usage?.daily_token_budget ?? 200000);

  useEffect(() => {
    setOrch(orchestratorConfig);
  }, [orchestratorConfig]);

  useEffect(() => {
    if (usage?.daily_token_budget) {
      setBudgetInput(usage.daily_token_budget);
    }
  }, [usage?.daily_token_budget]);

  const [imProvider, setImProvider] = useState<IntegrationProvider>("feishu");
  const [imName, setImName] = useState("飞书研发大群");
  const [imUrl, setImUrl] = useState("");
  const [imChannel, setImChannel] = useState(channels[0]?.id || "proj-demo");
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);
  const [mcpReg, setMcpReg] = useState<McpRegisterResult | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api.getMcpInfo().then(setMcpInfo).catch(() => {});
  }, []);

  const agyModels = health?.agy_models || [];
  const codexModels = health?.codex_models || [];
  const codexModelEfforts = health?.codex_model_efforts || {};

  const groupChannels = channels.filter((c) => c.type === "group");
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const channelMap = new Map(channels.map((c) => [c.id, c]));

  const saveAgent = async () => {
    if (!editing) return;
    await api.updateAgent(editing.id, {
      name: editing.name,
      role_title: editing.role_title,
      avatar_color: editing.avatar_color,
      avatar_url: editing.avatar_url ?? "",
      system_prompt: editing.system_prompt,
      engine: editing.engine,
      model: editing.model,
      reasoning_effort: editing.reasoning_effort,
      can_execute_code: editing.can_execute_code,
      allow_native_skills: editing.allow_native_skills,
    });
    setEditing(null);
    setNotice("角色配置已保存");
    await onRefreshAll();
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F7F8FA] p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {notice && (
          <div className="px-4 py-2.5 rounded-xl bg-[#EBF2FF] text-[#3370FF] text-[13px]">
            {notice}
          </div>
        )}

        {/* 0. Orchestrator Model Configuration */}
        <section className="p-5 rounded-2xl bg-white border border-[#E5E6EB] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#1F2329]">
                群聊调度器（Orchestrator）模型配置
              </h2>
              <p className="text-[12.5px] text-[#646A73]">
                控制无 @ 提及时谁来决定下一棒发言与提前收口。「规则调度」0 Token 消耗；「模型智能调度」可选 `gemini-pro-orchestrator-neon` 等模型动态派棒。
              </p>
            </div>
            <button
              onClick={async () => {
                await api.updateOrchestratorConfig(orch);
                setNotice("Orchestrator 调度器配置已保存");
                await onRefreshAll();
              }}
              className="h-8 px-3.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> 保存调度器
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-[12.5px]">
            <select
              value={orch.mode}
              onChange={(e) =>
                setOrch({ ...orch, mode: e.target.value as "rule_based" | "llm" })
              }
              className="h-9 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3]"
            >
              <option value="rule_based">规则调度（0 Token · 推荐省流）</option>
              <option value="llm">模型智能调度（Orchestrator 模型）</option>
            </select>
            <select
              value={orch.engine}
              disabled={orch.mode === "rule_based"}
              onChange={(e) => {
                const eng = e.target.value as EngineType;
                setOrch({
                  ...orch,
                  engine: eng,
                  model:
                    eng === "antigravity"
                      ? "gemini-pro-orchestrator-neon"
                      : getDefaultModelForEngine(eng, agyModels, codexModels),
                });
              }}
              className="h-9 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] disabled:opacity-50"
            >
              <option value="antigravity">antigravity (agy CLI)</option>
              <option value="codex">codex CLI</option>
              <option value="mock">mock</option>
            </select>
            <ModelSelector
              engine={orch.engine}
              value={orch.model}
              onChange={(val) => setOrch({ ...orch, model: val })}
              agyModels={agyModels}
              codexModels={codexModels}
              className="h-9 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3]"
            />
            <EffortSelector
              engine={orch.engine}
              model={orch.model}
              value={orch.reasoning_effort}
              onChange={(val) => val && setOrch({ ...orch, reasoning_effort: val })}
              codexModelEfforts={codexModelEfforts}
              className="h-9 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3]"
            />
          </div>
        </section>

        {/* 0.5 Built-in hub-mcp Strongly-Typed Tool Bridge (Phase C) */}
        <section className="p-5 rounded-2xl bg-white border border-[#E5E6EB] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <PlugZap className="w-5 h-5 text-[#3370FF]" />
              <div>
                <h2 className="text-[16px] font-semibold text-[#1F2329]">
                  内置 `hub-mcp` 强类型工具桥接（Phase C）
                </h2>
                <p className="text-[12.5px] text-[#646A73]">
                  向 `agy` 与 `codex` 暴露强类型 MCP 工具，替代脆弱文本正则；Codex 工程任务已默认动态注入。Endpoint：
                  <code className="ml-1 px-1.5 py-0.5 rounded bg-[#F5F6F7] font-mono text-[11.5px] text-[#1F2329]">
                    {mcpInfo?.url || "http://127.0.0.1:18420/mcp"}
                  </code>
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const cfg = JSON.stringify(
                    {
                      mcpServers: {
                        "ai-company-hub": {
                          url: mcpInfo?.url || "http://127.0.0.1:18420/mcp",
                        },
                      },
                    },
                    null,
                    2
                  );
                  navigator.clipboard?.writeText(cfg).catch(() => {});
                  setNotice(
                    "已复制 WorkBuddy / 外部客户端 MCP 配置 JSON（可粘贴到 WorkBuddy 设置 → MCP 或 ~/.workbuddy/mcp.json）"
                  );
                }}
                className="h-8 px-3 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[#1F2329] text-[12px] font-medium inline-flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" /> 复制 WorkBuddy MCP 配置
              </button>
              <button
                type="button"
                disabled={mcpLoading}
                onClick={async () => {
                  setMcpLoading(true);
                  try {
                    const res = await api.registerMcpClis();
                    setMcpReg(res);
                    setNotice(
                      `hub-mcp 注册完成：AGY=${res.agy.ok ? "成功" : "失败"} · Codex=${
                        res.codex.ok ? "成功" : "失败"
                      }`
                    );
                  } finally {
                    setMcpLoading(false);
                  }
                }}
                className="h-8 px-3.5 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-50 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
              >
                <PlugZap className="w-3.5 h-3.5" />{" "}
                {mcpLoading ? "正在注册..." : "一键注册到 AGY & Codex CLI"}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {(mcpInfo?.tools || []).map((t) => (
              <div
                key={t.name}
                className="p-2.5 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] space-y-1"
              >
                <div className="font-mono text-[12px] font-semibold text-[#3370FF]">{t.name}</div>
                <div className="text-[11.5px] text-[#646A73] leading-snug">{t.description}</div>
              </div>
            ))}
          </div>

          {mcpReg && (
            <div className="space-y-2">
              {mcpReg.port_warning && (
                <div className="px-3 py-2 rounded-xl bg-[#FFF7E6] border border-[#D97706]/30 text-[#D97706] text-[12px]">
                  {mcpReg.port_warning}
                </div>
              )}
              <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB] text-[12px] grid grid-cols-1 md:grid-cols-2 gap-2">
                <div>
                  <span className="font-semibold">AGY CLI：</span>
                  <span className={mcpReg.agy.ok ? "text-[#059669]" : "text-[#F54A45]"}>
                    {mcpReg.agy.ok ? "✅ 已注册" : "❌ 未完成"}
                  </span>
                  <span className="text-[#646A73] ml-1.5 font-mono text-[11px]">{mcpReg.agy.detail}</span>
                </div>
                <div>
                  <span className="font-semibold">Codex CLI：</span>
                  <span className={mcpReg.codex.ok ? "text-[#059669]" : "text-[#F54A45]"}>
                    {mcpReg.codex.ok ? "✅ 已注册" : "❌ 未完成"}
                  </span>
                  <span className="text-[#646A73] ml-1.5 font-mono text-[11px]">{mcpReg.codex.detail}</span>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 1. Agent Roster & Native Skill Delegation */}
        <section className="p-5 rounded-2xl bg-white border border-[#E5E6EB] space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-[#3370FF]" />
              <div>
                <h2 className="text-[16px] font-semibold text-[#1F2329]">
                  AI 员工角色与引擎配置
                </h2>
                <p className="text-[12.5px] text-[#646A73]">
                  支持为每个角色独立切换引擎（Antigravity CLI / Codex CLI）、模型、思考强度，以及一键开启原生 Skills 调用。
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const preset = await api.exportTeamPreset();
                  const blob = new Blob([JSON.stringify(preset, null, 2)], {
                    type: "application/json",
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "ai-company-team-preset.json";
                  a.click();
                  URL.revokeObjectURL(url);
                  setNotice(`已导出 ${preset.agents.length} 个员工角色模板（不含任何个人聊天记录）`);
                }}
                className="h-8 px-3 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[#1F2329] text-[12px] font-medium inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> 导出团队模板
              </button>
              <label className="h-8 px-3 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[#1F2329] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> 导入模板
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = async () => {
                      try {
                        const parsed = JSON.parse(String(reader.result || "{}"));
                        const res = await api.importTeamPreset(parsed);
                        await onRefreshAll();
                        setNotice(
                          `团队模板导入成功：新增 ${res.created} 个、更新 ${res.updated} 个员工角色`
                        );
                      } catch (err) {
                        setNotice(`导入失败：${err instanceof Error ? err.message : "JSON 格式错误"}`);
                      }
                    };
                    reader.readAsText(file);
                    e.target.value = "";
                  }}
                />
              </label>
              <button
                onClick={async () => {
                  const res = await api.refreshModels();
                  await onRefreshAll();
                  setNotice(
                    `已刷新模型列表：Codex ${res.codex_models.length} 个 · AGY ${res.agy_models.length} 个`
                  );
                }}
                className="h-8 px-3 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[#1F2329] text-[12.5px] font-medium inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> 刷新模型列表
              </button>
              <button
                onClick={onOpenNewAgent}
                className="h-8 px-3 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12.5px] font-medium inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> 新增角色
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {agents.map((a) => (
              <div
                key={a.id}
                className="p-3.5 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] flex flex-col justify-between gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <AgentAvatar agent={a} size="md" />
                    <div>
                      <div className="text-[13.5px] font-semibold text-[#1F2329]">{a.name}</div>
                      <div className="text-[11.5px] text-[#646A73]">{a.role_title}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setEditing({ ...a })}
                      className="px-2.5 py-1 rounded-md bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[12px] text-[#3370FF]"
                    >
                      编辑
                    </button>
                    {onDeleteAgent && (
                      <button
                        type="button"
                        title="删除角色"
                        onClick={async () => {
                          const ok = await onDeleteAgent(a.id);
                          if (ok !== false) {
                            if (editing?.id === a.id) setEditing(null);
                            setNotice(`已删除员工角色：${a.name}`);
                          }
                        }}
                        className="p-1.5 rounded-md bg-white border border-[#DEE0E3] hover:border-[#F54A45] text-[#8F959E] hover:text-[#F54A45]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <span className="px-2 py-0.5 rounded bg-white border border-[#E5E6EB] font-mono text-[#1F2329]">
                    {a.engine}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white border border-[#E5E6EB] font-mono text-[#646A73]">
                    {a.model || "default"}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#EBF2FF] text-[#3370FF]">
                    {a.reasoning_effort}
                  </span>
                  {a.allow_native_skills && (
                    <span className="px-2 py-0.5 rounded bg-[#E8F8F0] text-[#059669]">
                      原生 CLI Skills
                    </span>
                  )}
                  {a.can_execute_code && (
                    <span className="px-2 py-0.5 rounded bg-[#FFF7E6] text-[#D97706]">
                      可执行代码
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {editing && (
            <div className="p-4 rounded-xl bg-[#F7F8FA] border border-[#3370FF]/40 space-y-3">
              <div className="flex items-center justify-between text-[13.5px] font-semibold text-[#1F2329]">
                <span>编辑员工：{editing.name}</span>
                <button
                  onClick={() => setEditing(null)}
                  className="text-[12px] text-[#646A73] hover:text-[#1F2329]"
                >
                  取消
                </button>
              </div>
              <div className="p-3 rounded-xl bg-white border border-[#E5E6EB] flex flex-wrap items-center gap-4">
                <AgentAvatar agent={editing} size="lg" />
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <label className="h-8 px-3 rounded-lg bg-[#EBF2FF] hover:bg-[#DCE7FF] text-[#3370FF] font-medium inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> 上传头像图片
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = async () => {
                          const dataUrl = String(reader.result || "");
                          if (!dataUrl) return;
                          const updated = await api.uploadAgentAvatar(editing.id, dataUrl);
                          setEditing((prev) =>
                            prev ? { ...prev, avatar_url: updated.avatar_url } : prev
                          );
                          setNotice("头像已上传更新");
                          await onRefreshAll();
                        };
                        reader.readAsDataURL(file);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {editing.avatar_url && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (editing.avatar_url?.startsWith("/api/")) {
                          await api.clearAgentAvatar(editing.id);
                          await onRefreshAll();
                        }
                        setEditing({ ...editing, avatar_url: "" });
                      }}
                      className="h-8 px-2.5 rounded-lg border border-[#DEE0E3] text-[#646A73] hover:text-[#1F2329]"
                    >
                      恢复文字头像
                    </button>
                  )}
                  <div className="flex items-center gap-1 ml-1">
                    {AVATAR_COLOR_PALETTE.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setEditing({ ...editing, avatar_color: c })}
                        className={`w-5 h-5 rounded-full border-2 transition ${
                          editing.avatar_color === c ? "border-[#1F2329] scale-110" : "border-transparent"
                        }`}
                        style={{ backgroundColor: c }}
                        title={`底色 ${c}`}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-1 ml-1">
                    {AVATAR_EMOJI_PRESETS.map((em) => {
                      const val = `emoji:${em}`;
                      return (
                        <button
                          key={em}
                          type="button"
                          onClick={() => setEditing({ ...editing, avatar_url: val })}
                          className={`w-7 h-7 rounded-lg border text-[14px] flex items-center justify-center transition ${
                            editing.avatar_url === val
                              ? "bg-[#EBF2FF] border-[#3370FF]"
                              : "bg-[#F7F8FA] border-[#E5E6EB] hover:bg-white"
                          }`}
                        >
                          {em}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-[12.5px]">
                <input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#DEE0E3]"
                  placeholder="名称"
                />
                <select
                  value={editing.engine}
                  onChange={(e) => {
                    const nextEngine = e.target.value as EngineType;
                    setEditing({
                      ...editing,
                      engine: nextEngine,
                      model: getDefaultModelForEngine(nextEngine, agyModels, codexModels),
                    });
                  }}
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#DEE0E3]"
                >
                  <option value="antigravity">antigravity (agy CLI)</option>
                  <option value="codex">codex CLI</option>
                  <option value="openai_compat">openai_compat</option>
                  <option value="mock">mock (离线测试)</option>
                </select>
                <ModelSelector
                  engine={editing.engine}
                  value={editing.model}
                  onChange={(val) => {
                    const emb = editing.engine === "antigravity" ? extractEmbeddedEffort(val) : null;
                    setEditing({
                      ...editing,
                      model: val,
                      reasoning_effort: emb || editing.reasoning_effort,
                    });
                  }}
                  agyModels={agyModels}
                  codexModels={codexModels}
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#DEE0E3]"
                />
                <EffortSelector
                  engine={editing.engine}
                  model={editing.model}
                  value={editing.reasoning_effort}
                  onChange={(val) =>
                    val && setEditing({ ...editing, reasoning_effort: val })
                  }
                  codexModelEfforts={codexModelEfforts}
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#DEE0E3]"
                />
              </div>
              <textarea
                rows={3}
                value={editing.system_prompt}
                onChange={(e) => setEditing({ ...editing, system_prompt: e.target.value })}
                className="w-full p-2.5 rounded-lg bg-white border border-[#DEE0E3] text-[12.5px]"
              />
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap gap-5 text-[12.5px] text-[#1F2329]">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={editing.allow_native_skills}
                      onChange={(e) =>
                        setEditing({ ...editing, allow_native_skills: e.target.checked })
                      }
                    />
                    允许原生调用本地 agy / codex Skills 与插件
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={editing.can_execute_code}
                      onChange={(e) =>
                        setEditing({ ...editing, can_execute_code: e.target.checked })
                      }
                    />
                    允许通过 CLI 改代码
                  </label>
                </div>
                <button
                  onClick={saveAgent}
                  className="h-8 px-4 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" /> 保存角色
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 2. Phase 3: External IM Bridge (Feishu / Slack / Discord) */}
        <section className="p-5 rounded-2xl bg-white border border-[#E5E6EB] space-y-4">
          <div className="flex items-center gap-2">
            <Webhook className="w-5 h-5 text-[#3370FF]" />
            <div>
              <h2 className="text-[16px] font-semibold text-[#1F2329]">
                Phase 3 · 外部 IM 机器人桥接（飞书 / Slack / Discord）
              </h2>
              <p className="text-[12.5px] text-[#646A73]">
                任务待验收、合并完成或群讨论到达轮次上限时自动推送卡片；飞书双向回调地址：
                <code className="ml-1 px-1.5 py-0.5 rounded bg-[#F5F6F7] font-mono text-[#3370FF]">
                  POST /api/integrations/feishu/webhook
                </code>
              </p>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.createIntegration({
                provider: imProvider,
                name: imName.trim() || "外部群通知",
                webhook_url: imUrl.trim(),
                default_channel_id: imChannel,
              });
              setImUrl("");
              setNotice("已添加外部 IM Webhook 集成");
              await onRefreshAll();
            }}
            className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-[12.5px]"
          >
            <select
              value={imProvider}
              onChange={(e) => setImProvider(e.target.value as IntegrationProvider)}
              className="md:col-span-2 h-9 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3]"
            >
              <option value="feishu">飞书卡片</option>
              <option value="slack">Slack</option>
              <option value="discord">Discord</option>
            </select>
            <input
              value={imName}
              onChange={(e) => setImName(e.target.value)}
              placeholder="机器人名称"
              className="md:col-span-2 h-9 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3]"
            />
            <input
              value={imUrl}
              onChange={(e) => setImUrl(e.target.value)}
              placeholder="Webhook URL (https://open.feishu.cn/open-apis/bot/v2/hook/...)"
              className="md:col-span-5 h-9 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono"
            />
            <select
              value={imChannel}
              onChange={(e) => setImChannel(e.target.value)}
              className="md:col-span-2 h-9 px-2.5 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3]"
            >
              {groupChannels.map((c) => (
                <option key={c.id} value={c.id}>
                  绑定: {c.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="md:col-span-1 h-9 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white font-medium"
            >
              添加
            </button>
          </form>

          <div className="space-y-2">
            {integrations.map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] flex flex-wrap items-center justify-between gap-3 text-[12.5px]"
              >
                <div>
                  <span className="px-2 py-0.5 rounded bg-[#EBF2FF] text-[#3370FF] font-mono text-[11px] mr-2">
                    {item.provider}
                  </span>
                  <span className="font-medium text-[#1F2329]">{item.name}</span>
                  <span className="ml-2 text-[#8F959E] font-mono text-[11.5px]">
                    {item.webhook_url || "(未填 Webhook URL，仅作入站配置)"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      const res = await api.testIntegration(item.id);
                      setNotice(`测试发送: ${res.ok ? "成功" : "失败"} (${res.detail})`);
                    }}
                    className="h-7 px-2.5 rounded-md bg-white border border-[#DEE0E3] hover:border-[#3370FF] text-[12px] inline-flex items-center gap-1"
                  >
                    <Send className="w-3 h-3" /> 测试推送
                  </button>
                  <button
                    onClick={async () => {
                      await api.deleteIntegration(item.id);
                      await onRefreshAll();
                    }}
                    className="p-1.5 rounded-md text-[#8F959E] hover:text-[#F54A45]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Token Cost & Daily Budget Governance */}
        <section className="p-5 rounded-2xl bg-white border border-[#E5E6EB] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Gauge className="w-5 h-5 text-[#3370FF]" />
              <div>
                <h2 className="text-[16px] font-semibold text-[#1F2329]">
                  Token 消耗统计与每日预算治理
                </h2>
                <p className="text-[12.5px] text-[#646A73]">
                  系统运行时已启用三层上下文压缩 + `[PASS]` 沉默跳过 + 轮次熔断，以下是实时估算用量。
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-[12.5px]">
              <span className="text-[#646A73]">日预算上限</span>
              <input
                type="number"
                value={budgetInput}
                onChange={(e) => setBudgetInput(Number(e.target.value) || 200000)}
                className="w-28 h-8 px-2 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] font-mono"
              />
              <button
                onClick={async () => {
                  await api.updateBudget(budgetInput);
                  setNotice("每日 Token 预算已更新");
                  await onRefreshAll();
                }}
                className="h-8 px-3 rounded-lg bg-[#3370FF] text-white text-[12px]"
              >
                保存预算
              </button>
              <button
                onClick={async () => {
                  const res = await api.clearUsage();
                  setNotice(`已清空 ${res.deleted} 条历史用量记录`);
                  await onRefreshAll();
                }}
                className="h-8 px-3 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#F54A45] hover:text-[#F54A45] text-[#646A73] text-[12px] inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> 清空统计
              </button>
            </div>
          </div>

          {(() => {
            const totalIn = usage?.totals.est_input_tokens ?? 0;
            const totalCache = usage?.totals.cache_read_tokens ?? 0;
            const netIn = usage?.totals.net_input_tokens ?? Math.max(0, totalIn - totalCache);
            const totalOut = usage?.totals.est_output_tokens ?? 0;
            const cachePct = totalIn > 0 ? Math.min(100, Math.round((totalCache / totalIn) * 100)) : 0;
            return (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-[12.5px]">
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB]">
                  <div className="text-[#646A73]">总调用次数</div>
                  <div className="text-[20px] font-semibold text-[#1F2329] mt-1 font-mono">
                    {usage?.totals.calls ?? 0}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB]">
                  <div className="text-[#646A73]">今日净消耗 Token</div>
                  <div className="text-[20px] font-semibold text-[#3370FF] mt-1 font-mono">
                    {(usage?.today_tokens ?? 0).toLocaleString()}
                  </div>
                  <div className="text-[11px] text-[#8F959E] mt-0.5 font-mono">
                    含缓存总计 {(usage?.today_raw_tokens ?? usage?.today_tokens ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0]">
                  <div className="text-[#059669]">缓存命中节省 (Cache Read)</div>
                  <div className="text-[20px] font-semibold text-[#059669] mt-1 font-mono">
                    {totalCache.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-[#059669]/80 mt-0.5 font-mono">
                    Prefix 命中率 {cachePct}%
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB]">
                  <div className="text-[#646A73]">累计净输入 / 输出</div>
                  <div className="text-[14px] font-semibold text-[#1F2329] mt-2 font-mono">
                    {netIn.toLocaleString()} / {totalOut.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-[#8F959E] mt-0.5 font-mono">
                    总输入含缓存 {totalIn.toLocaleString()}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E5E6EB]">
                  <div className="text-[#646A73]">本地 CLI 环境</div>
                  <div className="text-[12px] text-[#1F2329] mt-1.5 font-mono">
                    agy: {health?.agy_version || "无"} · codex:{" "}
                    {health?.codex_version?.replace("codex-cli ", "") || "无"}
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[12.5px]">
            <div className="p-3.5 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] space-y-1.5">
              <div className="font-medium text-[#1F2329]">按项目群消耗（净消耗 / 缓存命中）</div>
              {(usage?.by_channel || []).map((row) => (
                <div key={row.channel_id} className="flex justify-between text-[#646A73]">
                  <span>{channelMap.get(row.channel_id)?.name || row.channel_id}</span>
                  <span className="font-mono text-[#1F2329]">
                    {row.calls} 次 · 净 {(row.net_total_tokens ?? row.est_total_tokens).toLocaleString()} tok
                    {(row.cache_read_tokens ?? 0) > 0 && (
                      <span className="text-[#059669] ml-1.5">
                        (省 {(row.cache_read_tokens ?? 0).toLocaleString()})
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] space-y-1.5">
              <div className="font-medium text-[#1F2329]">按员工消耗（净消耗 / 缓存命中）</div>
              {(usage?.by_agent || []).map((row) => (
                <div key={row.agent_id} className="flex justify-between text-[#646A73]">
                  <span>{agentMap.get(row.agent_id)?.name || row.agent_id}</span>
                  <span className="font-mono text-[#1F2329]">
                    {row.calls} 次 · 净 {(row.net_total_tokens ?? row.est_total_tokens).toLocaleString()} tok
                    {(row.cache_read_tokens ?? 0) > 0 && (
                      <span className="text-[#059669] ml-1.5">
                        (省 {(row.cache_read_tokens ?? 0).toLocaleString()})
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
