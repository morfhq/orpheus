// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Agent } from "../lib/ipc";
import { useApp } from "../store/app";
import { SplitAgentPane } from "./AgentPanel";

vi.mock("../views/ChatView", () => ({ ChatView: ({ agent }: { agent: Agent }) => <p>{agent.id}</p> }));

it("mounts empty and populated split panes and ignores terminal-only tasks", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const current = { id: "current", kind: "claude" } as Agent;
  const shell = { id: "shell", kind: "shell" } as Agent;
  const next = { id: "next", kind: "codex" } as Agent;
  useApp.setState({ agents: { current, shell } });
  await act(() => root.render(<SplitAgentPane currentId="current" />));
  expect(el.querySelector("select")).toBeNull();
  await act(() => { useApp.setState({ agents: { current, next, shell } }); });
  expect(el.querySelector("p")?.textContent).toBe("next");
  expect(el.querySelectorAll("option")).toHaveLength(1);
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});
