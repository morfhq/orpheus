import { expect, it } from "vitest";
import type { BrowserInput } from "../lib/ipc";
import { isLocal, keyInput, queued } from "./browser";

const key = (key: string, more = {}) => ({ key, code: "", keyCode: 65, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...more });

it("writes what a key types, and only on the way down", () => {
  expect(keyInput(key("a"), true)).toMatchObject({ text: "a", modifiers: 0 });
  expect(keyInput(key("a"), false)).toMatchObject({ text: undefined });
  expect(keyInput(key("Enter"), true)).toMatchObject({ text: "\r" });
  expect(keyInput(key("a", { ctrlKey: true, shiftKey: true }), true)).toMatchObject({ text: undefined, modifiers: 10 });
});

it("joins moves and wheel turns, never across a click", () => {
  const at = (action: "mouseMoved" | "mousePressed", x: number): BrowserInput => ({ type: "mouse", action, x, y: 0, button: "none", buttons: 0, clicks: 0, modifiers: 0 });
  const wheel: BrowserInput = { type: "wheel", x: 0, y: 0, dx: 0, dy: 5 };
  const all = [at("mouseMoved", 1), at("mouseMoved", 2), at("mousePressed", 2), at("mouseMoved", 3), wheel, wheel].reduce(queued, [] as BrowserInput[]);
  expect(all).toEqual([at("mouseMoved", 2), at("mousePressed", 2), at("mouseMoved", 3), { ...wheel, dy: 10 }]);
});

it("tells this machine's pages from the rest of the web", () => {
  for (const yes of ["localhost:3000", "http://127.0.0.1:5173/a", "localhost"]) expect(isLocal(yes)).toBe(true);
  for (const no of ["example.com", "https://localhost:3000", "localhost.evil.com", "http://127.0.0.1.evil.com"]) expect(isLocal(no)).toBe(false);
});
