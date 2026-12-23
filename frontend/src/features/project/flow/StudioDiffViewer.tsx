import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import { useI18n } from "../../../i18n";
import type { DiffCommentItem } from "../../../types";
import { parseUnifiedDiff } from "../../../utils/diffParser";
import { Badge, Button, studioInputCls } from "../../../ui/primitives";

export function StudioDiffViewer({
  rawDiff,
  existingComments = [],
  disabled = false,
  onSubmitReject,
}: {
  rawDiff: string;
  existingComments?: DiffCommentItem[];
  disabled?: boolean;
  onSubmitReject: (comments: DiffCommentItem[], summary: string, autoRerun: boolean) => Promise<void>;
}) {
  const { tr } = useI18n();
  const files = useMemo(() => parseUnifiedDiff(rawDiff), [rawDiff]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<DiffCommentItem[]>([]);
  const [openComposer, setOpenComposer] = useState<{
    file: string;
    line: number;
    side: "new" | "old" | "file";
    snippet: string;
  } | null>(null);
  const [commentText, setCommentText] = useState("");
  const [summaryNote, setSummaryNote] = useState("");
  const [autoRerun, setAutoRerun] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const unresolved = useMemo(
    () => existingComments.filter((c) => !c.resolved),
    [existingComments]
  );

  if (!rawDiff?.trim()) {
    return (
      <div className="p-6 rounded-xl bg-[var(--bg-inset)] border border-[var(--border)] text-center text-[12.5px] text-[var(--ink-muted)]">
        {tr("暂无代码改动 Diff", "No code diff recorded yet")}
      </div>
    );
  }

  const addDraft = () => {
    if (!openComposer || !commentText.trim()) return;
    setDrafts((prev) => [
      ...prev,
      {
        file: openComposer.file,
        line: openComposer.line,
        side: openComposer.side,
        code_snippet: openComposer.snippet.slice(0, 220),
        comment: commentText.trim(),
      },
    ]);
    setCommentText("");
    setOpenComposer(null);
  };

  return (
    <div data-testid="diff-review-viewer" className="space-y-3">
      {/* Unresolved historical comments */}
      {unresolved.length > 0 && (
        <div className="p-3 rounded-xl bg-[var(--warn-soft)] border border-[var(--warn-border)] space-y-1.5 text-[12px]">
          <div className="font-semibold text-[var(--warn)]">
            {tr(`待修复历史批注 (${unresolved.length})`, `Unresolved Review Comments (${unresolved.length})`)}
          </div>
          {unresolved.map((c, idx) => (
            <div key={idx} className="text-[var(--ink-primary)]">
              <span className="font-mono text-[11px] text-[var(--ink-secondary)]">
                {c.file}
                {c.line > 0 ? `:${c.line}` : ""}
              </span>{" "}
              — {c.comment}
            </div>
          ))}
        </div>
      )}

      {/* Pending draft comments submission bar */}
      {drafts.length > 0 && (
        <div className="p-3.5 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-[var(--accent)]">
              {tr(`已添加 ${drafts.length} 条行级批注（点击任意代码行可继续添加）`, `${drafts.length} inline comment(s) staged`)}
            </span>
            <button
              type="button"
              onClick={() => setDrafts([])}
              className="text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--danger)]"
            >
              {tr("清空", "Clear")}
            </button>
          </div>
          <div className="space-y-1">
            {drafts.map((d, idx) => (
              <div
                key={idx}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-between gap-2 text-[12px]"
              >
                <span className="truncate">
                  <strong className="font-mono text-[11px] text-[var(--accent)]">
                    {d.file}
                    {d.line > 0 ? `:${d.line}` : ""}
                  </strong>{" "}
                  {d.comment}
                </span>
                <button
                  type="button"
                  onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-[var(--ink-muted)] hover:text-[var(--danger)] shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={summaryNote}
              onChange={(e) => setSummaryNote(e.target.value)}
              placeholder={tr("补充总体返工意见（可选）...", "Overall revision note (optional)...")}
              className={`${studioInputCls} !h-8 flex-1 min-w-[180px] text-[12px]`}
            />
            <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-primary)] cursor-pointer">
              <input
                type="checkbox"
                checked={autoRerun}
                onChange={(e) => setAutoRerun(e.target.checked)}
                className="rounded accent-[var(--accent)]"
              />
              {tr("自动重跑续修", "Auto-rerun")}
            </label>
            <Button
              size="sm"
              variant="primary"
              data-testid="submit-line-comments-reject-btn"
              disabled={disabled || submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await onSubmitReject(drafts, summaryNote.trim(), autoRerun);
                  setDrafts([]);
                  setSummaryNote("");
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {submitting ? tr("提交中...", "Sending...") : tr("带批注打回", "Reject with Comments")}
            </Button>
          </div>
        </div>
      )}

      {/* Parsed Files */}
      {files.length === 0 ? (
        <pre className="p-3.5 rounded-xl bg-[var(--code-bg)] text-[var(--code-ink)] text-[11.5px] font-mono overflow-x-auto max-h-96">
          {rawDiff}
        </pre>
      ) : (
        <div className="space-y-2.5">
          {files.map((file) => {
            const isCollapsed = Boolean(collapsed[file.path]);
            return (
              <div
                key={file.path}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden"
              >
                <div className="px-3 py-2 bg-[var(--bg-inset)] border-b border-[var(--border)] flex items-center justify-between gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => setCollapsed((p) => ({ ...p, [file.path]: !p[file.path] }))}
                    className="inline-flex items-center gap-1.5 font-mono font-medium text-[var(--ink-primary)] min-w-0 truncate"
                  >
                    {isCollapsed ? <ChevronRight className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
                    <FileCode2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                    <span className="truncate">{file.path}</span>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge tone="success">+{file.additions}</Badge>
                    <Badge tone="danger">-{file.deletions}</Badge>
                    <button
                      type="button"
                      disabled={disabled}
                      data-testid={`diff-file-comment-btn-${file.path}`}
                      onClick={() =>
                        setOpenComposer({ file: file.path, line: 0, side: "file", snippet: file.path })
                      }
                      title={tr("对该文件写批注", "Comment on file")}
                      className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--ink-muted)] hover:text-[var(--accent)] disabled:opacity-40"
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {openComposer && openComposer.file === file.path && openComposer.side === "file" && (
                  <div
                    data-testid={`diff-file-composer-${file.path}`}
                    className="p-2.5 bg-[var(--bg-inset)] border-b border-[var(--accent-border)] flex items-center gap-2 font-sans"
                  >
                    <input
                      autoFocus
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addDraft();
                        } else if (e.key === "Escape") {
                          setOpenComposer(null);
                        }
                      }}
                      placeholder={tr(`针对整个文件 ${file.path} 写批注...`, `Comment on file ${file.path}...`)}
                      className={`${studioInputCls} !h-8 text-[12px]`}
                    />
                    <Button size="xs" variant="primary" onClick={addDraft} disabled={!commentText.trim()}>
                      <Send className="w-3 h-3" />
                      {tr("添加", "Add")}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setOpenComposer(null)}>
                      {tr("取消", "Cancel")}
                    </Button>
                  </div>
                )}

                {!isCollapsed && (
                  <div className="overflow-x-auto font-mono text-[11.5px] leading-[1.55]">
                    {file.hunks.map((hunk, hIdx) => (
                      <div key={hIdx}>
                        <div className="px-3 py-1 bg-[var(--active-soft)] text-[var(--active)] border-y border-[var(--border)] text-[11px]">
                          {hunk.header}
                        </div>
                        {hunk.lines.map((line, lIdx) => {
                          const lineNo = line.kind === "del" ? line.oldLine || 0 : line.newLine || 0;
                          const side: "new" | "old" = line.kind === "del" ? "old" : "new";
                          const rowBg =
                            line.kind === "add"
                              ? "bg-[var(--success-soft)]"
                              : line.kind === "del"
                              ? "bg-[var(--danger-soft)]"
                              : "";
                          const isEditingHere =
                            openComposer &&
                            openComposer.file === file.path &&
                            openComposer.line === lineNo &&
                            openComposer.side === side;

                          return (
                            <div key={lIdx}>
                              <div
                                onClick={() => {
                                  if (disabled) return;
                                  setOpenComposer({
                                    file: file.path,
                                    line: lineNo,
                                    side,
                                    snippet: line.content,
                                  });
                                }}
                                className={`group flex items-stretch hover:bg-[var(--accent-soft)] cursor-pointer ${rowBg}`}
                              >
                                <span className="w-10 px-1.5 text-right text-[var(--ink-muted)] select-none border-r border-[var(--border)] shrink-0 tabular-nums">
                                  {line.oldLine ?? ""}
                                </span>
                                <span className="w-10 px-1.5 text-right text-[var(--ink-muted)] select-none border-r border-[var(--border)] shrink-0 tabular-nums">
                                  {line.newLine ?? ""}
                                </span>
                                <span className="w-5 text-center select-none shrink-0 font-bold opacity-70">
                                  {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                                </span>
                                <span className="flex-1 pr-3 whitespace-pre text-[var(--ink-primary)]">
                                  {line.content}
                                </span>
                              </div>
                              {isEditingHere && (
                                <div className="p-2.5 bg-[var(--bg-inset)] border-y border-[var(--accent-border)] flex items-center gap-2 font-sans">
                                  <input
                                    autoFocus
                                    value={commentText}
                                    onChange={(e) => setCommentText(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        addDraft();
                                      } else if (e.key === "Escape") {
                                        setOpenComposer(null);
                                      }
                                    }}
                                    placeholder={tr(`批注 ${file.path}:${lineNo}...`, `Comment on ${file.path}:${lineNo}...`)}
                                    className={`${studioInputCls} !h-8 text-[12px]`}
                                  />
                                  <Button size="xs" variant="primary" onClick={addDraft} disabled={!commentText.trim()}>
                                    <Send className="w-3 h-3" />
                                    {tr("添加", "Add")}
                                  </Button>
                                  <Button size="xs" variant="ghost" onClick={() => setOpenComposer(null)}>
                                    {tr("取消", "Cancel")}
                                  </Button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
