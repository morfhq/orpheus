// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Agent } from "../lib/ipc";
import { useApp } from "../store/app";
import { Sidebar } from "./Sidebar";
import { MenuHost } from "./ContextMenu";

vi.mock("./UpdateButton", () => ({ UpdateButton: () => null }));

it("shows a review without an amber question and localizes the task menu", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  const settings = useApp.getState().settings;
  const agent = { id: "a", project: "/repo", title: "Work", state: "done", kind: "codex",
    added: 2, removed: 1, worktree: "/repo-a", state_since: 10, created_at: 5 } as Agent;
  useApp.setState({ settings: { ...settings, language: "pt-BR" }, projects: [agent.project], agents: { a: agent } });
  try {
    await act(() => root.render(<><Sidebar /><MenuHost /></>));
    const turn = Array.from(el.querySelectorAll("button")).find(b => b.textContent?.includes("Sua vez"))!;
    expect(turn.querySelector(".n")?.textContent).toBe("1");
    expect(turn.querySelector(".turn")).toBeNull();
    await act(() => useApp.setState({ agents: { a: { ...agent, state: "working" } } }));
    expect(el.querySelector(".project")?.textContent).toContain("repo · ativo");
    await act(() => { el.querySelector(".thread-card")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
    expect(document.querySelector(".ctxmenu")?.textContent).toContain("Adiar por 1 hora");
  } finally {
    await act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
