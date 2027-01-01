import { ask } from "@tauri-apps/plugin-dialog";
import { useT } from "../i18n/useT";
import { History, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Agent, type Turn } from "../lib/ipc";
import { appendPrompt } from "../store/composer";
import { useApp } from "../store/app";
import { Dialog } from "./ui";

export function TurnHistory({ agent }: { agent: Agent }) {
  const { conversation: copy, common } = useT();
  const { fail, toast, editChat } = useApp.getState();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [chosen, choose] = useState<number>();
  const [patch, setPatch] = useState("");
  const [busy, setBusy] = useState(false);
  const current = turns.find(t => t.id === chosen);
  const { id } = agent;
  useEffect(() => {
    if (!open) return;
    let stale = false;
    api.turns(id).then(list => {
      if (!stale) { setTurns(list); choose(list[0]?.id); }
    }).catch(e => fail(e));
    return () => { stale = true; };
  }, [open, id, agent.state_since, fail]);
  useEffect(() => {
    if (!open || !chosen) return;
    let stale = false;
    setPatch(copy.loading);
    api.turnDiff(id, chosen).then(text => { if (!stale) setPatch(text || copy.none); })
      .catch(e => { if (!stale) setPatch(String(e)); });
    return () => { stale = true; };
  }, [open, id, chosen, agent.state_since, copy]);

  const restore = async (turn: Turn) => {
    if (!await ask(copy.confirm, { kind: "warning" })) return;
    setBusy(true);
    try {
      const recovery = await api.restoreTurn(id, turn.id);
      toast({ text: copy.restored + recovery });
      setOpen(false);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  return <>
    <button className="btn sm ghost" title={copy.history} aria-label={copy.history} onClick={() => setOpen(true)}><History size={15}/></button>
    {open && <Dialog width={820} label={copy.history} onClose={() => setOpen(false)}>
      <div className="task-sheet">
        <div className="row"><strong>{copy.history}</strong><button aria-label={common.close} className="btn sm ghost u-push" onClick={() => setOpen(false)}><X size={14}/></button></div>
        {current ? <>
          <select className="field" aria-label={copy.turn} value={current.id} onChange={e => choose(Number(e.target.value))}>
            {turns.map(t => <option key={t.id} value={t.id}>{new Date(t.created).toLocaleString()} · {t.prompt.slice(0,100)}</option>)}
          </select>
          <div className="meta">{current.complete ? copy.during : copy.since}</div>
          <pre className="task-patch">{patch}</pre>
          <div className="row">
            <button className="btn sm" onClick={() => {editChat(id, box => ({draft: appendPrompt(box.draft, current.prompt)}));setOpen(false);}}>{copy.reuse}</button>
            <button className="btn sm danger u-push" disabled={busy || agent.state !== "exited" || !agent.worktree}
              title={copy.requires} onClick={() => void restore(current)}>{copy.restore}</button>
          </div>
        </> : <span className="meta">{copy.empty}</span>}
      </div>
    </Dialog>}
  </>;
}
