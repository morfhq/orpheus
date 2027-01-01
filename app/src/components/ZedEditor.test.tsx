// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ask } from "@tauri-apps/plugin-dialog";
import { type Agent, api } from "../lib/ipc";
import { ownsEditorKeys } from "../store/shortcuts";
import { fileLinks } from "./FileLinks";
import { useApp } from "../store/app";
import { focusWorkspaceEditor } from "./EditorView";
import { ZedEditor } from "./ZedEditor";

vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));
vi.mock("./CodeEditor", () => ({
  CodeEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) =>
    <input value={value} onInput={(e) => onChange(e.currentTarget.value)} readOnly />,
}));

let el: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let agent: Agent;
let seq = 0;
const tree = { root: "/repo", tools_allowed: true, files: [{ path: "a.ts", status: "M" }], branch: null, truncated: false };
const file = { path: "a.ts", content: "disk", binary: false, size: 4, revision: "r1" };
const input = () => el.querySelector("input[readonly]") as HTMLInputElement;
const type = (value: string) => act(() => {
  input().value = value;
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const save = () => act(() => { el.querySelector(".zed-shell")!.dispatchEvent(
  new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })); });
const mount = () => act(async () => { root.render(<ZedEditor agent={agent} active />); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  el = document.createElement("div");
  root = createRoot(el);
  agent = { id: String(++seq), cwd: "/repo" } as Agent;
  vi.spyOn(api, "editorTree").mockResolvedValue(tree);
  vi.spyOn(api, "editorRead").mockResolvedValue(file);
  vi.spyOn(api, "editorLint").mockResolvedValue({ tool: null, diagnostics: [] });
  vi.spyOn(api, "editorWrite").mockResolvedValue({ ...file, revision: "r3" });
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("serializes writes and keeps edits typed while saving", async () => {
  let finish!: () => void;
  vi.mocked(api.editorWrite).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ...file, revision: "r2" });
  }));
  await mount();
  await save();
  expect(api.editorWrite).not.toHaveBeenCalled();
  await type("first");
  await save();
  await type("second");
  await save();
  expect(api.editorWrite).toHaveBeenCalledTimes(1);
  await type("third");
  await act(async () => finish());
  expect(input().value).toBe("third");
  expect(api.editorWrite).toHaveBeenLastCalledWith(agent.id, "a.ts", "third", "r2");
});

it("retains dirty buffers across navigation, cancellation and delayed formatting", async () => {
  let finish!: () => void;
  vi.spyOn(api, "editorFormat").mockImplementation(() => new Promise(resolve => {
    finish = () => resolve({ formatted: true, content: "stale", tool: null });
  }));
  await mount();
  await act(() => el.querySelector<HTMLButtonElement>('[title="Format buffer"]')!.click());
  await type("dirty");
  await act(async () => finish());
  await act(() => root.render(null));
  await mount();
  vi.mocked(ask).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const close = () => act(async () => el.querySelector<HTMLButtonElement>(".zed-tab-close")!.click());
  await close();
  expect(input().value).toBe("dirty");
  await close();
  expect(input()).toBeNull();
  const editable = document.createElement("div");
  editable.setAttribute("contenteditable", "true");
  expect(ownsEditorKeys(editable.appendChild(document.createElement("span")))).toBe(true);
});

it("does not save a failed read", async () => {
  vi.mocked(api.editorRead).mockRejectedValue(new Error("unreadable"));
  await mount();
  await save();
  expect(api.editorWrite).not.toHaveBeenCalled();
});

it("keeps the explicit target when the modified-file list arrives later", async () => {
  let finish!: () => void;
  vi.mocked(api.editorTree).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve(tree);
  }));
  useApp.getState().openInBuiltInEditor(agent.id, "target.ts");
  await mount();
  await act(async () => finish());
  expect(api.editorRead).toHaveBeenCalledExactlyOnceWith(agent.id, "target.ts");
  expect(fileLinks("/repo", "see /repo/src/test.ts:12:8 or ../other.ts:5", "/repo/tool.py"))
    .toEqual([["tool.py", { path: "tool.py" }], ["src/test.ts:12:8", { path: "src/test.ts", line: 12, col: 8 }]]);
});

