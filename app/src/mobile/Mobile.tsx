import { ArrowLeft, ArrowUp, ImagePlus, Plus, Square, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentIcon } from "../components/AgentIcon";
import { PatchView } from "../components/PatchView";
import { AgentQuestion } from "../components/QuestionActions";
import { Toasts } from "../components/ui";
import { useT } from "../i18n/useT";
import { type Agent, type AgentKind, api, type Catalog } from "../lib/ipc";
import { useConversation } from "../lib/useChat";
import { useApp } from "../store/app";
import { baseName, columnOf, elapsed, KINDS } from "../store/board";
import { composed } from "../store/chat";
import { effortFor, effortLabel, effortsFor, type Family } from "../store/models";
import { modesFor } from "../components/ModeSelector";
import { applyTheme } from "../store/theme";
import { Items, Scroll } from "../views/ChatView";
import { Ended, enter, follow, leave, type Me, sendImage } from "./transport";

type Screen = { name: "list" } | { name: "task"; id: string } | { name: "new" };
const fail = (e: unknown) => useApp.getState().fail(e);

/** Entering uses the link up, so it happens once however often React mounts. */
let entering: Promise<Me> | undefined;

export function Mobile() {
  const t = useT();
  const [me, setMe] = useState<Me>();
  const [ended, setEnded] = useState<string>();
  const [offline, setOffline] = useState(false);
  const [screen, setScreen] = useState<Screen>({ name: "list" });
  const agents = useApp((s) => s.agents);

  const load = useCallback(async () => {
    const list = await api.agents();
    useApp.setState({ agents: Object.fromEntries(list.map((a) => [a.id, a])), loaded: true });
  }, []);
  useEffect(() => {
    entering ??= enter();
    entering.then(async (who) => {
      await load();
      applyTheme(who.theme);
      setMe(who);
      if (who.task) setScreen({ name: "task", id: who.task });
    }).catch((e) => setEnded(e instanceof Ended ? e.message : String(e)));
  }, [load]);
  useEffect(() => {
    if (!me) return;
    let timer = 0;
    const stop = follow(
      (tasks) => {
        for (const id of tasks) window.dispatchEvent(new CustomEvent("orpheus-chat", { detail: id }));
        clearTimeout(timer);
        timer = window.setTimeout(() => void load().catch(() => {}), 150);
      },
      (e) => (e instanceof Ended ? setEnded(e.message) : setOffline(!!e)),
    );
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [me, load]);
  // The phone's own way back leaves a screen, not the page.
  useEffect(() => {
    const back = () => setScreen({ name: "list" });
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const go = (next: Screen) => {
    history.pushState(null, "");
    setScreen(next);
  };

  if (ended !== undefined)
    return (
      <main className="m-note">
        <strong>{t.mobile.noAccess}</strong>
        <span className="meta">{t.mobile.howTo}</span>
        {ended && <span className="meta">{ended}</span>}
        {ended && <button className="btn" onClick={() => (leave(), location.reload())}>{t.common.retry}</button>}
      </main>
    );
  if (!me) return <main className="m-note meta">{t.common.loading}</main>;
  const agent = screen.name === "task" ? agents[screen.id] : undefined;
  return (
    <>
      {offline && <div className="m-offline" role="status">{t.mobile.offline}</div>}
      {screen.name === "new" ? <NewTask onBack={() => history.back()} onMade={(a) => { useApp.getState().apply({ type: "agent", agent: a }); setScreen({ name: "task", id: a.id }); }} />
        : agent ? <Task key={agent.id} agent={agent} me={me} onBack={me.task ? undefined : () => history.back()} />
        : <List me={me} agents={Object.values(agents)} onOpen={(id) => go({ name: "task", id })} onNew={() => go({ name: "new" })} />}
      <Toasts />
    </>
  );
}

const ORDER = ["turn", "working", "done", "idle"];

function List({ me, agents, onOpen, onNew }: { me: Me; agents: Agent[]; onOpen: (id: string) => void; onNew: () => void }) {
  const t = useT();
  const sorted = agents.filter((a) => a.kind !== "shell").sort((a, b) => ORDER.indexOf(columnOf(a.state)) - ORDER.indexOf(columnOf(b.state)) || b.state_since - a.state_since);
  return (
    <main className="m-page">
      <header className="m-top"><h1 className="u-fill ell">{me.device}</h1><button className="btn white" onClick={onNew}><Plus size={16} />{t.mobile.newTask}</button></header>
      <div className="m-list">
        {!sorted.length && <p className="meta">{t.mobile.empty}</p>}
        {sorted.map((a) => (
          <button key={a.id} className="m-card" onClick={() => onOpen(a.id)}>
            <span className="row"><AgentIcon kind={a.kind} size={15} /><strong className="ell u-fill">{a.title || t.common.untitled}</strong><span className={`dot ${columnOf(a.state)}`} /></span>
            <span className="meta ell">{a.question?.text ?? a.last_message}</span>
            <span className="meta ell">{baseName(a.project)} · {elapsed(a.state_since, Date.now())}</span>
          </button>
        ))}
      </div>
    </main>
  );
}

function Task({ agent, me, onBack }: { agent: Agent; me: Me; onBack?: () => void }) {
  const t = useT();
  const id = agent.id;
  const guest = !!me.task;
  const [tab, setTab] = useState<"chat" | "diff">("chat");
  const read = useMemo(() => (after: Parameters<typeof api.chat>[1]) => api.chat(id, after, null), [id]);
  const chat = useConversation(read, `${id}:`, tab === "chat");
  const [text, setText] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const working = agent.state === "working" || agent.state === "starting";
  const question = agent.state === "exited" ? null : agent.question;
  const message = composed(text, images);
  const send = async () => {
    if (!message || busy) return;
    setBusy(true);
    try {
      if (working && !guest) await api.outbox(id, "queue", undefined, message);
      else await api.instruct(id, message);
      if (working) useApp.getState().toast({ text: t.chat.queued });
      setText("");
      setImages([]);
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  const attach = async (files: FileList | null) => {
    for (const file of files ?? []) await sendImage(file).then((path) => setImages((all) => [...all, path])).catch(fail);
  };
  return (
    <main className="m-page">
      <header className="m-top">
        {onBack && <button className="btn sm ghost" aria-label={t.browser.back} onClick={onBack}><ArrowLeft size={18} /></button>}
        <span className="u-fill" style={{ minWidth: 0 }}>
          <strong className="ell" style={{ display: "block" }}>{agent.title || t.common.untitled}</strong>
          <span className="meta ell" style={{ display: "block" }}><span className={`dot ${columnOf(agent.state)}`} /> {t.columns[columnOf(agent.state)].title}{agent.branch && ` · ${agent.branch}`}</span>
        </span>
        <div className="switch">
          <button aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>{t.agent.chat}</button>
          <button aria-pressed={tab === "diff"} onClick={() => setTab("diff")}>{t.panel.tabs.diff}</button>
        </div>
      </header>
      {tab === "diff" ? <Diff id={id} stamp={`${agent.added}:${agent.removed}:${agent.state_since}`} /> : (
        <div className="chat">
          <Scroll follow={[chat.items, question?.id, working]}>
            {chat.error && <span className="err">{chat.error}</span>}
            <Items items={chat.items} subagents={chat.subagents} cwd={agent.cwd} live={working} onDiff={() => setTab("diff")} noDiff onOpen={() => {}} />
            {working && <div className="row" role="status"><span className="dot working" /><span className="u-sm">{t.columns.working.title}</span></div>}
            {question && <AgentQuestion key={question.id} agent={agent} keys={false} />}
            {guest && agent.state === "needs_you" && <span className="meta">{t.mobile.waitingOwner}</span>}
          </Scroll>
          {me.writes && (
            <div className="m-foot">
              {images.length > 0 && <div className="row" style={{ flexWrap: "wrap" }}>{images.map((p) => <button key={p} className="btn sm" onClick={() => setImages(images.filter((i) => i !== p))}>{t.mobile.image}<X size={12} /></button>)}</div>}
              <div className="row" style={{ alignItems: "flex-end" }}>
                {!guest && <button className="btn ghost" aria-label={t.mobile.addImage} onClick={() => picker.current?.click()}><ImagePlus size={18} /></button>}
                <input ref={picker} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={(e) => { void attach(e.target.files); e.target.value = ""; }} />
                <textarea className="field u-fill" rows={1} aria-label={t.chat.send} placeholder={t.mobile.say} value={text} onChange={(e) => setText(e.target.value)} />
                {working && !guest && !message ? <button className="btn white" aria-label={t.browser.stop} onClick={() => void api.pause(id).catch(fail)}><Square size={15} /></button>
                  : <button className="btn white" aria-label={t.chat.send} disabled={busy || !message} onClick={() => void send()}><ArrowUp size={17} /></button>}
              </div>
            </div>
          )}
        </div>
      )}
    </main>
  );
}

function Diff({ id, stamp }: { id: string; stamp: string }) {
  const t = useT();
  const [patch, setPatch] = useState<string>();
  useEffect(() => {
    let stale = false;
    api.diffPatch(id).then((p) => !stale && setPatch(p)).catch(fail);
    return () => {
      stale = true;
    };
  }, [id, stamp]);
  return <div className="m-list">{patch === undefined ? <p className="meta">{t.common.loading}</p> : patch ? <PatchView patch={patch} under={() => null} /> : <p className="meta">{t.diff.noChanges}</p>}</div>;
}

function NewTask({ onBack, onMade }: { onBack: () => void; onMade: (agent: Agent) => void }) {
  const t = useT();
  const [projects, setProjects] = useState<string[]>([]);
  const [kinds, setKinds] = useState<AgentKind[]>([]);
  const [project, setProject] = useState("");
  const [kind, setKind] = useState<AgentKind>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [mode, setMode] = useState("default");
  const [worktree, setWorktree] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void Promise.all([api.projects(), api.checkTools()]).then(([all, tools]) => {
      setProjects(all);
      setProject(all.at(-1) ?? "");
      const there = KINDS.map(([k]) => k).filter((k) => k !== "shell" && tools.some((tool) => tool.name === k && tool.found));
      setKinds(there);
      setKind(there[0]);
    }).catch(fail);
  }, []);
  useEffect(() => {
    if (!kind) return;
    let stale = false;
    setCatalog(undefined);
    setModel("");
    setEffort("");
    setMode("default");
    api.models(kind as Family, false).then((c) => !stale && setCatalog(c)).catch(fail);
    return () => {
      stale = true;
    };
  }, [kind]);
  const family = (kind ?? "claude") as Family;
  const efforts = model ? effortsFor(catalog, family, model) : [];
  const ready = !!prompt.trim() && !!project && !!kind && !!model && !busy;
  const start = () => {
    setBusy(true);
    api.createAgent({ project, kind, model, effort: effort || undefined, permission_mode: mode, prompt: prompt.trim(), worktree, native: true })
      .then(onMade).catch((e) => (fail(e), setBusy(false)));
  };
  return (
    <main className="m-page">
      <header className="m-top"><button className="btn sm ghost" aria-label={t.browser.back} onClick={onBack}><ArrowLeft size={18} /></button><h1 className="u-fill">{t.mobile.newTask}</h1></header>
      <div className="m-list m-form">
        <textarea className="field" rows={6} autoFocus aria-label={t.newTask.placeholder} placeholder={t.newTask.placeholder} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        <label>{t.newTask.project}<select className="field" value={project} onChange={(e) => setProject(e.target.value)}>{projects.map((p) => <option key={p} value={p}>{baseName(p)}</option>)}</select></label>
        <label>{t.remoteNew.agent}<select className="field" value={kind ?? ""} onChange={(e) => setKind(e.target.value as AgentKind)}>{KINDS.filter(([k]) => kinds.includes(k)).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
        <label>{t.remoteNew.model}<select className="field" value={model} disabled={!catalog} onChange={(e) => (setModel(e.target.value), setEffort(effortFor(catalog, family, e.target.value, effort)))}><option value="" disabled>{catalog ? t.remoteNew.pickModel : t.common.loading}</option>{catalog?.models.map((m) => <option key={m.value} value={m.value}>{m.name}</option>)}</select></label>
        {efforts.length > 0 && <label>{t.remoteNew.effort}<select className="field" value={effort} onChange={(e) => setEffort(e.target.value)}><option value="">—</option>{efforts.map((e) => <option key={e} value={e}>{effortLabel(e)}</option>)}</select></label>}
        {kind && <label>{t.remoteNew.mode}<select className="field" value={mode} onChange={(e) => setMode(e.target.value)}>{modesFor(kind).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}
        <label className="row"><input type="checkbox" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} />Worktree</label>
        <button className="btn white" disabled={!ready} onClick={start}>{t.remoteNew.start}</button>
      </div>
    </main>
  );
}
