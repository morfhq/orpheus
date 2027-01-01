// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type Agent, type Tool } from "../lib/ipc";
import { defaultProviderConfig } from "../store/settingsUtils";
import { useApp } from "../store/app";
import { availability } from "./Welcome";
import { NewTask } from "./NewTask";
import { scratch } from "../store/board";

vi.mock("../lib/useFileDrop", () => ({ useFileDrop: () => ({}) }));
vi.mock("../components/Sidebar", () => ({
  addProject: async () => { useApp.setState({ projects: ["/new"] }); return "/new"; },
}));

const tools: Tool[] = ["git", "codex"].map(name => ({ name, found: true, version: null, signed_in: null }));
const settings = { ...useApp.getState().settings, codex: { model: "gpt-a", effort: "high" }, project_overrides: {
  "/new": { default_agent: "codex" as const, permission_mode: "accept-edits", providers: { claude: { enabled: false } } }
}};
let el: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const button = (text: string) => Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes(text) || b.ariaLabel === text || b.getAttribute("aria-label") === text)!;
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
  expect(el.textContent).toContain("from main");
  await act(() => type("Inspect this project"));
  await act(() => button("Worktree").click());
  expect(el.textContent).toContain("on develop");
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
  await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.click());
  expect(document.querySelector<HTMLTextAreaElement>(".dialog textarea")!.value).toBe("Keep my draft");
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
  expect(el.textContent).toContain("Checking the branch");
  expect(button("Start task").disabled).toBe(true);
  await act(async () => release());
  expect(el.textContent).toContain("from main");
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
  expect(el.textContent).toContain("1 agent");
  expect(el.querySelector("textarea")!.value).toBe("Check after signing in");
  expect(button("Start task").disabled).toBe(false);
  await act(() => el.querySelector<HTMLButtonElement>(".upick-trigger")!.click());
  expect(document.querySelector(".upick-mid .popfoot")?.textContent).toBe("");
});

it("asks for a model instead of starting one nobody picked", async () => {
  const catalog = { source: "cli" as const, problem: null, default_efforts: [], models: [
    { value: "gpt-a", name: "GPT A", hint: "", efforts: ["low", "high"], default_effort: "low", folded: false },
  ] };
  useApp.setState({ projects: ["/new"], catalogs: { codex: catalog }, settings: { ...settings, codex: { model: null, effort: null } } });
  await act(async () => root.render(<NewTask inline />));
  await act(() => type("Fix the login"));
  expect(el.querySelector(".upick-trigger")!.textContent).toBe("Choose a model");
  await act(async () => button("Start task").click());
  expect(api.createAgent).not.toHaveBeenCalled();
  const panel = document.querySelector(".upick")!;
  expect(panel.textContent).not.toContain("Default");
  await act(() => button("GPT A").click());
  expect(el.querySelector(".upick-trigger")!.textContent).toBe("GPT ALow");
  await act(() => Array.from(panel.querySelectorAll<HTMLButtonElement>(".upick-efforts button")).find(b => b.textContent === "High")!.click());
  await act(async () => button("Start task").click());
  expect(api.createAgent).toHaveBeenCalledWith(expect.objectContaining({ kind: "codex", model: "gpt-a", effort: "high" }));
});

it("starts a chat without a project, which has no branch to choose", async () => {
  scratch.path = "/data/scratch";
  const add = vi.spyOn(api, "addProject").mockImplementation(async (path) => path);
  vi.spyOn(api, "scratch").mockResolvedValue("/data/scratch");
  vi.spyOn(api, "projects").mockResolvedValue(["/data/scratch"]);
  useApp.setState({ settings: { ...settings, default_agent: "codex" } });
  try {
    await act(async () => root.render(<NewTask inline />));
    await act(async () => button("Chat without a project").click());
    expect(add).toHaveBeenCalledWith("/data/scratch");
    expect(el.textContent).toContain("No project");
    expect(el.textContent).not.toContain("Worktree");
    await act(() => type("Plot the sales"));
    await act(async () => button("Start task").click());
    expect(api.createAgent).toHaveBeenCalledWith(expect.objectContaining({ project: "/data/scratch", worktree: false }));
  } finally {
    scratch.path = "";
  }
});

it("sends only the repositories left on", async () => {
  vi.spyOn(api, "projectRepos").mockResolvedValue(["api", "web"].map((name) => ({ name, path: `/new/${name}`, added: false })));
  useApp.setState({ projects: ["/new"], modal: "new" });
  await act(async () => root.render(<NewTask />));
  const box = document.querySelector<HTMLTextAreaElement>(".dialog textarea")!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Rename it");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="switch"]')).find((b) => b.textContent === "web")!.click());
  await act(async () => button("Create task").click());
  expect(api.createAgent).toHaveBeenCalledWith(expect.objectContaining({ repos: ["api"] }));
});
