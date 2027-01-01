import type { Terminal as XTerm } from "@xterm/xterm";
import { ArrowLeft, Columns2, Plus, Rows2, Square, SquareTerminal, X } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { Terminal } from "../components/Terminal";
import { useT } from "../i18n/useT";
import { useProjectName } from "../lib/useProjectName";
import { useApp } from "../store/app";

type SplitLayout = "single" | "columns" | "rows";

/** Multi-tab project shell workspace with flexible side-by-side or stacked split panes. */
export function TerminalView({ id }: { id: string }) {
  const t = useT();
  const pname = useProjectName();
  const terminals = useApp((s) => s.terminals);
  const terminal = terminals.find((shell) => shell.id === id);
  const modal = useApp((s) => s.modal);
  const term = useRef<XTerm>(null);
  const splitTerm = useRef<XTerm>(null);
  const container = useRef<HTMLDivElement>(null);
  const { open, openTerminal, closeTerminal, apply } = useApp.getState();

  const [layout, setLayout] = useState<SplitLayout>("single");
  const [secondaryId, setSecondaryId] = useState<string>("");
  const [ratio, setRatio] = useState(50);

  const sameProject = terminal
    ? terminals.filter((item) => item.project === terminal.project)
    : [];
  const tabs = sameProject.length > 0 ? sameProject : terminals;
  const secondary = terminals.find((item) => item.id === secondaryId && item.id !== id)
    ?? tabs.find((item) => item.id !== id)
    ?? terminals.find((item) => item.id !== id);

  useEffect(() => {
    if (layout !== "single" && !secondary) {
      setLayout("single");
    }
  }, [layout, secondary]);

  if (!terminal) return null;

  const startSplit = async (next: SplitLayout) => {
    if (next === "single") {
      setLayout("single");
      return;
    }
    const existing = terminals.find((item) => item.id !== id);
    if (existing) {
      setSecondaryId(existing.id);
      setLayout(next);
      return;
    }
    const created = await openTerminal(terminal.project, false);
    if (created) {
      setSecondaryId(created.id);
      setLayout(next);
    }
  };

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !container.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = container.current.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const pct = layout === "columns"
        ? ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100
        : ((ev.clientY - rect.top) / Math.max(1, rect.height)) * 100;
      setRatio(Math.round(Math.min(80, Math.max(20, pct))));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <main className="shell">
      <header className="top">
        <button className="btn" aria-label={t.agent.backToBoard} style={{ width: 32, padding: 0, justifyContent: "center" }} onClick={() => open({ name: "board" })}>
          <ArrowLeft size={16} />
        </button>
        <SquareTerminal size={20} color="var(--muted)" style={{ flex: "none" }} />
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
          <h1 className="ell" style={{ fontSize: 16, lineHeight: 1.3 }}>{terminal.name}</h1>
          <span className="meta ell" title={terminal.project}>{pname(terminal.project)} · {terminal.project}</span>
        </div>
        <span className="u-push" />
        <div className="switch" role="group" aria-label="Terminal split layout">
          <button type="button" aria-pressed={layout === "single"} title="Single pane" onClick={() => void startSplit("single")}>
            <Square size={12} />
          </button>
          <button type="button" aria-pressed={layout === "columns"} title="Split left/right" onClick={() => void startSplit("columns")}>
            <Columns2 size={12} />
          </button>
          <button type="button" aria-pressed={layout === "rows"} title="Split top/bottom" onClick={() => void startSplit("rows")}>
            <Rows2 size={12} />
          </button>
        </div>
        <button className="btn sm ghost" onClick={() => closeTerminal(id)}>{t.common.close}</button>
      </header>

      <div className="row" role="tablist" aria-label="Open terminals" style={{ padding: "6px 12px", gap: 6, borderBottom: "1px solid var(--line)", overflowX: "auto", flex: "none" }}>
        {terminals.map((tab) => {
          const active = tab.id === id;
          return (
            <div
              key={tab.id}
              className="row"
              style={{
                gap: 4,
                padding: "3px 8px",
                borderRadius: 7,
                border: `1px solid ${active ? "var(--line2)" : "var(--line)"}`,
                background: active ? "var(--s2)" : "transparent",
                flex: "none",
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="btn sm ghost"
                style={{ height: 22, padding: "0 4px", fontWeight: active ? 600 : 400 }}
                onClick={() => open({ name: "terminal", id: tab.id })}
              >
                <SquareTerminal size={12} />
                <span>{tab.name}</span>
                {tab.project !== terminal.project && <span className="meta">· {pname(tab.project)}</span>}
              </button>
              <button
                type="button"
                className="btn sm ghost"
                aria-label={`Close ${tab.name}`}
                style={{ height: 20, width: 20, padding: 0, justifyContent: "center" }}
                onClick={() => void closeTerminal(tab.id)}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="btn sm"
          aria-label="New terminal tab"
          onClick={() => void openTerminal(terminal.project)}
        >
          <Plus size={13} />
          New tab
        </button>
      </div>

      <div
        ref={container}
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: layout === "rows" ? "column" : "row",
          position: "relative",
        }}
      >
        <div style={{ flex: layout === "single" ? 1 : `0 0 ${ratio}%`, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
          <Terminal
            key={id}
            id={id}
            handle={term}
            agentKeys={false}
            hidden={!!modal}
            drops={!modal}
            onGone={() => apply({ type: "terminal_closed", id })}
          />
        </div>
        {layout !== "single" && secondary && (
          <>
            <div
              role="separator"
              aria-orientation={layout === "columns" ? "vertical" : "horizontal"}
              aria-label="Resize split terminal"
              onPointerDown={startDrag}
              onDoubleClick={() => setRatio(50)}
              style={{
                flex: "none",
                width: layout === "columns" ? 5 : "100%",
                height: layout === "rows" ? 5 : "100%",
                cursor: layout === "columns" ? "col-resize" : "row-resize",
                background: "var(--line)",
              }}
            />
            <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
              <div className="row" style={{ padding: "4px 10px", gap: 8, borderBottom: "1px solid var(--line)", background: "var(--s1)", flex: "none" }}>
                <SquareTerminal size={12} color="var(--muted)" />
                <select
                  aria-label="Split terminal"
                  className="field"
                  style={{ height: 24, fontSize: 12, flex: 1, maxWidth: 260 }}
                  value={secondary.id}
                  onChange={(e) => setSecondaryId(e.target.value)}
                >
                  {terminals
                    .filter((item) => item.id !== id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({pname(item.project)})
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className="btn sm ghost u-push"
                  aria-label="Close split pane"
                  onClick={() => setLayout("single")}
                >
                  <X size={12} />
                </button>
              </div>
              <Terminal
                key={secondary.id}
                id={secondary.id}
                handle={splitTerm}
                agentKeys={false}
                hidden={!!modal}
                drops={false}
                onGone={() => apply({ type: "terminal_closed", id: secondary.id })}
              />
            </div>
          </>
        )}
      </div>
    </main>
  );
}
