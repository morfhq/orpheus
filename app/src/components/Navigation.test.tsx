// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Agent } from "../lib/ipc";
import { useApp } from "../store/app";
import { MenuHost, showMenu } from "./ContextMenu";
import { ThreadActions } from "./ThreadActions";

it("returns from settings to the previous task panel and handles an archived task", () => {
  const agent = { id: "a" } as Agent;
  const { open, closeSettings } = useApp.getState();
  useApp.setState({ agents: { a: agent }, view: { name: "agent", id: "a", tab: "preview" } });
  open({ name: "settings" });
  open({ name: "settings", page: "tools" });
  closeSettings();
  expect(useApp.getState().view).toEqual({ name: "agent", id: "a", tab: "preview" });
  open({ name: "settings" });
  useApp.setState({ agents: {} });
  closeSettings();
  expect(useApp.getState().view.name).toBe("board");
});

it("restores keyboard focus on menu dismissal and offers a clickable way out of Continue", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(() => root.render(<><MenuHost/><ThreadActions agent={{id:"a", kind:"codex"} as Agent}/></>));
  const trigger = el.querySelector("button")!;
  trigger.focus();
  await act(() => showMenu(new MouseEvent("contextmenu"), [{ label: "Example", run: vi.fn() }]));
  await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(document.activeElement).toBe(trigger);
  expect(useApp.getState().menu).toBeNull();
  await act(() => trigger.click());
  const close = Array.from(document.querySelectorAll<HTMLButtonElement>(".dialog button")).find(b => b.textContent?.includes("Close"))!;
  await act(() => close.click());
  expect(document.querySelector(".dialog")).toBeNull();
  await act(() => root.unmount());
  el.remove();
  vi.unstubAllGlobals();
});
