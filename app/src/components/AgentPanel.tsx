import { Maximize2, Minimize2, Plus, SquareTerminal, X } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import type { Agent } from "../lib/ipc";
import { api } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { columnOf } from "../store/board";
import { DEFAULT_PREFS, loadPrefs, type PanelTab, savePrefs, widthKey } from "../store/panel";
import { DiffView } from "./DiffView";
import { Divider } from "./Divider";
import { InfoView } from "./InfoView";
import { WebPane } from "./BrowserPane";
import { PrView } from "./PrView";
import { AgentIcon } from "./AgentIcon";
import { Terminal } from "./Terminal";
import { ChatView } from "../views/ChatView";
import { hasChat } from "../store/chat";

export const Changes = ({ agent }: { agent: Agent }) =>
  agent.added > 0 || agent.removed > 0 ? (
    <span style={{ display: "inline-flex", gap: 5, fontSize: 12, whiteSpace: "nowrap" }}>
      <span className="u-done">+{agent.added}</span><span className="u-del">−{agent.removed}</span>
    </span>
  ) : null;

export function AgentPanel({ agent, box, tabs, tab, onTab, floating, expanded, onExpand, prUrl, onRequestChanges, onPropose, onMerge }: {
  agent: Agent;
  box: RefObject<HTMLElement | null>;
  tabs: PanelTab[];
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  /** Over the terminal instead of beside it. */
  floating: boolean;
  /** The diff takes the whole view. */
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  prUrl: string | null;
  onRequestChanges: () => void;
  onPropose: () => void;
  onMerge: () => void;
}) {
  const t = useT();
  const fail = useApp((s) => s.fail);
  const [widths, setWidths] = useState(loadPrefs);
  const key = widthKey(tab);
  const changed = !!(agent.added || agent.removed);
  const column = columnOf(agent.state);

  const resize = (width: number) => setWidths((w) => ({ ...w, [key]: width }));
  const reset = () => {
    const width = DEFAULT_PREFS[key];
    resize(width);
    savePrefs({ [key]: width });
  };

  return (
    <>
      {!floating && !expanded && (
        <Divider box={box} width={widths[key]} onResize={resize} onSave={(width) => savePrefs({ [key]: width })} onReset={reset} />
      )}
      {/* Keeps the terminal's size behind the expanded diff, so the agent does not redraw. */}
      {!floating && expanded && <div className="agent-panel" aria-hidden style={{ width: widths[key], visibility: "hidden" }} />}
      <aside
        ref={box}
        tabIndex={-1}
        aria-label={t.panel.details}
        // Esc closes or restores it, instead of leaving the agent.
        data-esc={floating || expanded ? "" : undefined}
        className={`agent-panel ${expanded ? "expanded" : floating ? "floating" : ""}`}
        style={expanded ? undefined : { width: widths[key] }}
      >
        <div className="row" style={{ gap: 4, minHeight: 44, flex: "none", padding: "4px 10px", flexWrap: "wrap", borderBottom: "1px solid var(--line)" }}>
          {tabs.map((id) => (
            <button key={id} className={`tab ${id === tab ? "on" : ""}`} aria-pressed={id === tab} onClick={() => onTab(id)}>
              {t.panel.tabs[id]}
              {id === "diff" && <Changes agent={agent} />}
            </button>
          ))}
          <span className="u-push"/>
          {tab === "diff" && (expanded || changed) && (
            <button className="btn sm ghost" onClick={() => onExpand(!expanded)}>
              {expanded ? <><Minimize2 size={14} />{t.panel.restore}<span className="kbd">Esc</span></> : <><Maximize2 size={14} />{t.panel.expand}</>}
            </button>
          )}
        </div>
        {tab === "diff" && (column === "done" || column === "idle") && agent.worktree && changed && (
          <div className="banner" style={{ background: "var(--done-soft)", flexWrap: "wrap", rowGap: 8, gap: 8, padding: "10px 12px" }}>
            <span className="dot done" />
            <strong style={{ fontWeight: 600, fontSize: 13 }}>{t.panel.ready}</strong>
            <span className="u-push"/>
            {agent.state !== "exited" && <button className="btn sm" onClick={onRequestChanges}>{t.panel.requestChanges}</button>}
            {prUrl ? (
              <button className="btn sm" onClick={() => api.openUrl(prUrl).catch((e) => fail(e))}>{t.panel.viewPr}</button>
            ) : (
              <button className="btn sm" onClick={onPropose}>{t.panel.openPr}</button>
            )}
            <button className="btn sm white" onClick={onMerge}>{t.panel.approveMerge}</button>
          </div>
        )}
        {tab === "diff" ? (
          <DiffView id={agent.id} />
        ) : tab === "pr" ? (
          // Loads again once a pull request has just been opened.
          <PrView key={prUrl} agent={agent} onOpen={onPropose} />
        ) : tab === "preview" ? (
          <WebPane key={agent.id} agentId={agent.id} />
        ) : tab === "split" ? (
          <SplitAgentPane currentId={agent.id} />
        ) : (
          <InfoView agent={agent} />
        )}
      </aside>
    </>
  );
}

