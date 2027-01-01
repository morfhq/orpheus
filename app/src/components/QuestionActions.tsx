import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { type Agent, type Answer, api } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { answerKeyAllowed } from "../store/queue";
import { acted } from "../store/queueState";
import { actionFor, bindings } from "../store/shortcuts";
import { Markdown } from "./Markdown";

/** How an answer reaches the agent; the local daemon unless said otherwise. */
type Reply = (answer: Answer) => Promise<unknown>;

export function useAnswer(agent: Agent, reply: Reply = (answer) => api.answer(agent.id, answer)) {
  const toast = useApp((s) => s.toast);
  const fail = useApp((s) => s.fail);
  // The question being answered: a second key or click before the first one lands would answer twice.
  const sending = useRef<string>(undefined);
  return (answer: Omit<Answer, "question_id">) => {
    const id = agent.question?.id;
    if (!id || sending.current === id) return;
    sending.current = id;
    reply({ ...answer, question_id: id })
      .then(() => {
        if (answer.release) return;
        toast({ text: texts().question.sent(agent.bot ?? agent.kind) });
        acted(agent.id, id);
      })
      .catch((e) => {
        sending.current = undefined;
        fail(e, texts().question.notSent);
      });
  };
}

/** Question inside the card. Only offers to answer if the whole text fits. */
export function CardQuestion({ agent, onOpen }: { agent: Agent; onOpen: () => void }) {
  const t = useT();
  const q = agent.question!;
  const answer = useAnswer(agent);
  const body = useRef<HTMLPreElement>(null);
  const [fits, setFits] = useState(false);

  useLayoutEffect(() => {
    const el = body.current!;
    const measure = () => {
      el.classList.remove("cut");
      const ok = q.complete && el.scrollHeight <= 74;
      el.classList.toggle("cut", !ok);
      setFits(ok);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [q.id, q.complete]);

  return (
    <div className="q">
      <span>{q.kind === "plan" ? t.question.planReady : q.text}</span>
      <pre ref={body} className="cmd" hidden={!q.detail}>{q.detail}</pre>
      {q.kind === "choice" && fits && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {q.options.map((option, i) => (
            <button key={i} className="btn choice" onClick={() => answer({ choice: i })}>
              {option}
            </button>
          ))}
        </div>
      )}
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {q.kind === "permission" && fits && (
          <>
            <button className="btn sm turn" onClick={() => answer({ allow: true })}>{t.question.allow}</button>
            <button className="btn sm" onClick={() => answer({ allow: false })}>{t.question.deny}</button>
          </>
        )}
        {q.kind === "plan" && fits && (
          <button className="btn sm turn" onClick={() => answer({ allow: true })}>{t.question.approve}</button>
        )}
        <button className="btn sm ghost u-push" onClick={onOpen}>{t.common.open}</button>
      </div>
    </div>
  );
}

/** Question on the agent screen: whole command and keys 1 to 9. */
export function AgentQuestion({ agent, keys, reply }: { agent: Agent; keys: boolean; reply?: Reply }) {
  const t = useT();
  const q = agent.question!;
  const answer = useAnswer(agent, reply);
  /** The free text being written; null while the field is closed. */
  const [note, setNote] = useState<string | null>(null);
  const plan = q.kind === "plan";
  // Changes to a plan need a text: saying no opens the field.
  const refuse = plan ? () => setNote((text) => text ?? "") : () => answer({ allow: false });
  const options =
    q.kind === "choice"
      ? q.options.map((label, i) => ({ label, run: () => answer({ choice: i }) }))
      : [
          ...(q.complete ? [{ label: plan ? t.question.approve : t.question.allow, run: () => answer({ allow: true }) }] : []),
          { label: plan ? t.question.askChanges : t.question.deny, run: refuse },
        ];

  /** The note on its way: no longer something being written. */
  const [sent, setSent] = useState<string>();
  const permission = q.kind === "permission";
  /** Answered by allowing or not, rather than by an option. */
  const yesNo = q.kind !== "choice";
  const sendNote = (e: FormEvent) => {
    e.preventDefault();
    const message = note?.trim();
    if (!message) return;
    setSent(note!);
    answer(yesNo ? { allow: false, message } : { message });
  };

  // No answering by number what is behind the panel.
  const latest = useRef(keys ? options : []);
  latest.current = keys ? options : [];
  // Mounted anew for each question and each item of the queue.
  const shownAt = useRef(Date.now());
  const settings = useApp((s) => s.settings);
  const combos = bindings(settings.shortcuts);
  const decide = useRef<{ allow?: () => void; deny?: () => void }>({});
  decide.current =
    keys && yesNo
      ? { allow: q.complete ? () => answer({ allow: true }) : undefined, deny: refuse }
      : {};
  useLayoutEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).dataset.recording !== undefined) return;
      const action = actionFor(e, useApp.getState().settings.shortcuts);
      if (action !== "allow" && action !== "deny") return;
      e.preventDefault();
      e.stopPropagation();
      if (useApp.getState().modal || document.querySelector(".scrim")) return;
      if (answerKeyAllowed(e.repeat, shownAt.current, Date.now())) decide.current[action]?.();
    };
    // Capture phase, to come before the terminal.
    window.addEventListener("keydown", onShortcut, true);
    return () => window.removeEventListener("keydown", onShortcut, true);
  }, []);
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      // While typing (terminal included) a digit is text, not an answer.
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable || e.ctrlKey || e.altKey || e.metaKey) return;
      // A dialog, whichever opened it, has its own keys.
      if (useApp.getState().modal || document.querySelector(".scrim")) return;
      if (answerKeyAllowed(e.repeat, shownAt.current, Date.now())) latest.current[Number(e.key) - 1]?.run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="askbox">
      <span className="row" style={{ color: "var(--turn)", fontWeight: 600, fontSize: 13 }}>
        <span className="dot turn" />
        {t.question.asks(agent.bot ?? agent.kind)}
      </span>
      <span style={{ fontSize: 15, lineHeight: 1.5 }}>{plan ? t.question.planReady : q.text}</span>
      {plan ? (
        <div className="planbox" tabIndex={0}><Markdown text={q.detail} /></div>
      ) : (
        q.detail && <pre className="cmd">{q.detail}</pre>
      )}
      {!q.complete && <span className="err">{plan ? t.question.planTooLarge : t.question.tooLarge}</span>}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {options.map((o, i) => {
          // Deny is the last of the two, or the only one.
          const combo = yesNo ? combos[i === options.length - 1 ? "deny" : "allow"] : "";
          return (
            <button key={i} className={`btn ${i === 0 && yesNo && q.complete ? "turn" : ""}`} onClick={o.run}>
              <span className="kbd">{i + 1}</span>
              {o.label}
              {combo && <span className="kbd">{combo}</span>}
            </button>
          );
        })}
        <span className="u-push"/>
        {note === null && !plan && (
          <button className="btn ghost" onClick={() => setNote("")}>
            {permission ? t.question.denyWithNote : t.question.answerWithNote}
          </button>
        )}
        {/* Codex shows its own dialog only after the request is released; a plan
            has more outcomes there. */}
        {!agent.native && (agent.kind === "codex" || plan) && (
          <button className="btn ghost" onClick={() => answer({ release: true })}>
            {t.question.answerInTerminal}
          </button>
        )}
      </div>
      {note !== null && (
        <form className="row" onSubmit={sendNote}>
          <input
            className="field"
            style={{ flex: 1 }}
            autoFocus
            data-draft={note === sent ? undefined : ""}
            aria-label={plan ? t.question.whatToChange : permission ? t.question.whyDenied : t.question.yourAnswer}
            placeholder={plan ? t.question.whatToChange : permission ? t.question.instead : t.question.yourAnswer}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), setNote(null))}
          />
          <button className="btn" style={{ height: 36 }} disabled={!note.trim()}>
            {plan ? t.question.askChanges : permission ? t.question.denyAndSend : t.question.answerAndSend}
          </button>
        </form>
      )}
    </div>
  );
}