it("does not request process diagnostics before the workspace is approved", async () => {
  vi.mocked(api.editorTree).mockResolvedValue({ ...tree, tools_allowed: false });
  await mount();
  expect(input().value).toBe("disk");
  expect(api.editorLint).not.toHaveBeenCalled();
  expect(el.querySelector<HTMLButtonElement>('[title="Format buffer"]')!.disabled).toBe(true);
});

it("keeps a later change dirty after the only submitted save resolves", async () => {
  let finish!: () => void;
  vi.mocked(api.editorWrite).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ...file, revision: "r2" });
  }));
  await mount();
  await type("first");
  await save();
  await type("later change");
  await act(async () => finish());
  expect(input().value).toBe("later change");
  expect(api.editorWrite).toHaveBeenCalledTimes(1);
  await save();
  expect(api.editorWrite).toHaveBeenLastCalledWith(agent.id, "a.ts", "later change", "r2");
});

it("drops a late formatter response for a closed and reopened tab", async () => {
  let finish!: () => void;
  vi.spyOn(api, "editorFormat").mockImplementation(() => new Promise(resolve => {
    finish = () => resolve({ formatted: true, content: "stale", tool: null });
  }));
  await mount();
  await act(() => el.querySelector<HTMLButtonElement>('[title="Format buffer"]')!.click());
  await act(async () => el.querySelector<HTMLButtonElement>(".zed-tab-close")!.click());
  vi.mocked(api.editorRead).mockResolvedValueOnce({ ...file, content: "new" });
  await act(async () => el.querySelector<HTMLButtonElement>(".zed-tree-btn")!.click());
  await act(async () => finish());
  expect(input().value).toBe("new");
});

it("keeps edits made during a confirmed reload", async () => {
  await mount();
  await type("dirty");
  vi.mocked(ask).mockResolvedValueOnce(true);
  let finish!: () => void;
  vi.mocked(api.editorRead).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve(file);
  }));
  const reload = Array.from(el.querySelectorAll("button")).find(b => b.textContent?.includes("Reload"));
  await act(async () => reload!.click());
  await type("after confirmation");
  await act(async () => finish());
  expect(input().value).toBe("after confirmation");
});

it("keeps an explicit target while its contents load after the tree", async () => {
  let finish!: () => void;
  vi.mocked(api.editorRead).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ...file, path: "target.ts" });
  }));
  useApp.getState().openInBuiltInEditor(agent.id, "target.ts");
  await mount();
  expect(api.editorRead).toHaveBeenCalledExactlyOnceWith(agent.id, "target.ts");
  await act(async () => finish());
  expect(input().value).toBe("disk");
  expect(useApp.getState().editorTarget).toBeNull();
});

it("blocks a rename onto a dirty destination tab", async () => {
  vi.mocked(api.editorTree).mockResolvedValue({ ...tree, files: [...tree.files, { path: "b.ts", status: null }] });
  const rename = vi.spyOn(api, "editorRename").mockResolvedValue();
  const fail = vi.spyOn(useApp.getState(), "fail").mockImplementation(() => {});
  await mount();
  await type("unsaved");
  await act(() => el.querySelectorAll<HTMLButtonElement>('[title="Rename"]')[1]!.click());
  const field = el.querySelector<HTMLInputElement>(".zed-tree-list input")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "a.ts");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(rename).not.toHaveBeenCalled();
  expect(fail).toHaveBeenCalledOnce();
  expect(input().value).toBe("unsaved");
});

