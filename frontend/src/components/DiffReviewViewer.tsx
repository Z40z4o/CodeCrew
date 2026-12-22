import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileMinus,
  FilePlus,
  FolderOpen,
  MessageSquarePlus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { DiffCommentItem } from "../types";
import {
  buildDiffFileTree,
  parseUnifiedDiff,
  type DiffTreeNode,
  type ParsedDiffFile,
} from "../utils/diffParser";

interface DiffReviewViewerProps {
  taskId: string;
  rawDiff: string;
  persistedComments?: DiffCommentItem[];
  disabled?: boolean;
  onSubmitReject: (
    comments: DiffCommentItem[],
    summary: string,
    autoRerun: boolean
  ) => Promise<void>;
}

interface DraftComment extends DiffCommentItem {
  id: string;
}

const FILE_STATUS_BADGE: Record<
  ParsedDiffFile["status"],
  { code: string; cls: string }
> = {
  added: { code: "A", cls: "bg-[#DCFCE7] text-[#047857]" },
  modified: { code: "M", cls: "bg-[#DBEAFE] text-[#1D4ED8]" },
  deleted: { code: "D", cls: "bg-[#FEE2E2] text-[#B91C1C]" },
  renamed: { code: "R", cls: "bg-[#F3E8FF] text-[#7E22CE]" },
};

