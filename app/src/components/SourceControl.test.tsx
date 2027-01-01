// @vitest-environment jsdom
import { ask } from "@tauri-apps/plugin-dialog";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { type Agent, api, type Source } from "../lib/ipc";
import { useApp } from "../store/app";
import { SourceControl } from "./SourceControl";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));

it("stages, unstages, commits, inspects history, and confirms branch switches", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const initial: Source = {
    branch: "main",
    branches: ["main", "topic"],
    upstream: "origin/main",
    changes: [{ path: "a.txt", index: " ", working: "M" }],
    history: [["1234567890abcdef", "Initial commit"]],
    patch: null,
  };
  const staged: Source = {
    ...initial,
    changes: [{ path: "a.txt", index: "M", working: " " }],
  };
  const committed: Source = {
    ...initial,
    changes: [],
    history: [["abcdef1234567890", "feat: update a"], ...initial.history],
  };
  const shown: Source = { ...committed, patch: "+updated\n" };
  const switched: Source = { ...committed, branch: "topic", upstream: null };

  const source = vi
    .spyOn(api, "source")
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(staged)
    .mockResolvedValueOnce(committed)
    .mockResolvedValueOnce(shown)
    .mockResolvedValueOnce(switched);
  vi.mocked(ask).mockResolvedValueOnce(false).mockResolvedValueOnce(true);

  const refresh = vi.fn();
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);

  await act(() => root.render(<SourceControl agent={{ id: "task-1", repos: [{ name: "web", branch: "topic", worktree: null }] } as unknown as Agent} refresh={refresh} />));
  const openBtn = el.querySelector("button")!;
  await act(async () => {
    openBtn.click();
  });

  const dialog = document.body.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("a.txt");

  const stageBtn = Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Stage")!;
  await act(async () => {
    stageBtn.click();
  });
  expect(refresh).toHaveBeenCalledTimes(1);

  const input = dialog.querySelector<HTMLInputElement>('input[placeholder="Commit message"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "feat: update a");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const commitBtn = Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Commit staged")!;
  await act(async () => {
    commitBtn.click();
  });
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(input.value).toBe("");

  const historySelect = dialog.querySelector<HTMLSelectElement>('select[aria-label="Commit history"]')!;
  await act(async () => {
    historySelect.value = "abcdef1234567890";
    historySelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(dialog.textContent).toContain("+updated");

  const branchSelect = dialog.querySelector<HTMLSelectElement>('select[aria-label="Local branch"]')!;
  await act(async () => {
    branchSelect.value = "topic";
    branchSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(source).toHaveBeenCalledTimes(4);
  const settings = useApp.getState().settings;
  await act(() => useApp.setState({ settings: { ...settings, language: "pt-BR" } }));
  expect(dialog.textContent).toContain("Controle de versão");
  expect(dialog.querySelector('[aria-label="Mensagem do commit"]')).toBeTruthy();

  await act(async () => {
    branchSelect.value = "topic";
    branchSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(source).toHaveBeenNthCalledWith(5, "task-1", "switch", "topic", "");
  // Another repository of the same task.
  source.mockResolvedValue({ ...initial, branch: "topic" });
  const repo = dialog.querySelector<HTMLSelectElement>('select[aria-label="Repositório"]')!;
  await act(async () => {
    repo.value = "web";
    repo.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(source).toHaveBeenLastCalledWith("task-1", "list", "", "web");
  expect(refresh).toHaveBeenCalledTimes(3);
  expect(ask).toHaveBeenLastCalledWith(expect.stringContaining("As correções automáticas de PR serão desativadas"));
  await act(() => useApp.setState({ settings }));

  await act(() => root.unmount());
  el.remove();
  source.mockRestore();
  vi.unstubAllGlobals();
});
