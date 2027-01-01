import { api, type Settings } from "../lib/ipc";

const editorFields = ["font_family", "font_size", "tab_size", "insert_spaces", "word_wrap",
  "relative_line_numbers", "format_on_save", "vim_mode"] as const;

export function exportPreferences({ language, notifications, shortcuts, editor }: Settings) {
  return JSON.stringify({
    version: 1, language: language ?? "auto",
    notifications: { needs_you: notifications.needs_you, done: notifications.done },
    shortcuts, editor: Object.fromEntries(editorFields.map(key => [key, editor[key]])),
  }, null, 2);
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function restorePreferences(json: string, local: Settings) {
  const data = JSON.parse(json);
  if (!record(data) || data.version !== 1 || !record(data.notifications) ||
      !record(data.shortcuts) || !record(data.editor) ||
      !["auto", "en", "pt-BR"].includes(String(data.language)) || typeof data.language !== "string" ||
      typeof data.notifications.needs_you !== "boolean" || typeof data.notifications.done !== "boolean" ||
      !Object.values(data.shortcuts).every(value => typeof value === "string")) {
    throw new Error("Invalid Orpheus preferences backup");
  }
  const editor = { ...local.editor };
  for (const [key, value] of Object.entries(data.editor)) {
    if (!editorFields.some(k => k === key) || !(key === "font_family" ? value === null || typeof value === "string"
      : key === "tab_size" || key === "font_size" ? typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 100
      : typeof value === "boolean")) throw new Error("Invalid editor preference");
    Object.assign(editor, { [key]: value });
  }
  return api.saveSettings({ ...local, editor, language: data.language as Settings["language"],
    notifications: { needs_you: data.notifications.needs_you, done: data.notifications.done },
    shortcuts: data.shortcuts as Record<string, string> });
}
