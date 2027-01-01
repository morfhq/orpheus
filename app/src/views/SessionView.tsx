import { useCallback, useState } from "react";
import { AgentIcon } from "../components/AgentIcon";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useT } from "../i18n/useT";
import { api, type ChatCursor, type ChatSubagent, type ExternalSession } from "../lib/ipc";
import { useConversation } from "../lib/useChat";
import { useApp } from "../store/app";
import { baseName } from "../store/board";
import { Items, Scroll, Subagent } from "./ChatView";

/** The conversation of a session outside Orpheus, read only. */
export function SessionView({ session: opened }: { session: ExternalSession }) {
  const t = useT();
  // Gone from the open ones: it ended, and stays readable.
  const session = useApp((s) => s.sessions.find((x) => x.id === opened.id)) ?? { ...opened, open: false, busy: false };
  const { id } = session;
  const read = useCallback((after: ChatCursor | null) => api.sessionChat(id, after, null), [id]);
  const chat = useConversation(read, id, true);
  const [open, setOpen] = useState<{ sub: ChatSubagent; description: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = session.title || t.common.untitled;

  const adopt = () => {
    setBusy(true);
    api
      .adoptSession(id)
      .then((agent) => {
        const app = useApp.getState();
        app.apply({ type: "agent", agent });
        void api.projects().then((projects) => useApp.setState({ projects }));
        app.open({ name: "agent", id: agent.id });
      })
      .catch((e) => useApp.getState().fail(e, t.external.failed))
      .finally(() => {
        setBusy(false);
        setConfirming(false);
      });
  };

  return (
    <main className="shell">
      <header className="top">
        {session.kind && <AgentIcon kind={session.kind} size={18} />}
        <h1 className="ell">{title}</h1>
        <span className="meta ell" title={session.cwd}>{baseName(session.cwd)}</span>
        {session.open && <span className={`dot ${session.busy ? "working" : "idle"}`} />}
        <span className="meta u-nowrap">{session.kind && session.kind !== "claude" ? t.common.unverifiedSession : !session.open ? t.external.ended : session.busy ? t.external.busy : t.external.idle}</span>
        <span className="u-push"/>
        {(!session.kind || session.kind === "claude") && <button className="btn white" disabled={busy} onClick={session.open ? () => setConfirming(true) : adopt}>
          {session.open ? t.external.copy : t.external.resume}
        </button>}
      </header>
      <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
        <div className="chat">
          {open ? (
            <Subagent
              key={open.sub.agent}
              sessionKey={`${id}:${open.sub.agent}`}
              read={(after) => api.sessionChat(id, after, open.sub.agent)}
              who="Claude"
              cwd={session.cwd}
              sub={chat.subagents.find((s) => s.agent === open.sub.agent) ?? open.sub}
              description={open.description}
              covered={false}
              onBack={() => setOpen(null)}
            />
          ) : (
            <Scroll follow={[chat.items]}>
              {chat.error ? (
                <div className="chat-note">
                  <span className="err">{t.chat.readFailed}</span>
                  <span className="meta">{chat.error}</span>
                  <div className="row">
                    <button className="btn sm" onClick={chat.retry}>{t.common.retry}</button>
                  </div>
                </div>
              ) : !chat.loaded ? (
                <p className="meta">{t.common.loading}</p>
              ) : (
                chat.items.length === 0 && <p className="meta">{t.external.nothingSaid}</p>
              )}
              <Items items={chat.items} subagents={chat.subagents} cwd={session.cwd} live={session.open && session.busy} onDiff={() => {}} noDiff onOpen={(sub, description) => setOpen({ sub, description })} />
            </Scroll>
          )}
        </div>
      </div>
      {confirming && session.open && (
        <ConfirmDialog
          title={t.external.confirmTitle}
          hint={t.external.confirmHint}
          action={t.external.copy}
          plain
          busy={busy}
          onConfirm={adopt}
          onClose={() => setConfirming(false)}
        />
      )}
    </main>
  );
}
