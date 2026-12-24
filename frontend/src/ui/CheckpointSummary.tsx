export function CheckpointSummary({ text, more }: { text: string; more: string }) {
  const plain = text
    .replace(/^改动文件：[^\n]*$/m, line => {
      const list = line.slice(5).trim();
      if (!list || list === "无代码文件改动") return "没有代码改动";
      const count = list.split(", ").length;
      return "改动了 " + count + (count === 10 ? " 个或更多文件" : " 个文件");
    })
    .replace("门禁结果：未配置自动门禁（仅模型自述验证）", "未设置自动检查，结果由模型自报")
    .replace("门禁结果：", "自动检查：")
    .replace(/\[([^\]]+)\]\((?:file:|https?:)[^\n)]*(?:\)|$)/gm, "$1")
    .replace(/file:\/\/[^\s)]+/g, "本地文件")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*|\x60/g, "")
    .replace(/\n{2,}/g, "\n").trim();
  return <div className="text-[12.5px] text-[var(--ink-secondary)] whitespace-pre-wrap break-words">
    {plain.length > 220 ? plain.slice(0, 220) + "…" : plain}
    {(plain !== text || plain.length > 220) && <details className="mt-2">
      <summary className="cursor-pointer text-[var(--accent)]">{more}</summary>
      <pre className="mt-2 text-xs whitespace-pre-wrap break-all">{text}</pre>
    </details>}
  </div>;
}
