// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useApp } from "../store/app";
import { api } from "../lib/ipc";
import { ToolsAndSecretsSettings } from "./ToolsAndSecretsSettings";

it("renders, creates, and deletes MCP servers, skills, and masked secrets", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const listMcp = vi.spyOn(api, "listMcp").mockResolvedValue([]);
  const listSkills = vi.spyOn(api, "listSkills").mockResolvedValue([]);
  const listSecrets = vi.spyOn(api, "listSecrets").mockResolvedValue([]);
  const saveMcp = vi.spyOn(api, "saveMcp").mockResolvedValue({
    id: "linear",
    name: "Linear",
    transport: "http",
    command: null,
    args: [],
    url: "https://mcp.linear.app",
    env: {},
    headers: { Authorization: "Bearer {{secret:LINEAR_KEY}}" },
    auth_command: null,
    enabled: true,
    project: null,
  });
  const setSecret = vi.spyOn(api, "setSecret").mockResolvedValue({
    name: "LINEAR_KEY",
    description: "Work key",
    scopes: [],
    updated_at: 1,
    hint: "sk-••••9999",
  });

  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);

  await act(async () => {
    root.render(<ToolsAndSecretsSettings hit={null} />);
  });

  const setInput = (selector: string, val: string) => {
    const input = el.querySelector<HTMLInputElement>(selector)!;
    const setter = Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, val);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  await act(async () => {
    setInput('input[aria-label="Secret name"]', "LINEAR_KEY");
    setInput('input[aria-label="Secret value"]', "sk-test-123456789999");
    setInput('input[aria-label="Secret description"]', "Work key");
  });

  listSecrets.mockResolvedValueOnce([]).mockResolvedValueOnce([
    { name: "LINEAR_KEY", description: "Work key", scopes: [], updated_at: 1, hint: "sk-••••9999" },
  ]);

  const secretForm = el.querySelector<HTMLInputElement>('input[aria-label="Secret name"]')!.closest("form")!;
  await act(async () => {
    secretForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(setSecret).toHaveBeenCalledWith("LINEAR_KEY", "sk-test-123456789999", "Work key", []);
  expect(el.textContent).toContain("sk-••••9999");

  await act(async () => {
    const transport = el.querySelector<HTMLSelectElement>('select[aria-label="MCP transport"]')!;
    transport.value = "http";
    transport.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    setInput('input[aria-label="MCP server name"]', "Linear");
    setInput('input[aria-label="MCP URL"]', "https://mcp.linear.app");
    setInput('[data-setting="mcp-servers"] textarea', "Authorization=Bearer {{secret:LINEAR_KEY}}\nauthorization=copy");
  });

  const mcpForm = el.querySelector<HTMLInputElement>('input[aria-label="MCP server name"]')!.closest("form")!;
  expect(mcpForm.querySelector('[role="alert"]')!.textContent).toContain("Duplicate key on line 2");
  expect(mcpForm.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled).toBe(true);
  await act(() => setInput('[data-setting="mcp-servers"] textarea', "Authorization=Bearer {{secret:LINEAR_KEY}}\nX-Client=foo=bar"));
  const headers = { Authorization: "Bearer {{secret:LINEAR_KEY}}", "X-Client": "foo=bar" };
  const existing = { id: "linear", name: "Linear", transport: "http", command: null, args: [],
    url: "https://mcp.linear.app", env: {}, headers, auth_command: null, enabled: false, project: null };
  listMcp.mockResolvedValue([existing, { ...existing, id: "local", project: "/repo", name: "Local" }]);
  await act(async () => {
    mcpForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(saveMcp).toHaveBeenCalledWith(expect.objectContaining({
    name: "Linear",
    transport: "http",
    url: "https://mcp.linear.app",
    headers,
  }));
  expect(el.textContent).not.toContain("Local");
  await act(() => el.querySelector<HTMLButtonElement>('[aria-label="Edit Linear"]')!.click());
  expect(mcpForm.querySelector("textarea")!.value).toBe("Authorization=Bearer {{secret:LINEAR_KEY}}\nX-Client=foo=bar");
  await act(() => setInput('input[aria-label="MCP server name"]', "Renamed"));
  await act(async () => { mcpForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(saveMcp).toHaveBeenLastCalledWith({ ...existing, name: "Renamed" });
  const settings = useApp.getState().settings;
  await act(() => useApp.setState({ settings: { ...settings, language: "pt-BR" } }));
  expect(el.querySelector('[aria-label="Remover Linear"]')).toBeTruthy();
  expect(el.querySelector('[aria-label="Valor do segredo"]')).toBeTruthy();
  expect(el.textContent).toContain("Todos os projetos");
  await act(() => useApp.setState({ settings }));

  await act(() => root.unmount());
  el.remove();
  listMcp.mockRestore();
  listSkills.mockRestore();
  listSecrets.mockRestore();
  saveMcp.mockRestore();
  setSecret.mockRestore();
  vi.unstubAllGlobals();
});

it("clears unsubmitted values when switching from a project to all projects", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(api, "listMcp").mockResolvedValue([]);
  vi.spyOn(api, "listSkills").mockResolvedValue([]);
  vi.spyOn(api, "listSecrets").mockResolvedValue([]);
  const el = document.createElement("div");
  const root = createRoot(el);
  await act(async () => root.render(<ToolsAndSecretsSettings scope="/repo" hit={null} />));
  const field = () => el.querySelector<HTMLInputElement>('[aria-label="Secret value"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), "temporary");
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(field().value).toBe("temporary");
  await act(async () => root.render(<ToolsAndSecretsSettings hit={null} />));
  expect(field().value).toBe("");
  expect(el.textContent).toContain("All projects");
  await act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
