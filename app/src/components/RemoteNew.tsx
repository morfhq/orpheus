import { useEffect, useState } from "react";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { type Agent, type AgentKind, api, type Catalog, type CreateAgent } from "../lib/ipc";
import { useApp } from "../store/app";
import { KINDS } from "../store/board";
import { effortFor, effortLabel, effortsFor, type Family } from "../store/models";
import { modesFor } from "./ModeSelector";
import { CloseButton, Dialog, Switch } from "./ui";

/** Starts a task on another machine, with the projects and models it has. */
export function RemoteNew({ host, prompt: first = "", project: wanted, onClose }: { host: string; prompt?: string; project?: string; onClose: () => void }) {
  const t = useT();
  const snapshot = useApp((s) => s.reachSnapshots.find((h) => h.host_id === host));
  const [prompt, setPrompt] = useState(first);
  const [project, setProject] = useState(wanted ?? snapshot?.projects.at(-1) ?? "");
  const [kinds, setKinds] = useState<AgentKind[]>();
  const [kind, setKind] = useState<AgentKind>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [mode, setMode] = useState("default");
  const [worktree, setWorktree] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    api.reachRemoteCall<{ name: string; found: boolean }[]>(host, "check_tools").then((tools) => {
      if (stale) return;
      const there = KINDS.map(([k]) => k).filter((k) => k !== "shell" && tools.some((tool) => tool.name === k && tool.found));
      setKinds(there);
      setKind(there[0]);
      if (!there.length) setError(texts().remoteNew.noAgents);
    }).catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
    };
  }, [host]);
  useEffect(() => {
    if (!kind) return;
    let stale = false;
    setCatalog(undefined);
    setModel("");
    setEffort("");
    setMode("default");
    api.reachRemoteCall<Catalog>(host, "list_models", { agent: kind, refresh: false, account: null }).then((c) => !stale && setCatalog(c)).catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
    };
  }, [host, kind]);

  const ready = !!prompt.trim() && !!project && !!kind && !!model;
  const create = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    const request: CreateAgent = { project, kind, model, effort: effort || undefined, permission_mode: mode, prompt: prompt.trim(), worktree, native: true };
    try {
      const made = await api.reachRemoteCall<Agent>(host, "create_agent", { request });
      await useApp.getState().loadReachSnapshots();
      onClose();
      useApp.getState().open({ name: "remote", host, id: made.id });
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  const family = (kind ?? "claude") as Family;
  const efforts = model ? effortsFor(catalog, family, model) : [];
  return (
    <Dialog label={t.remoteNew.title(snapshot?.host_name ?? "")} width={620} top={110} onClose={onClose} onConfirm={() => void create()}>
      <div className="dhead">
        <h2 className="u-grow">{t.remoteNew.title(snapshot?.host_name ?? "")}</h2>
        <CloseButton onClick={onClose} />
      </div>
      <div className="dbody">
        <textarea className="docedit" style={{ height: 130 }} autoFocus aria-label={t.newTask.placeholder} placeholder={t.newTask.placeholder} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        <div className="row" style={{ flexWrap: "wrap" }}>
          <select className="field" aria-label={t.newTask.project} value={project} onChange={(e) => setProject(e.target.value)}>{snapshot?.projects.map((p) => <option key={p} value={p}>{p}</option>)}</select>
          <select className="field" aria-label={t.remoteNew.agent} value={kind ?? ""} onChange={(e) => setKind(e.target.value as AgentKind)}>{KINDS.filter(([k]) => kinds?.includes(k)).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>
          <select className="field" aria-label={t.remoteNew.model} value={model} disabled={!catalog} onChange={(e) => (setModel(e.target.value), setEffort(effortFor(catalog, family, e.target.value, effort)))}>
            <option value="" disabled>{catalog ? t.remoteNew.pickModel : t.common.loading}</option>
            {catalog?.models.map((m) => <option key={m.value} value={m.value}>{m.name}</option>)}
          </select>
          {efforts.length > 0 && <select className="field" aria-label={t.remoteNew.effort} value={effort} onChange={(e) => setEffort(e.target.value)}>
            <option value="">{t.remoteNew.effort}</option>
            {efforts.map((e) => <option key={e} value={e}>{effortLabel(e)}</option>)}
          </select>}
          {kind && <select className="field" aria-label={t.remoteNew.mode} value={mode} onChange={(e) => setMode(e.target.value)}>{modesFor(kind).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>}
          <Switch look="chip" on={worktree} onClick={() => setWorktree(!worktree)}>Worktree</Switch>
        </div>
        {error && <span role="alert" className="err" style={{ whiteSpace: "pre-wrap" }}>{error}</span>}
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={onClose}>{t.common.cancel}</button>
        <button className="btn white" disabled={busy || !ready} onClick={() => void create()}>{t.remoteNew.start}<span className="kbd">Ctrl Enter</span></button>
      </div>
    </Dialog>
  );
}