export function SplitAgentPane({ currentId }: { currentId: string }) {
  const t = useT();
  const all = useApp((s) => s.agents);
  const current = all[currentId];
  const agents = Object.values(all).filter((a) => a.id !== currentId && hasChat(a.kind));
  const allTerminals = useApp((s) => s.terminals);
  const terminals = current
    ? allTerminals.filter((term) => term.project === (current.cwd || current.project))
    : allTerminals;
  const { openTerminal, closeTerminal, apply } = useApp.getState();
  const selectedId = useApp(s => s.sideThread);
  const setSelectedId = (sideThread: string) => useApp.setState({sideThread});
  const [splitKind, setSplitKind] = useState<"task" | "terminal">("task");
  const [termTab, setTermTab] = useState<string>("");
  const target = agents.find((a) => a.id === selectedId) ?? agents[0];
  const activeTerm = terminals.find((term) => term.id === termTab) ?? terminals[0];
  const field = useRef<HTMLTextAreaElement>(null);
  const termHandle = useRef<import("@xterm/xterm").Terminal>(null);

  const openShellSplit = async () => {
    setSplitKind("terminal");
    if (terminals.length === 0 && current) {
      const created = await openTerminal(current.cwd || current.project, false);
      if (created) setTermTab(created.id);
    }
  };

  if (splitKind === "terminal") {
    return (
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <div className="row" style={{ padding: "8px 12px", gap: 8, borderBottom: "1px solid var(--line)" }}>
          <div className="switch" role="group" aria-label={t.shellControls.splitMode}>
            <button type="button" aria-pressed={false} onClick={() => setSplitKind("task")}>{t.shellControls.task}</button>
            <button type="button" aria-pressed={true} onClick={() => setSplitKind("terminal")}>Terminal</button>
          </div>
          <button
            type="button"
            className="btn sm u-push"
            onClick={() => {
              if (!current) return;
              void openTerminal(current.cwd || current.project, false).then((created) => {
                if (created) setTermTab(created.id);
              });
            }}
          >
            <Plus size={12} />
            {t.shellControls.tab}
          </button>
        </div>
        <div className="row" role="tablist" aria-label={t.shellControls.splitTabs} style={{ padding: "4px 10px", gap: 6, borderBottom: "1px solid var(--line)", overflowX: "auto", flex: "none" }}>
          {terminals.map((item) => {
            const on = item.id === activeTerm?.id;
            return (
              <div key={item.id} className="row" style={{ gap: 4, padding: "2px 6px", borderRadius: 6, border: `1px solid ${on ? "var(--line2)" : "var(--line)"}`, background: on ? "var(--s2)" : "transparent", flex: "none" }}>
                <button type="button" role="tab" aria-selected={on} className="btn sm ghost" style={{ height: 20, padding: "0 4px", fontSize: 12 }} onClick={() => setTermTab(item.id)}>
                  <SquareTerminal size={12} />
                  <span>{item.name}</span>
                </button>
                <button type="button" className="btn sm ghost" aria-label={`${t.common.close} ${item.name}`} style={{ height: 18, width: 18, padding: 0, justifyContent: "center" }} onClick={() => void closeTerminal(item.id)}>
                  <X size={11} />
                </button>
              </div>
            );
          })}
        </div>
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          {activeTerm ? (
            <Terminal
              key={activeTerm.id}
              id={activeTerm.id}
              handle={termHandle}
              agentKeys={false}
              hidden={false}
              drops={false}
              onGone={() => apply({ type: "terminal_closed", id: activeTerm.id })}
            />
          ) : (
            <p className="meta" style={{ padding: 12 }}>{t.shellControls.none}</p>
          )}
        </div>
      </div>
    );
  }

  if (agents.length === 0) {
    return (
      <div className="empty" style={{ margin: 16 }}>
        <span>{t.execution.splitEmpty}</span>
        {current && (
          <button type="button" className="btn sm" onClick={() => void openShellSplit()}>
            <SquareTerminal size={13} />
            {t.shellControls.openSplit}
          </button>
        )}
      </div>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div className="row" style={{ padding: "8px 12px", gap: 8, borderBottom: "1px solid var(--line)" }}>
        <div className="switch" role="group" aria-label={t.shellControls.splitMode}>
          <button type="button" aria-pressed={true} onClick={() => setSplitKind("task")}>{t.shellControls.task}</button>
          <button type="button" aria-pressed={false} onClick={() => void openShellSplit()}>Terminal</button>
        </div>
        <select
          aria-label={t.execution.chooseTask}
          className="field"
          style={{ flex: 1, height: 28, fontSize: 12 }}
          value={target?.id ?? ""}
          onChange={(e) => setSelectedId(e.target.value)}
        >
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title || a.id} ({a.bot ?? a.kind})
            </option>
          ))}
        </select>
        {target && (
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => useApp.getState().open({ name: "agent", id: target.id })}
          >
            {t.execution.focus}
          </button>
        )}
      </div>
      {target && (
        <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
          <div className="row" style={{ padding: "4px 12px", gap: 6, borderBottom: "1px solid var(--line)", background: "var(--bg)" }}>
            <AgentIcon kind={target.kind} size={13} />
            <span className="meta ell">{target.branch || target.cwd}</span>
          </div>
          <div style={{ position: "relative", height: "calc(100% - 26px)" }}>
            <ChatView
              key={target.id + (target.continuation ?? "")}
              agent={target}
              now={Date.now()}
              covered={false}
              autoFocus={false}
              drops={false}
              keys={false}
              field={field}
              footer={null}
              screen={() => ""}
              onTerminal={() => useApp.getState().open({ name: "agent", id: target.id })}
              onDiff={() => useApp.getState().open({ name: "agent", id: target.id, tab: "diff" })}
            />
          </div>
        </div>
      )}
    </div>
  );
}
