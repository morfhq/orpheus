// What the browser pane needs from a key or a click, without React.

import type { BrowserInput } from "../lib/ipc";

interface Keys {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export const modifiers = (e: Keys) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

export const keyInput = (e: Keys & { key: string; code: string; keyCode: number }, down: boolean): BrowserInput => {
  const writes = !e.ctrlKey && !e.metaKey && e.key.length === 1 ? e.key : e.key === "Enter" ? "\r" : undefined;
  return { type: "key", down, key: e.key, code: e.code, key_code: e.keyCode, text: down ? writes : undefined, modifiers: modifiers(e) };
};

/** Adds an event to those waiting. Only the last place of the pointer matters, and turns of the wheel add up. */
export function queued(waiting: BrowserInput[], next: BrowserInput): BrowserInput[] {
  const last = waiting.at(-1);
  if (last?.type === "mouse" && next.type === "mouse" && last.action === "mouseMoved" && next.action === "mouseMoved") return [...waiting.slice(0, -1), next];
  if (last?.type === "wheel" && next.type === "wheel") return [...waiting.slice(0, -1), { ...next, dx: last.dx + next.dx, dy: last.dy + next.dy }];
  return [...waiting, next];
}

const LOCAL = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1)(?::\d+)?(?:[/?#]|$)/i;
/** A page of this machine over plain HTTP, which the preview shows. */
export const isLocal = (raw: string) => LOCAL.test(raw.trim()) && !/^https:/i.test(raw.trim());

const KEY = "browser-profile";
export const loadProfile = () => localStorage.getItem(KEY) ?? "default";
export const saveProfile = (name: string) => localStorage.setItem(KEY, name);

/** Where each task was, so that coming back to the pane goes on from there. */
export const places = new Map<string, string>();
