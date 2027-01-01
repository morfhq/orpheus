import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { Archive, Bot, Building2, ChevronDown, ChevronRight, CircleDollarSign, Clock, Columns3, ExternalLink, GitPullRequest, Laptop, MessageSquare, PanelLeftClose, PanelLeftOpen, Plus, Radio, RefreshCw, Search, Settings, SquareTerminal, Workflow, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { loadLayout, saveLayout } from "../store/layout";
import { useShallow } from "zustand/react/shallow";
import { api } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { queueCounts, useQueue } from "../store/queueState";
import { useApp } from "../store/app";
import { bindings } from "../store/shortcuts";
import { columnOf, machineName, modelsUsed, nested, pickSessions, sessionsOf, terminalsOf } from "../store/board";
import { folderOf, SIDEBAR_SESSIONS } from "../store/external";
import { orchestrations } from "../store/orchestration";
import { AgentIcon } from "./AgentIcon";
import { LimitChip } from "./LimitChip";
import { Avatar, Logo } from "./Sprite";
import { UpdateButton } from "./UpdateButton";

/** Picks a folder and registers it as a project. */
import { showMenu } from "./ContextMenu";
import { agentMenu, projectMenu } from "./menus";
import { Dialog } from "./ui";
import { loadMarks, organize, moveBefore, threadKey, type Mark } from "../store/threads";
import { useProjectName } from "../lib/useProjectName";
export async function addProject(): Promise<string | null> {
  const path = await pickFolder({ directory: true });
  if (!path) return null;
  try {
    const state = useApp.getState();
    const wasFresh = state.projects.length === 0 && Object.keys(state.agents).length === 0 && state.view.name === "board";
    const root = await api.addProject(path);
    useApp.setState({ projects: await api.projects(), ...(wasFresh ? { view: { name: "home" } } : {}) });
    return root;
  } catch (e) {
    useApp.getState().fail(e, texts().sidebar.addProjectFailed);
    return null;
  }
}

export function Sidebar() {
  const t = useT();
  const [marks, mark] = useState(loadMarks);
  const [clock, tick] = useState(Date.now);
  const [muted, reveal] = useState(false);
  const [grouping, group] = useState("");
  const [name, rename] = useState("");
  const change = (id:string, patch:Mark) => mark(m=>({...m,[id]:{...m[id],...patch}}));
  const saveGroup = () => {change(grouping,{group:name.trim()});group("");};
  useEffect(()=>{try{localStorage.setItem(threadKey,JSON.stringify(marks));}catch{/* optional */}},[marks]);
  useEffect(()=>{const timer=setInterval(()=>tick(Date.now()),15000); return ()=>clearInterval(timer);},[]);
  const pname = useProjectName();
  const agents = useApp(useShallow((s) => Object.values(s.agents)));
  const messages = useApp((s) => s.messages);
  const orchestrated = useMemo(() => orchestrations(agents, messages).length, [agents, messages]);
  const terminals = useApp((s) => s.terminals);
  const projects = useApp((s) => s.projects);
  const external = useApp((s) => s.sessions);
  const deviceName = useApp((s) => s.settings.reach?.device_name);
  const reachHosts = useApp((s) => s.settings.reach?.hosts) ?? [];
  const reachSnapshots = useApp((s) => s.reachSnapshots);
  const loadReachSnapshots = useApp((s) => s.loadReachSnapshots);
  const [reachBusy, setReachBusy] = useState(false);
  const hostsKey = JSON.stringify(reachHosts.map(h => h.id));
  useEffect(() => {
    if (hostsKey === "[]") return;
    setReachBusy(true);
    void loadReachSnapshots().finally(() => setReachBusy(false));
  }, [hostsKey, loadReachSnapshots]);
  const bots = useApp((s) => s.bots.length);
  const filter = useApp((s) => s.filter);
  const view = useApp((s) => s.view);
  const keys = useApp(useShallow((s) => bindings(s.settings.shortcuts)));
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [more, setMore] = useState(() => loadLayout().more);
  const [compact, setCompact] = useState(() => loadLayout().railCollapsed);
  const [listed, setListed] = useState(() => loadLayout().sessions);
  /** Projects showing all their tasks. */
  const [all, setAll] = useState<Record<string, boolean>>({});
  const openAgent = view.name === "agent" || view.name === "queue" ? view.id : undefined;
  const fresh = useApp((s) => s.loaded && s.projects.length === 0 && agents.length === 0);
  const { open, jumpOldest, openTerminal, closeTerminal } = useApp.getState();
  const count = (column: string) => agents.filter((a) => columnOf(a.state) === column).length;
  const handled = useQueue(s => s.handled);
  const { questions, reviews, total: turns } = useApp(useShallow(s => queueCounts(s.agents, handled)));
  const working = count("working");
  const botsWorking = new Set(agents.filter((a) => a.bot && columnOf(a.state) === "working").map((a) => a.bot)).size;

  const toggleRail = () => {
    saveLayout({ railCollapsed: !compact });
    setCompact(!compact);
  };
  const toggle = <button className="btn sm ghost u-push" aria-expanded={!compact}
    aria-label={compact ? t.sidebar.expand : t.sidebar.collapse} title={compact ? t.sidebar.expand : t.sidebar.collapse}
    onClick={toggleRail}>{compact ? <PanelLeftOpen size={16}/> : <PanelLeftClose size={16}/>}</button>;
  if (compact) return <nav className="side compact-side" aria-label={t.sidebar.navigation}>
    {toggle}
    <button className="btn white" aria-label={t.sidebar.newTask} title={t.sidebar.newTask} onClick={() => useApp.setState({modal:"new"})}><Plus size={16}/></button>
    <button className="btn ghost" aria-label={t.sidebar.search} title={t.sidebar.search} onClick={() => useApp.setState({modal:"palette"})}><Search size={16}/></button>
    <button className="btn ghost" aria-label={t.sidebar.board} title={t.sidebar.board} onClick={() => open({ name: "board" })}><Columns3 size={16}/></button>
    <button className="btn ghost" aria-label={t.sidebar.yourTurn} title={t.sidebar.queueSummary(questions, reviews)} onClick={jumpOldest}>
      <span className={`dot ${questions ? "turn" : reviews ? "done" : "idle"}`} />{turns}
    </button>
  </nav>;

  return (
    <nav aria-label={t.sidebar.navigation} className="side">
      <div className="row" style={{ gap: 10, padding: "0 6px", height: 36, flex: "none" }}>
        <Logo waiting={questions > 0} />
        <span style={{ fontSize: 18, fontWeight: 600, letterSpacing: "-.03em" }}>orpheus</span>
        {toggle}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <button className={fresh || view.name === "home" ? "btn" : "btn white"} style={{ justifyContent: "space-between", width: "100%" }} onClick={() => useApp.setState({ modal: "new" })}>
          <span className="row"><Plus size={16} />{t.sidebar.newTask}</span>
          <span className="kbd">{keys.new_task}</span>
        </button>
        <button className="btn" style={{ justifyContent: "space-between", width: "100%", color: "var(--muted)" }} onClick={() => useApp.setState({ modal: "palette" })}>
          <span className="row"><Search size={16} />{t.sidebar.search}</span>
          <span className="kbd">{keys.search}</span>
        </button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <button className={`nav ${view.name === "home" || (fresh && view.name === "board") ? "on" : ""}`} onClick={() => open({ name: "home" })}>
          <MessageSquare size={16} />{t.sidebar.home}
        </button>
        <button className={`nav ${view.name === "board" && !fresh && !filter ? "on" : ""}`} onClick={() => (useApp.setState({ filter: null }), open({ name: "board" }))}>
          <Columns3 size={16} />{t.sidebar.board}<span className="n">{agents.length || ""}</span>
        </button>
        <button className={`nav ${view.name === "queue" ? "on" : ""}`} title={t.sidebar.queueSummary(questions, reviews)} onClick={jumpOldest}>
          <span className={`dot ${questions ? "turn" : reviews ? "done" : "idle"}`} style={{ margin: "0 4px" }} />
          {t.sidebar.yourTurn}<span className={questions ? "n turn" : "n"}>{turns || ""}</span>
        </button>
        <button className={`nav ${view.name === "orchestration" ? "on" : ""}`} onClick={() => open({ name: "orchestration" })}>
          <Workflow size={16} />{t.sidebar.orchestration}<span className="n">{orchestrated || ""}</span>
        </button>
        <button className={`nav ${view.name === "bots" ? "on" : ""}`} onClick={() => open({ name: "bots" })}>
          <Bot size={16} />{t.sidebar.bots}<span className="n">{bots || ""}</span>
        </button>
        <button className="nav" style={{ color: "var(--faint)" }} aria-expanded={more} onClick={() => (setMore(!more), saveLayout({ more: !more }))}>
          {more ? <ChevronDown size={16} /> : <ChevronRight size={16} />}{t.sidebar.more}
        </button>
        {([
          ["office", Building2, t.sidebar.office, botsWorking || ""],
          ["pulls", GitPullRequest, t.pulls.title, ""],
          ["automations", Clock, t.sidebar.automations, ""],
          ["spend", CircleDollarSign, t.sidebar.spend, ""],
          ["archive", Archive, t.sidebar.archived, ""],
        ] as const)
          // Closed, it still says where the user is.
          .filter(([name]) => more || view.name === name)
          .map(([name, Icon, label, n]) => (
            <button key={name} className={`nav ${view.name === name ? "on" : ""}`} onClick={() => open({ name })}>
              <Icon size={16} />{label}<span className="n">{n}</span>
            </button>
          ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span className="grp">{t.sidebar.projects}</span>
        {Object.values(marks).some(m=>(m.until??0)>clock) && <button className="btn sm ghost" onClick={()=>reveal(!muted)}>{muted ? t.threadList.hide : t.threadList.show}</button>}
        {grouping && <Dialog label={t.threadList.groupTitle} top={120} width={420} onClose={()=>group("")} onConfirm={saveGroup}>
          <div style={{padding:18}}><h3>{t.threadList.groupTitle}</h3>
            <input autoFocus className="field" aria-label={t.threadList.groupTitle} placeholder={t.threadList.ungroup} list="thread-groups" value={name} onChange={e=>rename(e.target.value)} maxLength={60}/>
            <datalist id="thread-groups">{Array.from(new Set(Object.values(marks).map(m=>m.group).filter(Boolean))).map(g=><option key={g} value={g}/>)}</datalist>
            <button className="btn" onClick={saveGroup}>{t.common.save}</button>
          </div>
        </Dialog>}
        {projects.map((p) => {
          const sessions = sessionsOf(agents, p);
          const shells = terminalsOf(terminals, p);
          const filled = sessions.length > 0 || shells.length > 0;
          const expanded = filled && !collapsed[p];
          const sorted = organize(sessions,marks,clock,muted,openAgent);
          const rows = nested(sorted);
          const picked = new Set(pickSessions(rows.map((r) => r.agent), openAgent).map((a) => a.id));
          for (const {agent,depth} of rows) if (!depth && marks[agent.id]?.pin) picked.add(agent.id);
          const hidden = rows.length - picked.size;
          return (
            <div key={p}>
              <div className="project" onContextMenu={(e) => showMenu(e, projectMenu(p))}>
                <button
                  title={p}
                  className={`nav ${filter === p ? "on" : ""}`}
                  aria-pressed={filter === p}
                  onClick={() => (open({ name: "board" }), useApp.setState({ filter: filter === p ? null : p }))}
                >
                  <span className="pmark">{pname(p)[0]?.toUpperCase()}</span>
                  <span className="ell">{pname(p)}</span>
                  <span className="n">{sessions.length || ""}</span>
                </button>
                <button className="fold" aria-label={t.menu.newTerminalIn(pname(p))} title={t.menu.newTerminal} onClick={() => void openTerminal(p)}>
                  <SquareTerminal size={14} />
                </button>
                {filled && (
                  <button
                    className="fold"
                    aria-label={t.sidebar.sessionsOf(pname(p))}
                    aria-expanded={expanded}
                    onClick={() => setCollapsed({ ...collapsed, [p]: expanded })}
                  >
                    {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                )}
              </div>
              {expanded && (
                <div className="sessions">
                  {rows.filter((r) => all[p] || picked.has(r.agent.id)).map(({ agent: a, depth }) => {
                    const column = columnOf(a.state);
                    const title = a.title || t.common.untitled;
                    const on = view.name === "agent" && view.id === a.id;
                    const machine = machineName(a, deviceName);
                    const models = modelsUsed(a);
                    const showMachine = reachHosts.length > 0 || !!(a.machine && a.machine !== deviceName);
                    return (
                      <button
                        key={a.id}
                        className={`thread-card ${on ? "on" : ""}`}
                        style={depth ? { marginLeft: depth * 12 } : undefined}
                        title={`${title} · ${machine} · ${models.join(", ") || a.kind} · ${t.columns[column].title}`}
                        aria-current={on ? "page" : undefined}
                        onClick={() => open({ name: "agent", id: a.id })}
                        draggable={!depth}
                        onDragStart={e=>e.dataTransfer.setData("application/x-orpheus-thread",a.id)}
                        onDragOver={e=>{if (!depth && e.dataTransfer.types.includes("application/x-orpheus-thread")) e.preventDefault();}}
                        onDrop={e=>{
                          const from=e.dataTransfer.getData("application/x-orpheus-thread");
                          if (from && !depth) { e.preventDefault(); mark(moveBefore(sorted,marks,from,a.id)); }
                        }}
                        onContextMenu={(e) => showMenu(e, [
                          {label:marks[a.id]?.pin?t.threadList.unpin:t.threadList.pin,disabled:!!depth,run:()=>change(a.id,{pin:!marks[a.id]?.pin})},
                          {label:t.threadList.group,disabled:!!depth,run:()=>{group(a.id);rename(marks[a.id]?.group??"");}},
                          (marks[a.id]?.until??0)>clock ? {label:t.threadList.wake,run:()=>change(a.id,{until:0})} :
                            {label:t.threadList.snooze,run:()=>change(a.id,{until:Date.now()+3600000})},
                          {separator:true}, ...agentMenu(a)
                        ])}
                      >
                        <div className="thread-top">
                          {a.bot ? <Avatar bot={a.bot} size={16} /> : a.custom_agent ? <Bot size={15} /> : <AgentIcon kind={a.kind} size={15} />}
                          <span className="thread-name ell">{marks[a.id]?.pin && "★ "}{(marks[a.id]?.until??0)>clock && "◷ "}{marks[a.id]?.group && marks[a.id].group+" / "}{title}</span>
                          <span className={`dot ${column}`} role="img" aria-label={t.columns[column].title} />
                        </div>
                        {showMachine && <div className="thread-meta">
                          <Laptop size={11} /><span className="ell">{machine}</span>
                        </div>}
                      </button>
                    );
                  })}
                  {hidden > 0 && (
                    <button className="nav" style={{ color: "var(--faint)" }} aria-expanded={!!all[p]} onClick={() => setAll({ ...all, [p]: !all[p] })}>
                      {all[p] ? t.sidebar.fewerTasks : t.sidebar.moreTasks(hidden)}
                    </button>
                  )}
                  {shells.map((shell) => {
                    const on = view.name === "terminal" && view.id === shell.id;
                    return (
                      <div key={shell.id} className="project">
                        <button
                          className={`nav ${on ? "on" : ""}`}
                          aria-current={on ? "page" : undefined}
                          onClick={() => open({ name: "terminal", id: shell.id })}
                        >
                          <SquareTerminal size={14} />
                          <span className="ell">{shell.name}</span>
                        </button>
                        <button className="fold" aria-label={t.sidebar.closeTerminal(shell.name, pname(p))} title={t.common.close} onClick={() => void closeTerminal(shell.id)}>
                          <X size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        <button className="nav" style={{ color: "var(--faint)" }} onClick={() => void addProject()}>
          <Plus size={16} />{t.sidebar.addProject}
        </button>
      </div>
      {reachHosts.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div className="project">
            <span className="grp" style={{ flex: 1 }}>Orpheus Reach</span>
            <button
              className="fold"
              title={t.threadList.sync}
              onClick={() => {
                setReachBusy(true);
                void loadReachSnapshots().finally(() => setReachBusy(false));
              }}
            >
              <RefreshCw size={12} className={reachBusy ? "spin" : undefined} />
            </button>
          </div>
          {reachHosts.map((h) => {
            const snap = reachSnapshots.find((s) => s.host_id === h.id);
            const remoteAgents = snap?.agents ?? [];
            return (
              <div key={h.id} className="sessions">
                <div className="project">
                  <button
                    className="nav"
                    title={`${h.name} · ${h.target}`}
                    onClick={() => open({ name: "settings", page: "reach" })}
                  >
                    <Radio size={14} style={{ color: snap?.ok ? "var(--done)" : "var(--muted)" }} />
                    <span className="ell">{h.name}</span>
                    <span className="n">{remoteAgents.length || ""}</span>
                  </button>
                  {snap?.ok && <button className="fold" aria-label={t.remoteNew.title(h.name)} title={t.remoteNew.title(h.name)} onClick={() => useApp.setState({ remoteNew: { host: h.id } })}><Plus size={13} /></button>}
                </div>
                {snap?.error && <span className="err u-sm" role="status">{snap.error}</span>}
                {remoteAgents.map((ra) => {
                  const col = columnOf(ra.state);
                  const rModels = modelsUsed(ra);
                  return (
                    <button key={ra.id} type="button" className="thread-card"
                      aria-current={view.name === "remote" && view.host === h.id && view.id === ra.id ? "page" : undefined}
                      onClick={() => open({ name: "remote", host: h.id, id: ra.id })} title={`${ra.title || t.common.untitled} · ${h.name}`}>
                      <div className="thread-top">
                        <AgentIcon kind={ra.kind} size={14} />
                        <span className="thread-name ell">{ra.title || t.common.untitled}</span>
                        <span className={`dot ${col}`} />
                      </div>
                      <div className="thread-meta">
                        <span className="thread-machine ell">
                          <Laptop size={11} />
                          <span className="ell">{h.name}</span>
                        </span>
                        <span className="thread-models">
                          {rModels[0] && <span className="ell">{rModels[0]}</span>}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span className="grp">{t.external.title}</span>
        <div className="project">
          <button className={`nav ${view.name === "sessions" ? "on" : ""}`} title={t.external.hint} onClick={() => open({ name: "sessions" })}>
            <ExternalLink size={16} />
            <span className="ell">{t.external.menu}</span>
            <span className="n">{external.length || ""}</span>
          </button>
          {external.length > 0 && (
            <button className="fold" aria-label={t.external.show} aria-expanded={listed} onClick={() => (setListed(!listed), saveLayout({ sessions: !listed }))}>
              {listed ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )}
        </div>
        {listed && external.length > 0 && (
          <div className="sessions">
            {external.slice(0, SIDEBAR_SESSIONS).map((s) => {
              const on = view.name === "session" && view.session.id === s.id;
              const title = s.title || t.common.untitled;
              const state = s.busy ? t.external.busy : t.external.idle;
              return (
                <button key={s.id} className={`nav ${on ? "on" : ""}`} title={`${title} · ${s.cwd} · ${state}`} aria-current={on ? "page" : undefined} onClick={() => open({ name: "session", session: s })}>
                  <AgentIcon kind={s.kind ?? "claude"} size={13} />
                  <span className={`dot ${s.busy ? "working" : "idle"}`} role="img" aria-label={state} />
                  <span className="ell">{title}</span>
                  <span className="n ell where">{folderOf(s.cwd)}</span>
                </button>
              );
            })}
            {external.length > SIDEBAR_SESSIONS && (
              <button className="nav" style={{ color: "var(--faint)" }} onClick={() => open({ name: "sessions" })}>
                {t.external.more(external.length - SIDEBAR_SESSIONS)}
              </button>
            )}
          </div>
        )}
      </div>
      <button className={`nav ${view.name === "settings" ? "on" : ""}`} style={{ marginTop: "auto", flex: "none" }} onClick={() => open({ name: "settings" })}>
        <Settings size={16} />{t.sidebar.settings}
      </button>
      <UpdateButton />
      <LimitChip />
      {working > 0 && <div className="row" style={{ marginTop: -12, flex: "none", padding: "4px 14px 6px" }}>
        <span className="dot working" />
        <span className="muted u-sm">{t.sidebar.workingNow(working)}</span>
      </div>}
    </nav>
  );
}
