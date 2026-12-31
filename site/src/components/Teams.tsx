import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useState } from "react";
import apollo from "../../../design/sprites/avatars/apollo.svg";
import ares from "../../../design/sprites/avatars/ares.svg";
import artemis from "../../../design/sprites/avatars/artemis.svg";
import zeus from "../../../design/sprites/avatars/zeus.svg";
import type { Copy } from "../i18n";
import { useScroll } from "../motion";
import { Rich, Section, TEXT } from "./ui";

type State = "waiting" | "working" | "done";

function Node({ img, name, text, state, label }: { img: string; name: string; text: string; state: State; label?: string }) {
  const lit = { waiting: "border-line opacity-55", working: "border-faint", done: "border-done/60" }[state];
  return (
    <div className={`flex items-center gap-3 rounded-md border bg-s2 px-4 py-3 transition duration-300 ${lit}`}>
      <img src={img} alt="" className="size-8 flex-none [image-rendering:pixelated]" />
      <div className="flex min-w-0 flex-col">
        <span className="font-mono text-[13px]">{name}</span>
        <span className="text-[13px] text-faint">{text}</span>
        {label && (
          <span className={`mt-1 flex items-center gap-1.5 font-mono text-[11px] ${state === "done" ? "text-done" : "text-muted"}`}>
            {state === "working" && <span className="spinner" />}
            {state === "done" && "✓"}
            {label}
          </span>
        )}
      </div>
    </div>
  );
}

const WORKERS = [ares, artemis, apollo];

// The scroll plays it: the task goes down (0), everyone works (1, 2), they finish one by
// one (3 to 5) and the coordinator wakes up (6, 7).
const FRAMES = 8;
const DONE_AT = [4, 3, 5];

export function Teams({ t }: { t: Copy }) {
  const { teams } = t;
  const [frame, setFrame] = useState(FRAMES - 1);
  const ref = useScroll<HTMLDivElement>((root) => {
    const go = ({ progress }: { progress: number }) => setFrame(Math.min(FRAMES - 1, Math.floor(progress * FRAMES)));
    ScrollTrigger.create({ trigger: root, start: "top 80%", end: "bottom 45%", onUpdate: go, onRefresh: go });
    return () => setFrame(FRAMES - 1);
  });
  const { work, done } = t.board.columns;

  return (
    <Section
      id="teams"
      title={teams.title}
      intro={
        <>
          <p className={TEXT}>{teams.text}</p>
          {teams.notes.map(([name, text]) => (
            <p key={name} className={TEXT}>
              <b className="font-semibold text-text">{name}</b> <Rich>{text}</Rich>
            </p>
          ))}
        </>
      }
      statue="zeus"
      side="left"
      peek={208}
    >
      <div ref={ref} className="relative flex flex-col items-center rounded-md border border-line bg-s1 px-5 py-8">
        <Node img={zeus} name={teams.coordinator[0]} text={teams.coordinator[1]} state={frame === 0 || frame >= 6 ? "working" : "waiting"} />
        <div className="relative h-7 w-px bg-line2">{frame === 0 && <span className="drop" />}</div>
        <div className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-x-3 border-t border-line2">
          {teams.workers.map(([name, text], i) => {
            const state: State = frame === 0 ? "waiting" : frame >= DONE_AT[i] ? "done" : "working";
            return (
              <div key={i} className="flex flex-col items-center">
                <div className="relative h-5 w-px bg-line2">{frame === 1 && <span className="drop" />}</div>
                <div className="w-full pb-3">
                  <Node img={WORKERS[i]} name={name} text={text} state={state} label={state === "done" ? done : state === "working" ? work : "…"} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Section>
  );
}
