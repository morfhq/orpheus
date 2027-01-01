// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api } from "../lib/ipc";
import { TaskActions } from "./TaskActions";

it("keeps editor choices and end in the task menu and loads editors on demand", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  const end = vi.fn();
  const detect = vi.spyOn(api, "detectEditors").mockResolvedValue([{id:"zed", label:"Zed", command:"zed"}]);
  const open = vi.spyOn(api,"openInEditor").mockResolvedValue();
  const menu = () => el.querySelector<HTMLButtonElement>('[aria-label="Task actions"]')!.click();
  await act(() => root.render(<TaskActions agent="a" onEnd={end} runners={1} />));
  expect(detect).not.toHaveBeenCalled();
  await act(async () => menu());
  expect(detect).toHaveBeenCalledTimes(1);
  const editor = Array.from(document.querySelectorAll<HTMLButtonElement>(".pop button")).find(b => b.textContent?.includes("Zed"))!;
  await act(async () => editor.click());
  expect(open).toHaveBeenCalledWith("a", "zed");
  expect(end).not.toHaveBeenCalled();
  await act(async () => menu());
  await act(() => document.querySelector<HTMLButtonElement>(".pop .danger")!.click());
  expect(end).toHaveBeenCalledTimes(1);
  await act(() => root.unmount());
  el.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
