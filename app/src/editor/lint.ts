import type { Text } from "@codemirror/state";
import type { Diagnostic } from "@codemirror/lint";
import type { EditorFile, LintDiagnostic } from "../lib/ipc";

export interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  status: string | null;
  children: TreeNode[];
}

export interface FileBadge {
  tag: string;
  color: string;
  language: string;
}

const BADGE_MAP: Record<string, FileBadge> = {
  ts: { tag: "TS", color: "#3178c6", language: "TypeScript" },
  mts: { tag: "TS", color: "#3178c6", language: "TypeScript" },
  cts: { tag: "TS", color: "#3178c6", language: "TypeScript" },
  tsx: { tag: "TSX", color: "#38bdf8", language: "TSX" },
  js: { tag: "JS", color: "#facc15", language: "JavaScript" },
  mjs: { tag: "JS", color: "#facc15", language: "JavaScript" },
  cjs: { tag: "JS", color: "#facc15", language: "JavaScript" },
  jsx: { tag: "JSX", color: "#38bdf8", language: "JSX" },
  rs: { tag: "RS", color: "#f97316", language: "Rust" },
  py: { tag: "PY", color: "#eab308", language: "Python" },
  pyi: { tag: "PY", color: "#eab308", language: "Python" },
  go: { tag: "GO", color: "#22d3ee", language: "Go" },
  c: { tag: "C", color: "#60a5fa", language: "C" },
  h: { tag: "H", color: "#a78bfa", language: "C Header" },
  cpp: { tag: "C++", color: "#60a5fa", language: "C++" },
  cc: { tag: "C++", color: "#60a5fa", language: "C++" },
  hpp: { tag: "H++", color: "#a78bfa", language: "C++ Header" },
  cs: { tag: "C#", color: "#a855f7", language: "C#" },
  java: { tag: "JV", color: "#f87171", language: "Java" },
  kt: { tag: "KT", color: "#c084fc", language: "Kotlin" },
  swift: { tag: "SW", color: "#fb923c", language: "Swift" },
  rb: { tag: "RB", color: "#ef4444", language: "Ruby" },
  php: { tag: "PHP", color: "#818cf8", language: "PHP" },
  html: { tag: "HT", color: "#f97316", language: "HTML" },
  css: { tag: "CS", color: "#38bdf8", language: "CSS" },
  scss: { tag: "SC", color: "#ec4899", language: "SCSS" },
  sass: { tag: "SA", color: "#ec4899", language: "Sass" },
  json: { tag: "{}", color: "#facc15", language: "JSON" },
  jsonc: { tag: "{}", color: "#facc15", language: "JSONC" },
  toml: { tag: "TM", color: "#fb923c", language: "TOML" },
  yaml: { tag: "YM", color: "#f472b6", language: "YAML" },
  yml: { tag: "YM", color: "#f472b6", language: "YAML" },
  xml: { tag: "<>", color: "#f97316", language: "XML" },
  svg: { tag: "SVG", color: "#f59e0b", language: "SVG" },
  md: { tag: "MD", color: "#9ca3af", language: "Markdown" },
  mdx: { tag: "MDX", color: "#9ca3af", language: "MDX" },
  sql: { tag: "SQL", color: "#38bdf8", language: "SQL" },
  sh: { tag: "$_", color: "#4ade80", language: "Shell" },
  bash: { tag: "$_", color: "#4ade80", language: "Bash" },
  zsh: { tag: "$_", color: "#4ade80", language: "Zsh" },
  vue: { tag: "VUE", color: "#4ade80", language: "Vue" },
  svelte: { tag: "SV", color: "#f97316", language: "Svelte" },
  zig: { tag: "ZIG", color: "#f59e0b", language: "Zig" },
  nix: { tag: "NIX", color: "#60a5fa", language: "Nix" },
  lua: { tag: "LUA", color: "#60a5fa", language: "Lua" },
  ex: { tag: "EX", color: "#c084fc", language: "Elixir" },
  exs: { tag: "EXS", color: "#c084fc", language: "Elixir" },
  hs: { tag: "HS", color: "#a78bfa", language: "Haskell" },
  dart: { tag: "DT", color: "#38bdf8", language: "Dart" },
  r: { tag: "R", color: "#60a5fa", language: "R" },
  graphql: { tag: "GQL", color: "#ec4899", language: "GraphQL" },
  proto: { tag: "PB", color: "#38bdf8", language: "Protobuf" },
  tf: { tag: "TF", color: "#a855f7", language: "Terraform" },
};

