// What the two cards of the board share.
import { useT } from "../i18n/useT";
import type { Agent } from "../lib/ipc";
import { useApp } from "../store/app";
import { canResume, contextIsFull } from "../store/board";
import { AgentRow } from "./AgentRow";

export const sameAgents = (a: Agent[], b: Agent[]) => a.length === b.length && a.every((agent, i) => agent === b[i]);

const contextNeedsUser = (a: Agent) => contextIsFull(a) && a.state !== "exited";

/** A worker or runner that a short card may not fold away. */
export const needsUser = (a: Agent) => a.state === "needs_you" || a.setup === "failed" || contextNeedsUser(a);

export function FlaggedRow({ agent, label, now }: { agent: Agent; label?: string; now: number }) {
  const t = useT();
  return (
    <>
      <AgentRow agent={agent} label={label} now={now} />
      {agent.setup === "failed" && <span className="err">{t.card.setupFailed}</span>}
      {contextNeedsUser(agent) && <span className="meta">{t.card.contextFull(agent.context_percent ?? 0)}</span>}
      {canResume(agent) && (
        <div className="lift row">
          <button className="btn sm" onClick={() => void useApp.getState().resume(agent.id)}>{t.common.resume}</button>
        </div>
      )}
    </>
  );
}
