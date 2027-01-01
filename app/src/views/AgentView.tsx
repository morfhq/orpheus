import type { Terminal as XTerm } from "@xterm/xterm";
import { ArrowLeft, Code, MessageSquare, PanelRight, Square, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { AgentAvatar } from "../components/AgentAvatar";
import { AgentPanel } from "../components/AgentPanel";
import { CheckBar } from "../components/CheckBar";
import { EditorView } from "../components/EditorView";
import { TaskActions } from "../components/TaskActions";
import { TerminalDrawer } from "../components/TerminalDrawer";
import { MergeDialog } from "../components/MergeDialog";
import { PullRequestDialog } from "../components/PullRequestDialog";
import { AgentQuestion } from "../components/QuestionActions";
import { Terminal } from "../components/Terminal";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { type Agent, api } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useMedia } from "../lib/useMedia";
import { useApp } from "../store/app";
import { acted } from "../store/queueState";
import { hasChat, isStranded, loadMode, type Mode, saveMode } from "../store/chat";
import { canResume, columnOf, elapsed } from "../store/board";
import { loadPrefs, NARROW, type PanelTab, savePrefs, tabsOf } from "../store/panel";
import { actionFor, bindings } from "../store/shortcuts";
import { ChatView } from "./ChatView";
import { useProjectName } from "../lib/useProjectName";

const CHIP = {
  turn: { background: "var(--turn-soft)", color: "var(--turn)" },
  done: { background: "var(--done-soft)", color: "var(--done)" },
  working: { background: "var(--s3)", color: "var(--text)" },
  idle: { background: "var(--s3)", color: "var(--muted)" },
};