export function DiffReviewViewer({
  taskId,
  rawDiff,
  persistedComments = [],
  disabled = false,
  onSubmitReject,
}: DiffReviewViewerProps) {
  const { tr } = useI18n();
  const files = useMemo(() => parseUnifiedDiff(rawDiff), [rawDiff]);

  const [fileFilter, setFileFilter] = useState("");
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({});
  const [activeAnchor, setActiveAnchor] = useState<{
    file: string;
    line: number;
    side: "new" | "old" | "file";
    codeSnippet: string;
  } | null>(null);
  const [anchorText, setAnchorText] = useState("");
  const [drafts, setDrafts] = useState<DraftComment[]>([]);
  const [overallNote, setOverallNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const fileRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Reset drafts, filter & anchor cleanly when switching tasks
  useEffect(() => {
    setDrafts([]);
    setFileFilter("");
    setActiveAnchor(null);
    setAnchorText("");
    setOverallNote("");
    setSubmitError(null);
    setCollapsedFiles({});
  }, [taskId]);

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, fileFilter]);

  // Build directory tree from filtered files so empty parent directories disappear during search
  const tree = useMemo(() => buildDiffFileTree(filteredFiles), [filteredFiles]);

  // Identify persisted comments that cannot anchor to any visible file/hunk line (e.g. overall summary or shifted/removed lines)
  const unanchoredComments = useMemo(() => {
    if (!persistedComments.length) return [];
    const fileSet = new Set(files.map((f) => f.path));
    const lineKeySet = new Set<string>();
    for (const f of files) {
      for (const h of f.hunks) {
        for (const ln of h.lines) {
          if (ln.kind === "meta") continue;
          const side = ln.kind === "del" ? "old" : "new";
          const num = side === "old" ? ln.oldLine : ln.newLine;
          if (num !== null) lineKeySet.add(`${f.path}|${side}|${num}`);
        }
      }
    }
    return persistedComments.filter((c) => {
      if (!fileSet.has(c.file)) return true;
      if (c.line === 0 || c.side === "file") return false;
      return !lineKeySet.has(`${c.file}|${c.side}|${c.line}`);
    });
  }, [files, persistedComments]);

  const totalAdd = useMemo(() => files.reduce((s, f) => s + f.additions, 0), [files]);
  const totalDel = useMemo(() => files.reduce((s, f) => s + f.deletions, 0), [files]);

  const commentCountByFile = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of drafts) map.set(d.file, (map.get(d.file) || 0) + 1);
    for (const p of persistedComments) {
      if (!p.resolved) map.set(p.file, (map.get(p.file) || 0) + 1);
    }
    return map;
  }, [drafts, persistedComments]);

  const addDraftComment = () => {
    if (!activeAnchor || !anchorText.trim()) return;
    setDrafts((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file: activeAnchor.file,
        line: activeAnchor.line,
        side: activeAnchor.side,
        code_snippet: activeAnchor.codeSnippet,
        comment: anchorText.trim(),
      },
    ]);
    setAnchorText("");
    setActiveAnchor(null);
  };

  const handleDispatchReject = async (autoRerun: boolean) => {
    if (drafts.length === 0 || submitting || disabled) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload: DiffCommentItem[] = drafts.map(
        ({ file, line, side, code_snippet, comment }) => ({
          file,
          line,
          side,
          code_snippet,
          comment,
        })
      );
      await onSubmitReject(payload, overallNote.trim(), autoRerun);
      setDrafts([]);
      setOverallNote("");
      setActiveAnchor(null);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const jumpToFile = (path: string) => {
    setCollapsedFiles((prev) => ({ ...prev, [path]: false }));
    window.requestAnimationFrame(() => {
      fileRefs.current[path]?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const renderTreeNodes = (nodes: DiffTreeNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      if (node.isDir) {
        return (
          <div key={`dir-${node.fullPath}`}>
            <div
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className="py-1 pr-2 flex items-center gap-1.5 text-[11.5px] font-medium text-[#646A73]"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#8F959E] shrink-0" />
              <span className="truncate font-mono">{node.name}</span>
            </div>
            <div>{renderTreeNodes(node.children, depth + 1)}</div>
          </div>
        );
      }
      const f = node.file!;
      const st = FILE_STATUS_BADGE[f.status];
      const cCount = commentCountByFile.get(f.path) || 0;
      return (
        <button
          key={`file-${f.path}`}
          type="button"
          onClick={() => jumpToFile(f.path)}
          style={{ paddingLeft: `${8 + depth * 12}px` }}
          className="w-full py-1.5 pr-2 rounded-md hover:bg-[#EBF2FF] text-left flex items-center gap-1.5 text-[11.5px] transition group"
          title={f.path}
        >
          <span
            className={`w-4 h-4 rounded text-[10px] font-bold flex items-center justify-center shrink-0 ${st.cls}`}
          >
            {st.code}
          </span>
          <span className="truncate font-mono text-[#1F2329] group-hover:text-[#3370FF] flex-1">
            {node.name}
          </span>
          {cCount > 0 && (
            <span className="px-1 rounded-full bg-[#FEF3C7] text-[#B45309] text-[10px] font-semibold shrink-0">
              {cCount}
            </span>
          )}
          <span className="text-[10px] font-mono shrink-0 flex items-center gap-1">
            {f.additions > 0 && <span className="text-[#059669]">+{f.additions}</span>}
            {f.deletions > 0 && <span className="text-[#DC2626]">-{f.deletions}</span>}
          </span>
        </button>
      );
    });

  if (!rawDiff || rawDiff.trim().startsWith("(工作区无代码变更")) {
    return (
      <div className="space-y-1.5">
        <div className="text-[12.5px] font-medium text-[#1F2329]">
          {tr("Git Diff 代码变更视图", "Git Diff & Line Review")}
        </div>
        <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] text-[12px] text-[#8F959E] font-mono">
          {tr("(暂无代码 Diff)", "(No git diff yet)")}
        </div>
      </div>
    );
  }

  // Fallback for non-unified plain text diff snapshots
  if (files.length === 0) {
    return (
      <div className="space-y-1.5">
        <div className="text-[12.5px] font-medium text-[#1F2329]">
          {tr("Git Diff 代码变更视图", "Git Diff & Line Review")}
        </div>
        <pre className="p-3.5 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] text-[#1F2329] font-mono text-[12px] max-h-80 overflow-auto whitespace-pre-wrap">
          {rawDiff}
        </pre>
      </div>
    );
  }

  return (
    <div data-testid="diff-review-viewer" className="space-y-2.5">
      {/* Header & Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          <span className="font-semibold text-[#1F2329] flex items-center gap-1.5">
            <FileCode2 className="w-4 h-4 text-[#3370FF]" />
            {tr("变更文件树与行级 Diff 批注审查", "Changed Files Tree & Line-Level Diff Review")}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-[#F2F3F5] text-[#646A73] text-[11px] font-mono">
            {tr(`${files.length} 个文件`, `${files.length} files`)}
          </span>
          <span className="text-[11.5px] font-mono text-[#059669]">+{totalAdd}</span>
          <span className="text-[11.5px] font-mono text-[#DC2626]">-{totalDel}</span>
          <span className="text-[11px] text-[#8F959E]">
            {tr("点击任意代码行号即可添加行级批注", "Click any line number to add an inline review comment")}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[11.5px]">
          <button
            type="button"
            onClick={() => setCollapsedFiles({})}
            className="px-2 py-1 rounded-md bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#646A73]"
          >
            {tr("全部展开", "Expand All")}
          </button>
          <button
            type="button"
            onClick={() => {
              const next: Record<string, boolean> = {};
              for (const f of files) next[f.path] = true;
              setCollapsedFiles(next);
            }}
            className="px-2 py-1 rounded-md bg-[#F5F6F7] hover:bg-[#EBEDF0] text-[#646A73]"
          >
            {tr("全部折叠", "Collapse All")}
          </button>
        </div>
      </div>

      {/* Pending Draft Comments Action Bar */}
      {drafts.length > 0 && (
        <div
          data-testid="diff-comment-bar"
          className="p-3 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 flex flex-wrap items-center gap-2 text-[12px]"
        >
          <span className="font-semibold text-[#B45309] shrink-0">
            {tr(`待发送行级批注 (${drafts.length})`, `${drafts.length} Pending Line Comments`)}
          </span>
          <input
            value={overallNote}
            onChange={(e) => setOverallNote(e.target.value)}
            placeholder={tr("补充总体修改说明（可选）...", "Optional overall review summary...")}
            className="flex-1 min-w-[180px] h-7 px-2.5 rounded-lg bg-white border border-[#FCD34D] text-[12px] outline-none focus:border-[#D97706]"
          />
          <button
            type="button"
            disabled={disabled || submitting}
            onClick={() => handleDispatchReject(true)}
            className="h-7 px-3 rounded-lg bg-[#D97706] hover:bg-[#B45309] disabled:opacity-40 text-white font-medium inline-flex items-center gap-1"
          >
            <Send className="w-3 h-3" />
            {tr(`带批注打回并自动续修 (${drafts.length})`, `Reject & Auto-Fix (${drafts.length})`)}
          </button>
          <button
            type="button"
            disabled={disabled || submitting}
            onClick={() => handleDispatchReject(false)}
            className="h-7 px-2.5 rounded-lg bg-white border border-[#F59E0B] hover:bg-[#FEF3C7] disabled:opacity-40 text-[#B45309] font-medium inline-flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            {tr("仅打回", "Reject Only")}
          </button>
          <button
            type="button"
            onClick={() => setDrafts([])}
            className="h-7 px-2 rounded-lg text-[#8F959E] hover:text-[#F54A45]"
            title={tr("清空草稿批注", "Clear draft comments")}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {submitError && (
        <div className="px-3 py-2 rounded-xl bg-[#FEECEB] border border-[#FECDCA] text-[#D92D20] text-[12px] flex items-center justify-between gap-2">
          <span>{submitError}</span>
          <button type="button" onClick={() => setSubmitError(null)} className="shrink-0 opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Overall / Historical / Unanchored Review Comments */}
      {unanchoredComments.length > 0 && (
        <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E5E6EB] space-y-1.5 text-[12px]">
          <div className="font-semibold text-[#1F2329] text-[11.5px]">
            {tr(
              `总体 / 历史行级批注 (${unanchoredComments.length})`,
              `Summary & Historical Review Comments (${unanchoredComments.length})`
            )}
          </div>
          <div className="space-y-1">
            {unanchoredComments.map((c, idx) => (
              <div
                key={`unanchored-${idx}`}
                className={`px-2.5 py-1.5 rounded-lg border flex items-start gap-2 ${
                  c.resolved
                    ? "bg-[#F0FDF4] border-[#BBF7D0]"
                    : "bg-[#FFFBEB] border-[#FDE68A]"
                }`}
              >
                {c.resolved && <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] mt-0.5 shrink-0" />}
                <div className="space-y-0.5 min-w-0">
                  <div className="text-[10.5px] font-semibold text-[#646A73] font-mono">
                    {c.file === "(summary)"
                      ? tr("总体修改要求", "Overall summary")
                      : `${c.file}${c.line > 0 ? `:L${c.line}` : ""}`}{" "}
                    · {c.resolved ? tr("已修复", "Resolved") : tr("待修复", "Pending fix")}
                  </div>
                  <div className="text-[#1F2329] font-sans">{c.comment}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Split Layout: File Tree + Collapsible Per-File Unified Diff */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* Left Changed Files Tree */}
        <div className="xl:col-span-3 rounded-xl border border-[#E5E6EB] bg-[#FAFAFB] flex flex-col max-h-[540px]">
          <div className="p-2 border-b border-[#E5E6EB]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8F959E] absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder={tr("筛选变更文件...", "Filter changed files...")}
                className="w-full h-7 pl-7 pr-2 rounded-md bg-white border border-[#DEE0E3] text-[11.5px] outline-none focus:border-[#3370FF]"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {renderTreeNodes(tree)}
          </div>
        </div>

        {/* Right File Diffs */}
        <div className="xl:col-span-9 space-y-3 max-h-[540px] overflow-y-auto pr-0.5">
          {filteredFiles.map((file) => {
            const isCollapsed = Boolean(collapsedFiles[file.path]);
            const st = FILE_STATUS_BADGE[file.status];
            const fileDrafts = drafts.filter((d) => d.file === file.path);
            const filePersisted = persistedComments.filter((c) => c.file === file.path);

            return (
              <div
                key={file.path}
                ref={(el) => {
                  fileRefs.current[file.path] = el;
                }}
                className="rounded-xl border border-[#E5E6EB] bg-white overflow-hidden"
              >
                <div className="px-3 py-2 bg-[#F7F8FA] border-b border-[#E5E6EB] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedFiles((prev) => ({ ...prev, [file.path]: !prev[file.path] }))
                    }
                    className="flex items-center gap-1.5 min-w-0 text-left flex-1"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-[#646A73] shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[#646A73] shrink-0" />
                    )}
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-bold shrink-0 ${st.cls}`}
                    >
                      {st.code}
                    </span>
                    {file.status === "added" ? (
                      <FilePlus className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                    ) : file.status === "deleted" ? (
                      <FileMinus className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5 text-[#3370FF] shrink-0" />
                    )}
                    <span className="font-mono text-[12px] font-medium text-[#1F2329] truncate">
                      {file.path}
                    </span>
                  </button>
                  <div className="flex items-center gap-2 text-[11px] font-mono shrink-0">
                    {file.additions > 0 && <span className="text-[#059669]">+{file.additions}</span>}
                    {file.deletions > 0 && <span className="text-[#DC2626]">-{file.deletions}</span>}
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        if (disabled) return;
                        setCollapsedFiles((prev) => ({ ...prev, [file.path]: false }));
                        setActiveAnchor({
                          file: file.path,
                          line: 0,
                          side: "file",
                          codeSnippet: "",
                        });
                        setAnchorText("");
                      }}
                      className="px-1.5 py-0.5 rounded bg-white border border-[#DEE0E3] hover:border-[#3370FF] hover:text-[#3370FF] disabled:opacity-40 disabled:cursor-not-allowed text-[#646A73] font-sans text-[10.5px] inline-flex items-center gap-1"
                    >
                      <MessageSquarePlus className="w-3 h-3" /> {tr("批注文件", "Comment")}
                    </button>
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="overflow-x-auto text-[11.5px] font-mono">
                    {/* File-level comment composer */}
                    {activeAnchor &&
                      activeAnchor.file === file.path &&
                      activeAnchor.side === "file" && (
                        <div className="p-2.5 bg-[#FFFBEB] border-b border-[#FCD34D] space-y-2 font-sans">
                          <div className="text-[11.5px] font-medium text-[#B45309]">
                            {tr(`对文件 ${file.path} 添加批注`, `Comment on file ${file.path}`)}
                          </div>
                          <textarea
                            rows={2}
                            autoFocus
                            value={anchorText}
                            onChange={(e) => setAnchorText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                                e.preventDefault();
                                addDraftComment();
                              }
                            }}
                            placeholder={tr("输入具体修改要求（Ctrl+Enter 快速加入）...", "Describe the requested change (Ctrl+Enter to add)...")}
                            className="w-full p-2 rounded-lg bg-white border border-[#FCD34D] text-[12px] outline-none focus:border-[#D97706]"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setActiveAnchor(null)}
                              className="px-2.5 py-1 rounded-md border border-[#DEE0E3] bg-white text-[11.5px] text-[#646A73]"
                            >
                              {tr("取消", "Cancel")}
                            </button>
                            <button
                              type="button"
                              disabled={!anchorText.trim()}
                              onClick={addDraftComment}
                              className="px-3 py-1 rounded-md bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[11.5px] font-medium"
                            >
                              {tr("加入批注清单", "Add Comment")}
                            </button>
                          </div>
                        </div>
                      )}

                    {/* File-level persisted & draft comments */}
                    {[...filePersisted.filter((c) => c.line === 0), ...fileDrafts.filter((d) => d.line === 0)].map(
                      (c, idx) => {
                        const isDraft = "id" in c;
                        return (
                          <div
                            key={isDraft ? (c as DraftComment).id : `pf-${idx}`}
                            className={`px-3 py-2 border-b text-[12px] font-sans flex items-start justify-between gap-2 ${
                              isDraft
                                ? "bg-[#EBF2FF]/70 border-[#3370FF]/30"
                                : c.resolved
                                ? "bg-[#F0FDF4] border-[#BBF7D0]"
                                : "bg-[#FFFBEB] border-[#FDE68A]"
                            }`}
                          >
                            <div className="space-y-0.5">
                              <span className="text-[10.5px] font-semibold text-[#3370FF]">
                                {isDraft
                                  ? tr("待发送文件批注", "Draft file comment")
                                  : c.resolved
                                  ? tr("已修复批注", "Resolved")
                                  : tr("待修批注", "Unresolved")}
                              </span>
                              <div className="text-[#1F2329]">{c.comment}</div>
                            </div>
                            {isDraft && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDrafts((prev) =>
                                    prev.filter((x) => x.id !== (c as DraftComment).id)
                                  )
                                }
                                className="text-[#8F959E] hover:text-[#F54A45]"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      }
                    )}

                    {file.isBinary ? (
                      <div className="p-3 text-[#8F959E] font-sans text-[12px]">
                        {tr("二进制文件变更（不支持行级预览）", "Binary file changed (no line preview)")}
                      </div>
                    ) : file.hunks.length === 0 ? (
                      <div className="p-3 text-[#8F959E] font-sans text-[12px]">
                        {tr("无文本行差异", "No text line hunks")}
                      </div>
                    ) : (
                      <table className="w-full border-collapse">
                        <tbody>
                          {file.hunks.map((hunk, hi) => (
                            <Fragment key={`h-${hi}`}>
                              <tr className="bg-[#EEF4FF] text-[#3370FF]">
                                <td className="w-10 px-1.5 py-0.5 text-right select-none border-r border-[#DCE8FF]" />
                                <td className="w-10 px-1.5 py-0.5 text-right select-none border-r border-[#DCE8FF]" />
                                <td className="px-2.5 py-0.5 whitespace-pre">{hunk.header}</td>
                              </tr>
                              {hunk.lines.map((ln, li) => {
                                const side: "new" | "old" = ln.kind === "del" ? "old" : "new";
                                const lineNum = side === "old" ? ln.oldLine : ln.newLine;
                                const canComment = !disabled && lineNum !== null && ln.kind !== "meta";
                                const isEditingHere = Boolean(
                                  activeAnchor &&
                                    activeAnchor.file === file.path &&
                                    activeAnchor.side === side &&
                                    activeAnchor.line === lineNum
                                );
                                const lineDrafts = canComment
                                  ? fileDrafts.filter(
                                      (d) => d.line === lineNum && d.side === side
                                    )
                                  : [];
                                const linePersisted = canComment
                                  ? filePersisted.filter(
                                      (c) => c.line === lineNum && c.side === side
                                    )
                                  : [];

                                const rowCls =
                                  ln.kind === "add"
                                    ? "bg-[#ECFDF5] text-[#065F46]"
                                    : ln.kind === "del"
                                    ? "bg-[#FEF2F2] text-[#991B1B]"
                                    : ln.kind === "meta"
                                    ? "bg-[#FAFAFB] text-[#8F959E]"
                                    : "bg-white text-[#1F2329]";
                                const prefix =
                                  ln.kind === "add" ? "+" : ln.kind === "del" ? "-" : " ";

                                return (
                                  <Fragment key={`l-${hi}-${li}`}>
                                    <tr
                                      onClick={() => {
                                        if (!canComment || lineNum === null) return;
                                        // Do not hijack mouse drag-to-copy text selection inside code lines
                                        if (window.getSelection()?.toString()) return;
                                        setActiveAnchor({
                                          file: file.path,
                                          line: lineNum,
                                          side,
                                          codeSnippet: ln.content.trim().slice(0, 180),
                                        });
                                        setAnchorText("");
                                      }}
                                      className={`group ${rowCls} ${
                                        canComment ? "cursor-pointer hover:brightness-95" : ""
                                      }`}
                                    >
                                      <td className="w-10 px-1.5 py-0.5 text-right text-[#8F959E] select-none border-r border-[#E5E6EB]/70 align-top">
                                        {ln.oldLine ?? ""}
                                      </td>
                                      <td className="w-10 px-1.5 py-0.5 text-right text-[#8F959E] select-none border-r border-[#E5E6EB]/70 align-top relative">
                                        {canComment && (
                                          <span
                                            title={tr("点击添加行级批注", "Add line comment")}
                                            className="hidden group-hover:inline-flex items-center justify-center w-4 h-4 rounded bg-[#3370FF] text-white text-[11px] font-bold absolute left-0.5 top-0.5"
                                          >
                                            +
                                          </span>
                                        )}
                                        {ln.newLine ?? ""}
                                      </td>
                                      <td className="px-2.5 py-0.5 whitespace-pre-wrap break-all">
                                        <span className="select-none opacity-60 mr-1">{prefix}</span>
                                        {ln.content}
                                      </td>
                                    </tr>

                                    {/* Persisted comments anchored to this line */}
                                    {linePersisted.map((pc, pi) => (
                                      <tr key={`pc-${hi}-${li}-${pi}`}>
                                        <td colSpan={3} className="p-0">
                                          <div
                                            className={`mx-3 my-1.5 px-3 py-2 rounded-lg border font-sans text-[12px] flex items-start gap-2 ${
                                              pc.resolved
                                                ? "bg-[#F0FDF4] border-[#BBF7D0]"
                                                : "bg-[#FFFBEB] border-[#FDE68A]"
                                            }`}
                                          >
                                            {pc.resolved && (
                                              <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] mt-0.5 shrink-0" />
                                            )}
                                            <div className="space-y-0.5 flex-1">
                                              <div className="text-[10.5px] font-semibold text-[#646A73]">
                                                L{pc.line} ({pc.side}) ·{" "}
                                                {pc.resolved
                                                  ? tr("已修复", "Resolved")
                                                  : tr("待修复", "Pending fix")}
                                              </div>
                                              <div className="text-[#1F2329]">{pc.comment}</div>
                                            </div>
                                          </div>
                                        </td>
                                      </tr>
                                    ))}

                                    {/* Draft comments anchored to this line */}
                                    {lineDrafts.map((dc) => (
                                      <tr key={`dc-${dc.id}`}>
                                        <td colSpan={3} className="p-0">
                                          <div className="mx-3 my-1.5 px-3 py-2 rounded-lg bg-[#EBF2FF] border border-[#3370FF]/40 font-sans text-[12px] flex items-start justify-between gap-2">
                                            <div className="space-y-0.5">
                                              <div className="text-[10.5px] font-semibold text-[#3370FF]">
                                                {tr(`待发送批注 · L${dc.line}`, `Draft comment · L${dc.line}`)}
                                              </div>
                                              <div className="text-[#1F2329]">{dc.comment}</div>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setDrafts((prev) =>
                                                  prev.filter((x) => x.id !== dc.id)
                                                );
                                              }}
                                              className="text-[#8F959E] hover:text-[#F54A45]"
                                            >
                                              <X className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    ))}

                                    {/* Inline composer when user clicked this line */}
                                    {isEditingHere && (
                                      <tr key={`edit-${hi}-${li}`}>
                                        <td colSpan={3} className="p-0">
                                          <div
                                            onClick={(e) => e.stopPropagation()}
                                            className="mx-3 my-1.5 p-2.5 rounded-lg bg-[#FFFBEB] border border-[#F59E0B] font-sans space-y-2"
                                          >
                                            <div className="flex items-center justify-between text-[11px] font-semibold text-[#B45309]">
                                              <span>
                                                {tr(
                                                  `在 ${file.path}:L${lineNum} 添加批注`,
                                                  `Comment on ${file.path}:L${lineNum}`
                                                )}
                                              </span>
                                              <button
                                                type="button"
                                                onClick={() => setActiveAnchor(null)}
                                                className="text-[#8F959E] hover:text-[#1F2329]"
                                              >
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <textarea
                                              rows={2}
                                              autoFocus
                                              value={anchorText}
                                              onChange={(e) => setAnchorText(e.target.value)}
                                              onKeyDown={(e) => {
                                                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                                                  e.preventDefault();
                                                  addDraftComment();
                                                }
                                              }}
                                              placeholder={tr(
                                                "写明这一行的问题或修改意见（Ctrl+Enter 快速加入）...",
                                                "Describe the issue or fix for this line (Ctrl+Enter to add)..."
                                              )}
                                              className="w-full p-2 rounded-lg bg-white border border-[#FCD34D] text-[12px] outline-none focus:border-[#D97706]"
                                            />
                                            <div className="flex justify-end gap-1.5">
                                              <button
                                                type="button"
                                                onClick={() => setActiveAnchor(null)}
                                                className="px-2.5 py-1 rounded-md border border-[#DEE0E3] bg-white text-[11.5px] text-[#646A73]"
                                              >
                                                {tr("取消", "Cancel")}
                                              </button>
                                              <button
                                                type="button"
                                                disabled={!anchorText.trim()}
                                                onClick={addDraftComment}
                                                className="px-3 py-1 rounded-md bg-[#3370FF] hover:bg-[#245BDB] disabled:opacity-40 text-white text-[11.5px] font-medium"
                                              >
                                                {tr("加入批注清单", "Add Comment")}
                                              </button>
                                            </div>
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </Fragment>
                                );
                              })}
                            </Fragment>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
