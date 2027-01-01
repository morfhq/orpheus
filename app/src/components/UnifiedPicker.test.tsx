// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useApp } from "../store/app";
import { defaultProviderConfig } from "../store/settingsUtils";
import { forgetProvider, loadChoices, saveChoices, taskDefault } from "../store/task";
import { UnifiedPicker } from "./UnifiedPicker";

vi.mock("./Popover", () => ({
  Popover: ({ children }: { children: (close: () => void) => ReactNode }) => children(() => {}),
}));

it("recovers from a removed custom provider while open and when reopening a project", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const loadModels = vi.fn();
  const settings = { ...useApp.getState().settings, default_agent: "claude" as const,
    default_custom_agent: "old", providers: {
      codex: { ...defaultProviderConfig(), enabled: false },
      claude: { ...defaultProviderConfig(), display_name: "Work CLI" },
    },
  };
  const custom = { id: "old", name: "Old CLI", command: "old", args: [], models: ["basic"],
    env: {}, prompt_flag: null, model_flag: null };
  useApp.setState({ settings, customAgents: [custom], loadModels });
  saveChoices("/repo", { who: "custom:old", model: "basic", effort: "high" });
  try {
    await act(async () => root.render(<UnifiedPicker
      who="custom:old" model="basic" effort="" allowCustom allowBots={false} onChange={vi.fn()} />));
    expect(el.querySelector('[title="Old CLI (old)"]')).not.toBeNull();
    await act(() => useApp.setState({ customAgents: [] }));
    expect(el.querySelector('[title="Old CLI (old)"]')).toBeNull();
    expect(el.querySelector('[title="Codex"]')).toBeNull();
    expect(el.querySelector('[title="Work CLI"]')?.getAttribute("aria-selected")).toBe("true");
    expect(loadModels).toHaveBeenCalledWith("claude", false, undefined);
    const fallback = taskDefault(settings, []);
    expect(loadChoices("/repo", fallback, [])).toMatchObject({ who: "claude", model: "", effort: "" });
    forgetProvider("old");
    expect(loadChoices("/repo", fallback, [], ["old"]).who).toBe("claude");
  } finally {
    await act(() => root.unmount());
    localStorage.removeItem("task_choices");
    vi.unstubAllGlobals();
  }
});

it("uses the chosen project's enabled list in both the rail and quick pick", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const settings = { ...useApp.getState().settings, providers: {},
    project_overrides: { "/a": { providers: { claude: { enabled: false } } } } };
  useApp.setState({ settings, loadModels: vi.fn() });
  const render = (project: string) => root.render(<UnifiedPicker project={project} who="codex" model="" effort="" onChange={vi.fn()} />);
  await act(() => render("/a"));
  expect(el.querySelector('[title="Claude Code"]')).toBeNull();
  await act(() => el.querySelector<HTMLButtonElement>(".upick-tab")!.click());
  expect(el.textContent).not.toContain("Claude Code");
  await act(() => render("/b"));
  expect(el.querySelector('[title="Claude Code"]')).toBeTruthy();
  document.body.appendChild(el);
  const favorite = el.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!;
  favorite.focus();
  await act(() => { favorite.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  const selected = el.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!;
  expect(document.activeElement).toBe(selected);
  expect(selected.getAttribute("aria-label")).toBe("Codex");
  expect(favorite.tabIndex).toBe(-1);
  await act(() => useApp.setState({ settings: { ...settings, codex: { model: "gpt-a", effort: null }, language: "pt-BR" } }));
  expect(el.querySelector('[aria-label="Buscar modelos"]')).toBeTruthy();
  expect(el.textContent).toContain("Raciocínio");
  expect(el.textContent).toContain("Alto");
  el.remove();
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("lists an Antigravity model once and keeps its levels apart", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const row = (value: string, name: string) => ({ value, name, hint: "", efforts: ["low", "medium", "high"], default_effort: "high", folded: false });
  useApp.setState({
    settings: { ...useApp.getState().settings, language: "en", providers: {}, project_overrides: {} },
    loadModels: vi.fn(),
    catalogs: { antigravity: { source: "cli", problem: null, default_efforts: [], models: [row("gemini-helium", "Gemini Helium"), row("gemini-4-hydrogen", "Gemini Hydrogen")] } },
  });
  const onChange = vi.fn();
  // Saved by a version that listed each level as a model.
  await act(() => root.render(<UnifiedPicker who="antigravity" model="gemini-helium-medium" effort="" onChange={onChange} />));
  const texts = (within: string) => Array.from(el.querySelectorAll(`${within} button[data-item]`)).map(b => b.querySelector(".name")!.textContent);
  expect(texts(".upick-list")).toEqual(["Gemini Helium", "Gemini Hydrogen"]);
  expect(texts(".upick-efforts")).toEqual(["Low", "Medium", "High"]);
  const pressed = () => Array.from(el.querySelectorAll('[aria-pressed="true"] .name')).map(e => e.textContent);
  expect(pressed()).toEqual(["Gemini Helium", "Medium"]);
  await act(() => el.querySelectorAll<HTMLButtonElement>(".upick-efforts button")[0].click());
  expect(onChange).toHaveBeenLastCalledWith({ who: "antigravity", model: "gemini-helium", effort: "low" });
  await act(() => el.querySelectorAll<HTMLButtonElement>(".upick-list button")[1].click());
  expect(onChange).toHaveBeenLastCalledWith({ who: "antigravity", model: "gemini-4-hydrogen", effort: "medium" });
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});
