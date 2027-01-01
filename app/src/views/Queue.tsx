import { ChevronLeft, ChevronRight, Eye } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CheckNote } from "../components/CheckNote";
import { Filo } from "../components/Sprite";
import { useT } from "../i18n/useT";
import { api } from "../lib/ipc";
import { useMedia } from "../lib/useMedia";
import { useProjectName } from "../lib/useProjectName";
import { useApp } from "../store/app";
import { elapsed, type QueueItem } from "../store/board";
import { NARROW, type PanelTab } from "../store/panel";
import { answerKeyAllowed } from "../store/queue";
import { acted, goNext, useQueue, waitingIn } from "../store/queueState";
import { actionFor, bindings } from "../store/shortcuts";
import { AgentView } from "./AgentView";
import { RaceView } from "./Race";

/** Everything that waits for the user, one item after another. */
export function QueueView({ id, tab }: { id?: string; tab?: PanelTab }) {
  const t = useT();
  const pname = useProjectName();
  const narrow = useMedia(NARROW);
  const agents = useApp((s) => s.agents);
  const combo = bindings(useApp((s) => s.settings.shortcuts)).skip;
  const handled = useQueue((s) => s.handled);
  const items = waitingIn(agents, handled);
  const at = items.findIndex((i) => i.id === id);
  const item: QueueItem | undefined = items[at];
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  const show = (next: string) => useApp.setState({ view: { name: "queue", id: next } });
  // Pinned, so that a new arrival does not replace what is on screen.
  const first = items[0]?.id;
  useEffect(() => {
    if (!id && first) show(first);
  }, [id, first]);
  const order = items.map((i) => i.id).join();
  useEffect(() => {
    if (item) useQueue.setState({ order: items.map((i) => i.id) });
  }, [order, id]);

  const key = item?.key ?? id;
  const shown = useRef({ key, at: Date.now() });
  if (shown.current.key !== key) shown.current = { key, at: Date.now() };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { modal, settings } = useApp.getState();
      if ((e.target as HTMLElement).dataset.recording !== undefined || actionFor(e, settings.shortcuts) !== "skip") return;
      e.preventDefault();
      e.stopPropagation();
      if (modal || document.querySelector(".scrim")) return;
      if (answerKeyAllowed(e.repeat, shown.current.at, Date.now())) goNext();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  if (!id) {
    return (
      <main className="shell" style={{ alignItems: "center", justifyContent: "center", gap: 12 }}>
        <Filo pose="sleep" scale={3} />
        <strong className="u-bold">{t.queue.empty}</strong>
        <span className="meta">{t.queue.emptyHint}</span>
        <button className="btn sm" onClick={() => useApp.getState().open({ name: "board" })}>{t.palette.goToBoard}</button>
      </main>
    );
  }

  const agent = agents[id];
  // Without an agent or a runner of that race, the task was archived.
  const runner = Object.values(agents).find((a) => a.race === id);
  const race = item?.kind === "race" || (!agent && !!runner);
  const markSeen = () =>
    void Promise.all(item!.ids.map((runner) => api.markSeen(runner)))
      .then(() => acted(item!.agent.id))
      .catch((e) => useApp.getState().fail(e));
  const skip = (
    <button className="btn sm" disabled={!!item && items.length < 2} onClick={goNext}>
      {t.queue.skip}
      {combo && <span className="kbd">{combo}</span>}
    </button>
  );
  const seen = item && item.kind !== "needs" && (
    <button className="btn sm ghost" onClick={markSeen}>
      <Eye size={14} />
      {t.queue.markSeen}
    </button>
  );
  const gone = !item && <span className="meta u-nowrap" role="status">{t.queue.gone}</span>;
  const step = (by: number) => items.length && show(items[(Math.max(at, 0) + by + items.length) % items.length].id);

  return (
    <div className={`queue ${narrow ? "narrow" : ""}`}>
      {narrow ? (
        <div className="queue-bar">
          <button className="btn sm ghost" aria-label={t.queue.previous} disabled={!items.length} onClick={() => step(-1)}>
            <ChevronLeft size={15} />
          </button>
          <span className="meta u-nowrap">{item ? t.queue.position(at + 1, items.length) : t.queue.waiting(items.length)}</span>
          <button className="btn sm ghost" aria-label={t.queue.next} disabled={!items.length} onClick={() => step(1)}>
            <ChevronRight size={15} />
          </button>
          {gone}
          <span className="u-push" />
          {seen}
          {skip}
        </div>
      ) : (
        <nav className="queue-list" aria-label={t.sidebar.yourTurn}>
          <div className="row" style={{ padding: "0 4px" }}>
            <strong className="u-bold">{t.sidebar.yourTurn}</strong>
            <span className="meta u-push">{t.queue.waiting(items.length)}</span>
          </div>
          <div className="queue-items">
            {!item && (
              <div className="queue-item on">
                <span className="ell">{(agent ?? runner)?.title || t.common.untitled}</span>
                {gone}
              </div>
            )}
            {items.map((i) => (
              <button key={i.id} className={`queue-item ${i.id === id ? "on" : ""}`} aria-current={i.id === id ? "true" : undefined} onClick={() => show(i.id)}>
                <span className="row" style={{ gap: 8 }}>
                  <span className={`dot ${i.kind === "needs" ? "turn" : "done"}`} />
                  <span className="ell">{i.agent.title || t.common.untitled}</span>
                </span>
                <span className="meta ell">
                  {i.kind === "race" ? t.queue.runners(i.ids.length) : (i.agent.bot ?? i.agent.kind)} · {pname(i.agent.project)} · {elapsed(i.agent.state_since, now)}
                </span>
                <CheckNote agent={i.agent} />
              </button>
            ))}
          </div>
          {seen}
          {skip}
        </nav>
      )}
      {/* What left the queue keeps its screen. */}
      {race ? (
        <RaceView key={id} race={id} />
      ) : (
        <AgentView key={id} id={id} initialTab={tab ?? (item?.kind === "done" ? "diff" : undefined)} quiet />
      )}
    </div>
  );
}
