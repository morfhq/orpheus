import { describe, expect, it } from "vitest";
import { actionFor, bindings, comboOf, type KeyPress } from "./shortcuts";

const press = (key: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe("shortcuts", () => {
  it("reserves steering keys and resolves conflicting imported overrides once",()=>{
    const result=bindings({new_task:"Alt T",search:"Alt T",board:"Meta Enter"});
    expect(result.new_task).toBe("Alt T");
    expect(result.search).toBe("");
    expect(result.board).toBe("");
  });
  it("writes a combination", () => {
    expect(comboOf(press("n", { ctrlKey: true }))).toBe("Ctrl N");
    expect(comboOf(press("B", { altKey: true, shiftKey: true }))).toBe("Alt Shift B");
    expect(comboOf(press("F2"))).toBe("F2");
  });

  it("refuses plain typing, lone modifiers and reserved keys", () => {
    expect(comboOf(press("n"))).toBeNull();
    expect(comboOf(press("N", { shiftKey: true }))).toBeNull();
    expect(comboOf(press("Control", { ctrlKey: true }))).toBeNull();
    expect(comboOf(press("c", { ctrlKey: true }))).toBeNull();
  });

  it("toggles the sidebar with Ctrl Shift B, leaving Ctrl B to the terminal", () => {
    expect(actionFor(press("B", { ctrlKey: true, shiftKey: true }), {})).toBe("toggle_panel");
    expect(actionFor(press("b", { ctrlKey: true }), {})).toBeUndefined();
  });

  it("uses the user's choice over the default", () => {
    const ctrlN = press("n", { ctrlKey: true });
    expect(actionFor(ctrlN, {})).toBe("new_task");
    expect(actionFor(ctrlN, { new_task: "Ctrl T" })).toBeUndefined();
    expect(actionFor(press("t", { ctrlKey: true }), { new_task: "Ctrl T" })).toBe("new_task");
  });

  it("keeps an old binding that now is a default", () => {
    const keys = press("Y", { altKey: true, shiftKey: true });
    expect(actionFor(keys, {})).toBe("allow");
    expect(actionFor(keys, { board: "Alt Shift Y" })).toBe("board");
    expect(bindings({ board: "Alt Shift Y" }).allow).toBe("");
  });
});