export function AgentView({ id, initialTab, quiet }: {
  id: string;
  initialTab?: PanelTab;
  /** Leaves the focus alone, so keys answer and review instead of being typed. */
  quiet?: boolean;
}) {
  const [ending, setEnding] = useState(false);
  const t = useT();
  const pname = useProjectName();
  const agent = useApp((s) => s.agents[id]);
  const rivals = useApp((s) => Object.values(s.agents).filter((a) => a.id !== id && a.race && a.race === s.agents[id]?.race).length);
  const combo = useApp(useShallow((s) => bindings(s.settings.shortcuts))).toggle_panel;
  const { open, fail } = useApp.getState();

  const narrow = useMedia(NARROW);
  const [tab, setTab] = useState<PanelTab>(initialTab ?? "info");
  // Beside the terminal the choice is remembered; over it, it starts closed.
  const [docked, setDocked] = useState(() => !!initialTab || loadPrefs().open);
  const [floated, setFloated] = useState(!!initialTab);
  const [expanded, setExpanded] = useState(false);
  const shown = narrow ? floated : docked;
  const show = (next: boolean) => {
    if (!next) setExpanded(false);
    if (narrow) setFloated(next);
    else {
      setDocked(next);
      savePrefs({ open: next });
    }
  };

  const tabs = agent ? tabsOf(agent) : [];
  const current = tabs.includes(tab) ? tab : "info";
  const wide = shown && expanded && current === "diff";
  // Part or all of the terminal is behind the panel.
  const covered = wide || (shown && narrow);

  useEffect(() => {
    const side = (event: Event) => {
      const { from, to } = (event as CustomEvent).detail;
      if (from !== id) return;
      useApp.setState({ sideThread: to });
      setTab("split");
      setExpanded(false);
      setDocked(true);
      setFloated(true);
    };
    window.addEventListener("orpheus-side", side);
    return () => window.removeEventListener("orpheus-side", side);
  }, [id]);

  const [preferred, setPreferred] = useState(loadMode);
  // Set when there is no terminal left to show; it is not the user's choice.
  const [gone, setGone] = useState(false);
  const [forced, setForced] = useState(false);
  const chats = !!agent && hasChat(agent.kind);
  const stranded = !!agent && isStranded(agent, gone);
  const mode: Mode = chats && (agent?.native || (agent?.continuation && !agent.session_id) || stranded || forced) ? "chat" : chats ? preferred : "terminal";
  // The web editor covers the chat and the terminal, which keep running under it.
  // Once opened it stays, so that coming back does not reload it.
  const [editing, setEditing] = useState(false);
  const searchTarget = useApp(s=>s.searchTarget);
  useEffect(()=>{
    if(searchTarget?.agentId === id){setForced(true);setEditing(false);}
  },[searchTarget,id]);
  const [editorOpened, setEditorOpened] = useState(false);
  const [shellDrawer, setShellDrawer] = useState(false);
  const drawerCount = useApp((s) =>
    agent ? s.terminals.filter((term) => term.project === (agent.cwd || agent.project)).length : 0,
  );
  const editorTarget = useApp((s) => s.editorTarget);
  const showEditor = (next: boolean) => {
    setEditing(next);
    if (next) setEditorOpened(true);
  };
  useEffect(() => {
    if (editorTarget?.agentId === id) showEditor(true);
  }, [editorTarget?.stamp, id]);
  const chat = mode === "chat";
  const choose = (next: Mode) => {
    setEditing(false);
    setForced(false);
    setPreferred(next);
    saveMode(next);
  };
  useEffect(() => {
    if (stranded) setForced(true);
    else if (agent?.state !== "exited") setGone(false);
  }, [stranded, agent?.state]);

  const term = useRef<XTerm>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLElement>(null);
  const wasCovered = useRef(false);
  const workspace = useRef<HTMLDivElement>(null);
  const focusInput = () => {
    const editor = workspace.current?.querySelector<HTMLElement>(".zed-shell:not([inert])");
    if (editor && editor.style.display !== "none") {
      (editor.querySelector<HTMLElement>(".cm-content, .zed-tree-btn, button") ?? editor).focus();
    } else (chat ? composer.current : term.current)?.focus();
  };
  const closeDrawer = () => {
    setShellDrawer(false);
    if (!covered) requestAnimationFrame(focusInput);
  };
  useEffect(() => {
    // Keys follow what is on top, so that Esc closes it.
    if (covered) panel.current?.focus();
    else if (wasCovered.current) focusInput();
    wasCovered.current = covered;
  }, [covered]);
  const wasChat = useRef(chat);
  useEffect(() => {
    if (wasChat.current && !chat && !covered) term.current?.focus();
    wasChat.current = chat;
  }, [chat]);

  const latest = useRef({ shown, wide, show });
  latest.current = { shown, wide, show };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const { modal, settings } = useApp.getState();
      if (target.dataset.recording !== undefined || modal || document.querySelector(".scrim") || target.closest(".pop, [role=menu]")) return;
      const { shown, wide, show } = latest.current;
      if (actionFor(e, settings.shortcuts) === "toggle_panel") show(!shown);
      // In the terminal and in fields, Esc is theirs.
      else if (e.key === "Escape" && !target.matches("textarea, input:not([type=checkbox])") && panel.current?.hasAttribute("data-esc")) {
        if (wide) setExpanded(false);
        else show(false);
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // A new question must not wait behind the expanded diff.
  useEffect(() => {
    if (agent?.question) setExpanded(false);
  }, [agent?.question?.id]);

  const [merging, setMerging] = useState(false);
  const [proposing, setProposing] = useState(false);
  const [prUrl, setPrUrl] = useState<string | null>(null);
  // A dialog on top takes the files instead.
  const modal = useApp((s) => s.modal);
  // Only asks `gh` when the banner that shows the answer is on screen.
  const reviewing = shown && current === "diff" && !!agent?.worktree && (agent.added > 0 || agent.removed > 0);
  useEffect(() => {
    if (!reviewing) return;
    let stale = false;
    api
      .mergePlan(id)
      .then((p) => {
        useApp.getState().notePr(id, !!p.pr_url);
        if (!stale) setPrUrl(p.pr_url);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [id, reviewing]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  // The view too: asking again for the tab that was left has to bring it back.
  const view = useApp((s) => s.view);
  useEffect(() => {
    if (!initialTab) return;
    setTab(initialTab);
    setDocked(true);
    setFloated(true);
  }, [initialTab, view]);

  if (!agent) return <main className="shell"><p className="meta" style={{ padding: 20 }}>{t.agent.archived}</p></main>;
  const column = columnOf(agent.state);
  const exited = agent.state === "exited";
  const shell = agent.kind === "shell";
  const time = elapsed(agent.state_since, now);
  const destination = [pname(agent.project), agent.branch, agent.saving && t.card.saving].filter(Boolean).join(" · ");

  const requestChanges = () => {
    setEditing(false);
    if (narrow) show(false);
    else setExpanded(false);
    // Once the panel is out of the way.
    requestAnimationFrame(focusInput);
  };
  const screen = () => (term.current ? lastLines(term.current, 8) : "");
  const toTerminal = () => choose("terminal");
  const showDiff = () => {
    setTab("diff");
    show(true);
  };

  return (
    <main className="shell task-shell">
      <header className="top task-header">
        <button className="btn" aria-label={t.agent.backToBoard} style={{ width: 32, padding: 0, justifyContent: "center" }} onClick={() => open({ name: "board" })}>
          <ArrowLeft size={16} />
        </button>
        <div className="task-avatar"><AgentAvatar agent={agent} /></div>
        <div className="task-identity">
          <h1 className="ell" title={agent.title}>{agent.title || t.common.untitled}</h1>
          <div className="meta ell" title={agent.cwd}>{destination}</div>
        </div>
        <div className="switch" role="group" aria-label={t.agent.view}>
          {chats && (
            <button aria-pressed={chat && !editing} aria-label={t.agent.chat} onClick={() => choose("chat")}>
              <MessageSquare size={13} />
              <span className="task-label">{t.agent.chat}</span>
            </button>
          )}
          <button aria-pressed={!chat && !editing} aria-label="Terminal" disabled={stranded || agent.native} title={stranded ? t.agent.noTerminalLeft : undefined} onClick={toTerminal}>
            <SquareTerminal size={13} />
            <span className="task-label">Terminal</span>
          </button>
          <button aria-pressed={editing} aria-label={t.agent.editor} onClick={() => showEditor(true)}>
            <Code size={13} />
            <span className="task-label">{t.agent.editor}</span>
          </button>
        </div>
        <span className="row task-status" title={time} style={CHIP[column]}>
          <span className={`dot ${column}`} />
          <span className="ell">{exited ? t.common.exited(agent.exit_code) : t.columns[column].title}</span>
          <span className="task-time">{column === "turn" ? t.time.ago(time) : time}</span>
        </span>
        {column === "working" && !shell && (!chat || editing) && (
          <button className="btn sm" aria-label={t.agent.stop} title={t.agent.stopHint}
            onClick={() => api.pause(id).catch(e => fail(e))}><Square size={13}/><span className="task-label">{t.agent.stop}</span></button>
        )}
        {ending && (
          <ConfirmDialog title={t.agent.endTitle} hint={t.agent.endHint} action={t.agent.end} onClose={() => setEnding(false)} onConfirm={() => (setEnding(false), api.kill(id).catch((e) => fail(e)))} />
        )}
        <button
          type="button"
          className={`btn sm ${shellDrawer ? "pressed" : ""}`}
          aria-label={t.shellControls.toggle}
          aria-pressed={shellDrawer}
          title={t.shellControls.toggleHint}
          onClick={() => shellDrawer ? closeDrawer() : setShellDrawer(true)}
        >
          <SquareTerminal size={14} />
          <span className="task-label">Shell</span>
          {drawerCount > 0 && <span className="kbd task-label">{drawerCount}</span>}
        </button>
        <button className={`btn sm ${shown ? "pressed" : ""}`} aria-label={t.agent.sidebar} aria-pressed={shown} title={t.agent.toggleSidebar(shown, combo)} onClick={() => show(!shown)}>
          <PanelRight size={15} />
        </button>
        <TaskActions agent={id} onEnd={exited ? undefined : () => setEnding(true)}
          race={agent.race ?? undefined} runners={rivals + 1} />
      </header>
      <CheckBar agent={agent} />
      <div style={{ flex: 1, minHeight: 0, display: "flex", position: "relative" }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", position: "relative" }} inert={covered}>
          <div className="task-workspace" ref={workspace}>
          {/* It stays under the chat: the same session, at the same size. */}
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }} inert={chat || editing}>
            {/* A resumed agent has a new terminal: the key attaches again. */}
            {!agent.native && <Terminal key={exited ? "exited" : "live"} id={id} handle={term} agentKeys={!shell} hidden={covered || chat || editing} autoFocus={!quiet && !shellDrawer} drops={!chat && !editing && !exited && !modal && !merging && !proposing && !wide} onGone={() => setGone(true)} />}
            {exited ? (
              // The chat shows its own: never two of them.
              !chat && <Ended agent={agent} />
            ) : (
              !shell && !chat && agent.question && (
                <div className="composer">
                  <AgentQuestion key={agent.question.id} agent={agent} keys={!covered && !editing} />
                </div>
              )
            )}
          </div>
          {chat && <div inert={editing}>
            <ChatView
              key={id + (agent.continuation ?? "")}
              agent={agent}
              now={now}
              covered={covered || editing}
              autoFocus={!quiet && !shellDrawer}
              drops={!modal && !merging && !proposing && !covered && !editing}
              keys={!covered && !editing}
              field={composer}
              footer={exited && <Ended agent={agent} />}
              screen={screen}
              onTerminal={toTerminal}
              onDiff={showDiff}
            />
          </div>}
          {editorOpened && <EditorView agent={agent} active={editing} />}
          </div>
          {shellDrawer && <TerminalDrawer agent={agent} hidden={covered || !!modal || merging || proposing || ending} onClose={closeDrawer} />}
        </div>
        {shown && (
          <AgentPanel
            agent={agent}
            box={panel}
            tabs={tabs}
            tab={current}
            onTab={(next) => {
              setTab(next);
              if ((view.name === "agent" || view.name === "queue") && view.id === id)
                useApp.setState({ view: { ...view, tab: next } });
              if (next !== "diff") setExpanded(false);
            }}
            floating={narrow}
            expanded={wide}
            onExpand={setExpanded}
            prUrl={prUrl}
            onRequestChanges={requestChanges}
            onPropose={() => setProposing(true)}
            onMerge={() => setMerging(true)}
          />
        )}
      </div>
      {merging && <MergeDialog agent={agent} onClose={() => setMerging(false)} />}
      {proposing && <PullRequestDialog agent={agent} onClose={() => setProposing(false)} onOpened={setPrUrl} />}
    </main>
  );
}

/** What the terminal shows now, as plain text. */
function lastLines(term: XTerm, count: number): string {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let y = buffer.baseY + term.rows - 1; y >= 0 && lines.length < count; y--) {
    const line = buffer.getLine(y)?.translateToString(true) ?? "";
    if (line.trim()) lines.unshift(line);
  }
  return lines.join("\n");
}

/** Footer of an exited agent: archive, with or without the worktree. */
function Ended({ agent }: { agent: Agent }) {
  const t = useT();
  const { open, fail, toast } = useApp.getState();
  const [dirty, setDirty] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [refused, setRefused] = useState("");
  useEffect(() => {
    api.uncommitted(agent.id).then(setDirty).catch(() => setDirty([]));
  }, [agent.id]);

  const archive = (removeWorktree: boolean, force = false) =>
    api
      .archive(agent.id, removeWorktree, force)
      .then(() => {
        void api.editorStop(agent.id).catch(() => {});
        if (useApp.getState().view.name === "queue") acted(agent.id);
        else open({ name: "board" });
        toast({
          text: removeWorktree ? texts().agent.archivedAndRemoved : texts().agent.archivedToast,
          undo: removeWorktree ? undefined : () => void api.unarchive(agent.id).catch((e) => fail(e)),
        });
      })
      .catch((e) => (String(e).includes("the archive command") ? setRefused(String(e)) : fail(e, texts().agent.archiveFailed)));

  return (
    <div className="composer" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}>
      <div style={{ marginRight: "auto", fontSize: 13, flex: "1 1 220px" }}>
        <span className="muted">{t.agent.ended}</span>{" "}
        {dirty.length > 0 && <span className="err">{t.agent.uncommitted(dirty.length)}</span>}
      </div>
      {canResume(agent) && (
        <button className="btn white" onClick={() => void useApp.getState().resume(agent.id)}>{t.common.resume}</button>
      )}
      <button className="btn" onClick={() => archive(false)}>{t.agent.archive}</button>
      {agent.worktree && (
        <button className="btn danger" onClick={() => (dirty.length ? setConfirming(true) : archive(true))}>
          {t.agent.archiveAndRemove}
        </button>
      )}
      {refused && (
        <ConfirmDialog title={t.agent.removeAnywayTitle} hint={t.agent.changesLost} action={t.agent.removeAnyway} onClose={() => setRefused("")} onConfirm={() => archive(true, true)}>
          <span className="err" style={{ whiteSpace: "pre-wrap" }}>{refused}</span>
        </ConfirmDialog>
      )}
      {confirming && (
        <ConfirmDialog title={t.agent.discardTitle} hint={t.agent.cantUndo} action={t.agent.discardAndRemove} onClose={() => setConfirming(false)} onConfirm={() => archive(true, true)}>
          <div className="files" style={{ maxHeight: 200, overflow: "auto" }}>
            {dirty.map((f) => <div key={f}>{f}</div>)}
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}
