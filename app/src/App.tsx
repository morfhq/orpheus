import { MenuHost } from "./components/ContextMenu";
import { useEffect } from "react";
import { locale, t as texts } from "./i18n";
import { useT } from "./i18n/useT";
import { PullRequestDialog } from "./components/PullRequestDialog";
import { Sidebar } from "./components/Sidebar";
import { Toasts } from "./components/ui";
import { api } from "./lib/ipc";
import { useApp } from "./store/app";
import { actionFor, ownsEditorKeys } from "./store/shortcuts";
import { RemoteTask } from "./views/RemoteTask";
import { AgentView } from "./views/AgentView";
import { ArchiveView } from "./views/Archive";
import { AutomationsView } from "./views/Automations";
import { Board } from "./views/Board";
import { Bots } from "./views/Bots";
import { NewTask } from "./views/NewTask";
import { Office } from "./views/Office";
import { Orchestration } from "./views/Orchestration";
import { Palette } from "./views/Palette";
import { PullsView } from "./views/Pulls";
import { QueueView } from "./views/Queue";
import { RaceView } from "./views/Race";
import { SessionsView } from "./views/Sessions";
import { SessionView } from "./views/SessionView";
import { SettingsView } from "./views/Settings";
import { SpendView } from "./views/Spend";
import { TerminalView } from "./views/TerminalView";

export default function App() {
  const view = useApp((s) => s.view);
  const t = useT();
  useEffect(() => {
    document.documentElement.lang = locale();
  }, [t]);
  const modal = useApp((s) => s.modal);
  const fresh = useApp((s) => s.loaded && s.projects.length === 0 && Object.keys(s.agents).length === 0);
  const home = view.name === "home" || (fresh && view.name === "board");

  useEffect(() => {
    const { apply, refresh, fail, open } = useApp.getState();
    // Listen before loading, so no event gets lost in between.
    const listening = Promise.all([
      api.onEvent(apply),
      api.onReset(() => void refresh().catch(fail)),
      api.onTrayOpen((id) => open({ name: "agent", id })),
    ]);
    void listening.then(refresh).catch((e) => fail(e, texts().app.loadFailed));
    void api.daemonOutdated().then((outdated) => {
      if (outdated) {
        useApp.getState().toast({
          text: texts().app.outdated,
          detail: texts().app.outdatedDetail,
          error: true,
        });
      }
    });
    void api.gitBashMissing().then((missing) => {
      if (missing) {
        useApp.getState().toast({
          text: texts().app.noGitBash,
          detail: texts().app.noGitBashDetail,
          error: true,
        });
      }
    });
    return () => void listening.then((stops) => stops.forEach((stop) => stop()));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // While a new shortcut is being recorded, every key belongs to it.
      if (ownsEditorKeys(e.target)) return;
      const { open, jumpOldest, view, modal, settings } = useApp.getState();
      const action = actionFor(e, settings.shortcuts);
      if (action === "search") useApp.setState({ modal: "palette" });
      else if (action === "new_task") useApp.setState({ modal: "new" });
      else if (action === "jump") jumpOldest();
      else if (action === "board") open({ name: "board" });
      else if (action === "automations") open({ name: "automations" });
      // Swallowed here so the terminal never gets them; what is on screen acts on them.
      else if (((action === "allow" || action === "deny") && (view.name === "agent" || view.name === "queue" || view.name === "orchestration")) || (action === "skip" && view.name === "queue")) {
        // Nothing else to do.
      } else if (e.key === "Escape" && !e.defaultPrevented && !modal && (view.name === "queue" || view.name === "agent" || view.name === "remote" || view.name === "race" || view.name === "terminal" || view.name === "sessions" || view.name === "session")) {
        // In the terminal and in fields, Esc is theirs.
        if (/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) return;
        // A dialog, or the agent's sidebar while it covers the terminal, takes it.
        if (useApp.getState().menu || (e.target as HTMLElement).closest?.(".pop, [role=menu]") ||
            document.querySelector(".scrim, [data-esc]")) return;
        open({ name: "board" });
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // Capture phase, so the shortcut works even with the terminal focused.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="page">
      {view.name !== "settings" && <Sidebar />}
      {home && <NewTask inline />}
      {view.name === "board" && !fresh && <Board />}
      {view.name === "queue" && <QueueView id={view.id} tab={view.tab} />}
      {view.name === "remote" && <RemoteTask key={JSON.stringify([view.host, view.id])} host={view.host} id={view.id} />}
      {view.name === "agent" && <AgentView key={view.id} id={view.id} initialTab={view.tab} />}
      {view.name === "race" && <RaceView key={view.id} race={view.id} />}
      {view.name === "terminal" && <TerminalView key={view.id} id={view.id} />}
      {view.name === "bots" && <Bots initial={view.bot} />}
      {view.name === "office" && <Office />}
      {view.name === "orchestration" && <Orchestration selected={view.agent} />}
      {view.name === "archive" && <ArchiveView />}
      {view.name === "spend" && <SpendView />}
      {view.name === "pulls" && <PullsView />}
      {view.name === "automations" && <AutomationsView />}
      {view.name === "settings" && <SettingsView />}
      {view.name === "sessions" && <SessionsView />}
      {view.name === "session" && <SessionView key={view.session.id} session={view.session} />}
      <Proposing />
      {modal === "new" && !home && <NewTask />}
      {modal === "palette" && <Palette />}
      <MenuHost />
      <Toasts />
    </div>
  );
}

/** The pull request dialog opened from a card, which may move while it is open. */
function Proposing() {
  const agent = useApp((s) => (s.proposing ? s.agents[s.proposing] : undefined));
  return agent ? <PullRequestDialog agent={agent} onClose={() => useApp.setState({ proposing: null })} /> : null;
}
