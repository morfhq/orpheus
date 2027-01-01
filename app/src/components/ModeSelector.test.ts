import { expect, it } from "vitest";
import { copies } from "../i18n";
import { modeLabel, modesFor } from "./ModeSelector";

it("only offers modes that the selected CLI accepts", () => {
  expect(modesFor("shell")).toEqual([]);
  expect(modesFor("codex").map(m => m.id)).toEqual(["default", "accept-edits", "auto"]);
  expect(modesFor("opencode").map(m => m.id)).toEqual(["default", "auto"]);
  for (const kind of ["antigravity", "claude"] as const) {
    expect(modesFor(kind).some(m => m.id === "plan")).toBe(true);
  }
});

it("distinguishes CLI defaults from explicitly requested policies in both languages", () => {
  for (const { execution } of Object.values(copies)) {
    expect(modeLabel("codex", null, execution)).toBe(execution.cliDefault);
    expect(modeLabel("codex", "default", execution)).toBe(execution.readOnly);
    expect(modeLabel("antigravity", "default", execution)).toBe(execution.cliDefault);
    expect(modeLabel("claude", "default", execution)).toBe(execution.supervised);
  }
});
