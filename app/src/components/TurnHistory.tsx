import { ask } from "@tauri-apps/plugin-dialog";
import { History, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Agent, type Turn } from "../lib/ipc";
import { appendPrompt } from "../store/composer";
import { useApp } from "../store/app";
import { Dialog } from "./ui";

export function TurnHistory({ agent }: { agent: Agent }) {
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
    setPatch("Loading changes…");
    api.turnDiff(id, chosen).then(text => { if (!stale) setPatch(text || "No file changes"); })
      .catch(e => { if (!stale) setPatch(String(e)); });
    return () => { stale = true; };
  }, [open, id, chosen, agent.state_since]);

  const restore = async (turn: Turn) => {
    if (!await ask("Restore files from before this turn? This replaces later changes, including manual edits. A recovery tree will be kept in Git.", { kind: "warning" })) return;
    setBusy(true);
    try {
      const recovery = await api.restoreTurn(id, turn.id);
      toast({ text: "Files restored. Recovery tree " + recovery });
      setOpen(false);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  return <>
    <button className="btn sm ghost" title="Turn history" aria-label="Turn history" onClick={() => setOpen(true)}><History size={15}/></button>
    {open && <Dialog width={820} label="Turn history" onClose={() => setOpen(false)}>
      <div className="task-sheet">
        <div className="row"><strong>Turn history</strong><button className="btn sm ghost u-push" onClick={() => setOpen(false)}><X size={14}/></button></div>
        {current ? <>
          <select className="field" aria-label="Turn" value={current.id} onChange={e => choose(Number(e.target.value))}>
            {turns.map(t => <option key={t.id} value={t.id}>{new Date(t.created).toLocaleString()} · {t.prompt.slice(0,100)}</option>)}
          </select>
          <div className="meta">{current.complete ? "Changes during this turn" : "Changes since this turn started"}</div>
          <pre className="task-patch">{patch}</pre>
          <div className="row">
            <button className="btn sm" onClick={() => {editChat(id, box => ({draft: appendPrompt(box.draft, current.prompt)}));setOpen(false);}}>Reuse prompt</button>
            <button className="btn sm danger u-push" disabled={busy || agent.state !== "exited" || !agent.worktree}
              title="Requires a stopped task in an unshared worktree" onClick={() => void restore(current)}>Restore files</button>
          </div>
        </> : <span className="meta">No Git checkpoints for this task yet.</span>}
      </div>
    </Dialog>}
  </>;
}
