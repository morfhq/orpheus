import type { Terminal as XTerm } from "@xterm/xterm";
import { Plus, SquareTerminal, X } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import type { Agent } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { resizeHandle, usePaneRoom } from "./resizeHandle";
import { Terminal } from "./Terminal";

/** Multi-tab shell drawer docked at the bottom of an AgentView. */
export function TerminalDrawer({
  agent,
  hidden = false,
  onClose,
}: {
  agent: Pick<Agent, "cwd" | "project">;
  hidden?: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const allTerminals = useApp((s) => s.terminals);
  const { openTerminal, closeTerminal, apply } = useApp.getState();
  const directory = agent.cwd || agent.project;
  const matching = allTerminals.filter((t) => t.project === directory);
  const [activeId, setActiveId] = useState<string>("");
  const [height, setHeight] = useState(240);
  const drawer = useRef<HTMLElement>(null);
  const room = usePaneRoom(drawer, "height");
  const max = room ? Math.min(520, Math.floor(room * 0.55)) : 520;
  const min = Math.min(140, max);
  const visibleHeight = Math.min(height, max);
  const termRef = useRef<XTerm>(null);
  const spawnedOnce = useRef(false);

  const active = matching.find((t) => t.id === activeId) ?? matching[0];

  useEffect(() => {
    if (matching.length === 0 && !spawnedOnce.current) {
      spawnedOnce.current = true;
      void openTerminal(directory, false).then((created) => {
        if (created) setActiveId(created.id);
      });
    }
  }, [matching.length, directory, openTerminal]);

  const addTab = async () => {
    const created = await openTerminal(directory, false);
    if (created) setActiveId(created.id);
  };

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = visibleHeight;
    const move = (ev: PointerEvent) => {
      setHeight(Math.round(Math.min(max, Math.max(min, startH + startY - ev.clientY))));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <section ref={drawer}
      aria-label={t.shellControls.drawer}
      style={{
        height,
        maxHeight: "55%",
        flex: "none",
        display: "flex",
        flexDirection: "column",
        borderTop: "1px solid var(--line)",
        background: "var(--bg)",
      }}
    >
      <div
        {...resizeHandle("horizontal", visibleHeight, min, max, -20, setHeight)}
        aria-label={t.shellControls.resize}
        onPointerDown={startResize}
        onDoubleClick={() => setHeight(240)}
        style={{ height: 4, cursor: "row-resize", background: "var(--line)" }}
      />
      <div className="row" role="tablist" aria-label={t.shellControls.terminals} style={{ padding: "4px 10px", gap: 6, borderBottom: "1px solid var(--line)", overflowX: "auto", flex: "none" }}>
        <span className="meta ell" title={directory}>{directory.split(/[\\/]/).pop()}</span>
        {matching.map((tab) => {
          const isCurrent = tab.id === active?.id;
          return (
            <div
              key={tab.id}
              className="row"
              style={{
                gap: 4,
                padding: "2px 6px",
                borderRadius: 6,
                border: `1px solid ${isCurrent ? "var(--line2)" : "var(--line)"}`,
                background: isCurrent ? "var(--s2)" : "transparent",
                flex: "none",
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isCurrent}
                className="btn sm ghost"
                style={{ height: 20, padding: "0 4px", fontSize: 12 }}
                onClick={() => setActiveId(tab.id)}
              >
                <SquareTerminal size={12} />
                <span>{tab.name}</span>
              </button>
              <button
                type="button"
                className="btn sm ghost"
                aria-label={`${t.common.close} ${tab.name}`}
                style={{ height: 18, width: 18, padding: 0, justifyContent: "center" }}
                onClick={() => void closeTerminal(tab.id)}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        <button type="button" className="btn sm" aria-label={t.shellControls.add} onClick={() => void addTab()}>
          <Plus size={12} />
          {t.shellControls.newShell}
        </button>
        <button type="button" className="btn sm ghost u-push" aria-label={t.shellControls.hide} onClick={onClose}>
          <X size={13} />
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {active ? (
          <Terminal
            key={active.id}
            id={active.id}
            handle={termRef}
            agentKeys={false}
            hidden={hidden}
            drops={false}
            onGone={() => apply({ type: "terminal_closed", id: active.id })}
          />
        ) : (
          <p className="meta" style={{ padding: 12 }}>{spawnedOnce.current ? t.shellControls.empty : t.shellControls.starting}</p>
        )}
      </div>
    </section>
  );
}