const FILENAME_BADGE: Record<string, FileBadge> = {
  dockerfile: { tag: "DK", color: "#38bdf8", language: "Dockerfile" },
  makefile: { tag: "MK", color: "#fb923c", language: "Makefile" },
  "cargo.toml": { tag: "RS", color: "#f97316", language: "TOML" },
  "package.json": { tag: "{}", color: "#4ade80", language: "JSON" },
  ".gitignore": { tag: "GIT", color: "#f97316", language: "Git Ignore" },
};

export function fileBadge(path: string): FileBadge {
  const base = path.split("/").pop()?.toLowerCase() ?? path.toLowerCase();
  if (FILENAME_BADGE[base]) return FILENAME_BADGE[base];
  const dot = base.lastIndexOf(".");
  if (dot >= 0) {
    const ext = base.slice(dot + 1);
    if (BADGE_MAP[ext]) return BADGE_MAP[ext];
    return { tag: ext.slice(0, 3).toUpperCase(), color: "#9ca3af", language: ext.toUpperCase() };
  }
  return { tag: "TXT", color: "#9ca3af", language: "Plain Text" };
}

/** Builds a sorted hierarchical folder/file tree from flat workspace-relative paths. */
export function buildTree(files: EditorFile[]): TreeNode[] {
  const root: TreeNode[] = [];
  const dirMap = new Map<string, TreeNode>();

  for (const file of files) {
    const parts = file.path.split("/").filter(Boolean);
    let children = root;
    let prefix = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      prefix = prefix ? `${prefix}/${part}` : part;
      const isFile = i === parts.length - 1;
      if (isFile) {
        children.push({
          name: part,
          path: file.path,
          dir: false,
          status: file.status,
          children: [],
        });
      } else {
        let dir = dirMap.get(prefix);
        if (!dir) {
          dir = { name: part, path: prefix, dir: true, status: null, children: [] };
          dirMap.set(prefix, dir);
          children.push(dir);
        }
        children = dir.children;
      }
    }
  }

  const sortNodes = (nodes: TreeNode[]): string | null => {
    nodes.sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    let dirStatus: string | null = null;
    for (const node of nodes) {
      if (node.dir) node.status = sortNodes(node.children);
      if (node.status && !dirStatus) dirStatus = node.status;
    }
    return dirStatus;
  };
  sortNodes(root);
  return root;
}

/** Zed-style quick-open fuzzy scorer matching basename & path subsequences. */
export function fuzzyFilter(files: EditorFile[], query: string, limit = 50): EditorFile[] {
  const q = query.trim().toLowerCase();
  if (!q) return files.slice(0, limit);

  const scored: { file: EditorFile; score: number }[] = [];
  for (const file of files) {
    const lower = file.path.toLowerCase();
    const baseIdx = lower.lastIndexOf("/") + 1;
    const base = lower.slice(baseIdx);
    const score = subsequenceScore(q, lower, base, baseIdx);
    if (score >= 0) scored.push({ file, score });
  }
  scored.sort((a, b) => b.score - a.score || a.file.path.length - b.file.path.length);
  return scored.slice(0, limit).map((s) => s.file);
}

function subsequenceScore(query: string, full: string, base: string, baseIdx: number): number {
  if (base === query) return 10000;
  if (base.startsWith(query)) return 5000 - base.length;
  const inBase = base.indexOf(query);
  if (inBase >= 0) return 3000 - inBase * 10 - base.length;

  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let i = 0; i < full.length && qi < query.length; i++) {
    if (full[i] === query[qi]) {
      streak += 1;
      const boundary = i === 0 || full[i - 1] === "/" || full[i - 1] === "_" || full[i - 1] === "-" || full[i - 1] === ".";
      score += 10 + streak * 5 + (boundary ? 12 : 0) + (i >= baseIdx ? 15 : 0);
      qi++;
    } else {
      streak = 0;
    }
  }
  return qi === query.length ? score - full.length * 0.2 : -1;
}

/**
 * Instant keystroke linter across JSON, TOML, YAML, merge conflict markers,
 * and unbalanced delimiters so every edit gives immediate feedback before save.
 */
