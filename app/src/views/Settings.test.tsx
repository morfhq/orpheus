// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api, type Settings } from "../lib/ipc";
import { useApp } from "../store/app";
import { OverrideField, SettingsView } from "./Settings";

it("switches between global and project scope and saves project overrides", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const base = useApp.getState().settings;
  const initial: Settings = {
    ...base,
    project_names: { "/repo/alpha": "Alpha" },
    project_overrides: {},
  };
  useApp.setState({
    projects: ["/repo/alpha"],
    filter: null,
    settings: initial,
    view: { name: "settings", page: "agents" },
    customAgents: [],
    bots: [],
  });

  const saveSpy = vi.spyOn(api, "saveSettings").mockImplementation(async (next) => next);
  const toolsSpy = vi.spyOn(api, "checkTools").mockResolvedValue([]);
  const catalogSpy = vi.spyOn(api, "models").mockResolvedValue({
    source: "built_in",
    problem: null,
    default_efforts: [],
    models: [],
  });

  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);

  await act(async () => {
    root.render(<SettingsView />);
  });

  const scopeSelect = el.querySelector<HTMLSelectElement>('select[aria-label="Settings scope"]')!;
  expect(scopeSelect.value).toBe("");
  expect(Array.from(scopeSelect.options).map((o) => o.textContent)).toEqual(["All projects", "Alpha"]);

  await act(async () => {
    scopeSelect.value = "/repo/alpha";
    scopeSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });

  expect(el.textContent).toContain("Default permission mode");
  const page = (name: string) => Array.from(el.querySelectorAll<HTMLButtonElement>(".setnav button")).find(b => b.textContent === name)!.click();
  await act(() => page("Notifications"));
  expect(el.querySelector('[aria-label="Settings scope"]')).toBeNull();
  expect(el.textContent).toContain("Applies to all projects");
  await act(() => page("Providers"));
  expect(el.querySelector<HTMLSelectElement>(".setscope select")!.value).toBe("/repo/alpha");
  const acceptBtn = Array.from(el.querySelectorAll("button")).find((b) => b.textContent === "Accept edits")!;
  await act(async () => {
    acceptBtn.click();
  });

  expect(saveSpy).toHaveBeenCalledTimes(1);
  expect(saveSpy.mock.calls[0][0].project_overrides?.["/repo/alpha"]?.permission_mode).toBe("accept-edits");

  await act(async () => {
    const resetBtn = Array.from(el.querySelectorAll("button")).find((b) => b.textContent === "Reset project overrides")!;
    resetBtn.click();
  });
  expect(saveSpy).toHaveBeenCalledTimes(1);
  expect(document.querySelector(".dialog")?.textContent).toContain("Alpha");
  await act(async () => document.querySelector<HTMLButtonElement>(".dialog .danger")!.click());
  expect(saveSpy.mock.calls[1][0].project_overrides?.["/repo/alpha"]).toBeUndefined();

  await act(() => root.unmount());
  el.remove();
  saveSpy.mockRestore();
  toolsSpy.mockRestore();
  catalogSpy.mockRestore();
  vi.unstubAllGlobals();
});

it("keeps local edits through slow saves and serializes changes to different fields", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useApp.setState({ projects: ["/a", "/b"], filter: "/a", view: { name: "settings", page: "agents" } });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const save = vi.spyOn(api, "saveSettings").mockImplementation(async next => { await waiting; return next; });
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(<SettingsView />));
  const field = (name: string) => el.querySelector<HTMLInputElement>(`[aria-label="codex project ${name}"]`)!;
  const type = (input: HTMLInputElement, text: string) => {
    input.focus();
    for (const char of text) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,input.value + char);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    }
    input.blur();
  };
  await act(async () => type(field("command"), "codex-work"));
  await act(async () => type(field("config dir"), "/tmp/a"));
  expect(field("command").value).toBe("codex-work");
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => release());
  expect(save.mock.calls[1][0].project_overrides?.["/a"].providers?.codex)
    .toMatchObject({ command: "codex-work", config_dir: "/tmp/a" });
  expect(field("config dir").value).toBe("/tmp/a");
  await act(() => useApp.setState({ settings: { ...useApp.getState().settings, default_agent: "codex" } }));
  const permission = el.querySelector('[data-setting="project-permission"]')!;
  expect(permission.textContent).toContain("Read only");
  expect(permission.textContent).not.toContain("Plan");
  const english = useApp.getState().settings;
  const search = (value: string) => {
    const input = el.querySelector<HTMLInputElement>(".setsearch input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => search("permissions"));
  expect(el.querySelector(".hitrow")?.textContent).toContain("Default permission mode");
  await act(() => useApp.setState({ settings: { ...english, language: "pt-BR" } }));
  await act(() => search("permissões"));
  expect(el.querySelector(".hitrow")?.textContent).toContain("Modo de permissão padrão");
  await act(() => el.querySelector<HTMLButtonElement>(".hitrow")!.click());
  expect(el.querySelector('[data-setting="project-permission"]')?.textContent).toContain("Somente leitura");
  expect(el.querySelector('[aria-label="Comando de codex no projeto"]')).toBeTruthy();
  await act(() => useApp.setState({ settings: english }));
  await act(() => root.unmount());
  el.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("retains a failed draft and retries the same value", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  await act(() => root.render(<OverrideField value="" placeholder="default" label="command" onSave={save} />));
  const input = el.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input,"custom");
    input.dispatchEvent(new Event("input",{bubbles:true}));
    input.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"Enter"}));
  });
  expect(input.value).toBe("custom");
  await act(async () => el.querySelector("button")!.click());
  expect(save.mock.calls).toEqual([["custom"], ["custom"]]);
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});
