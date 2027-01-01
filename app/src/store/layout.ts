// How the board and the sidebar were left.

export type Density = "comfortable" | "compact";

export interface Layout {
  /** The Idle column; `null` until the user says, and then the width decides. */
  idle: boolean | null;
  railCollapsed: boolean;
  density: Density;
  /** The sidebar's "More" group. */
  more: boolean;
  /** The sessions listed in the sidebar. */
  sessions: boolean;
}

export const DEFAULT_LAYOUT: Layout = { idle: null, railCollapsed: false, density: "compact", more: false, sessions: true };

/** Below this window width the four columns of the board don't fit. */
export const TIGHT_BOARD = "(max-width: 1289px)";

/** What was stored, with the defaults in place of anything unusable. */
export function parseLayout(stored: string | null): Layout {
  let value: Partial<Record<keyof Layout, unknown>> = {};
  try {
    value = JSON.parse(stored ?? "{}") ?? {};
  } catch {
    // Not JSON: start over.
  }
  return {
    railCollapsed: value.railCollapsed === true,
    idle: typeof value.idle === "boolean" ? value.idle : DEFAULT_LAYOUT.idle,
    density: value.density === "comfortable" ? "comfortable" : DEFAULT_LAYOUT.density,
    more: typeof value.more === "boolean" ? value.more : DEFAULT_LAYOUT.more,
    sessions: typeof value.sessions === "boolean" ? value.sessions : DEFAULT_LAYOUT.sessions,
  };
}

const KEY = "layout";

export function loadLayout(): Layout {
  try {
    return parseLayout(localStorage.getItem(KEY));
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function saveLayout(change: Partial<Layout>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadLayout(), ...change }));
  } catch {
    // Only a convenience.
  }
}
