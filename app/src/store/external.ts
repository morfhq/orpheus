// The sessions opened outside Orpheus, without React, so it can be tested.
import type { ExternalSession } from "../lib/ipc";

const inside = (folder: string, root: string) => folder === root || folder.startsWith(`${root}/`) || folder.startsWith(`${root}\\`);

/** The project a folder belongs to: the longest root that holds it. */
export function projectOf(folder: string, projects: string[]): string | undefined {
  return projects.filter((p) => inside(folder, p)).sort((a, b) => b.length - a.length)[0];
}

/** The sessions of one project, in the order given. */
export const sessionsIn = (sessions: ExternalSession[], projects: string[], project: string) =>
  sessions.filter((s) => projectOf(s.cwd, projects) === project);
