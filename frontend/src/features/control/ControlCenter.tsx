import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  Cpu,
  Gauge,
  Languages,
  Leaf,
  Moon,
  PlugZap,
  RefreshCw,
  Save,
  Send,
  Sliders,
  Sun,
  Trash2,
  Webhook,
  Zap,
} from "lucide-react";
import { api } from "../../api";
import { useAppData } from "../../context/AppDataContext";
import { useTheme } from "../../context/ThemeContext";
import { useI18n } from "../../i18n";
import {
  EffortSelector,
  getDefaultModelForEngine,
  ModelSelector,
} from "../../components/ModelSelector";
import type {
  EngineType,
  IntegrationProvider,
  McpInfo,
  McpRegisterResult,
  OrchestratorConfig,
} from "../../types";
import {
  Badge,
  Button,
  Card,
  ProgressRing,
  studioInputCls,
  studioSelectCls,
} from "../../ui/primitives";

export function ControlCenter() {
  const { tr } = useI18n();
  const { nav, openControl } = useAppData();
  const tab = nav.controlTab;

  return (
    <div data-testid="control-center" className="flex-1 overflow-y-auto">
      <div className="max-w-5xl mx-auto px-5 sm:px-8 py-7 space-y-6 animate-studio-in">
        <header className="space-y-1">
          <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[var(--ink-primary)]">
            {tr("控制台", "Control Center")}
          </h1>
          <p className="text-[13px] text-[var(--ink-secondary)]">
            {tr(
              "按需查看额度消耗、本机引擎健康、外部工具桥接与个人外观偏好。",
              "Monitor token savings, local CLI engines, MCP/IM bridges, and personal preferences."
            )}
          </p>
        </header>

        <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] text-[13px] w-fit">
          {[
            { id: "costs" as const, testId: "ctrl-tab-costs", icon: Gauge, zh: "额度与省流", en: "Costs & Budget" },
            { id: "engines" as const, testId: "ctrl-tab-engines", icon: Cpu, zh: "引擎与调度", en: "Engines & CLI" },
            { id: "integrations" as const, testId: "ctrl-tab-integrations", icon: PlugZap, zh: "外部桥接", en: "MCP & IM" },
            { id: "preferences" as const, testId: "ctrl-tab-preferences", icon: Sliders, zh: "外观与模式", en: "Preferences" },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                onClick={() => openControl(item.id)}
                className={`h-8 px-3.5 rounded-lg font-medium inline-flex items-center gap-1.5 transition ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tr(item.zh, item.en)}</span>
              </button>
            );
          })}
        </div>

        {tab === "costs" && <CostsTab />}
        {tab === "engines" && <EnginesTab />}
        {tab === "integrations" && <IntegrationsTab />}
        {tab === "preferences" && <PreferencesTab />}
      </div>
    </div>
  );
}

/* ---------- Tab 1: Costs & Budget ---------- */
function CostsTab() {
  const { tr } = useI18n();
  const { usage, agentMap, managerMap, channelMap, refreshGlobals, pushToast } = useAppData();
  const [budgetInput, setBudgetInput] = useState(String(usage?.daily_token_budget ?? 200000));

  useEffect(() => {
    if (usage?.daily_token_budget) setBudgetInput(String(usage.daily_token_budget));
  }, [usage?.daily_token_budget]);

  const totalIn = usage?.totals.est_input_tokens ?? 0;
  const totalCache = usage?.totals.cache_read_tokens ?? 0;
  const netIn = usage?.totals.net_input_tokens ?? Math.max(0, totalIn - totalCache);
  const totalOut = usage?.totals.est_output_tokens ?? 0;
  const cachePct = totalIn > 0 ? Math.min(100, Math.round((totalCache / totalIn) * 100)) : 0;
  const todayUsed = usage?.today_tokens ?? 0;
  const dailyBudget = usage?.daily_token_budget ?? 200000;
  const budgetPct = Math.min(100, Math.round((todayUsed / Math.max(1, dailyBudget)) * 100));

  return (
    <div className="space-y-4">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
              {tr("今日净消耗与每日预算", "Today's Net Usage & Daily Cap")}
            </h2>
            <p className="text-[12px] text-[var(--ink-secondary)]">
              {tr(
                "已启用两级增量压缩 + 置顶保活 + 规则差量热同步，尽量少烧重复上下文。",
                "Two-tier delta compression, pinned context, and rules hash sync minimize repeat tokens."
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1000}
              max={50000000}
              step={1}
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              onBlur={() => {
                const n = parseInt(budgetInput, 10);
                setBudgetInput(String(Number.isNaN(n) ? 200000 : Math.max(1000, Math.min(50000000, n))));
              }}
              className={`${studioInputCls} !w-32 !h-8 font-mono`}
            />
            <Button
              variant="primary"
              size="sm"
              onClick={async () => {
                const n = parseInt(budgetInput, 10);
                const safeBudget = Number.isNaN(n) ? 200000 : Math.max(1000, Math.min(50000000, n));
                setBudgetInput(String(safeBudget));
                try {
                  await api.updateBudget(safeBudget);
                  await refreshGlobals();
                  pushToast(tr("每日预算已更新", "Daily budget updated"), "success");
                } catch (err) {
                  pushToast(String(err), "danger");
                }
              }}
            >
              {tr("保存预算", "Save")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                try {
                  const res = await api.clearUsage();
                  await refreshGlobals();
                  pushToast(tr(`已清空 ${res.deleted} 条记录`, `Cleared ${res.deleted} records`), "info");
                } catch (err) {
                  pushToast(String(err), "danger");
                }
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {tr("清空", "Clear")}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 p-4 rounded-2xl bg-[var(--bg-inset)] border border-[var(--border)]">
          <ProgressRing
            value={budgetPct}
            size={76}
            stroke={7}
            color={budgetPct >= 90 ? "var(--danger)" : budgetPct >= 70 ? "var(--warn)" : "var(--accent)"}
            label={`${budgetPct}%`}
          />
          <div className="flex-1 min-w-[200px] space-y-1.5">
            <div className="flex justify-between text-[12.5px] font-mono tabular-nums">
              <span className="text-[var(--ink-secondary)]">
                {tr("今日净消耗", "Today Net")}:{" "}
                <strong className="text-[var(--ink-primary)] text-[15px]">{todayUsed.toLocaleString()}</strong>
              </span>
              <span className="text-[var(--ink-muted)]">
                {tr("预算上限", "Daily Cap")} {dailyBudget.toLocaleString()} tok
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${budgetPct}%`,
                  backgroundColor:
                    budgetPct >= 90 ? "var(--danger)" : budgetPct >= 70 ? "var(--warn)" : "var(--accent)",
                }}
              />
            </div>
            <div className="text-[11.5px] text-[var(--ink-muted)]">
              {tr(`累计缓存读取  ${totalCache.toLocaleString()} tokens（命中率 ${cachePct}%）`, `Cached ${totalCache.toLocaleString()} tokens via cache (${cachePct}% hit rate)`)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
          <div className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)]">
            <div className="text-[11.5px] text-[var(--ink-secondary)]">{tr("累计调用次数", "Total Calls")}</div>
            <div className="text-[22px] font-bold font-mono tabular-nums text-[var(--ink-primary)] mt-1">
              {usage?.totals.calls ?? 0}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)]">
            <div className="text-[11.5px] text-[var(--ink-secondary)]">{tr("今日净消耗", "Today Net")}</div>
            <div className="text-[22px] font-bold font-mono tabular-nums text-[var(--accent)] mt-1">
              {todayUsed.toLocaleString()}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[var(--success-soft)] border border-[var(--success-border)]">
            <div className="text-[11.5px] text-[var(--success)]">{tr("累计缓存读取", "Cache reads")}</div>
            <div className="text-[22px] font-bold font-mono tabular-nums text-[var(--success)] mt-1">
              {totalCache.toLocaleString()}
            </div>
            <div className="text-[11px] text-[var(--success)] opacity-85 font-mono">
              {tr(`命中率 ${cachePct}%`, `Hit rate ${cachePct}%`)}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)]">
            <div className="text-[11.5px] text-[var(--ink-secondary)]">{tr("累计净输入 / 输出", "Net In / Out")}</div>
            <div className="text-[15px] font-bold font-mono tabular-nums text-[var(--ink-primary)] mt-2">
              {netIn.toLocaleString()} / {totalOut.toLocaleString()}
            </div>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="p-4 space-y-2.5">
          <h3 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
            {tr("按项目统计", "By Project")}
          </h3>
          {(usage?.by_channel || []).length === 0 ? (
            <p className="text-[12px] text-[var(--ink-muted)] py-4 text-center">{tr("暂无记录", "No records yet")}</p>
          ) : (
            (usage?.by_channel || []).map((row) => (
              <div key={row.channel_id} className="flex items-center justify-between gap-2 text-[12.5px] py-1 border-b border-[var(--border)] last:border-0">
                <span className="text-[var(--ink-primary)] truncate">
                  {channelMap.get(row.channel_id)?.name || row.channel_id}
                </span>
                <span className="font-mono text-[12px] text-[var(--ink-secondary)] tabular-nums shrink-0">
                  {row.calls} {tr("次", "x")} · {(row.net_total_tokens ?? row.est_total_tokens).toLocaleString()} tok
                  {(row.cache_read_tokens ?? 0) > 0 && (
                    <span className="text-[var(--success)] ml-1.5">
                      (-{(row.cache_read_tokens ?? 0).toLocaleString()})
                    </span>
                  )}
                </span>
              </div>
            ))
          )}
        </Card>

        <Card className="p-4 space-y-2.5" data-testid="usage-by-agent-card">
          <h3 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
            {tr("按成员 / 大管家统计", "By Specialist & Manager Bot")}
          </h3>
          {(usage?.by_agent || []).length === 0 ? (
            <p className="text-[12px] text-[var(--ink-muted)] py-4 text-center">{tr("暂无记录", "No records yet")}</p>
          ) : (
            (usage?.by_agent || []).map((row) => {
              const ag = agentMap.get(row.agent_id);
              const mgr = managerMap.get(row.agent_id);
              const displayName =
                ag?.name || (mgr ? `${mgr.name} (${tr("大管家", "Manager")})` : row.agent_id);
              return (
                <div key={row.agent_id} className="flex items-center justify-between gap-2 text-[12.5px] py-1 border-b border-[var(--border)] last:border-0">
                  <span className="text-[var(--ink-primary)] truncate">{displayName}</span>
                  <span className="font-mono text-[12px] text-[var(--ink-secondary)] tabular-nums shrink-0">
                    {row.calls} {tr("次", "x")} · {(row.net_total_tokens ?? row.est_total_tokens).toLocaleString()} tok
                    {(row.cache_read_tokens ?? 0) > 0 && (
                      <span className="text-[var(--success)] ml-1.5">
                        (-{(row.cache_read_tokens ?? 0).toLocaleString()})
                      </span>
                    )}
                  </span>
                </div>
              );
            })
          )}
        </Card>
      </div>
    </div>
  );
}

