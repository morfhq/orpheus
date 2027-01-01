// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type Agent, type Tool } from "../lib/ipc";
import { defaultProviderConfig } from "../store/settingsUtils";
import { useApp } from "../store/app";
import { availability } from "./Welcome";
import { NewTask } from "./NewTask";

vi.mock("../lib/useFileDrop", () => ({ useFileDrop: () => ({}) }));
vi.mock("../components/Sidebar", () => ({
  addProject: async () => { useApp.setState({ projects: ["/new"] }); return "/new"; },
}));

const tools: Tool[] = ["git", "codex"].map(name => ({ name, found: true, version: null, signed_in: null }));
const settings = { ...useApp.getState().settings, project_overrides: {
  "/new": { default_agent: "codex" as const, permission_mode: "accept-edits", providers: { claude: { enabled: false } } }
}};
let el: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const button = (text: string) => Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes(text))!;
const type = (text: string) => {
  const box = el.querySelector("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  useApp.setState({ settings, projects: [], filter: null, modal: null, view: { name: "home" }, loadModels: vi.fn() });
  vi.spyOn(api, "checkTools").mockResolvedValue(tools);
  vi.spyOn(api, "projectSetup").mockResolvedValue({ setup: null, archive: null, trusted: true });
  vi.spyOn(api, "branches").mockResolvedValue({ default: "main", current: "develop", all: ["main", "develop"], older: [] });
  vi.spyOn(api, "createAgent").mockResolvedValue({ id: "created", kind: "codex" } as Agent);
});
afterEach(async () => {
  await act(() => root.unmount());
  el.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("selects the first folder before launching and displays the actual checkout", async () => {
  await act(async () => root.render(<NewTask inline />));
  expect(el.querySelector("textarea")).toBeNull();
  await act(async () => button("Pick a project folder").click());
  expect(api.createAgent).not.toHaveBeenCalled();
  expect(el.textContent).toContain("New worktree from main");
  expect(el.textContent).toContain("sign-in unchecked");
  await act(() => type("Inspect this project"));
  await act(() => button("Worktree").click());
  expect(el.textContent).toContain("Current checkout · develop");
  await act(async () => button("Start task").click());
  expect(api.createAgent).toHaveBeenCalledWith(expect.objectContaining({
    project: "/new", kind: "codex", worktree: false, base_branch: undefined, permission_mode: "accept-edits",
  }));
  expect(useApp.getState().view).toEqual({ name: "agent", id: "created" });
});

it("preserves the prompt in advanced mode and opens the created task", async () => {
  useApp.setState({ projects: ["/new"] });
  await act(async () => root.render(<NewTask inline />));
  await act(() => type("Keep my draft"));
  await act(() => button("Fix a failing test").click());
  await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.click());
  expect(document.querySelector<HTMLTextAreaElement>(".dialog textarea")!.value).toBe("Keep my draft\n\nFix a failing test");
  await act(async () => button("Create task").click());
  expect(useApp.getState().view).toEqual({ name: "agent", id: "created" });
});

it("keeps unavailable providers out of readiness and treats custom commands separately", () => {
  const config = { ...settings, providers: { codex: { ...defaultProviderConfig(), enabled: false } } };
  expect(availability(config, tools, "codex")).toMatchObject({ installed: 0, blocked: true });
  const missing = [{ ...tools[1], found: false }];
  expect(availability(settings, missing, "codex").blocked).toBe(true);
  expect(availability({ ...settings, providers: { codex: { ...defaultProviderConfig(), command: "/custom" } } }, missing, "codex").blocked).toBe(false);
});

it("waits for the displayed worktree base and sends the same named account from both composers", async () => {
  const account = { id: "work", provider: "codex" as const, label: "Team CLI", config_dir: "/profiles/work" };
  useApp.setState({ settings: { ...settings, accounts: [account] }, projects: ["/new"] });
  let release!: () => void;
  vi.mocked(api.branches).mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve({ default: "main", current: "develop", all: ["main", "develop"], older: [] });
  }));
  vi.mocked(api.createAgent).mockRejectedValue(new Error("Intercepted launch"));
  await act(async () => root.render(<NewTask inline />));
  await act(() => type("Keep my worktree"));
  expect(el.textContent).toContain("Checking the project branch");
  expect(button("Start task").disabled).toBe(true);
  await act(async () => release());
  expect(el.textContent).toContain("New worktree from main");
  await act(() => button("Default account").click());
  await act(() => button("Team CLI").click());
  await act(async () => button("Start task").click());
  expect(api.createAgent).toHaveBeenCalledWith(expect.objectContaining({
    kind: "codex", account: "work", base_branch: "main", worktree: true, prompt: "Keep my worktree",
  }));
  expect(el.querySelector("textarea")!.value).toBe("Keep my worktree");
  await act(() => el.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.click());
  await act(async () => button("Create task").click());
  expect(vi.mocked(api.createAgent).mock.calls[1]).toEqual(vi.mocked(api.createAgent).mock.calls[0]);
  expect(api.branches).toHaveBeenCalledOnce();
});

it("refreshes readiness and the picker together while preserving the original prompt", async () => {
  useApp.setState({ projects: ["/new"] });
  vi.mocked(api.checkTools).mockResolvedValueOnce([tools[0], { ...tools[1], signed_in: false }])
    .mockResolvedValueOnce([tools[0], { ...tools[1], signed_in: true }]);
  await act(async () => root.render(<NewTask inline />));
  await act(() => type("Check after signing in"));
  expect(el.textContent).toContain("Set up a provider");
  expect(button("Start task").disabled).toBe(true);
  await act(async () => button("Check again").click());
  expect(el.textContent).toContain("1 enabled and installed");
  expect(el.querySelector("textarea")!.value).toBe("Check after signing in");
  expect(button("Start task").disabled).toBe(false);
  await act(() => el.querySelector<HTMLButtonElement>(".upick-trigger")!.click());
  expect(document.querySelector(".upick-mid .popfoot")?.textContent).toContain("Ready");
});
