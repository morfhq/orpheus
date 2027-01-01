import { expect, it } from "vitest";
import { modesFor } from "./ModeSelector";

it("only offers modes that the selected CLI accepts", () => {
  expect(modesFor("shell")).toEqual([]);
  expect(modesFor("codex").map(m => m.id)).toEqual(["default", "accept-edits", "auto"]);
  expect(modesFor("opencode").map(m => m.id)).toEqual(["default", "auto"]);
  for (const kind of ["antigravity", "claude"] as const) {
    expect(modesFor(kind).some(m => m.id === "plan")).toBe(true);
  }
});
