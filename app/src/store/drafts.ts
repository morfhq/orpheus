import type { ChatBox } from "./chat";

const KEY = "orpheus.drafts.v1";
const SECRET_TOKEN_RE = /\b(sk-ant-[\w-]{16,}|sk-proj-[\w-]{16,}|sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{16,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{12,})\b/;
export const sensitive = (s: string) => /(?:\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{16,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{12,})|-----BEGIN [\w ]*PRIVATE KEY-----|(?:password|passwd|secret|api[_-]?key|token)["']?\s*[:=]\s*["']?[^\s"']{5,}|authorization:\s*bearer\s+\S+)/i.test(s);

export function extractSecret(s: string): { value: string; suggestedName: string } | null {
  const m = SECRET_TOKEN_RE.exec(s);
  if (!m) return null;
  const value = m[1];
  const suggestedName = value.startsWith("sk-ant-")
    ? "ANTHROPIC_API_KEY"
    : value.startsWith("sk-")
      ? "OPENAI_API_KEY"
      : value.startsWith("gh") || value.startsWith("github_pat_")
        ? "GITHUB_TOKEN"
        : value.startsWith("AKIA")
          ? "AWS_ACCESS_KEY_ID"
          : value.startsWith("xox")
            ? "SLACK_TOKEN"
            : "API_SECRET";
  return { value, suggestedName };
}

export function loadDrafts(): Record<string, ChatBox> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return Object.fromEntries(Object.entries(raw).flatMap(([id, value]) => {
      const v = value as ChatBox;
      return typeof v?.draft === "string" && Array.isArray(v.files) && v.files.every(f => typeof f === "string") && !sensitive(v.draft)
        ? [[id, {draft:v.draft, files:v.files, pending:[]}]] : [];
    }));
  } catch { return {}; }
}

export function saveDraft(id: string, box: ChatBox) {
  try {
    const all = loadDrafts();
    delete all[id];
    if ((box.draft || box.files.length) && !sensitive(box.draft)) all[id] = {...box, pending:[]};
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* Continue in memory when storage is disabled. */ }
}

export function mention(text: string, caret: number) {
  const match = /(?:^|\s)([@#])([^\s@#]*)$/.exec(text.slice(0, caret));
  return match && {kind:match[1], query:match[2].toLowerCase(), start:caret-match[2].length-1};
}

export const quote = (text: string) => text.trim().split("\n").map(line => `> ${line}`).join("\n") + "\n\n";
