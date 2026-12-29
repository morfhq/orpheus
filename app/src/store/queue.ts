// The rules of the "Your turn" queue and of the files viewed in a diff, without React.

/**
 * The item after `current`, wrapping around. `before` is the order while `current`
 * was still in it, so that an item that is gone is followed by the one after it.
 */
export function nextItem(before: string[], now: string[], current: string | undefined): string | undefined {
  const order = current && now.includes(current) ? now : before;
  const at = current ? order.indexOf(current) : -1;
  for (let step = 1; at >= 0 && step < order.length; step++) {
    const id = order[(at + step) % order.length];
    if (now.includes(id)) return id;
  }
  return now.find((id) => id !== current) ?? (current && now.includes(current) ? current : undefined);
}

/** How long a new item ignores answer keys, so a repeated key never answers the wrong question. */
export const ANSWER_DELAY = 400;

export const answerKeyAllowed = (repeat: boolean, shownAt: number, now: number) => !repeat && now - shownAt >= ANSWER_DELAY;

/** The patch's text per file, to tell whether a file changed since it was viewed. */
export function splitPatch(patch: string): Map<string, string> {
  return new Map(
    patch.split(/^(?=diff --git )/m).flatMap((part) => {
      const path = /^diff --git a\/.* b\/(.*)$/m.exec(part)?.[1];
      return path ? [[path, part.trimEnd()] as const] : [];
    }),
  );
}

/** The viewed files (path to the patch text seen) whose diff is still the same. */
export function stillViewed(viewed: Record<string, string>, patches: Map<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(viewed).filter(([path, text]) => (patches.get(path) ?? "") === text));
}

/** The next file not viewed after `current`, wrapping around; `current` when there is none. */
export function nextUnviewed(paths: string[], viewed: Record<string, string>, current: string): string {
  const at = paths.indexOf(current);
  return [...paths.slice(at + 1), ...paths.slice(0, at)].find((path) => !(path in viewed)) ?? current;
}
