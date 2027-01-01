import { describe, expect, it } from "vitest";
import type { Branches, Settings } from "../lib/ipc";
import { baseRows, insertText, parseChoices, projectPermissionMode, proposedBranch, settingsForProject, taskDefault, teamChoice, templatesFor, withChoices, withTemplate } from "./task";

const branches: Branches = { all: ["old", "feat/x", "main", "other"], current: "feat/x", default: "main", older: ["old"] };

describe("new task", () => {
  it("names the branch after the first line, the issue or the terminal", () => {
    expect(proposedBranch("Show the reset time\nmore", undefined, false)).toBe("");
    expect(proposedBranch("", undefined, false)).toBe("");
    expect(proposedBranch("#12 No reset time\n\nbody", { number: 12, url: "" }, false)).toBe("issue-12-no-reset-time");
    expect(proposedBranch("ignored", undefined, true)).toBe("terminal");
  });

  it("puts the main branch first and older ones apart", () => {
    const { top, older } = baseRows(branches, "", "main");
    expect(top).toEqual([{ name: "main", note: "default" }, { name: "feat/x", note: "checked out" }, { name: "other", note: "" }]);
    expect(older).toEqual([{ name: "old", note: "" }]);
  });

  it("keeps the picked branch in sight and searches the older ones", () => {
    expect(baseRows(branches, "", "old").top.map((r) => r.name)).toContain("old");
    expect(baseRows(branches, "OL", "main").older.map((r) => r.name)).toEqual(["old"]);
  });
});

describe("remembered choices", () => {
  const defaults = { who: "claude", model: "", effort: "", mode: "one", worktree: true, unchecked: [] };
  const saved = withChoices(null, "/a", { who: "bot:ada", model: "opus", effort: "high", mode: "coordinate", worktree: false, unchecked: ["bo"] });

  it("gives a project back what it was left with", () => {
    expect(parseChoices(saved, "/a", "claude", ["ada"])).toEqual({ who: "bot:ada", model: "opus", effort: "high", mode: "coordinate", worktree: false, unchecked: ["bo"] });
    expect(parseChoices(saved, "/b", "codex", ["ada"])).toEqual({ ...defaults, who: "codex" });
  });

  it("keeps what a later change does not name", () => {
    const raced = withChoices(saved, "/a", { mode: "race" });
    expect(parseChoices(raced, "/a", "claude", ["ada"])).toMatchObject({ who: "bot:ada", mode: "race", unchecked: ["bo"] });
  });

  it("drops a deleted bot with its model and effort", () => {
    expect(parseChoices(saved, "/a", "claude", [])).toMatchObject({ who: "claude", model: "", effort: "", mode: "coordinate" });
  });

  it("survives bad data", () => {
    for (const bad of [null, "", "{", "null", "[1]", '{"/a":7}', '{"/a":{"who":"shell","mode":"x","worktree":"no","unchecked":"bo"}}']) {
      expect(parseChoices(bad, "/a", "claude", [])).toEqual(defaults);
    }
    expect(parseChoices('{"/a":{"who":"codex","effort":"not a level","model":3,"unchecked":[1,"bo"]}}', "/a", "claude", [])).toEqual({ ...defaults, who: "codex", unchecked: ["bo"] });
    expect(parseChoices("{}", "constructor", "claude", [])).toEqual(defaults);
  });
});

describe("team", () => {
  it("leaves out the coordinator and the unchecked, and takes a new bot in", () => {
    expect(teamChoice(["ada", "bo", "new"], "bot:ada", ["bo"])).toEqual({ team: ["new"], no_bots: false });
  });

  it("tells nobody checked from nobody to check", () => {
    expect(teamChoice(["ada"], "claude", ["ada"])).toEqual({ team: [], no_bots: true });
    expect(teamChoice(["ada"], "bot:ada", [])).toEqual({ team: [], no_bots: false });
    expect(teamChoice([], "claude", ["gone"])).toEqual({ team: [], no_bots: false });
  });
});

