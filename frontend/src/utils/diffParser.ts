export interface DiffLine {
  kind: "context" | "add" | "del" | "meta";
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

export interface ParsedDiffFile {
  path: string;
  oldPath: string;
  status: "added" | "modified" | "deleted" | "renamed";
  isBinary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

export interface DiffTreeNode {
  name: string;
  fullPath: string;
  isDir: boolean;
  file?: ParsedDiffFile;
  children: DiffTreeNode[];
}

const HUNK_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/;
const STATUS_LINE_RE = /^(M|A|D|R\d*|\?\?)\s+(.+)$/;
const QUOTED_DIFF_GIT_RE = /^diff --git "a\/((?:[^"\\]|\\.)+)" "b\/((?:[^"\\]|\\.)+)"$/;

function unquoteGitPath(raw: string): string {
  const s = raw.trim().split("\t")[0].trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return s;
}

function parseDiffGitHeader(line: string): [string, string] | null {
  if (!line.startsWith("diff --git ")) return null;
  const mq = QUOTED_DIFF_GIT_RE.exec(line);
  if (mq) {
    return [unquoteGitPath(`"${mq[1]}"`), unquoteGitPath(`"${mq[2]}"`)];
  }
  const rest = line.slice("diff --git ".length);
  if (!rest.startsWith("a/")) return null;
  const body = rest.slice(2);
  let searchFrom = 0;
  let fallback: [string, string] | null = null;
  while (true) {
    const idx = body.indexOf(" b/", searchFrom);
    if (idx < 0) break;
    const oldP = body.slice(0, idx);
    const newP = body.slice(idx + 3);
    if (oldP === newP) {
      return [oldP, newP];
    }
    fallback = [oldP, newP];
    searchFrom = idx + 1;
  }
  return fallback;
}

export function parseUnifiedDiff(raw: string): ParsedDiffFile[] {
  if (!raw || !raw.trim() || raw.trim().startsWith("(工作区无代码变更")) {
    return [];
  }

  let statusSection = "";
  let diffSection = raw;
  const diffMarker = "=== GIT DIFF ===";
  const statusMarker = "=== GIT STATUS ===";
  const diffIdx = raw.indexOf(diffMarker);
  if (diffIdx >= 0) {
    const statusIdx = raw.indexOf(statusMarker);
    if (statusIdx >= 0 && statusIdx < diffIdx) {
      statusSection = raw.slice(statusIdx + statusMarker.length, diffIdx).trim();
    }
    diffSection = raw.slice(diffIdx + diffMarker.length).replace(/^\r?\n/, "");
  } else if (raw.includes(statusMarker)) {
    statusSection = raw.slice(raw.indexOf(statusMarker) + statusMarker.length).trim();
    diffSection = "";
  }

  const files: ParsedDiffFile[] = [];
  let cur: ParsedDiffFile | null = null;
  let curHunk: DiffHunk | null = null;
  let oldLn = 0;
  let newLn = 0;

  const pushCurrent = () => {
    if (cur) {
      if (curHunk) {
        cur.hunks.push(curHunk);
        curHunk = null;
      }
      files.push(cur);
      cur = null;
    }
  };

  const rawLines = diffSection.split(/\r?\n/);
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  for (const line of rawLines) {
    const gitPair = parseDiffGitHeader(line);
    if (gitPair) {
      pushCurrent();
      cur = {
        oldPath: gitPair[0],
        path: gitPair[1],
        status: "modified",
        isBinary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      continue;
    }

    if (!cur) {
      // Support raw unified diff snippets that start with `--- a/...` without `diff --git`
      if (line.startsWith("--- ")) {
        const oldP = unquoteGitPath(line.slice(4)).replace(/^a\//, "");
        cur = {
          oldPath: oldP,
          path: oldP === "/dev/null" ? "" : oldP,
          status: oldP === "/dev/null" ? "added" : "modified",
          isBinary: false,
          additions: 0,
          deletions: 0,
          hunks: [],
        };
      }
      continue;
    }

    const mHunk = HUNK_RE.exec(line);
    if (mHunk) {
      if (curHunk) cur.hunks.push(curHunk);
      oldLn = parseInt(mHunk[1], 10);
      newLn = parseInt(mHunk[2], 10);
      curHunk = { header: line, lines: [] };
      continue;
    }

    // File-level metadata headers ONLY exist before the first `@@` hunk of a file.
    // Never run `--- `/`+++ ` header checks inside a hunk (deleting `-- comment` or adding `++ x` would corrupt path & line numbers!).
    if (!curHunk) {
      if (line.startsWith("new file mode")) {
        cur.status = "added";
        continue;
      }
      if (line.startsWith("deleted file mode")) {
        cur.status = "deleted";
        continue;
      }
      if (line.startsWith("rename from ")) {
        cur.status = "renamed";
        cur.oldPath = unquoteGitPath(line.slice("rename from ".length));
        continue;
      }
      if (line.startsWith("rename to ")) {
        cur.status = "renamed";
        cur.path = unquoteGitPath(line.slice("rename to ".length));
        continue;
      }
      if (line.startsWith("Binary file") || line.startsWith("GIT binary patch")) {
        cur.isBinary = true;
        continue;
      }
      if (line.startsWith("--- ")) {
        const p = unquoteGitPath(line.slice(4));
        if (p === "/dev/null") cur.status = "added";
        continue;
      }
      if (line.startsWith("+++ ")) {
        const p = unquoteGitPath(line.slice(4));
        if (p === "/dev/null") {
          cur.status = "deleted";
        } else {
          cur.path = p.replace(/^b\//, "");
        }
        continue;
      }
      continue;
    }

    if (line.startsWith("+")) {
      cur.additions += 1;
      curHunk.lines.push({
        kind: "add",
        oldLine: null,
        newLine: newLn++,
        content: line.slice(1),
      });
    } else if (line.startsWith("-")) {
      cur.deletions += 1;
      curHunk.lines.push({
        kind: "del",
        oldLine: oldLn++,
        newLine: null,
        content: line.slice(1),
      });
    } else if (line.startsWith("\\") || line.startsWith("... (diff truncated")) {
      curHunk.lines.push({
        kind: "meta",
        oldLine: null,
        newLine: null,
        content: line,
      });
    } else if (line.startsWith(" ")) {
      curHunk.lines.push({
        kind: "context",
        oldLine: oldLn++,
        newLine: newLn++,
        content: line.slice(1),
      });
    } else if (line !== "") {
      curHunk.lines.push({
        kind: "context",
        oldLine: oldLn++,
        newLine: newLn++,
        content: line,
      });
    }
  }
  pushCurrent();

  // Merge any status-only entries that didn't produce a diff block
  if (statusSection) {
    const existing = new Set(files.map((f) => f.path));
    for (const rawLine of statusSection.split(/\r?\n/)) {
      const m = STATUS_LINE_RE.exec(rawLine.trim());
      if (!m) continue;
      const code = m[1];
      const pathPart = m[2].trim().split("\t").pop()?.trim().replace(/^"|"$/g, "") || "";
      if (!pathPart || existing.has(pathPart)) continue;
      const status: ParsedDiffFile["status"] =
        code === "A" || code === "??"
          ? "added"
          : code === "D"
          ? "deleted"
          : code.startsWith("R")
          ? "renamed"
          : "modified";
      files.push({
        path: pathPart,
        oldPath: pathPart,
        status,
        isBinary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      });
      existing.add(pathPart);
    }
  }

  return files;
}

export function buildDiffFileTree(files: ParsedDiffFile[]): DiffTreeNode[] {
  const root: DiffTreeNode = { name: "", fullPath: "", isDir: true, children: [] };

  for (const file of files) {
    const parts = file.path.replace(/\\/g, "/").split("/").filter(Boolean);
    let node = root;
    let acc = "";
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      acc = acc ? `${acc}/${seg}` : seg;
      const isLast = i === parts.length - 1;
      let next = node.children.find((c) => c.name === seg && c.isDir === !isLast);
      if (!next) {
        next = {
          name: seg,
          fullPath: acc,
          isDir: !isLast,
          file: isLast ? file : undefined,
          children: [],
        };
        node.children.push(next);
      }
      node = next;
    }
  }

  // Compact single-child directory chains (e.g. backend/app/services) & sort dirs before files
  const compact = (nodes: DiffTreeNode[]): DiffTreeNode[] => {
    const mapped = nodes.map((n) => {
      if (!n.isDir) return n;
      let cur: DiffTreeNode = { ...n, children: compact(n.children) };
      while (cur.isDir && cur.children.length === 1 && cur.children[0].isDir) {
        const child = cur.children[0];
        cur = {
          name: `${cur.name}/${child.name}`,
          fullPath: child.fullPath,
          isDir: true,
          children: child.children,
        };
      }
      return cur;
    });
    mapped.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return mapped;
  };

  return compact(root.children);
}
