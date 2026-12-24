import { useEffect, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Eraser,
  Gauge,
  RefreshCw,
  Save,
  Trash2,
  UserPlus,
} from "lucide-react";
import { api } from "../../../api";
import { useAppData } from "../../../context/AppDataContext";
import { useI18n } from "../../../i18n";
import {
  extractEmbeddedEffort,
  getAgySiblingTiers,
  getAllowedEfforts,
  getDefaultModelForEngine,
  ModelSelector,
  switchAgyModelTier,
} from "../../../components/ModelSelector";
import type { Agent, Channel, EffortType, EngineType } from "../../../types";
import {
  Button,
  Drawer,
  StudioAvatar,
  studioInputCls,
  studioSelectCls,
} from "../../../ui/primitives";

export function ProjectToolsDrawer({
  open,
  onClose,
  channel,
}: {
  open: boolean;
  onClose: () => void;
  channel: Channel;
}) {
  const { tr } = useI18n();
  const {
    agents,
    agentMap,
    sessions,
    health,
    refreshAll,
    archiveChannel,
    deleteChannel,
    pushToast,
  } = useAppData();

  const [editName, setEditName] = useState(channel.name);
  const [editDesc, setEditDesc] = useState(channel.description || "");
  const [roundsInput, setRoundsInput] = useState(String(channel.max_rounds || 4));
  const [memberIds, setMemberIds] = useState<string[]>(channel.member_agent_ids || []);
  const [savingMeta, setSavingMeta] = useState(false);
  const [savingAgentId, setSavingAgentId] = useState<string | null>(null);

  useEffect(() => {
    setEditName(channel.name);
    setEditDesc(channel.description || "");
    setRoundsInput(String(channel.max_rounds || 4));
    setMemberIds(channel.member_agent_ids || []);
  }, [channel]);

  const agyModels = health?.agy_models || [];
  const codexModels = health?.codex_models || [];
  const claudeModels = health?.claude_models || [];
  const codexModelEfforts = health?.codex_model_efforts || {};

  const channelAgents = (channel.member_agent_ids || [])
    .map((id) => agentMap.get(id))
    .filter((a): a is Agent => Boolean(a));
  const tuneAgents = channelAgents.length > 0 ? channelAgents : agents;

  const quickUpdateAgent = async (a: Agent, patch: Partial<Agent>) => {
    setSavingAgentId(a.id);
    try {
      await api.updateAgent(a.id, patch);
      await refreshAll();
    } catch (err) {
      pushToast(String(err), "danger");
    } finally {
      setSavingAgentId(null);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      testId="project-tools-drawer"
      title={tr("项目工具箱与团队设置", "Project Toolbox & Team")}
      subtitle={channel.name}
    >
      <div className="space-y-6 text-[13px]">
        {/* Basic Info */}
        {channel.type === "group" && (
          <section className="space-y-2.5">
            <div className="text-[12px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              {tr("基础信息与讨论轮次", "Basics & Auto-Discussion")}
            </div>
            <input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder={tr("项目名称", "Project name")}
              className={studioInputCls}
            />
            <input
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder={tr("项目简介", "Description")}
              className={studioInputCls}
            />
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-[12px] text-[var(--ink-secondary)]">
                <span>{tr("群内最多互聊轮次", "Max auto turns")}</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={roundsInput}
                  onChange={(e) => setRoundsInput(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(roundsInput, 10);
                    setRoundsInput(String(Number.isNaN(n) ? 4 : Math.max(1, Math.min(20, n))));
                  }}
                  className="w-16 h-8 px-2 rounded-lg bg-[var(--bg-inset)] border border-[var(--border)] font-mono text-center"
                />
              </label>
              <Button
                size="sm"
                variant="primary"
                disabled={savingMeta || !editName.trim()}
                onClick={async () => {
                  const n = parseInt(roundsInput, 10);
                  const safeRounds = Number.isNaN(n) ? 4 : Math.max(1, Math.min(20, n));
                  setRoundsInput(String(safeRounds));
                  setSavingMeta(true);
                  try {
                    await api.updateChannel(channel.id, {
                      name: editName.trim(),
                      description: editDesc.trim(),
                      max_rounds: safeRounds,
                      member_agent_ids: memberIds,
                    });
                    await refreshAll();
                    pushToast(tr("项目设置已保存", "Project updated"), "success");
                  } catch (err) {
                    pushToast(String(err), "danger");
                  } finally {
                    setSavingMeta(false);
                  }
                }}
              >
                <Save className="w-3.5 h-3.5" />
                {tr("保存", "Save")}
              </Button>
            </div>
          </section>
        )}

        {/* Group Member Selection */}
        {channel.type === "group" && (
          <section className="space-y-2 pt-4 border-t border-[var(--border)]">
            <div className="text-[12px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] inline-flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5" />
              {tr("群成员管理（点击增减后点上方保存）", "Channel Members (toggle & save above)")}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {agents.map((a) => {
                const picked = memberIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      setMemberIds((prev) =>
                        picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                      )
                    }
                    className={`px-2.5 py-1 rounded-full text-[12px] border inline-flex items-center gap-1.5 transition ${
                      picked
                        ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                        : "bg-[var(--bg-inset)] border-[var(--border)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    <StudioAvatar entity={a} size="xs" />
                    <span>{a.name}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Quick Model & Effort Tuner */}
        <section className="space-y-2.5 pt-4 border-t border-[var(--border)]">
          <div className="text-[12px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] inline-flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5" />
            {tr("成员模型与思考深度（即时保存）", "Live Model & Effort Tuner")}
          </div>
          <div className="space-y-2">
            {tuneAgents.map((a) => {
              const siblings = a.engine === "antigravity" ? getAgySiblingTiers(a.model, agyModels) : [];
              const embedded = a.engine === "antigravity" ? extractEmbeddedEffort(a.model) : null;
              const opts = siblings.length > 0 ? siblings : getAllowedEfforts(a.engine, a.model, codexModelEfforts);
              const cur = embedded || a.reasoning_effort;
              const safe = opts.includes(cur) ? cur : opts[0];
              const busy = savingAgentId === a.id;
              return (
                <div key={a.id} className="p-2.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-medium text-[12.5px] text-[var(--ink-primary)]">
                      <StudioAvatar entity={a} size="xs" />
                      {a.name}
                    </span>
                    {busy && <span className="text-[11px] text-[var(--accent)]">{tr("保存中...", "Saving...")}</span>}
                  </div>
                  <div className="grid grid-cols-12 gap-1.5">
                    <select
                      value={a.engine}
                      disabled={busy}
                      onChange={(e) => {
                        const eng = e.target.value as EngineType;
                        const nextM = getDefaultModelForEngine(eng, agyModels, codexModels, claudeModels);
                        const nextE =
                          (eng === "antigravity" && extractEmbeddedEffort(nextM)) ||
                          getAllowedEfforts(eng, nextM, codexModelEfforts)[0] ||
                          "low";
                        quickUpdateAgent(a, { engine: eng, model: nextM, reasoning_effort: nextE });
                      }}
                      className={`${studioSelectCls} !h-7.5 col-span-3 text-[11.5px]`}
                    >
                      <option value="antigravity">agy</option>
                      <option value="codex">codex</option>
                      <option value="workbuddy">WorkBuddy CLI · 中国大陆</option><option value="claude_code">claude</option>
                      <option value="openai_compat">api</option>
                      <option value="mock">mock</option>
                    </select>
                    <ModelSelector
                      engine={a.engine}
                      value={a.model}
                      onChange={(m) => {
                        const emb = a.engine === "antigravity" ? extractEmbeddedEffort(m) : null;
                        const allowed = getAllowedEfforts(a.engine, m, codexModelEfforts);
                        quickUpdateAgent(a, {
                          model: m,
                          reasoning_effort: emb || (allowed.includes(a.reasoning_effort) ? a.reasoning_effort : allowed[0]),
                        });
                      }}
                      agyModels={agyModels}
                      codexModels={codexModels}
                      claudeModels={claudeModels}
                      className={`${studioSelectCls} !h-7.5 col-span-6 text-[11.5px]`}
                    />
                    <select
                      value={safe}
                      disabled={busy || (Boolean(embedded) && siblings.length === 0)}
                      onChange={(e) => {
                        const tier = e.target.value as EffortType;
                        const switched = a.engine === "antigravity" ? switchAgyModelTier(a.model, tier, agyModels) : null;
                        quickUpdateAgent(a, {
                          ...(switched ? { model: switched } : {}),
                          reasoning_effort: tier,
                        });
                      }}
                      className={`${studioSelectCls} !h-7.5 col-span-3 text-[11.5px]`}
                    >
                      {opts.map((lv) => (
                        <option key={lv} value={lv}>
                          {lv}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Persistent Sessions */}
        <section className="space-y-2 pt-4 border-t border-[var(--border)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] inline-flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5" />
              {tr(`长会话缓存 (${sessions.length})`, `Persistent Sessions (${sessions.length})`)}
            </span>
            {sessions.length > 0 && (
              <Button
                size="xs"
                variant="danger"
                onClick={async () => {
                  try {
                    await api.resetSessions(channel.id);
                    await refreshAll();
                    pushToast(tr("已重置本频道所有长会话", "Reset all sessions"), "info");
                  } catch (err) {
                    pushToast(String(err), "danger");
                  }
                }}
              >
                {tr("全部重置", "Reset All")}
              </Button>
            )}
          </div>
          {sessions.length === 0 ? (
            <p className="text-[12px] text-[var(--ink-muted)]">{tr("当前无活跃长会话", "No active sessions")}</p>
          ) : (
            <div className="space-y-1.5">
              {sessions.map((s) => (
                <div
                  key={`${s.agent_id}-${s.engine}-${s.scope || "chat"}`}
                  className="p-2.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] flex items-center justify-between gap-2 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--ink-primary)] truncate">
                      {agentMap.get(s.agent_id)?.name || s.agent_id} ({s.scope || "chat"})
                    </div>
                    <div className="text-[11px] font-mono text-[var(--ink-muted)]">
                      {s.engine} · ~{((s.last_turn_input_tokens || s.last_cum_input_tokens || 0) / 1000).toFixed(1)}k tok
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await api.resetSessions(channel.id, s.agent_id);
                        await refreshAll();
                      } catch (err) {
                        pushToast(String(err), "danger");
                      }
                    }}
                  >
                    {tr("重置", "Reset")}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Rolling Summary */}
        {channel.rolling_summary && (
          <section className="space-y-1.5 pt-4 border-t border-[var(--border)]">
            <div className="text-[12px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              {tr("省流滚动纪要", "Rolling Compressed Summary")}
            </div>
            <div className="p-3 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] text-[12px] text-[var(--ink-secondary)] whitespace-pre-wrap max-h-40 overflow-y-auto">
              {channel.rolling_summary}
            </div>
          </section>
        )}

        {/* Maintenance & Danger Zone */}
        <section className="space-y-2 pt-4 border-t border-[var(--border)]">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                if (!window.confirm(tr(`清空「${channel.name}」全部消息记录吗？`, `Clear all messages in "${channel.name}"?`))) return;
                try {
                  await api.clearMessages(channel.id);
                  await refreshAll();
                  pushToast(tr("聊天记录已清空", "Messages cleared"), "info");
                } catch (err) {
                  pushToast(String(err), "danger");
                }
              }}
            >
              <Eraser className="w-3.5 h-3.5" />
              {tr("清空消息", "Clear Chat")}
            </Button>
            {channel.type === "group" && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    await archiveChannel(channel.id, !channel.archived);
                    onClose();
                  }}
                >
                  {channel.archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                  {channel.archived ? tr("恢复项目", "Unarchive") : tr("归档项目", "Archive")}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    const ok = await deleteChannel(channel.id);
                    if (ok) onClose();
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {tr("删除项目", "Delete")}
                </Button>
              </>
            )}
          </div>
        </section>
      </div>
    </Drawer>
  );
}
