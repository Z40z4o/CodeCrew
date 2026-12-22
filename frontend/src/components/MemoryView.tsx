import { useState } from "react";
import { BookOpen, Pin, Plus, Sparkles, Trash2 } from "lucide-react";
import { api } from "../api";
import type { Agent, Channel, MemoryCategory, MemoryItem } from "../types";

interface MemoryViewProps {
  channel: Channel | null;
  agents: Agent[];
  memories: MemoryItem[];
  onRefreshAll: () => Promise<void>;
}

const CAT_BADGE: Record<MemoryCategory, string> = {
  workflow: "bg-[#EBF2FF] text-[#3370FF]",
  style: "bg-[#F3EEFF] text-[#7C3AED]",
  tech: "bg-[#E8F8F0] text-[#059669]",
  taboo: "bg-[#FEECEB] text-[#F54A45]",
  general: "bg-[#F2F3F5] text-[#646A73]",
};

export function MemoryView({ channel, agents, memories, onRefreshAll }: MemoryViewProps) {
  const [scopeFilter, setScopeFilter] = useState<string>("all"); // "all" | "" (global) | "<agent_id>"
  const [targetAgentId, setTargetAgentId] = useState<string>("");
  const [category, setCategory] = useState<MemoryCategory>("workflow");
  const [content, setContent] = useState("");
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const visibleMemories =
    scopeFilter === "all"
      ? memories
      : memories.filter((m) => (m.agent_id || "") === scopeFilter);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    await api.createMemory({
      category,
      content: content.trim(),
      agent_id: targetAgentId,
      pinned: true,
    });
    setContent("");
    setStatusNote(
      targetAgentId
        ? `已写入「${agentMap.get(targetAgentId)?.name || targetAgentId}」专属长期记忆`
        : "已写入全局老板习惯（全员共享）"
    );
    await onRefreshAll();
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F7F8FA] p-8">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#EBF2FF] text-[#3370FF] flex items-center justify-center">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-[20px] font-semibold text-[#1F2329]">记忆与习惯中心</h1>
              <p className="text-[13px] text-[#646A73]">
                区分「全局老板铁律」与「各员工独立长期记忆」——私聊交待的事项自动沉淀为该员工专属记忆。
              </p>
            </div>
          </div>

          {channel && (
            <button
              onClick={async () => {
                const res = await api.extractMemories(channel.id);
                setStatusNote(`从「${channel.name}」扫描提炼了 ${res.extracted_count} 条记忆`);
                await onRefreshAll();
              }}
              className="h-9 px-3.5 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[13px] text-[#1F2329] inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-4 h-4 text-[#3370FF]" /> 从当前频道提炼
            </button>
          )}
        </div>

        {/* Scope Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => {
              setScopeFilter("all");
            }}
            className={`px-3 py-1.5 rounded-full text-[12px] border transition ${
              scopeFilter === "all"
                ? "bg-[#3370FF] border-[#3370FF] text-white font-medium"
                : "bg-white border-[#E5E6EB] text-[#646A73] hover:bg-[#F5F6F7]"
            }`}
          >
            全部 ({memories.length})
          </button>
          <button
            onClick={() => {
              setScopeFilter("");
              setTargetAgentId("");
            }}
            className={`px-3 py-1.5 rounded-full text-[12px] border transition ${
              scopeFilter === ""
                ? "bg-[#3370FF] border-[#3370FF] text-white font-medium"
                : "bg-white border-[#E5E6EB] text-[#646A73] hover:bg-[#F5F6F7]"
            }`}
          >
            全局老板习惯 ({memories.filter((m) => !m.agent_id).length})
          </button>
          {agents.map((a) => {
            const cnt = memories.filter((m) => m.agent_id === a.id).length;
            return (
              <button
                key={a.id}
                onClick={() => {
                  setScopeFilter(a.id);
                  setTargetAgentId(a.id);
                }}
                className={`px-3 py-1.5 rounded-full text-[12px] border transition inline-flex items-center gap-1.5 ${
                  scopeFilter === a.id
                    ? "bg-[#3370FF] border-[#3370FF] text-white font-medium"
                    : "bg-white border-[#E5E6EB] text-[#646A73] hover:bg-[#F5F6F7]"
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: scopeFilter === a.id ? "#fff" : a.avatar_color }}
                />
                {a.name} ({cnt})
              </button>
            );
          })}
        </div>

        {statusNote && (
          <div className="px-4 py-2.5 rounded-xl bg-[#EBF2FF] text-[#3370FF] text-[13px]">
            {statusNote}
          </div>
        )}

        <form
          onSubmit={handleAdd}
          className="p-4 rounded-2xl bg-white border border-[#E5E6EB] shadow-[0_1px_2px_rgba(31,35,41,0.03)] flex flex-wrap gap-2.5"
        >
          <select
            value={targetAgentId}
            onChange={(e) => setTargetAgentId(e.target.value)}
            className="h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[13px] text-[#1F2329]"
          >
            <option value="">全局（所有员工共享）</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                专属：{a.name}
              </option>
            ))}
          </select>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as MemoryCategory)}
            className="h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] text-[13px] text-[#1F2329]"
          >
            <option value="workflow">workflow · 流程</option>
            <option value="style">style · 风格</option>
            <option value="tech">tech · 技术</option>
            <option value="taboo">taboo · 禁忌</option>
            <option value="general">general · 通用</option>
          </select>
          <input
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="新增记忆内容..."
            className="flex-1 min-w-[220px] h-9 px-3 rounded-lg bg-[#F5F6F7] border border-[#DEE0E3] focus:border-[#3370FF] focus:bg-white text-[13px] outline-none"
          />
          <button
            type="submit"
            className="h-9 px-4 rounded-lg bg-[#3370FF] hover:bg-[#245BDB] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> 写入记忆
          </button>
        </form>

        <div className="grid grid-cols-1 gap-3">
          {visibleMemories.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white border border-[#E5E6EB] text-center text-[13px] text-[#8F959E]">
              当前分类下暂无记忆条目。在私聊或群聊中直接交代要求即可自动沉淀，或上方手动添加。
            </div>
          ) : (
            visibleMemories.map((m) => {
              const owner = m.agent_id ? agentMap.get(m.agent_id) : null;
              return (
                <div
                  key={m.id}
                  className="p-4 rounded-2xl bg-white border border-[#E5E6EB] flex items-start justify-between gap-4 hover:border-[#C9CDD4] transition"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                          owner ? "bg-[#F3EEFF] text-[#7C3AED]" : "bg-[#E8F8F0] text-[#059669]"
                        }`}
                      >
                        {owner ? `专属 · ${owner.name}` : "全局共享"}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                          CAT_BADGE[m.category]
                        }`}
                      >
                        {m.category}
                      </span>
                      {m.pinned && (
                        <span className="px-2 py-0.5 rounded-full bg-[#FFF7E6] text-[#D97706] text-[11px]">
                          已置顶注入
                        </span>
                      )}
                      <span className="text-[11px] text-[#8F959E]">
                        置信度 {Math.round(m.confidence * 100)}%
                      </span>
                    </div>
                    <div className="text-[14px] text-[#1F2329] leading-relaxed">{m.content}</div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={async () => {
                        await api.updateMemory(m.id, { pinned: !m.pinned });
                        await onRefreshAll();
                      }}
                      className={`p-2 rounded-lg border transition ${
                        m.pinned
                          ? "bg-[#FFF7E6] border-[#FCD34D] text-[#D97706]"
                          : "bg-white border-[#E5E6EB] text-[#8F959E] hover:text-[#1F2329]"
                      }`}
                      title="置顶/取消置顶"
                    >
                      <Pin className="w-4 h-4" />
                    </button>
                    <button
                      onClick={async () => {
                        await api.deleteMemory(m.id);
                        await onRefreshAll();
                      }}
                      className="p-2 rounded-lg border border-[#E5E6EB] text-[#8F959E] hover:text-[#F54A45] hover:border-[#FEECEB]"
                      title="删除"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
