import { useEffect, useState } from "react";
import { api, type Agent, type Queued, type Usage } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";

export function resetFor(agent: Agent, usage: Usage[], now: number) {
  return Math.max(0, ...usage.filter(u => u.provider === agent.kind && (u.account ?? null) === (agent.account ?? null))
    .flatMap(u => u.windows).filter(w => w.used_percent >= 100 && (w.resets_at ?? 0) > now).map(w => w.resets_at!));
}

export function Outbox({agent, revision}: {agent: Agent; revision: number}) {
  const t = useT();
  const { id } = agent;
  const [items, setItems] = useState<Queued[]>([]);
  const [editing, edit] = useState<number>();
  const [text, setText] = useState("");
  const usage = useApp(s => s.usage);
  const reset = resetFor(agent, usage, Date.now());
  const { fail } = useApp.getState();
  useEffect(() => {
    let stale = false;
    const refresh = () => api.outbox(id).then(list => { if (!stale) setItems(list); }).catch(e => fail(e));
    void refresh();
    const timer = items.length ? setInterval(refresh, 4000) : undefined;
    return () => { stale = true; clearInterval(timer); };
  }, [id, agent.state_since, revision, fail, items.length]);
  const change = async (action: "send"|"cancel"|"edit"|"reset", item?: number) => {
    try {
      setItems(await api.outbox(id,action,item,action === "reset" ? t.chat.continueTask : text));
      edit(undefined);
    } catch (e) { fail(e); }
  };
  return <>
    {reset > 0 && !items.some(q => q.due) && <div className="pending">
      <span className="meta">{t.chat.resets(new Date(reset).toLocaleString())}</span>
      <button className="btn sm u-push" onClick={() => void change("reset")}>{t.chat.atReset}</button>
    </div>}
    {items.length > 0 && <details className="outbox">
      <summary>{t.chat.scheduled(items.length)}</summary>
      <div className="outbox-items">
      {items.map(q => <div key={q.id} className="pending">
      <span className="meta">{q.status === "ready" ? (q.due ? new Date(q.due).toLocaleString() : t.chat.queued) : q.status === "sending" ? t.conversation.sending : t.conversation.paused}</span>
      {editing === q.id ? <>
        <textarea className="field u-fill" autoFocus aria-label={t.chat.queued} value={text} onChange={e => setText(e.target.value)}/>
        <button className="btn sm" onClick={() => void change("edit",q.id)}>{t.common.save}</button>
        <button className="btn sm" onClick={() => edit(undefined)}>{t.common.cancel}</button>
      </> : <>
        <span className="ell u-fill" title={q.body}>{q.body}</span>
        <button className="btn sm ghost" disabled={q.status === "sending"} onClick={() => { edit(q.id); setText(q.body); }}>{t.common.edit}</button>
        <button className="btn sm" disabled={q.status === "sending" || !!agent.question || (!!agent.native && agent.state === "working" && agent.kind !== "codex")} onClick={() => void change("send",q.id)}>{t.chat.sendNow}</button>
        <button className="btn sm ghost" disabled={q.status === "sending"} onClick={() => void change("cancel",q.id)}>{t.settings.remove}</button>
      </>}
      </div>)}
      </div>
    </details>}
  </>;
}