export function instantLint(text: string, filename: string): LintDiagnostic[] {
  const diags: LintDiagnostic[] = [];
  const lower = filename.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  const lines = text.split(/\r?\n/);

  // 1. Merge conflict markers in any text file
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^(<{7}|={7}|>{7})(\s|$)/.test(line)) {
      diags.push({
        line: i + 1,
        col: 1,
        end_line: i + 1,
        end_col: line.length + 1,
        severity: "error",
        message: "Unresolved git conflict marker",
        source: "syntax",
        code: "conflict-marker",
      });
    }
  }

  // 2. JSON exact syntax validation
  if (ext === "json" && text.trim()) {
    try {
      JSON.parse(text);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const pos = extractJsonPos(text, msg);
      diags.push({
        line: pos.line,
        col: pos.col,
        end_line: pos.line,
        end_col: pos.col + 1,
        severity: "error",
        message: msg,
        source: "json",
        code: "syntax-error",
      });
    }
    return diags;
  }

  // 3. TOML structural validation
  if (ext === "toml") {
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]!.trim();
      if (!raw || raw.startsWith("#")) continue;
      if (raw.startsWith("[")) {
        const clean = raw.replace(/\s+#.*$/, "");
        const validTable = /^\[\[?[^\[\]]+\]?\]$/.test(clean);
        if (!validTable) {
          diags.push({
            line: i + 1,
            col: 1,
            end_line: i + 1,
            end_col: raw.length + 1,
            severity: "error",
            message: "Malformed TOML section header",
            source: "toml",
            code: "table-header",
          });
        }
      }
    }
  }

  // 4. YAML tab-indentation check
  if (ext === "yaml" || ext === "yml") {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (/^\t+/.test(line)) {
        diags.push({
          line: i + 1,
          col: 1,
          end_line: i + 1,
          end_col: 2,
          severity: "error",
          message: "YAML forbids tab characters for indentation",
          source: "yaml",
          code: "no-tabs",
        });
      }
    }
  }

  // 5. Lightweight bracket/brace/paren balance for code files
  const bracketExts = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "rs", "go", "c", "h", "cpp", "hpp", "cc", "java", "kt", "swift", "cs", "php", "css", "scss", "dart", "zig"]);
  if (bracketExts.has(ext)) {
    const mismatch = checkDelimiters(text);
    if (mismatch) diags.push(mismatch);
  }

  return diags;
}

function extractJsonPos(text: string, message: string): { line: number; col: number } {
  const lineCol = /line (\d+) column (\d+)/i.exec(message);
  if (lineCol) {
    return { line: Math.max(1, Number(lineCol[1])), col: Math.max(1, Number(lineCol[2])) };
  }
  const posMatch = /position (\d+)/i.exec(message);
  if (posMatch) {
    const offset = Number(posMatch[1]);
    const before = text.slice(0, offset);
    const lines = before.split(/\r?\n/);
    return { line: lines.length, col: (lines[lines.length - 1]?.length ?? 0) + 1 };
  }
  return { line: 1, col: 1 };
}

function checkDelimiters(text: string): LintDiagnostic | null {
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const closeToOpen: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  const stack: { ch: string; line: number; col: number }[] = [];
  let line = 1;
  let col = 0;
  let quote: string | null = null;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1] ?? "";
    if (ch === "\n") {
      line++;
      col = 0;
      lineComment = false;
      continue;
    }
    col++;

    if (lineComment) continue;
    if (blockComment) {
      if (ch === "*" && next === "/") {
        blockComment = false;
        i++;
        col++;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        i++;
        col++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      lineComment = true;
      i++;
      col++;
      continue;
    }
    if (ch === "/" && next === "*") {
      blockComment = true;
      i++;
      col++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (pairs[ch]) {
      stack.push({ ch, line, col });
    } else if (closeToOpen[ch]) {
      const top = stack.pop();
      if (!top || top.ch !== closeToOpen[ch]) {
        return {
          line,
          col,
          end_line: line,
          end_col: col + 1,
          severity: "error",
          message: top ? `Mismatched '${ch}' (expected '${pairs[top.ch]}')` : `Unexpected '${ch}'`,
          source: "syntax",
          code: "unbalanced-delimiter",
        };
      }
    }
  }

  if (stack.length > 0) {
    const last = stack[stack.length - 1]!;
    return {
      line: last.line,
      col: last.col,
      end_line: last.line,
      end_col: last.col + 1,
      severity: "error",
      message: `Unclosed '${last.ch}'`,
      source: "syntax",
      code: "unclosed-delimiter",
    };
  }
  return null;
}

export function toCodeMirrorDiagnostics(doc: Text, items: LintDiagnostic[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const d of items) {
    const lineNum = Math.min(Math.max(1, d.line), doc.lines);
    const lineObj = doc.line(lineNum);
    const from = Math.min(lineObj.from + Math.max(0, d.col - 1), lineObj.to);
    const endLineNum = Math.min(Math.max(lineNum, d.end_line), doc.lines);
    const endLineObj = doc.line(endLineNum);
    let to = Math.min(endLineObj.from + Math.max(0, d.end_col - 1), endLineObj.to);
    if (to <= from && from < lineObj.to) to = from + 1;
    out.push({
      from,
      to,
      severity: d.severity,
      source: d.code ? `${d.source} (${d.code})` : d.source,
      message: d.message,
    });
  }
  return out;
}
