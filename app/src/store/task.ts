// Rules of the new task dialog, without React so they can be tested.
import type { Settings, Branches, IssueRef, Template } from "../lib/ipc";
import { EFFORTS, slugify } from "./board";

export type Mode = "one" | "race" | "coordinate";

/** What the dialog remembers of a project's last task. */
export interface Choices {
  /** `claude`, `codex`, `opencode`, `antigravity`, `shell` (as a default only) or `bot:name`. */
  who: string;
  model: string;
  effort: string;
  mode: Mode;
  worktree: boolean;
  /** The bots left out of a coordinator's team: a new one comes in checked. */
  unchecked: string[];
}

const AGENTS = ["claude", "codex", "opencode", "antigravity"];
const EFFORT_LEVELS = new Set(["", "minimal", "ultra", ...Object.values(EFFORTS).flat()]);

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

function stored(text: string | null): Record<string, unknown> {
  try {
    return record(JSON.parse(text ?? "{}"));
  } catch {
    return {};
  }
}

/** A project's choices, with the defaults in place of anything unusable or of a deleted bot. */
export function parseChoices(text: string | null, project: string, fallback: string, bots: string[], customIds: string[] = [], disabled: string[] = []): Choices {
  const all = stored(text);
  const value = record(Object.hasOwn(all, project) ? all[project] : undefined);
  const who =
    typeof value.who === "string" &&
    !disabled.includes(value.who) &&
    (AGENTS.includes(value.who) || customIds.some(id => value.who === `custom:${id}`) || bots.some((b) => value.who === `bot:${b}`))
      ? value.who
      : undefined;
  return {
    who: who ?? fallback,
    // A model and an effort only mean something with the agent they were picked for.
    model: who && typeof value.model === "string" ? value.model : "",
    effort: who && typeof value.effort === "string" && EFFORT_LEVELS.has(value.effort) ? value.effort : "",
    mode: value.mode === "race" || value.mode === "coordinate" ? value.mode : "one",
    worktree: typeof value.worktree === "boolean" ? value.worktree : true,
    unchecked: Array.isArray(value.unchecked) ? value.unchecked.filter((n): n is string => typeof n === "string") : [],
  };
}

/** The stored text with `change` over what the project had. */
export function withChoices(text: string | null, project: string, change: Partial<Choices>): string {
  const all = stored(text);
  return JSON.stringify({ ...all, [project]: { ...record(all[project]), ...change } });
}

const KEY = "task_choices";

export function loadChoices(project: string, fallback: string, bots: string[], customIds: string[] = [], disabled: string[] = []): Choices {
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    // No storage: the defaults.
  }
  return parseChoices(text, project, fallback, bots, customIds, disabled);
}

export function forgetProvider(id: string) {
  try {
    const all = stored(localStorage.getItem(KEY));
    for (const project of Object.keys(all)) {
      const row = record(all[project]);
      if (row.who === `custom:${id}`) {
        delete row.who;
        delete row.model;
        delete row.effort;
      }
    }
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* Storage is optional. */ }
}

export function taskDefault(settings: Settings, custom: { id: string }[]) {
  const enabled = (key: string) => settings.providers?.[key]?.enabled !== false;
  const id = settings.default_custom_agent;
  if (id && custom.some(c => c.id === id) && enabled(id)) return `custom:${id}`;
  if (enabled(settings.default_agent)) return settings.default_agent;
  return AGENTS.find(enabled) ?? "shell";
}

export function saveChoices(project: string, change: Partial<Choices>): void {
  try {
    localStorage.setItem(KEY, withChoices(localStorage.getItem(KEY), project, change));
  } catch {
    // Only a convenience.
  }
}

/** The team a coordinator starts with. Both empty when there is nobody to choose. */
export function teamChoice(bots: string[], who: string, unchecked: string[]) {
  const others = bots.filter((b) => who !== `bot:${b}`);
  const team = others.filter((b) => !unchecked.includes(b));
  return { team, no_bots: others.length > 0 && team.length === 0 };
}

/** The templates a project offers: its own and the ones for every project. */
export const templatesFor = (templates: Template[], project: string) => templates.filter((t) => !t.project || t.project === project);

/** The list with `next` in it, over one of the same name and scope. */
export function withTemplate(templates: Template[], next: Template): Template[] {
  const same = (t: Template) => t.name === next.name && (t.project || null) === (next.project || null);
  return templates.some(same) ? templates.map((t) => (same(t) ? next : t)) : [...templates, next];
}

/** `insert` at `at`, on lines of its own, without taking anything out. Returns where the cursor goes. */
export function insertText(text: string, at: number, insert: string): { text: string; cursor: number } {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const head = before + (before && !before.endsWith("\n") ? "\n" : "") + insert;
  return { text: head + (after && !after.startsWith("\n") ? "\n" : "") + after, cursor: head.length };
}

/** The branch a new task gets unless another name is typed; empty when the core names it from the task. */
export function proposedBranch(prompt: string, issue: IssueRef | undefined, shell: boolean): string {
  const title = prompt.trim().split("\n")[0];
  if (shell) return "terminal";
  return issue ? `issue-${issue.number}-${slugify(title.replace(`#${issue.number} `, ""))}` : "";
}

export interface BaseRow {
  name: string;
  note: "default" | "checked out" | "";
}

/**
 * The branches to start from: the main one, the checked out one, then the rest.
 * Older ones are apart, except the one already picked.
 */
export function baseRows(branches: Branches, query: string, picked: string) {
  const q = query.trim().toLowerCase();
  const rank = (b: string) => (b === branches.default ? 0 : b === branches.current ? 1 : 2);
  const rows = branches.all
    .filter((b) => b.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b))
    .map((name): BaseRow => ({ name, note: name === branches.default ? "default" : name === branches.current ? "checked out" : "" }));
  const older = new Set(branches.older);
  const apart = (row: BaseRow) => older.has(row.name) && row.name !== picked;
  return { top: rows.filter((r) => !apart(r)), older: rows.filter(apart) };
}
