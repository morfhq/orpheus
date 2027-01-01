// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api, type ProjectTerminal } from "../lib/ipc";
import { useApp } from "../store/app";
import { TerminalView } from "./TerminalView";

vi.mock("../components/Terminal", () => ({
  Terminal: ({ id }: { id: string }) => <div data-term={id}>term:{id}</div>,
}));

it("renders multi-tab terminals, opens new tabs, and switches split layouts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const t1: ProjectTerminal = { id: "t1", project: "/repo", name: "Terminal 1" };
  const t2: ProjectTerminal = { id: "t2", project: "/repo", name: "Terminal 2" };
  useApp.setState({ terminals: [t1], view: { name: "terminal", id: "t1" }, modal: null });

  const openSpy = vi.spyOn(api, "openTerminal").mockResolvedValueOnce(t2);
  const closeSpy = vi.spyOn(api, "closeTerminal").mockResolvedValue(undefined);

  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);

  await act(async () => {
    root.render(<TerminalView id="t1" />);
  });

  expect(el.querySelectorAll('[role="tab"]')).toHaveLength(1);
  expect(el.querySelector('[data-term="t1"]')).not.toBeNull();

  const splitColsBtn = el.querySelector<HTMLButtonElement>('button[title="Split left/right"]')!;
  await act(async () => {
    splitColsBtn.click();
  });

  expect(openSpy).toHaveBeenCalledWith("/repo");
  expect(el.querySelectorAll('[data-term]')).toHaveLength(2);
  expect(el.querySelector('[data-term="t2"]')).not.toBeNull();
  expect(el.querySelector('[role="separator"][aria-orientation="vertical"]')).not.toBeNull();

  const splitRowsBtn = el.querySelector<HTMLButtonElement>('button[title="Split top/bottom"]')!;
  await act(async () => {
    splitRowsBtn.click();
  });
  expect(el.querySelector('[role="separator"][aria-orientation="horizontal"]')).not.toBeNull();

  const closeTabBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Close Terminal 2"]')!;
  await act(async () => {
    closeTabBtn.click();
  });
  expect(closeSpy).toHaveBeenCalledWith("t2");

  await act(() => root.unmount());
  el.remove();
  openSpy.mockRestore();
  closeSpy.mockRestore();
  vi.unstubAllGlobals();
});
