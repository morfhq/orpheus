// The "/" menu of the chat: what each agent accepts, without React.

import type { AgentKind } from "../lib/ipc";

export type BasicCommand = "clear" | "compact" | "goal" | "init" | "redo" | "undo";

export interface SlashCommand {
  name: string;
  /** A skill's own words; a basic command is described by the interface. */
  description?: string;
}

/** Only commands that need no dialog: the chat could not show one. */
const BASIC: Record<AgentKind, BasicCommand[]> = {
  claude: ["clear", "compact", "goal", "init"],
  opencode: ["compact", "goal", "init", "redo", "undo"],
  antigravity: ["compact", "goal"],
  codex: ["compact", "goal"],
  shell: [],
};

export function commandsOf(kind: AgentKind, skills: SlashCommand[]): SlashCommand[] {
  const basic = BASIC[kind].map((name) => ({ name }));
  const own = skills.filter((s, i) => !BASIC[kind].includes(s.name as BasicCommand) && skills.findIndex((x) => x.name === s.name) === i);
  return [...basic, ...own.map(({ name, description }) => ({ name, description }))];
}

/** The command being typed: a `/` that starts the message, with nothing after the name yet. */
export const slashQuery = (draft: string): string | null => /^\/(\S*)$/.exec(draft)?.[1].toLowerCase() ?? null;

/** The ones that start with what was typed, then the ones that hold it. */
export function filterCommands(commands: SlashCommand[], draft: string): SlashCommand[] {
  const query = slashQuery(draft);
  if (query === null) return [];
  const starts = commands.filter((c) => c.name.toLowerCase().startsWith(query));
  return [...starts, ...commands.filter((c) => !starts.includes(c) && c.name.toLowerCase().includes(query))];
}

export const completed = (command: SlashCommand) => `/${command.name} `;
