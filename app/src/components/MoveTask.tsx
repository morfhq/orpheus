import { useState } from "react";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { api } from "../lib/ipc";
import { useApp } from "../store/app";
import { baseName, scratch } from "../store/board";
import { CloseButton, Dialog } from "./ui";

/** Picks the machine and the copy of the repository a task goes on in. */
export function MoveTask({ task, onClose }: { task: { id: string; title: string; from: string | null }; onClose: () => void }) {
  const t = useT();
  const here = useApp((s) => s.projects);
  const snapshots = useApp((s) => s.reachSnapshots);
  const device = useApp((s) => s.settings.reach?.device_name);
  const origin = useApp((s) => (task.from ? s.reachSnapshots.find((h) => h.host_id === task.from)?.agents.find((a) => a.id === task.id) : s.agents[task.id]));
  const places = [
    ...(task.from ? [{ id: null, name: device || t.move.here, projects: here.filter((p) => p !== scratch.path) }] : []),
    ...snapshots.filter((h) => h.ok && h.host_id !== task.from).map((h) => ({ id: h.host_id as string | null, name: h.host_name, projects: h.projects })),
  ];
  const [at, setAt] = useState(0);
  const place = places[at];
  // The same repository usually has the same folder name everywhere.
  const guess = place?.projects.find((p) => origin && baseName(p) === baseName(origin.project)) ?? place?.projects[0] ?? "";
  const [chosen, setChosen] = useState("");
  const project = place?.projects.includes(chosen) ? chosen : guess;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const move = async () => {
    if (busy || !place || !project) return;
    setBusy(true);
    setError("");
    try {
      const moved = await api.moveTask(task.from, task.id, place.id, project);
      const { apply, loadReachSnapshots, open, toast } = useApp.getState();
      if (place.id === null) apply({ type: "agent", agent: moved });
      await loadReachSnapshots();
      onClose();
      open(place.id === null ? { name: "agent", id: moved.id } : { name: "remote", host: place.id, id: moved.id });
      toast({ text: texts().move.done(place.name) });
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  return (
    <Dialog label={t.move.title} width={480} top={150} onClose={onClose} onConfirm={() => void move()}>
      <div className="dhead">
        <div className="u-grow">
          <h2>{t.move.title}</h2>
          <span className="muted ell u-sm">{task.title}</span>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="dbody">
        {!place ? <span className="meta">{t.move.nowhere}</span> : (
          <>
            <label className="lbl" style={{ display: "grid", gap: 6 }}>{t.move.machine}
              <select className="field" value={at} disabled={busy} onChange={(e) => setAt(Number(e.target.value))}>{places.map((p, i) => <option key={p.id ?? ""} value={i}>{p.name}</option>)}</select>
            </label>
            <label className="lbl" style={{ display: "grid", gap: 6 }}>{t.newTask.project}
              <select className="field" value={project} disabled={busy} onChange={(e) => setChosen(e.target.value)}>{place.projects.map((p) => <option key={p} value={p}>{p}</option>)}</select>
            </label>
            <span className="meta">{t.move.hint}</span>
          </>
        )}
        {error && <span role="alert" className="err" style={{ whiteSpace: "pre-wrap" }}>{error}</span>}
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={onClose}>{t.common.cancel}</button>
        <button className="btn white" disabled={busy || !project} onClick={() => void move()}>{busy ? t.move.moving : t.move.action}</button>
      </div>
    </Dialog>
  );
}
