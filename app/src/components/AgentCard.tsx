import { Clock, GitBranch, Laptop, Leaf } from "lucide-react";
import { memo } from "react";
import type { Agent } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { canCompact, canResume, checkFailed, columnOf, contextIsFull, elapsed, estimate, modelsUsed, otherMachine, providerOfModel, totalTokens } from "../store/board";
import { api } from "../lib/ipc";
import { AgentIcon } from "./AgentIcon";
import { CheckNote } from "./CheckNote";
import { AgentAvatar } from "./AgentAvatar";
import { AgentRow } from "./AgentRow";
import { FlaggedRow, needsUser, sameAgents } from "./cardParts";
import { showMenu } from "./ContextMenu";
import { agentMenu } from "./menus";
import { LimitNote } from "./LimitNote";
import { CardQuestion } from "./QuestionActions";
import { useProjectName } from "../lib/useProjectName";
import { issueName } from "../store/task";

interface Props {
  agent: Agent;
  now: number;
  workers?: Agent[];
  /** The short card: what is going on in a line, and whatever needs the user. */
  compact?: boolean;
}

/** An event changes one agent: the other cards have nothing to draw again. */
export const AgentCard = memo(Card, (a, b) => a.agent === b.agent && a.now === b.now && a.compact === b.compact && sameAgents(a.workers ?? [], b.workers ?? []));

