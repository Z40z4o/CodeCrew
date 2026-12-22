import { useEffect, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Hash,
  MessageCircle,
  Plus,
  Search,
  Trash2,
  UserPlus,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import type { Agent, Channel, Message } from "../types";
import { AgentAvatar } from "./AgentAvatar";

interface ChannelListProps {
  channels: Channel[];
  agents: Agent[];
  activeChannelId: string;
  runningChannels?: Record<string, boolean>;
  unreadCounts?: Record<string, number>;
  onSelectChannel: (id: string, jumpMsgId?: number) => void;
  onArchiveChannel: (id: string, archived: boolean) => Promise<void>;
  onDeleteChannel: (id: string) => Promise<void>;
  onOpenNewGroup: () => void;
  onOpenNewAgent: () => void;
  onDeleteAgent?: (agentId: string) => Promise<boolean | void>;
}

export function ChannelList({
  channels,
  agents,
  activeChannelId,
  runningChannels = {},
  unreadCounts = {},
  onSelectChannel,
  onArchiveChannel,
  onDeleteChannel,
  onOpenNewGroup,
  onOpenNewAgent,
  onDeleteAgent,
}: ChannelListProps) {
  const { tr } = useI18n();
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [msgHits, setMsgHits] = useState<Message[]>([]);
  const q = query.trim().toLowerCase();
  const agentMap = new Map(agents.map((a) => [a.id, a]));

  useEffect(() => {
    if (query.trim().length < 2) {
      setMsgHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .searchMessages(query.trim(), "", 15)
        .then((res) => {
          if (!cancelled) setMsgHits(res);
        })
        .catch(() => {});
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const allGroups = channels.filter(
    (c) => c.type === "group" && (!q || c.name.toLowerCase().includes(q))
  );
  const activeGroups = allGroups.filter((c) => !c.archived);
  const archivedGroups = allGroups.filter((c) => c.archived);
  const dms = channels.filter((c) => {
    if (c.type !== "dm") return false;
    const ag = c.dm_agent_id ? agentMap.get(c.dm_agent_id) : undefined;
    const label = (ag?.name || c.name).toLowerCase();
    return !q || label.includes(q);
  });

  return (
    <aside className="w-[256px] shrink-0 bg-[#F5F6F7] border-r border-[#E5E6EB] flex flex-col h-full">
      <div className="p-3 border-b border-[#E5E6EB] space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <div>
            <div className="text-[14px] font-semibold text-[#1F2329]">
              {tr("AI 虚拟公司", "AI Company Hub")}
            </div>
            <div className="text-[11px] text-[#8F959E]">
              {tr("多群并行 · 老板直管", "Multi-Agent · Local-First")}
            </div>
          </div>
          <button
            onClick={onOpenNewGroup}
            title={tr("新建项目群", "New project channel")}
            className="w-7 h-7 rounded-lg bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] text-[#646A73] flex items-center justify-center transition"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#8F959E] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("搜索群聊、成员或聊天内容", "Search channels, agents, or messages")}
            className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-white border border-[#DEE0E3] focus:border-[#3370FF] text-[12.5px] text-[#1F2329] placeholder:text-[#8F959E] outline-none"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-4">
        <div>
          <div className="flex items-center justify-between px-2 mb-1">
            <span className="text-[11px] font-medium text-[#8F959E]">
              {tr(`项目讨论群 (${activeGroups.length})`, `Project Channels (${activeGroups.length})`)}
            </span>
          </div>
          <div className="space-y-0.5">
            {activeGroups.map((ch) => {
              const active = activeChannelId === ch.id;
              return (
                <div
                  key={ch.id}
                  onClick={() => onSelectChannel(ch.id)}
                  className={`group w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left cursor-pointer transition ${
                    active
                      ? "bg-[#EBF2FF] text-[#3370FF] font-medium"
                      : "text-[#1F2329] hover:bg-[#EBEDF0]"
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      active ? "bg-[#3370FF] text-white" : "bg-white border border-[#E5E6EB] text-[#646A73]"
                    }`}
                  >
                    <Hash className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] truncate">{ch.name}</span>
                      {runningChannels[ch.id] && (
                        <span
                          title={tr("Agents 运行中", "Agents running")}
                          className="w-2 h-2 rounded-full bg-[#059669] animate-pulse shrink-0"
                        />
                      )}
                      {(unreadCounts[ch.id] || 0) > 0 && !active && (
                        <span className="ml-auto px-1.5 min-w-[16px] h-4 rounded-full bg-[#F54A45] text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
                          {unreadCounts[ch.id]}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#8F959E] truncate">
                      {tr(`${ch.member_agent_ids.length} 位成员`, `${ch.member_agent_ids.length} members`)}
                    </div>
                  </div>
                  <div
                    className="hidden group-hover:flex items-center gap-0.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      title={tr("归档群聊", "Archive channel")}
                      onClick={() => onArchiveChannel(ch.id, true)}
                      className="p-1 rounded hover:bg-white text-[#8F959E] hover:text-[#3370FF]"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title={tr("删除群聊", "Delete channel")}
                      onClick={() => onDeleteChannel(ch.id)}
                      className="p-1 rounded hover:bg-white text-[#8F959E] hover:text-[#F54A45]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {archivedGroups.length > 0 && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className="w-full flex items-center gap-1 px-2 py-1 text-[11px] text-[#8F959E] hover:text-[#1F2329]"
              >
                {showArchived ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                <span>{tr(`已归档项目 (${archivedGroups.length})`, `Archived (${archivedGroups.length})`)}</span>
              </button>
              {showArchived && (
                <div className="space-y-0.5 mt-0.5">
                  {archivedGroups.map((ch) => {
                    const active = activeChannelId === ch.id;
                    return (
                      <div
                        key={ch.id}
                        onClick={() => onSelectChannel(ch.id)}
                        className={`group w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left cursor-pointer transition ${
                          active
                            ? "bg-[#EBF2FF] text-[#3370FF]"
                            : "text-[#646A73] hover:bg-[#EBEDF0]"
                        }`}
                      >
                        <Hash className="w-3.5 h-3.5 shrink-0 text-[#8F959E]" />
                        <span className="text-[12.5px] truncate flex-1">{ch.name}</span>
                        <div
                          className="hidden group-hover:flex items-center gap-0.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            title={tr("恢复群聊", "Restore channel")}
                            onClick={() => onArchiveChannel(ch.id, false)}
                            className="p-1 rounded hover:bg-white text-[#8F959E] hover:text-[#059669]"
                          >
                            <ArchiveRestore className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title={tr("彻底删除", "Delete permanently")}
                            onClick={() => onDeleteChannel(ch.id)}
                            className="p-1 rounded hover:bg-white text-[#8F959E] hover:text-[#F54A45]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between px-2 mb-1">
            <span className="text-[11px] font-medium text-[#8F959E]">
              {tr(`成员私聊 (${dms.length})`, `Direct Messages (${dms.length})`)}
            </span>
            <button
              onClick={onOpenNewAgent}
              title={tr("新增员工角色", "New AI agent")}
              className="p-1 rounded hover:bg-[#EBEDF0] text-[#646A73] hover:text-[#3370FF]"
            >
              <UserPlus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-0.5">
            {dms.map((ch) => {
              const ag = ch.dm_agent_id ? agentMap.get(ch.dm_agent_id) : undefined;
              const active = activeChannelId === ch.id;
              return (
                <div
                  key={ch.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectChannel(ch.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") onSelectChannel(ch.id);
                  }}
                  className={`group w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left cursor-pointer transition ${
                    active
                      ? "bg-[#EBF2FF] text-[#3370FF] font-medium"
                      : "text-[#1F2329] hover:bg-[#EBEDF0]"
                  }`}
                >
                  <AgentAvatar agent={ag} fallbackName={ch.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] truncate">{ag?.name || ch.name}</span>
                      {runningChannels[ch.id] && (
                        <span
                          title={tr("思考/回复中", "Thinking / replying")}
                          className="w-2 h-2 rounded-full bg-[#059669] animate-pulse shrink-0"
                        />
                      )}
                      {(unreadCounts[ch.id] || 0) > 0 && !active && (
                        <span className="ml-auto px-1.5 min-w-[16px] h-4 rounded-full bg-[#F54A45] text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
                          {unreadCounts[ch.id]}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#8F959E] truncate">
                      {ag?.engine} · {ag?.model || "default"}
                    </div>
                  </div>
                  {ag && onDeleteAgent ? (
                    <button
                      type="button"
                      title={tr("删除员工角色", "Delete agent")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteAgent(ag.id);
                      }}
                      className="hidden group-hover:flex p-1 rounded hover:bg-white text-[#8F959E] hover:text-[#F54A45] shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                  <MessageCircle className="w-3.5 h-3.5 text-[#8F959E] shrink-0 group-hover:hidden" />
                </div>
              );
            })}
          </div>
        </div>

        {msgHits.length > 0 && (
          <div>
            <div className="flex items-center justify-between px-2 mb-1">
              <span className="text-[11px] font-medium text-[#3370FF]">
                {tr(`聊天记录命中 (${msgHits.length})`, `Message Matches (${msgHits.length})`)}
              </span>
            </div>
            <div className="space-y-1">
              {msgHits.map((m) => (
                <button
                  key={`${m.channel_id}-${m.id}`}
                  type="button"
                  onClick={() => onSelectChannel(m.channel_id, m.id)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#EBF2FF] border border-[#E5E6EB] text-left transition space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-1 text-[11px]">
                    <span className="font-medium text-[#1F2329] truncate">{m.sender_name}</span>
                    <span className="text-[#8F959E] truncate max-w-[90px]">{m.channel_name || m.channel_id}</span>
                  </div>
                  <div className="text-[11.5px] text-[#646A73] line-clamp-2 break-all">
                    {m.content}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
