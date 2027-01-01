// @vitest-environment jsdom
import { ask } from "@tauri-apps/plugin-dialog";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { type Agent, api } from "../lib/ipc";
import { useApp } from "../store/app";
import { Items, Scroll } from "./ChatView";
import { TurnHistory } from "../components/TurnHistory";
import { ThreadActions } from "../components/ThreadActions";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));

it("shows Portuguese message actions and explains which changes a restore would replace", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  const settings = useApp.getState().settings;
  const agent = { id: "agent", kind: "codex", state: "exited", project: "/repo", worktree: "/repo-worktree" } as Agent;
  useApp.setState({ settings: { ...settings, language: "pt-BR" } });
  vi.spyOn(api, "turns").mockResolvedValue([{ id: 1, prompt: "demo", created: 1, complete: true }]);
  vi.spyOn(api, "turnDiff").mockResolvedValue("+edit");
  const restore = vi.spyOn(api, "restoreTurn").mockResolvedValue("ref");
  vi.mocked(ask).mockResolvedValue(false);
  try {
    await act(() => root.render(<>
      <Items items={[{type: "user", id: "message", text: "demo"}]} subagents={[]} cwd="/repo" live={false}
        onDiff={vi.fn()} onOpen={vi.fn()} onQuote={vi.fn()} onReplay={vi.fn()} />
      <ThreadActions agent={agent} /><TurnHistory agent={agent} />
    </>));
    expect(Array.from(el.querySelectorAll(".message-actions button"), b => b.textContent))
      .toEqual(["Citar", "Editar a partir daqui", "Tentar de novo"]);
    expect(el.querySelector('[aria-label="Continuar conversa"]')).toBeTruthy();
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Histórico de interações"]')!.click());
    const button = document.querySelector<HTMLButtonElement>(".dialog .danger")!;
    expect(button.textContent).toBe("Restaurar arquivos");
    await act(async () => button.click());
    expect(ask).toHaveBeenCalledWith(expect.stringContaining("inclusive edições manuais"), { kind: "warning" });
    expect(restore).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    el.remove();
    useApp.setState({ settings });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("keeps the latest approval in view as the queue expands, unless reading earlier messages", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let resized!: () => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resized = callback; }
    observe() {}
    disconnect() {}
  });
  const el = document.createElement("div");
  const root = createRoot(el);
  try {
    await act(() => root.render(<Scroll follow={[]}>Approve?</Scroll>));
    const viewport = el.querySelector<HTMLElement>(".chat-scroll")!;
    Object.defineProperties(viewport, { clientHeight: { value: 200 }, scrollHeight: { value: 800 } });
    resized();
    expect(viewport.scrollTop).toBe(800);
    viewport.scrollTop = 100;
    await act(() => { viewport.dispatchEvent(new Event("scroll")); });
    resized();
    expect(viewport.scrollTop).toBe(100);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
