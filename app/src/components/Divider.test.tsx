// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Divider } from "./Divider";

it("resizes and saves the right pane within the same bounds as a drag", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const parent = document.createElement("div");
  Object.defineProperty(parent, "clientWidth", { value: 1000 });
  const box = { current: parent.appendChild(document.createElement("aside")) };
  const resize = vi.fn();
  const save = vi.fn();
  const host = parent.appendChild(document.createElement("div"));
  const handle = createRoot(host);
  await act(() => handle.render(<Divider box={box} width={500} onResize={resize} onSave={save} onReset={vi.fn()} />));
  const separator = host.querySelector('[role="separator"]')!;
  for (const [key, width] of [["ArrowLeft", 520], ["ArrowRight", 480], ["End", 680], ["Home", 300]] as const) {
    await act(() => { separator.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
    expect(resize).toHaveBeenLastCalledWith(width);
    expect(save).toHaveBeenLastCalledWith(width);
  }
  await act(() => handle.unmount());
  vi.unstubAllGlobals();
});
