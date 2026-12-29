import { ChevronsLeft, ChevronsRight, ExternalLink, Rows2, Rows4, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AgentCard } from "../components/AgentCard";
import { RaceCard } from "../components/RaceCard";
import { Filo } from "../components/Sprite";
import { Dot } from "../components/ui";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { cardsByColumn, type ColumnId, COLUMNS, groupByColumn, search } from "../store/board";
import { bindings } from "../store/shortcuts";
import { useMedia } from "../lib/useMedia";
import { type Density, loadLayout, saveLayout, TIGHT_BOARD } from "../store/layout";
import { useProjectName } from "../lib/useProjectName";

export function Board() {
  const t = useT();
  const pname = useProjectName();
  const agents = useApp((s) => s.agents);
  const filter = useApp((s) => s.filter);
  const outside = useApp((s) => s.sessions.length);
  const keys = bindings(useApp((s) => s.settings.shortcuts));
  const jumpOldest = useApp((s) => s.jumpOldest);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  const all = Object.values(agents);
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState(loadLayout);
  const change = (next: Partial<typeof layout>) => (setLayout({ ...layout, ...next }), saveLayout(next));
  const tight = useMedia(TIGHT_BOARD);
  const idleOpen = layout.idle ?? !tight;
  // The button that was pressed is replaced: the focus follows to the new one.
  const toggled = useRef(false);
  const follow = (el: HTMLButtonElement | null) => {
    if (el && toggled.current) el.focus();
    if (el) toggled.current = false;
  };
  const toggleIdle = () => ((toggled.current = true), change({ idle: !idleOpen }));
  const inProject = all.filter((a) => !filter || a.project === filter);
  const matching = new Set(search(inProject, query).map((a) => a.id));
  const shown = query.trim() ? inProject.filter((a) => matching.has(a.id)) : inProject;
  const columns = cardsByColumn(shown);
  const waiting = groupByColumn(shown).turn.length;
  const summary = all.length
    ? t.board.summary(shown.length, waiting)
    : t.board.noAgents;

  // Your turn and Done are read and acted on from the board: they stay whole.
  const short = (id: ColumnId) => layout.density === "compact" && (id === "working" || id === "idle");

  return (
    <main className="shell">
      <header className="top">
        <h1>{t.board.title}</h1>
        <span className="meta ell">{summary}</span>
        {filter && (
          <button className="btn sm" onClick={() => useApp.setState({ filter: null })}>
            <span className="pmark">{pname(filter)[0]?.toUpperCase()}</span>
            {pname(filter)}
            <X size={14} aria-label={t.board.clearFilter} />
          </button>
        )}
        <span className="u-push"/>
        <div className="switch" role="group" aria-label={t.board.density}>
          {/* A tight window has no room for the words. */}
          {(["comfortable", "compact"] as Density[]).map((d) => (
            <button key={d} aria-pressed={layout.density === d} aria-label={t.board[d]} title={t.board[d]} onClick={() => change({ density: d })}>
              {tight ? d === "compact" ? <Rows4 size={13} /> : <Rows2 size={13} /> : t.board[d]}
            </button>
          ))}
        </div>
        {all.length > 0 && (
          <input
            type="search"
            aria-label={t.board.filterCards}
            className="field"
            style={{ width: 200, height: 30 }}
            placeholder={t.board.filterCards}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && query && (e.stopPropagation(), setQuery(""))}
          />
        )}
        {waiting > 0 && (
          <button className="btn turn" onClick={jumpOldest}>
            {t.board.answerOldest}<span className="kbd">{keys.jump}</span>
          </button>
        )}
      </header>
      {outside > 0 && (
        <button className="outside" onClick={() => useApp.getState().open({ name: "sessions" })}>
          <ExternalLink size={13} />{t.external.openOutside(outside)}
        </button>
      )}
      <div className={`board ${idleOpen ? "" : "slim"}`}>
        {COLUMNS.map((id) => id === "idle" && !idleOpen ? (
          <section key={id} aria-label={t.columns[id].title} className="col">
            <button ref={follow} className="strip" aria-expanded={false} title={t.board.openColumn(t.columns[id].title)} onClick={toggleIdle}>
              <ChevronsLeft size={14} aria-hidden />
              <Dot column={id} />
              <span className="name">{t.columns[id].title}</span>
              <span className="meta">{columns[id].length}</span>
            </button>
          </section>
        ) : (
          <section key={id} aria-label={t.columns[id].title} className="col">
            <div className="colhead">
              <Dot column={id} />
              <span className={`ct-${id}`}>{t.columns[id].title}</span>
              <span className="n">{columns[id].length}</span>
              {id === "idle" && (
                <button ref={follow} className="fold u-push" aria-expanded aria-label={t.board.closeColumn(t.columns[id].title)} title={t.board.closeColumn(t.columns[id].title)} onClick={toggleIdle}>
                  <ChevronsRight size={14} />
                </button>
              )}
            </div>
            {columns[id].map((group) =>
              group.length > 1 && group[0].race ? (
                <RaceCard key={group[0].race} runners={group} column={id} now={now} compact={short(id)} />
              ) : (
                <AgentCard key={group[0].id} agent={group[0]} workers={group.slice(1)} now={now} compact={short(id)} />
              ),
            )}
            {columns[id].length === 0 && (
              <div className="empty">
                {all.length === 0 && id === "working" ? (
                  <>
                    <Filo pose="sleep" scale={3} />
                    <span>{t.board.nothingRunning}</span>
                    <button className="btn white sm" onClick={() => useApp.setState({ modal: "new" })}>
                      {t.board.createFirst}<span className="kbd">{keys.new_task}</span>
                    </button>
                  </>
                ) : (
                  <span>{t.columns[id].empty}</span>
                )}
              </div>
            )}
          </section>
        ))}
      </div>
    </main>
  );
}