function Card({ agent, now, workers = [], compact }: Props) {
  const t = useT();
  const pname = useProjectName();
  const open = useApp((s) => s.open);
  const column = columnOf(agent.state);
  const show = () => open({ name: "agent", id: agent.id });
  const time = elapsed(agent.state_since, now);
  const message =
    agent.state === "exited"
      ? `${t.common.exited(agent.exit_code)}.`
      : agent.waiting_on
        ? t.card.waitingFor(agent.waiting_on)
        : agent.last_message;

  const known = useApp((s) => s.prs[agent.id]) ?? !!agent.auto_pr;
  const changed = agent.added > 0 || agent.removed > 0;
  const done = column === "done";
  const review = done && changed && agent.kind !== "shell";
  const pr = !done || !agent.worktree ? null : known ? "view" : changed ? "open" : null;

  const asking = column === "turn" || workers.some((w) => columnOf(w.state) === "turn");
  const reported = workers.filter((w) => w.report).length;
  const deviceName = useApp((s) => s.settings.reach?.device_name);
  const machine = otherMachine(agent, deviceName);
  const models = modelsUsed(agent);

  const who = agent.bot ?? agent.kind;
  const notes = (
    <>
      <LimitNote agents={[agent, ...workers]} now={now} />
      {agent.setup === "failed" && <span className="err">{t.card.setupFailed}</span>}
      {contextIsFull(agent) && agent.state !== "exited" && (
        <span className="meta" title={t.card.contextHint}>{t.card.contextFull(agent.context_percent ?? 0)}</span>
      )}
      {canCompact(agent) && (
        <div className="lift row">
          <button className="btn sm" title={t.chat.compactHint} onClick={() => void api.instruct(agent.id, "/compact").catch((e) => useApp.getState().fail(e, t.chat.notSent))}>
            {t.chat.compact}
          </button>
        </div>
      )}
      {agent.over_spend && <span className="err">{agent.spend_hold ? t.card.overSpendHeld : t.card.overSpend}</span>}
      {(!compact || checkFailed(agent)) && <CheckNote agent={agent} output />}
    </>
  );
  const resume = canResume(agent) && (
    <div className="lift row">
      <button className="btn sm" onClick={() => void useApp.getState().resume(agent.id)}>
        {t.common.resume}
      </button>
    </div>
  );
  const spent = totalTokens(agent.total.tokens) > 0 && (
    <span title={t.card.estimated} className="u-nowrap">{estimate(agent.total)}</span>
  );

  if (compact) {
    const flagged = workers.filter(needsUser);
    return (
      <article className={`card compact ${asking ? "turn" : ""}`} onContextMenu={(e) => showMenu(e, agentMenu(agent))}>
        <button className="stretch ell" onClick={show}>{agent.title || t.common.untitled}</button>
        {agent.question ? <CardQuestion agent={agent} onOpen={show} /> : message && <span className="ell muted">{message}</span>}
        {notes}
        {resume}
        {flagged.map((w) => <FlaggedRow key={w.id} agent={w} label={w.title || t.common.untitled} now={now} />)}
        {/* What doesn't fit wraps out of sight, whole. */}
        <div className="oneline meta">
          <span className="ell">{who} · {pname(agent.project)}{machine ? ` · ${machine}` : ""}{models[0] ? ` · ${models[0]}` : ""} · <span className={column === "turn" ? "tm-turn" : ""}>{time}</span></span>
          {workers.length > 0 && <span className="u-nowrap">{t.card.workers(workers.length, reported)}</span>}
          {agent.branch && <span className="u-nowrap">{agent.branch}</span>}
          {spent}
        </div>
      </article>
    );
  }

  return (
    <article className={`card ${asking ? "turn" : ""}`} onContextMenu={(e) => showMenu(e, agentMenu(agent))}>
      <div className="row">
        <AgentAvatar agent={agent} />
        <span style={{ minWidth: 0 }}>
          <span className="ell" style={{ display: "block", fontSize: 13, fontWeight: 500 }}>
            {who}
          </span>
          <span className="meta ell" style={{ display: "block" }}>{pname(agent.project)}</span>
        </span>
        <span className={`meta ${column === "turn" ? "tm-turn" : ""}`} style={{ marginLeft: "auto", whiteSpace: "nowrap" }}>
          {column === "turn" ? t.time.ago(time) : time}
        </span>
      </div>
      <button className="stretch clamp" onClick={show}>{agent.title || t.common.untitled}</button>
      {agent.question ? (
        <CardQuestion agent={agent} onOpen={show} />
      ) : (
        message && <span className="clamp muted">{message}</span>
      )}
      {notes}
      {(review || pr) && (
        <div className="lift row">
          {review && (
            <button className="btn sm white" onClick={() => open({ name: "agent", id: agent.id, tab: "diff" })}>
              {t.card.reviewDiff}
            </button>
          )}
          {pr && (
            <button
              className={`btn sm ${review ? "" : "white"}`}
              onClick={() => (pr === "view" ? open({ name: "agent", id: agent.id, tab: "pr" }) : useApp.setState({ proposing: agent.id }))}
            >
              {pr === "view" ? t.panel.viewPr : t.card.openPr}
            </button>
          )}
        </div>
      )}
      {resume}
      {workers.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span className="meta">{t.card.workers(workers.length, reported)}</span>
          {workers.map((w) => <AgentRow key={w.id} agent={w} label={w.title || t.common.untitled} now={now} />)}
        </div>
      )}
      <div className="row meta" style={{ paddingTop: 8, borderTop: "1px solid var(--line)", flexWrap: "wrap", rowGap: 4 }}>
        <GitBranch size={12} aria-hidden />
        <span className="ell">{agent.branch ?? t.card.noGit}</span>
        {machine && <span className="row u-nowrap" style={{ gap: 3 }}>
          <Laptop size={11} aria-hidden />
          <span>{machine}</span>
        </span>}
        {models.slice(0, 2).map((m) => (
          <span key={m} className="row u-nowrap" style={{ gap: 3 }}>
            <AgentIcon kind={providerOfModel(m, agent.kind)} size={11} />
            <span>{m}</span>
          </span>
        ))}
        {models.length > 2 && <span className="u-nowrap">+{models.length - 2}</span>}
        {agent.issue && <span className="u-nowrap">{issueName(agent.issue)}</span>}
        <span className="u-push"/>
        {agent.automation && <Clock size={12} role="img" aria-label={t.card.startedBy(agent.automation)} />}
        {agent.saving && <Leaf size={12} role="img" aria-label={t.card.saving} />}
        {spent}
        {(agent.added > 0 || agent.removed > 0) && (
          <span className="u-nowrap">
            <span className="u-done">+{agent.added}</span>{" "}
            <span className="u-del">−{agent.removed}</span>
          </span>
        )}
      </div>
    </article>
  );
}
