import { Flag } from "lucide-react";
import { memo } from "react";
import type { Agent } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { elapsed, type ColumnId } from "../store/board";
import { AgentRow } from "./AgentRow";
import { FlaggedRow, needsUser, sameAgents } from "./cardParts";
import { LimitNote } from "./LimitNote";
import { useProjectName } from "../lib/useProjectName";

interface Props {
  runners: Agent[];
  column: ColumnId;
  now: number;
  compact?: boolean;
}

/** The runners of one race, one row each. */
export const RaceCard = memo(Card, (a, b) => a.column === b.column && a.now === b.now && a.compact === b.compact && sameAgents(a.runners, b.runners));

function Card({ runners, column, now, compact }: Props) {
  const t = useT();
  const pname = useProjectName();
  const open = useApp((s) => s.open);
  const first = runners[0];
  if (compact) {
    const latest = runners.reduce((a, b) => (b.state_since > a.state_since ? b : a));
    return (
      <article className="card compact">
        <button className="stretch ell" onClick={() => open({ name: "race", id: first.race! })}>{first.title || t.common.untitled}</button>
        {latest.last_message && <span className="ell muted">{latest.last_message}</span>}
        <LimitNote agents={runners} now={now} />
        {runners.filter(needsUser).map((a) => <FlaggedRow key={a.id} agent={a} now={now} />)}
        <div className="oneline meta">
          <span className="ell">{t.card.race} · {pname(first.project)} · {elapsed(latest.state_since, now)}</span>
          <span className="u-nowrap">{t.queue.runners(runners.length)}</span>
        </div>
      </article>
    );
  }
  return (
    <article className={`card ${column === "turn" ? "turn" : ""}`}>
      <div className="row meta">
        <Flag size={12} aria-hidden />
        <span className="ell">{t.card.race} · {pname(first.project)}</span>
      </div>
      <span className="clamp" style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.3 }}>{first.title || t.common.untitled}</span>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {runners.map((a) => <AgentRow key={a.id} agent={a} now={now} />)}
      </div>
      <LimitNote agents={runners} now={now} />
      <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={() => open({ name: "race", id: first.race! })}>
        {t.card.compare}
      </button>
    </article>
  );
}
