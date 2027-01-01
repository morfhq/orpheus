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

export function parseArgsLine(line: string): string[] {
  return line
    .trim()
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
