// The app's keyboard shortcuts, written as "Ctrl N" or "Alt Shift B".

export type Action = "new_task" | "search" | "jump" | "board" | "automations" | "toggle_panel" | "allow" | "deny" | "skip";

export const ACTIONS: { id: Action; combo: string }[] = [
  { id: "new_task", combo: "Ctrl N" },
  { id: "search", combo: "Ctrl K" },
  { id: "jump", combo: "Alt N" },
  { id: "board", combo: "Alt B" },
  { id: "automations", combo: "Alt A" },
  { id: "toggle_panel", combo: "Ctrl Shift B" },
  { id: "allow", combo: "Alt Shift Y" },
  { id: "deny", combo: "Alt Shift N" },
  { id: "skip", combo: "Alt Shift J" },
];

/** Keys the terminal and the dialogs need. */
const RESERVED = ["Ctrl C", "Ctrl D", "Ctrl V", "Ctrl Enter", "Meta Enter", "Ctrl Shift Enter"];

export type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/** `null` for a combination that would fire while typing or that is reserved. */
export function comboOf(e: KeyPress): string | null {
  if (["Control", "Alt", "Shift", "Meta", "AltGraph", "Dead"].includes(e.key)) return null;
  const key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const functionKey = /^F\d{1,2}$/.test(key);
  if (!functionKey && !e.ctrlKey && !e.altKey && !e.metaKey) return null;
  const combo = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Meta", key]
    .filter(Boolean)
    .join(" ");
  return RESERVED.includes(combo) ? null : combo;
}

/**
 * The combination of each action, with the user's choices over the defaults. A
 * default the user already gave to something else is left without keys ("").
 */
export function bindings(custom: Record<string, string>): Record<Action, string> {
  const taken = new Set(ACTIONS.map((a) => custom[a.id]));
  const used = new Set(RESERVED);
  return Object.fromEntries(ACTIONS.map(a => {
    const combo = custom[a.id] ?? (taken.has(a.combo) ? "" : a.combo);
    if (used.has(combo)) return [a.id,""];
    used.add(combo);
    return [a.id,combo];
  })) as Record<Action, string>;
}

export function actionFor(e: KeyPress, custom: Record<string, string>): Action | undefined {
  const combo = comboOf(e);
  if (!combo) return undefined;
  const bound = bindings(custom);
  return ACTIONS.find((a) => bound[a.id] === combo)?.id;
}

export function ownsEditorKeys(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.dataset.recording !== undefined ||
    target.isContentEditable || !!target.closest(".cm-editor, [contenteditable=true]"));
}
