// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api, type Settings } from "../lib/ipc";
import { useApp } from "../store/app";
import { SettingsView } from "./Settings";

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
  expect(saveSpy.mock.calls[1][0].project_overrides?.["/repo/alpha"]).toBeUndefined();

  await act(() => root.unmount());
  el.remove();
  saveSpy.mockRestore();
  toolsSpy.mockRestore();
  catalogSpy.mockRestore();
  vi.unstubAllGlobals();
});