/* ---------- Tab 2: Engines & Orchestrator ---------- */
function EnginesTab() {
  const { tr } = useI18n();
  const { health, orchConfig, refreshGlobals, pushToast } = useAppData();
  const [orch, setOrch] = useState<OrchestratorConfig>(orchConfig);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setOrch(orchConfig);
  }, [orchConfig]);

  const agyModels = health?.agy_models || [];
  const codexModels = health?.codex_models || [];
  const claudeModels = health?.claude_models || [];
  const codexModelEfforts = health?.codex_model_efforts || {};

  const cliCards = [
    { name: "Antigravity (agy)", ok: Boolean(health?.agy_bin || health?.agy_sdk), ver: health?.agy_version || (health?.agy_sdk ? "SDK" : null), count: agyModels.length },
    { name: "Codex CLI", ok: Boolean(health?.codex_bin), ver: health?.codex_version, count: codexModels.length },
    { name: "Claude Code CLI", ok: Boolean(health?.claude_bin), ver: health?.claude_version, count: claudeModels.length },
    { name: "Docker Sandbox", ok: Boolean(health?.docker?.installed), ver: health?.docker?.version, count: null },
  ];

  return (
    <div className="space-y-4">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
              {tr("本机 AI 引擎健康检查", "Local AI Engine Runtime")}
            </h2>
            <p className="text-[12px] text-[var(--ink-secondary)]">
              {tr("自动探测本机已安装的 CLI 与可用模型列表。", "Detected local CLI binaries and available models.")}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={refreshing}
            onClick={async () => {
              setRefreshing(true);
              try {
                await api.refreshModels();
                await refreshGlobals();
                pushToast(tr("本地模型缓存已刷新", "Model list refreshed"), "success");
              } catch (err) {
                pushToast(String(err), "danger");
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {tr("刷新模型列表", "Refresh Models")}
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {cliCards.map((c) => (
            <div key={c.name} className="p-3.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[13px] font-semibold text-[var(--ink-primary)]">{c.name}</span>
                <Badge tone={c.ok ? "success" : "neutral"}>
                  {c.ok ? tr("已就绪", "Ready") : tr("未安装", "N/A")}
                </Badge>
              </div>
              <div className="text-[11.5px] font-mono text-[var(--ink-muted)] truncate">
                {c.ver || tr("未检测到", "Not detected")}
              </div>
              {c.count !== null && (
                <div className="text-[11px] text-[var(--ink-secondary)]">
                  {tr(`${c.count} 个可用模型`, `${c.count} models`)}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
              {tr("群聊发言调度策略", "Group Discussion Routing")}
            </h2>
            <p className="text-[12px] text-[var(--ink-secondary)]">
              {tr(
                "当你在群里没 @ 任何人时，由谁决定下一位发言成员。「规则调度」0 Token 消耗，日常最省。",
                "Decides who speaks next when nobody is @mentioned. Rule-based uses 0 tokens."
              )}
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={async () => {
              try {
                await api.updateOrchestratorConfig(orch);
                await refreshGlobals();
                pushToast(tr("调度策略已保存", "Routing config saved"), "success");
              } catch (err) {
                pushToast(String(err), "danger");
              }
            }}
          >
            <Save className="w-3.5 h-3.5" />
            {tr("保存调度设置", "Save")}
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <select
            value={orch.mode}
            onChange={(e) => setOrch({ ...orch, mode: e.target.value as "rule_based" | "llm" })}
            className={studioSelectCls}
          >
            <option value="rule_based">{tr("规则调度（0 Token · 推荐）", "Rule-based (0 Token)")}</option>
            <option value="llm">{tr("大模型智能调度", "LLM Smart Routing")}</option>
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
                    : getDefaultModelForEngine(eng, agyModels, codexModels, claudeModels),
              });
            }}
            className={`${studioSelectCls} disabled:opacity-45`}
          >
            <option value="antigravity">antigravity (agy)</option>
            <option value="codex">codex CLI</option>
            <option value="workbuddy">WorkBuddy CLI · 中国大陆</option><option value="claude_code">Claude Code CLI</option>
            <option value="mock">mock</option>
          </select>
          <ModelSelector
            engine={orch.engine}
            value={orch.model}
            onChange={(val) => setOrch({ ...orch, model: val })}
            agyModels={agyModels}
            codexModels={codexModels}
            claudeModels={claudeModels}
            className={studioSelectCls}
          />
          <EffortSelector
            engine={orch.engine}
            model={orch.model}
            value={orch.reasoning_effort}
            onChange={(val) => val && setOrch({ ...orch, reasoning_effort: val })}
            codexModelEfforts={codexModelEfforts}
            className={studioSelectCls}
          />
        </div>
      </Card>
    </div>
  );
}

/* ---------- Tab 3: MCP & External IM Integrations ---------- */
function IntegrationsTab() {
  const { tr } = useI18n();
  const { integrations, groupChannels, refreshGlobals, pushToast } = useAppData();
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);
  const [mcpReg, setMcpReg] = useState<McpRegisterResult | null>(null);
  const [regBusy, setRegBusy] = useState(false);

  const [provider, setProvider] = useState<IntegrationProvider>("feishu");
  const [name, setName] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [channelId, setChannelId] = useState(groupChannels[0]?.id || "");

  useEffect(() => {
    api.getMcpInfo().then(setMcpInfo).catch(() => {});
  }, []);

  useEffect(() => {
    if (!groupChannels.some((c) => c.id === channelId)) {
      setChannelId(groupChannels[0]?.id || "");
    }
  }, [channelId, groupChannels]);

  return (
    <div className="space-y-4">
      <Card className="p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)] flex items-center gap-2">
              <PlugZap className="w-4.5 h-4.5 text-[var(--accent)]" />
              {tr("内置 hub-mcp 工具桥接", "Built-in hub-mcp Tool Bridge")}
            </h2>
            <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
              {tr("支持接入 WorkBuddy 或本地 CLI 客户端，端点：", "Connect WorkBuddy or local CLI agents via:")}{" "}
              <code className="px-1.5 py-0.5 rounded bg-[var(--bg-inset)] font-mono text-[11.5px]">
                {mcpInfo?.url || "http://127.0.0.1:18420/mcp"}
              </code>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const cfg = JSON.stringify(
                  { mcpServers: { "ai-company-hub": { url: mcpInfo?.url || "http://127.0.0.1:18420/mcp" } } },
                  null,
                  2
                );
                navigator.clipboard?.writeText(cfg).catch(() => {});
                pushToast(tr("已复制 MCP 配置 JSON", "Copied MCP JSON config"), "success");
              }}
            >
              <Copy className="w-3.5 h-3.5" />
              {tr("复制 MCP JSON", "Copy JSON")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={regBusy}
              onClick={async () => {
                setRegBusy(true);
                try {
                  const res = await api.registerMcpClis();
                  setMcpReg(res);
                  pushToast(tr("已完成本机 CLI MCP 注册", "Registered MCP with local CLIs"), "success");
                } catch (err) {
                  pushToast(String(err), "danger");
                } finally {
                  setRegBusy(false);
                }
              }}
            >
              {regBusy ? tr("注册中...", "Registering...") : tr("一键注册本机 CLI", "Auto-Register CLIs")}
            </Button>
          </div>
        </div>

        {mcpInfo?.tools && (
          <div className="flex flex-wrap gap-1.5">
            {mcpInfo.tools.map((t) => (
              <Badge key={t.name} tone="neutral">
                <span className="font-mono">{t.name}</span>
              </Badge>
            ))}
          </div>
        )}

        {mcpReg && (
          <div className="p-3 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] text-[12px] space-y-1 font-mono">
            <div>agy: {mcpReg.agy.ok ? "✅" : "⚠️"} {mcpReg.agy.detail}</div>
            <div>codex: {mcpReg.codex.ok ? "✅" : "⚠️"} {mcpReg.codex.detail}</div>
            {mcpReg.claude && <div>claude: {mcpReg.claude.ok ? "✅" : "⚠️"} {mcpReg.claude.detail}</div>}
          </div>
        )}
      </Card>

      <Card className="p-5 space-y-4">
        <div>
          <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)] flex items-center gap-2">
            <Webhook className="w-4.5 h-4.5 text-[var(--accent)]" />
            {tr("外部消息推送（飞书 / Slack / Discord）", "External IM Webhooks")}
          </h2>
          <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
            {tr("任务待验收或托管完成后自动推送通知卡片。", "Receive notifications when deliverables need approval or finish.")}
          </p>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.createIntegration({
                provider,
                name: name.trim() || tr("外部群通知", "IM Webhook"),
                webhook_url: webhookUrl.trim(),
                default_channel_id: channelId || groupChannels[0]?.id || "",
              });
              setName("");
              setWebhookUrl("");
              await refreshGlobals();
              pushToast(tr("已添加 Webhook 通知", "Webhook added"), "success");
            } catch (err) {
              pushToast(String(err), "danger");
            }
          }}
          className="grid grid-cols-1 md:grid-cols-12 gap-2"
        >
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as IntegrationProvider)}
            className={`${studioSelectCls} md:col-span-2`}
          >
            <option value="feishu">{tr("飞书", "Feishu")}</option>
            <option value="slack">Slack</option>
            <option value="discord">Discord</option>
          </select>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("名称", "Name")}
            className={`${studioInputCls} md:col-span-2`}
          />
          <input
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="https://..."
            className={`${studioInputCls} md:col-span-5 font-mono text-[12px]`}
          />
          <select
            value={channelId}
            onChange={(e) => setChannelId(e.target.value)}
            className={`${studioSelectCls} md:col-span-2`}
          >
            {groupChannels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <Button type="submit" variant="primary" size="md" className="md:col-span-1">
            {tr("添加", "Add")}
          </Button>
        </form>

        <div className="space-y-2">
          {integrations.map((item) => (
            <div
              key={item.id}
              className="p-3 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Badge tone="accent">{item.provider}</Badge>
                <span className="font-medium text-[var(--ink-primary)]">{item.name}</span>
                <span className="text-[11.5px] font-mono text-[var(--ink-muted)] truncate max-w-[260px]">
                  {item.webhook_url || tr("(仅入站)", "(inbound only)")}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={async () => {
                    try {
                      const res = await api.testIntegration(item.id);
                      pushToast(
                        tr(`测试推送：${res.ok ? "成功" : "失败"} (${res.detail})`, `Test: ${res.ok ? "OK" : "Failed"} (${res.detail})`),
                        res.ok ? "success" : "danger"
                      );
                    } catch (err) {
                      pushToast(String(err), "danger");
                    }
                  }}
                >
                  <Send className="w-3 h-3" />
                  {tr("测试", "Test")}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={async () => {
                    try {
                      await api.deleteIntegration(item.id);
                      await refreshGlobals();
                    } catch (err) {
                      pushToast(String(err), "danger");
                    }
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

/* ---------- Tab 4: Preferences (Simple/Pro, Theme, Language) ---------- */
function PreferencesTab() {
  const { locale, setLocale, tr } = useI18n();
  const { theme, setTheme, expMode, setExpMode } = useTheme();

  return (
    <div className="space-y-4">
      {/* Experience Mode */}
      <Card className="p-5 space-y-3">
        <div>
          <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
            {tr("交互复杂度模式", "Experience Complexity Mode")}
          </h2>
          <p className="text-[12.5px] text-[var(--ink-secondary)]">
            {tr("随时自由切换，底层能力完全一致，只改变界面信息密度与术语表达。", "All features stay available — only surface density & terminology adapt.")}
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[
            {
              id: "simple" as const,
              icon: Leaf,
              title: tr("简洁模式（大众推荐）", "Simple Mode (Recommended)"),
              desc: tr(
                "大白话人话文案、极简顶栏与输入框、进阶参数自动折叠进抽屉，零门槛上手。",
                "Plain human labels, uncluttered toolbars, advanced engineering controls neatly tucked away."
              ),
            },
            {
              id: "pro" as const,
              icon: Zap,
              title: tr("专业模式（开发者 / 极客）", "Pro Mode (Power Users)"),
              desc: tr(
                "直出 Worktree 分支、长会话上下文体积、质量门禁、双引擎赛马、单条模型/强度覆盖。",
                "Direct access to Git Worktree, session token telemetry, quality gates, Race Mode & per-message overrides."
              ),
            },
          ].map((m) => {
            const Icon = m.icon;
            const active = expMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setExpMode(m.id)}
                className={`p-4 rounded-2xl border text-left transition space-y-1.5 ${
                  active
                    ? "bg-[var(--accent-soft)] border-[var(--accent)]"
                    : "bg-[var(--bg-inset)] border-[var(--border)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[14px] text-[var(--ink-primary)] inline-flex items-center gap-2">
                    <Icon className="w-4 h-4 text-[var(--accent)]" />
                    {m.title}
                  </span>
                  {active && <CheckCircle2 className="w-4 h-4 text-[var(--accent)]" />}
                </div>
                <p className="text-[12px] text-[var(--ink-secondary)] leading-relaxed">{m.desc}</p>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Visual Theme with Live Mini-Preview Thumbnails */}
      <Card className="p-5 space-y-3.5">
        <h2 className="text-[15.5px] font-semibold text-[var(--ink-primary)]">
          {tr("外观主题", "Studio Appearance")}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <button
            type="button"
            onClick={() => setTheme("light")}
            className={`p-4 rounded-2xl border text-left transition-all space-y-3 ${
              theme === "light"
                ? "bg-[var(--accent-soft)] border-[var(--accent)] shadow-[var(--shadow-xs)]"
                : "bg-[var(--bg-inset)] border-[var(--border)] hover:border-[var(--border-strong)]"
            }`}
          >
            {/* Mini UI Mockup Thumbnail — Porcelain Light */}
            <div className="h-20 rounded-xl bg-[#ECEEF2] border border-slate-900/10 p-2 flex gap-2 overflow-hidden">
              <div className="w-10 rounded-lg bg-[#F1F2F5] space-y-1.5 p-1">
                <div className="h-2.5 w-2.5 rounded bg-[#111318]" />
                <div className="h-1.5 w-full rounded bg-slate-300" />
                <div className="h-1.5 w-4/5 rounded bg-slate-300" />
              </div>
              <div className="flex-1 rounded-lg bg-white border border-slate-900/10 p-2 space-y-1.5 shadow-xs">
                <div className="h-2 w-1/2 rounded bg-[#0F172A]" />
                <div className="h-1.5 w-3/4 rounded bg-slate-200" />
                <div className="flex gap-1.5 pt-1">
                  <div className="h-3.5 w-12 rounded-full bg-[#111318]" />
                  <div className="h-3.5 w-10 rounded-full bg-[#E6F7F5]" />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sun className="w-4 h-4 text-[#0D9488]" />
                <div>
                  <div className="font-semibold text-[13.5px] text-[var(--ink-primary)]">
                    {tr("瓷白精工（浅色）", "Porcelain Studio (Light)")}
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-secondary)]">
                    {tr("高对比纯净纯白浮层 + 曜石主钮", "Crisp white cards & obsidian ink")}
                  </div>
                </div>
              </div>
              {theme === "light" && <CheckCircle2 className="w-4.5 h-4.5 text-[var(--accent)]" />}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTheme("dark")}
            className={`p-4 rounded-2xl border text-left transition-all space-y-3 ${
              theme === "dark"
                ? "bg-[var(--accent-soft)] border-[var(--accent)] shadow-[var(--shadow-xs)]"
                : "bg-[var(--bg-inset)] border-[var(--border)] hover:border-[var(--border-strong)]"
            }`}
          >
            {/* Mini UI Mockup Thumbnail — Obsidian Dark */}
            <div className="h-20 rounded-xl bg-[#07080B] border border-white/10 p-2 flex gap-2 overflow-hidden">
              <div className="w-10 rounded-lg bg-[#090B0E] space-y-1.5 p-1">
                <div className="h-2.5 w-2.5 rounded bg-[#F8FAFC]" />
                <div className="h-1.5 w-full rounded bg-slate-700" />
                <div className="h-1.5 w-4/5 rounded bg-slate-800" />
              </div>
              <div className="flex-1 rounded-lg bg-[#14171F] border border-white/10 p-2 space-y-1.5">
                <div className="h-2 w-1/2 rounded bg-[#F8FAFC]" />
                <div className="h-1.5 w-3/4 rounded bg-slate-700" />
                <div className="flex gap-1.5 pt-1">
                  <div className="h-3.5 w-12 rounded-full bg-[#F8FAFC]" />
                  <div className="h-3.5 w-10 rounded-full bg-[#2DD4BF]/25" />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Moon className="w-4 h-4 text-[#2DD4BF]" />
                <div>
                  <div className="font-semibold text-[13.5px] text-[var(--ink-primary)]">
                    {tr("曜石深空（深色）", "Obsidian Carbon (Dark)")}
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-secondary)]">
                    {tr("碳黑玻璃层次 + 翡翠微光焦点", "Deep obsidian glass & luminous jade")}
                  </div>
                </div>
              </div>
              {theme === "dark" && <CheckCircle2 className="w-4.5 h-4.5 text-[var(--accent)]" />}
            </div>
          </button>
        </div>
      </Card>

      {/* Language */}
      <Card className="p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Languages className="w-5 h-5 text-[var(--accent)]" />
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--ink-primary)]">
              {tr("界面语言 / Interface Language", "Interface Language / 界面语言")}
            </h2>
            <p className="text-[12px] text-[var(--ink-secondary)]">
              {tr("即时切换中英文，自动记忆在本机浏览器。", "Switch instantly between Chinese and English.")}
            </p>
          </div>
        </div>
        <div className="inline-flex p-1 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] text-[12.5px]">
          <button
            type="button"
            onClick={() => setLocale("zh")}
            className={`px-3.5 py-1 rounded-lg font-medium transition ${
              locale === "zh" ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs" : "text-[var(--ink-secondary)]"
            }`}
          >
            简体中文
          </button>
          <button
            type="button"
            onClick={() => setLocale("en")}
            className={`px-3.5 py-1 rounded-lg font-medium transition ${
              locale === "en" ? "bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs" : "text-[var(--ink-secondary)]"
            }`}
          >
            English
          </button>
        </div>
      </Card>
    </div>
  );
}
