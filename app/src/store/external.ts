// The sessions opened outside Orpheus, without React, so it can be tested.

const inside = (folder: string, root: string) => folder === root || folder.startsWith(`${root}/`) || folder.startsWith(`${root}\\`);

/** The project a folder belongs to: the longest root that holds it. */
export function projectOf(folder: string, projects: string[]): string | undefined {
  return projects.filter((p) => inside(folder, p)).sort((a, b) => b.length - a.length)[0];
}

/** The most sessions the sidebar lists before "N more". */
export const SIDEBAR_SESSIONS = 5;

/** The name of a folder, whatever the system's separator. */
export const folderOf = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;