describe("templates", () => {
  const list = [
    { name: "all", text: "1", project: null },
    { name: "here", text: "2", project: "/a" },
    { name: "there", text: "3", project: "/b" },
  ];

  it("offers a project its own and the global ones", () => {
    expect(templatesFor(list, "/a").map((t) => t.name)).toEqual(["all", "here"]);
  });

  it("replaces one of the same name and scope only", () => {
    expect(withTemplate(list, { name: "here", text: "new", project: "/a" })).toHaveLength(3);
    expect(withTemplate(list, { name: "here", text: "new", project: null })).toHaveLength(4);
  });

  it("inserts at the cursor without erasing", () => {
    expect(insertText("", 0, "T")).toEqual({ text: "T", cursor: 1 });
    expect(insertText("ab", 1, "T")).toEqual({ text: "a\nT\nb", cursor: 3 });
    expect(insertText("a\n\nb", 2, "T")).toEqual({ text: "a\nT\nb", cursor: 3 });
  });

  it("preserves custom provider choices and models", () => {
    const saved = withChoices(null, "/repo", { who: "custom:openrouter", model: "xai/grok-4" });
    const removed = parseChoices(saved, "/repo", "claude", []);
    expect([removed.who, removed.model]).toEqual(["claude", ""]);
    const parsed = parseChoices(saved, "/repo", "claude", [], ["openrouter"]);
    expect(parsed.who).toBe("custom:openrouter");
    expect(parsed.model).toBe("xai/grok-4");
  });
});

describe("project-scoped settings", () => {
  const baseSettings: Settings = {
    default_agent: "claude",
    default_custom_agent: null,
    custom_default_model: null,
    claude: { model: "sonnet", effort: "medium" },
    codex: { model: "gpt-5", effort: "low" },
    opencode: { model: null, effort: null },
    antigravity: { model: null, effort: null },
    notifications: { needs_you: true, done: false },
    shortcuts: {},
    worktrees_dir: "/global/trees",
    editor: {
      open_command: null, server_path: null, font_family: null, font_size: 13,
      tab_size: 2, insert_spaces: true, word_wrap: false, relative_line_numbers: false,
      format_on_save: false, vim_mode: false, imported_from: null,
    },
    cheap_explore: true,
    project_names: {},
    prices: {},
    saving: {
      enabled: false,
      claude: { model: "haiku", effort: "low" },
      codex: { model: "gpt-6-luna", effort: "low" },
      opencode: { model: null, effort: null },
      antigravity: { model: null, effort: "low" },
      max_thread_messages: 10,
      max_live_agents: 4,
      brief: true,
    },
    auto_fix: { enabled: false, minutes: 3 },
    workers: { waiting_minutes: 10, quiet_minutes: 30, claude: { model: null, effort: null }, codex: { model: null, effort: null } },
    providers: {
      codex: { enabled: true, display_name: null, show_in_usage: true, command: "/usr/bin/codex", config_dir: null, args: ["--base"], env: { BASE: "1" } },
    },
    project_overrides: {
      "/repo/a": {
        default_agent: "codex",
        permission_mode: "accept-edits",
        codex: { model: "gpt-5-pro", effort: null },
        saving_enabled: true,
        auto_fix_enabled: true,
        providers: {
          codex: { args: ["--proj"], env: { PROJ: "2" } },
        },
      },
    },
  };

  it("inherits unset fields from global settings and merges provider overrides", () => {
    const resolved = settingsForProject(baseSettings, "/repo/a");
    expect(taskDefault(resolved, [])).toBe("codex");
    expect(resolved.codex).toEqual({ model: "gpt-5-pro", effort: "low" });
    expect(resolved.claude).toEqual({ model: "sonnet", effort: "medium" });
    expect(resolved.saving.enabled).toBe(true);
    expect(resolved.auto_fix.enabled).toBe(true);
    expect(resolved.worktrees_dir).toBe("/global/trees");
    expect(resolved.providers?.codex?.command).toBe("/usr/bin/codex");
    expect(resolved.providers?.codex?.args).toEqual(["--base", "--proj"]);
    expect(resolved.providers?.codex?.env).toEqual({ BASE: "1", PROJ: "2" });
    expect(projectPermissionMode(baseSettings, "/repo/a", "codex")).toBe("accept-edits");
    expect(projectPermissionMode(baseSettings, "/repo/a", "opencode")).toBe("default");
    expect(settingsForProject(baseSettings, "/repo/other")).toBe(baseSettings);
  });
});