it("retains edits made while a confirmed delete is in flight", async () => {
  let finish!: () => void;
  vi.spyOn(api, "editorDelete").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  vi.mocked(ask).mockResolvedValueOnce(true);
  await mount();
  await act(async () => el.querySelector<HTMLButtonElement>('[title="Delete"]')!.click());
  await type("unsaved");
  await act(async () => finish());
  expect(input().value).toBe("unsaved");
});

it("switches tabs with arrows and keeps Close and file actions separately focusable", async () => {
  document.body.appendChild(el);
  vi.mocked(api.editorTree).mockResolvedValue({ ...tree, files: [...tree.files, { path: "b.ts", status: null }] });
  await mount();
  await act(async () => el.querySelector<HTMLButtonElement>('.zed-tree-btn[title="b.ts"]')!.click());
  const tabs = el.querySelectorAll<HTMLButtonElement>('button[role="tab"]');
  expect(tabs).toHaveLength(2);
  expect(tabs[1].tabIndex).toBe(0);
  tabs[1].focus();
  await act(() => { tabs[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
  expect(document.activeElement).toBe(tabs[0]);
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  expect(tabs[1].tabIndex).toBe(-1);
  expect(tabs[0].querySelector("button")).toBeNull();
  expect(tabs[0].nextElementSibling?.getAttribute("aria-label")).toBe("Close a.ts");
  expect(el.querySelector('[aria-label="Rename b.ts"]')).toBeTruthy();
  el.remove();
});

it("restores focus to the code surface after closing a drawer and skips hidden editors", async () => {
  document.body.appendChild(el);
  await mount();
  const surface = input();
  surface.classList.add("cm-content");
  expect(focusWorkspaceEditor(el)).toBe(true);
  expect(document.activeElement).toBe(surface);
  await act(() => root.render(<ZedEditor agent={agent} active={false} />));
  expect(focusWorkspaceEditor(el)).toBe(false);
  el.remove();
});

it("announces and reveals the chosen Quick Open file, then focuses its tab", async () => {
  document.body.appendChild(el);
  const files = Array.from({length: 30}, (_, i) => ({ path: `file-${i}.ts`, status: null }));
  vi.mocked(api.editorTree).mockResolvedValue({ ...tree, files });
  await mount();
  const key = (node: Element, key: string, ctrlKey = false) => act(async () => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true }));
  });
  const control = el.querySelector<HTMLButtonElement>('[title="Quick Open (Ctrl+P)"]')!;
  control.focus();
  await key(control, "p", true);
  const combo = () => el.querySelector<HTMLInputElement>('[role="combobox"]')!;
  await key(combo(), "Escape");
  expect(document.activeElement).toBe(control);
  await key(control, "p", true);
  const last = el.querySelectorAll<HTMLButtonElement>('[role="option"]')[29];
  const scroll = vi.fn();
  last.scrollIntoView = scroll;
  for (let i = 0; i < 29; i++) await key(combo(), "ArrowDown");
  expect(combo().getAttribute("aria-activedescendant")).toBe(last.id);
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  await key(combo(), "Enter");
  expect(document.activeElement).toBe(el.querySelector('[role="tab"][aria-selected="true"]'));
  expect(document.activeElement?.textContent).toBe(last.textContent);
  el.remove();
});

it("translates file actions and unsaved change indicators in Portuguese", async () => {
  const settings = useApp.getState().settings;
  useApp.setState({ settings: { ...settings, language: "pt-BR" } });
  try {
    await mount();
    await type("edit");
    expect(el.querySelector('[aria-label="Excluir a.ts"]')).toBeTruthy();
    expect(el.querySelector('[title="Salvar arquivo (Ctrl+S)"]')?.textContent).toBe("Salvar");
    expect(el.querySelector('[title="Abertura rápida (Ctrl+P)"]')).toBeTruthy();
    expect(el.textContent).toContain("1 sem salvar");
  } finally {
    await act(() => useApp.setState({ settings }));
  }
});
