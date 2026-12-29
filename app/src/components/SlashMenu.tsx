import { useEffect, useState } from "react";
import { useT } from "../i18n/useT";
import { type Agent, api } from "../lib/ipc";
import { type BasicCommand, commandsOf, completed, filterCommands, type SlashCommand, slashQuery } from "../store/slash";

/**
 * The "/" menu of a composer. The focus stays in the field, which takes the
 * keys first through `onKey` and points at the option with `field`.
 */
export function useSlashMenu(agent: Agent, draft: string, enabled: boolean, write: (draft: string) => void) {
  const typing = enabled && slashQuery(draft) !== null;
  const [skills, setSkills] = useState<SlashCommand[]>([]);
  const [at, setAt] = useState(0);
  /** The draft Esc closed the menu on. */
  const [dismissed, setDismissed] = useState<string>();

  // Asked each time the menu opens: skills come and go while the agent runs.
  useEffect(() => {
    if (!typing || agent.kind !== "claude") return;
    let stale = false;
    api.aiInfo(agent.id).then((info) => !stale && setSkills(info.skills)).catch(() => {});
    return () => {
      stale = true;
    };
  }, [typing, agent.id, agent.kind]);
  useEffect(() => {
    setAt(0);
    if (draft !== dismissed) setDismissed(undefined);
  }, [draft]);

  const items = typing && draft !== dismissed ? filterCommands(commandsOf(agent.kind, skills), draft) : [];
  const open = items.length > 0;
  const selected = Math.min(at, items.length - 1);
  const list = `slash-${agent.id}`;
  const pick = (command: SlashCommand) => write(completed(command));

  /** Whether the key was the menu's. */
  const onKey = (e: { key: string; shiftKey: boolean; preventDefault: () => void }) => {
    if (!open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setAt((selected + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
    else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) pick(items[selected]);
    // Closes the menu and nothing else: the agent goes on.
    else if (e.key === "Escape") setDismissed(draft);
    else return false;
    e.preventDefault();
    return true;
  };

  const field = open
    ? { "aria-haspopup": "listbox" as const, "aria-controls": list, "aria-activedescendant": `${list}-${selected}`, "aria-autocomplete": "list" as const }
    : {};

  return { onKey, field, menu: open && <Menu id={list} items={items} selected={selected} onPick={pick} /> };
}

function Menu({ id, items, selected, onPick }: { id: string; items: SlashCommand[]; selected: number; onPick: (command: SlashCommand) => void }) {
  const t = useT();
  useEffect(() => document.getElementById(`${id}-${selected}`)?.scrollIntoView({ block: "nearest" }), [id, selected]);
  return (
    <div id={id} className="pop slash" role="listbox" aria-label={t.slash.label}>
      {items.map((c, i) => {
        const hint = c.description ?? t.slash[c.name as BasicCommand];
        return (
          <div
            key={c.name}
            id={`${id}-${i}`}
            className="item"
            role="option"
            aria-selected={i === selected}
            title={hint}
            // Before the field loses the focus.
            onMouseDown={(e) => (e.preventDefault(), onPick(c))}
          >
            <span className="name mono">/{c.name}</span>
            <span className="meta ell">{hint}</span>
          </div>
        );
      })}
    </div>
  );
}
