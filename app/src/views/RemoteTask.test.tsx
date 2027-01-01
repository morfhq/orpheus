// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { type Agent, api } from "../lib/ipc";
import { remoteTask } from "../lib/remoteTask";
import { useApp } from "../store/app";
import { RemoteTask } from "./RemoteTask";

vi.mock("../components/Terminal", () => ({ Terminal: () => null }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("opens and sends to the selected host when local and remote tasks share an ID", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const local = { id: "same", kind: "codex", cwd: "/tmp", title: "local" } as Agent;
  useApp.setState({ agents: { same: local }, reachSnapshots: ["one", "two"].map(host => ({
    host_id: host, host_name: host, target: host, projects: [], agents: [{ ...local, title: host }],
    ok: true, error: null,
  })) });
  const call = vi.spyOn(api, "reachRemoteCall").mockResolvedValue({
    reset: false, cursor: null, entries: [{ type: "user", id: "msg", text: "remote transcript" }], subagents: [],
  });
  const el = document.createElement("div");
  const root = createRoot(el);
  await act(async () => root.render(<RemoteTask host="two" id="same" />));
  expect(el.textContent).toContain("remote transcript");
  const box = el.querySelector("textarea")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "continue here");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => root.render(<RemoteTask key="one" host="one" id="same" />));
  expect(el.querySelector("textarea")!.value).toBe("");
  await act(async () => root.render(<RemoteTask key="two" host="two" id="same" />));
  const restored = el.querySelector("textarea")!;
  expect(restored.value).toBe("continue here");
  await act(async () => restored.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(call).toHaveBeenLastCalledWith("two", "instruct", { id: "same", message: "continue here" });
  expect(restored.value).toBe("");
  expect(useApp.getState().agents.same.title).toBe("local");
  await act(() => root.unmount());
});

it("scopes editing and terminal replay to a host and preserves keystroke order", async () => {
  const call = vi.spyOn(api, "reachRemoteCall").mockResolvedValue([3, true, [1, 2, 3]]);
  const a = remoteTask("one", "same", vi.fn());
  const b = remoteTask("two", "same", vi.fn());
  expect(a.key).not.toBe(b.key);
  await a.editor.editorWrite("ignored", "source.ts", "new", "revision");
  expect(call).toHaveBeenCalledWith("one", "editor_write", {
    id: "same", path: "source.ts", content: "new", revision: "revision",
  });
  const sink = vi.fn();
  const sub = await b.terminal.attach("ignored", sink);
  expect(sink).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]));
  await b.terminal.detach(sub);
  await Promise.all(["a", "b"].map(key => b.terminal.input("ignored", key)));
  expect(call.mock.calls.slice(-2)).toEqual(["a", "b"].map(data => ["two", "pty_input", { id: "same", data }]));
});
