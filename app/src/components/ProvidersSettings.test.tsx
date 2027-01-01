// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api } from "../lib/ipc";
import { useApp } from "../store/app";
import { ProvidersSettings } from "./ProvidersSettings";

vi.mock("./ModelPicker", () => ({ ModelChip: () => null, useCatalog: () => undefined }));

it("preserves the first command across refresh and updates the actual account directory", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(api, "checkTools").mockResolvedValue([]);
  const save = vi.fn().mockResolvedValue(undefined);
  const el = document.createElement("div");
  const root = createRoot(el);
  const settings = { ...useApp.getState().settings, providers: {}, accounts: [
    { id: "work", label: "Work", provider: "codex" as const, config_dir: "/old" }
  ] };
  const render = (hit: string | null = null) => act(async () => root.render(
    <ProvidersSettings settings={{ ...settings }} save={save} hit={hit} />));
  const edit = async (placeholder: string, value: string) => {
    const field = el.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await render();
    await act(() => { field.dispatchEvent(new Event("focusout", { bubbles: true })); });
  };
  await render();
  await edit("codex", "/local tools/codex");
  expect(save.mock.calls.at(-1)?.[0].providers.codex.command).toBe("/local tools/codex");
  await edit("--verbose", '--config "/local tools/profile"');
  expect(save.mock.calls.at(-1)?.[0].providers.codex.args).toEqual(["--config", "/local tools/profile"]);
  await render("accounts");
  await edit("/old", "/new folder");
  expect(save.mock.calls.at(-1)?.[0].accounts[0].config_dir).toBe("/new folder");
  save.mockResolvedValueOnce(false);
  await act(async () => el.querySelector<HTMLButtonElement>(".prov-shell button[aria-label=Delete]")!.click());
  expect(el.querySelector('input[placeholder="/old"]')).not.toBeNull();
  expect(save.mock.calls.at(-1)?.[0].accounts).toEqual([]);
  await act(() => useApp.setState({ settings: { ...settings, language: "pt-BR" } }));
  expect(el.textContent).toContain("Pasta da conta");
  expect(el.textContent).toContain("Mostrar em Uso");

  const diagSpy = vi.spyOn(api, "diagnoseProvider").mockResolvedValue({
    provider: "codex",
    account: null,
    enabled: true,
    command: "codex",
    resolved_path: "/usr/bin/codex",
    config_dir: null,
    config_dir_exists: false,
    version: "codex 1.0",
    latency_ms: 14,
    auth_ok: false,
    catalog_source: "built_in",
    catalog_count: 3,
    issues: ["Provider credentials were not detected for this profile."],
    suggestions: ["Use Sign in or add an API key in Environment variables / Secrets."],
  });
  const diagBtn = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.includes("Diagnosticar"))!;
  await act(async () => { diagBtn.click(); });
  expect(diagSpy).toHaveBeenCalled();
  expect(el.textContent).toContain("/usr/bin/codex");
  expect(el.textContent).toContain("É preciso entrar");
  diagSpy.mockRestore();

  await act(() => root.unmount());
  vi.unstubAllGlobals();
});
