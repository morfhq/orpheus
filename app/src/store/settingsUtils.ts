import { t } from "../i18n";
import type { EditorSettings, ProviderConfig } from "../lib/ipc";

export function defaultProviderConfig(): ProviderConfig {
  return {
    enabled: true,
    display_name: null,
    show_in_usage: true,
    command: null,
    config_dir: null,
    args: [],
    env: {},
  };
}

export function mergeProviderConfig(
  current: Record<string, ProviderConfig> | undefined,
  key: string,
  patch: Partial<ProviderConfig>,
): Record<string, ProviderConfig> {
  const base = current?.[key] ?? defaultProviderConfig();
  return {
    ...(current ?? {}),
    [key]: { ...base, ...patch },
  };
}

export function defaultEditorPrefs(existing: EditorSettings): EditorSettings {
  return {
    open_command: existing.open_command,
    server_path: existing.server_path,
    font_family: null,
    font_size: 13,
    tab_size: 2,
    insert_spaces: true,
    word_wrap: false,
    relative_line_numbers: false,
    format_on_save: false,
    vim_mode: false,
    imported_from: null,
  };
}

/** Extracts a concise semantic version tag like `v2.1.45` from CLI `--version` text. */
export function parseVersionTag(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = /\bv?(\d+\.\d+\.\d+(?:-[\w.]+)?)\b/.exec(raw);
  return match ? `v${match[1]}` : null;
}

/** Quoting only groups arguments. No shell substitution or expansion. */
export function parseArgsLine(line: string): string[] {
  const args: string[] = [];
  let word = "";
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    const next = line[i + 1];
    if (ch === "\\" && next && quote !== "'" &&
        (next === '"' || next === "\\" || (!quote && (next === "'" || /\s/.test(next))))) {
      word += next;
      i++;
    } else if (ch === quote) {
      quote = "";
    } else if (!quote && (ch === "'" || ch === '"')) {
      quote = ch;
    } else if (!quote && /\s/.test(ch)) {
      if (word.trim()) args.push(word);
      word = "";
    } else {
      word += ch;
    }
  }
  if (quote) throw new Error(t().providerSettings.unclosed);
  if (word.trim()) args.push(word);
  return args;
}

export function formatArgsLine(args: string[]): string {
  return args.map(arg => /[\s"'\\]/.test(arg) ? '"' + arg.replace(/["\\]/g, "\\$&") + '"' : arg).join(" ");
}

/** Split only the first equals sign. HTTP names are case insensitive. */
export function parseMcpPairs(text: string, http: boolean) {
  const values: Record<string, string> = Object.create(null);
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const eq = line.indexOf("=");
    const name = line.slice(0, eq).trim();
    const key = http ? name.toLowerCase() : name;
    const valid = http ? /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) : /^[A-Za-z_][A-Za-z_0-9]*$/.test(name);
    if (eq < 1 || !valid) return { error: "malformed" as const, line: i + 1 };
    if (seen.has(key)) return { error: "duplicate" as const, line: i + 1 };
    seen.add(key);
    values[name] = line.slice(eq + 1);
  }
  return { values };
}
