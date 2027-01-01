// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api, type ProjectTerminal } from "../lib/ipc";
import { useApp } from "../store/app";
import { TerminalDrawer } from "../components/TerminalDrawer";
import { TerminalView } from "./TerminalView";

vi.mock("../components/Terminal", () => ({
  Terminal: ({ id }: { id: string }) => <div data-term={id}>term:{id}</div>,
}));

async function resize(el: HTMLElement, key: string, value: number) {
  const divider = el.querySelector<HTMLElement>('[role="separator"]')!;
  expect(divider.tabIndex).toBe(0);
  await act(() => { divider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  expect(divider.getAttribute("aria-valuenow")).toBe(String(value));
}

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

  await resize(el, "ArrowRight", 55);
  await resize(el, "End", 80);
  await resize(el, "ArrowRight", 80);
  const splitRowsBtn = el.querySelector<HTMLButtonElement>('button[title="Split top/bottom"]')!;
  await act(async () => {
    splitRowsBtn.click();
  });
  expect(el.querySelector('[role="separator"][aria-orientation="horizontal"]')).not.toBeNull();

  await resize(el, "ArrowUp", 75);
  await resize(el, "Home", 20);
  const closeTabBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Close Terminal 2"]')!;
  await act(async () => {
    closeTabBtn.click();
  });
  expect(closeSpy).toHaveBeenCalledWith("t2");
  const settings = useApp.getState().settings;
  await act(() => useApp.setState({ settings: { ...settings, language: "pt-BR" } }));
  expect(el.querySelector('[aria-label="Nova aba de terminal"]')).toBeTruthy();
  expect(el.querySelector('[title="Dividir lado a lado"]')).toBeTruthy();
  await act(() => useApp.setState({ settings }));

  await act(() => root.unmount());
  el.remove();
  openSpy.mockRestore();
  closeSpy.mockRestore();
  vi.unstubAllGlobals();
});

it("never implicitly reuses a shell from another checkout", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const main = { id: "main", project: "/repo", name: "Terminal 1" };
  const work = { ...main, id: "work", project: "/tree" };
  useApp.setState({ terminals: [main], view: { name: "terminal", id: main.id } });
  const spy = vi.spyOn(api, "openTerminal").mockResolvedValueOnce(work)
    .mockResolvedValueOnce({ ...work, id: "second" });
  const el = document.createElement("div");
  const root = createRoot(el);
  await act(async () => root.render(<TerminalDrawer agent={{ project: "/repo", cwd: "/tree" }} onClose={() => {}} />));
  expect(spy).toHaveBeenCalledWith("/tree");
  expect(el.querySelector("[data-term]")?.getAttribute("data-term")).toBe("work");
  await resize(el, "ArrowUp", 260);
  await resize(el, "Home", 140);
  await resize(el, "ArrowDown", 140);
  await act(() => root.render(<TerminalView id="work" />));
  await act(async () => el.querySelector<HTMLButtonElement>('[title="Split left/right"]')!.click());
  expect(spy).toHaveBeenCalledTimes(2);
  expect(el.querySelector('[data-term="main"]')).toBeNull();
  expect(el.querySelector('[data-term="second"]')).toBeTruthy();
  await act(() => root.unmount());
  spy.mockRestore();
  vi.unstubAllGlobals();
});
