// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api, type Agent } from "../lib/ipc";
import { useApp } from "../store/app";
import { useReferences } from "./References";

it("scrolls to and announces the same file that Enter inserts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const agent = { id: "reference", project: "/repo" } as Agent;
  const files = Array.from({ length: 10 }, (_, i) => ({ path: `file-${i}`, status: null }));
  vi.spyOn(api, "editorTree").mockResolvedValue({ files, root: agent.project, tools_allowed: false, branch: null, truncated: false });
  const scroll = vi.fn();
  const prev = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  function Composer() {
    const field = useRef<HTMLTextAreaElement>(null);
    const refs = useReferences(agent, "@", field, true);
    return <>{refs.menu}<textarea ref={field} {...refs.attributes} defaultValue="@" onFocus={() => refs.move(1)}
      onKeyDown={refs.onKey} /></>;
  }
  try {
    await act(() => root.render(<Composer />));
    const input = el.querySelector("textarea")!;
    await act(async () => input.focus());
    const key = (key: string) => act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    await key("ArrowUp");
    const option = document.getElementById(input.getAttribute("aria-activedescendant")!)!;
    expect(option.textContent).toContain("file-9");
    expect(option.getAttribute("aria-selected")).toBe("true");
    expect(scroll.mock.contexts.at(-1)).toBe(option);
    expect(scroll).toHaveBeenLastCalledWith({ block: "nearest" });
    await key("Enter");
    expect(useApp.getState().chats[agent.id].draft).toBe('"file-9" ');
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  } finally {
    await act(() => root.unmount());
    el.remove();
    HTMLElement.prototype.scrollIntoView = prev;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
