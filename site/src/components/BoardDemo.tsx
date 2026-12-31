import { useEffect, useRef, useState } from "react";
import artemis from "../../../design/sprites/avatars/artemis.svg";
import athena from "../../../design/sprites/avatars/athena.svg";
import hades from "../../../design/sprites/avatars/hades.svg";
import poseidon from "../../../design/sprites/avatars/poseidon.svg";
import type { Copy } from "../i18n";
import { useTick } from "../motion";
import { Filo } from "./Filo";
import { WRAP } from "./ui";

// Where Athena's card goes after each answer.
type Phase = "ask" | "run" | "done" | "deny";
type Column = keyof Copy["board"]["columns"];

const COLUMN_OF: Record<Phase, Column> = { ask: "turn", run: "work", done: "done", deny: "idle" };
const COLUMNS: { id: Column; dot: string; label: string }[] = [
  { id: "turn", dot: "bg-turn", label: "text-turn" },
  { id: "work", dot: "bg-text", label: "text-text" },
  { id: "done", dot: "bg-done", label: "text-text" },
  { id: "idle", dot: "border-[1.5px] border-faint", label: "text-muted" },
];

interface Task {
  who: string;
  img: string;
  project: string;
  title: string;
  note: string;
  branch: string;
  asking?: boolean;
}

export function BoardDemo({ t }: { t: Copy }) {
  const [phase, setPhase] = useState<Phase>("ask");

  useEffect(() => {
    if (phase !== "run") return;
    const timer = setTimeout(() => setPhase("done"), 2600);
    return () => clearTimeout(timer);
  }, [phase]);

  const seconds = useTick(1000, true);

  // On phones there is one column at a time: follow the card.
  const columns = useRef<HTMLDivElement>(null);
  const shown = useRef(phase);
  useEffect(() => {
    if (shown.current === phase) return;
    shown.current = phase;
    const board = columns.current!;
    const column = board.children[COLUMNS.findIndex(({ id }) => id === COLUMN_OF[phase])] as HTMLElement;
    board.scrollTo({ left: column.offsetLeft - board.offsetLeft - 16 });
  }, [phase]);

  const b = t.board;
  const tasks: Record<Column, Task[]> = {
    turn: [],
    work: [{ who: "poseidon", img: poseidon, project: "weather-cli", branch: "cache-forecast", ...b.poseidon }],
    done: [{ who: "artemis", img: artemis, project: "recipe-box", branch: "issue-12-print-layout", ...b.artemis }],
    idle: [{ who: "hades", img: hades, project: "weather-cli", branch: "document-flags", ...b.hades }],
  };
  tasks[COLUMN_OF[phase]].unshift({
    who: "athena",
    img: athena,
    project: "recipe-box",
    branch: "add-recipe-search",
    title: b.athena.title,
    note: b.athena[phase],
    asking: phase === "ask",
  });

  return (
    <section id="board" className={`${WRAP} flex flex-col gap-4 pt-28`}>
      <Filo name={b.mascot} text={b.says[phase]}>
      <div className="overflow-hidden rounded-md border border-line bg-s1">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5">
          <span className="text-lg font-semibold">{b.name}</span>
          <span aria-live="polite" className="font-mono text-xs text-faint max-md:order-last max-md:w-full">
            {b.summary(tasks.turn.length)}
          </span>
          <button type="button" onClick={() => setPhase("ask")} className="ml-auto min-h-11 rounded-md border border-line bg-s2 px-3.5 text-[13px] text-muted hover:text-text">
            {b.restart}
          </button>
        </div>
        <div
          ref={columns}
          className="grid content-start gap-3 p-4 max-md:snap-x max-md:snap-mandatory max-md:scroll-px-4 max-md:auto-cols-[84%] max-md:grid-flow-col max-md:overflow-x-auto max-md:scroll-smooth motion-reduce:scroll-auto md:min-h-[380px] md:grid-cols-2 lg:grid-cols-4"
        >
          {COLUMNS.map((column) => (
            <div key={column.id} className="flex snap-start flex-col gap-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <span className={`size-2 flex-none rounded-full ${column.dot}`} />
                <span className={column.label}>{b.columns[column.id]}</span>
                <span className="font-mono text-xs font-normal text-faint">{tasks[column.id].length}</span>
              </div>
              {tasks[column.id].map((task) => (
                <div
                  key={task.branch}
                  className={`slide flex flex-col gap-2.5 rounded-md border bg-s2 p-3.5 ${task.asking ? "border-turn" : "border-line"}`}
                >
                  <div className="flex items-center gap-2.5">
                    <img src={task.img} alt="" className="size-8 [image-rendering:pixelated]" />
                    <div className="flex flex-col font-mono text-xs">
                      <span>{task.who}</span>
                      <span className="text-faint">{task.project}</span>
                    </div>
                  </div>
                  <p className="text-[15px] leading-snug font-semibold">{task.title}</p>
                  <p className="flex items-center gap-2 text-[13px] text-muted">
                    {column.id === "work" && <span className="spinner" />}
                    {task.note}
                    {column.id === "work" && <span className="ml-auto font-mono text-[11px] text-faint">{seconds}s</span>}
                  </p>
                  {task.asking && (
                    <>
                      <code className="block rounded-md border border-line bg-sunken px-2.5 py-2 font-mono text-xs text-code">npm install minisearch</code>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setPhase("run")} className="min-h-11 flex-1 rounded-md bg-turn font-semibold text-turn-ink">
                          {b.allow}
                        </button>
                        <button type="button" onClick={() => setPhase("deny")} className="min-h-11 flex-1 rounded-md border border-line2 bg-s3">
                          {b.deny}
                        </button>
                      </div>
                    </>
                  )}
                  <p className="border-t border-line pt-2 font-mono text-[11px] text-faint">{task.branch}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      </Filo>
      <p className="text-[13px] text-faint">{b.note}</p>
    </section>
  );
}
