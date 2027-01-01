import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { AgentIcon } from "../components/AgentIcon";
import { Filo } from "../components/Sprite";
import { Skeleton } from "../components/ui";
import { locale } from "../i18n";
import { useT } from "../i18n/useT";
import { api, type ExternalSession } from "../lib/ipc";
import { useProjectName } from "../lib/useProjectName";
import { useApp } from "../store/app";
import { projectOf } from "../store/external";

/** The sessions opened outside Orpheus: those open now and those that ended lately. */
export function SessionsView() {
  const t = useT();
  const open = useApp((s) => s.sessions);
  const [ended, setEnded] = useState<ExternalSession[]>();
  // Again when one opens or ends.
  const ids = open.map((s) => s.id).join();
  useEffect(() => {
    let stale = false;
    api
      .recentSessions()
      // A daemon from before the update doesn't know the method.
      .catch(() => [])
      .then((list) => !stale && setEnded(list));
    return () => {
      stale = true;
    };
  }, [ids]);

  return (
    <main className="shell">
      <header className="top">
        <h1>{t.external.title}</h1>
      </header>
      <div style={{ flex: 1, overflow: "auto", padding: "16px 20px", display: "flex", flexDirection: "column", gap: 8 }}>
        {!ended && open.length === 0 && <Skeleton rows={4} />}
        {ended?.length === 0 && open.length === 0 && (
          <div className="empty" style={{ border: 0, margin: "auto" }}>
            <Filo pose="idle" scale={2} />
            <span>{t.external.empty}</span>
          </div>
        )}
        {open.length > 0 && <span className="grp">{t.external.openNow}</span>}
        {open.map((s) => <Row key={s.id} session={s} />)}
        {!ended && open.length > 0 && <Skeleton rows={2} />}
        {!!ended?.length && <span className="grp">{t.external.recent}</span>}
        {ended?.filter((s) => !open.some((o) => o.id === s.id)).map((s) => <Row key={s.id} session={s} />)}
      </div>
    </main>
  );
}

function Row({ session }: { session: ExternalSession }) {
  const t = useT();
  const pname = useProjectName();
  const projects = useApp((s) => s.projects);
  const project = projectOf(session.cwd, projects);
  const state = session.kind && session.kind !== "claude" ? t.common.unverifiedSession : !session.open ? t.external.ended : session.busy ? t.external.busy : t.external.idle;
  return (
    <button className="botcard" style={{ flex: "none", textAlign: "left" }} onClick={() => useApp.getState().open({ name: "session", session })}>
      {session.kind ? <AgentIcon kind={session.kind} size={16} /> : <ExternalLink size={16} />}
      <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column" }}>
        <span className="ell u-bold">{session.title || t.common.untitled}</span>
        <span className="meta ell" title={session.cwd}>{project ? `${pname(project)} · ` : ""}{session.cwd}</span>
      </div>
      {session.open && <span className={`dot ${session.busy ? "working" : "idle"}`} />}
      <span className="meta u-nowrap">{state}</span>
      <span className="meta u-nowrap">{session.updated_at ? new Date(session.updated_at).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" }) : ""}</span>
    </button>
  );
}
