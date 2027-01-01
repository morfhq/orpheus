// The colors of the interface. The daemon keeps the choice; a copy here avoids
// showing the wrong one while the app opens.

export const THEMES = ["system", "dark", "light", "midnight", "ember", "contrast"] as const;
export type Theme = (typeof THEMES)[number];

const KEY = "theme";
const light = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches;

/** What the document is given: an unknown or absent theme is the dark one. */
export const shownTheme = (theme: string | undefined, systemIsLight = light()): Exclude<Theme, "system"> =>
  theme === "system" ? (systemIsLight ? "light" : "dark") : (THEMES.find((t) => t === theme && t !== "system") as Exclude<Theme, "system">) ?? "dark";

/** Tells what paints by itself, such as a terminal, that the colors changed. */
export const THEME_EVENT = "orpheus-theme";

let chosen: string | undefined;

export function applyTheme(theme: string | undefined) {
  chosen = theme;
  const next = shownTheme(theme);
  try {
    localStorage.setItem(KEY, theme ?? "dark");
  } catch {
    // Only a convenience.
  }
  if (document.documentElement.dataset.theme === next) return;
  document.documentElement.dataset.theme = next;
  window.dispatchEvent(new Event(THEME_EVENT));
}

export function startTheme() {
  let saved: string | undefined;
  try {
    saved = localStorage.getItem(KEY) ?? undefined;
  } catch {
    // The daemon says it in a moment.
  }
  applyTheme(saved);
  if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => applyTheme(chosen));
}
