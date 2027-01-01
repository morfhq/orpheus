import { FlaskConical, FolderOpen, GitCompareArrows, Settings, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Filo } from "../components/Sprite";
import { Popover } from "../components/Popover";
import { ToolsStatus, type useToolCheck } from "../components/ToolsStatus";
import type { AgentKind, Settings as Preferences, Tool } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";

const families = new Set(["codex", "claude", "antigravity", "opencode"]);

export function availability(settings: Preferences, tools: Tool[] | undefined, kind: AgentKind, account = "") {
  const enabled = (name: string) => settings.providers?.[name]?.enabled !== false;
  const disabledNames = Array.from(families).filter(name => !enabled(name));
  const installed = tools?.filter(tool => families.has(tool.name) && tool.found && enabled(tool.name) && tool.signed_in !== false).length;
  const tool = tools?.find(item => item.name === kind);
  const custom = !!(settings.providers?.[account]?.command || settings.providers?.[kind]?.command);
  const disabled = !enabled(kind) || (!!account && !enabled(account));
  const missing = kind !== "shell" && !custom && !!tool && !tool.found;
  const signedOut = !custom && !account && tool?.signed_in === false;
  return { installed, tool, custom, disabled, disabledNames, missing, signedOut, blocked: disabled || missing || signedOut };
}

/** The first screen hosts the same draft, provider controls and submit action as New task. */
export function Welcome({ project, choose, projectPicker, status, checks, terminal, gitMissing, start, children }: {
  project: string; choose: () => void; projectPicker: ReactNode;
  status: ReturnType<typeof availability>; checks: ReturnType<typeof useToolCheck>;
  terminal: boolean; gitMissing: boolean; start: (text: string) => void; children: ReactNode;
}) {
  const t = useT();
  const sessions = useApp(s => s.sessions);
  const { open } = useApp.getState();
  const icons = [FlaskConical, GitCompareArrows, Sparkles];
  const setup = status.blocked || gitMissing || (terminal && status.disabledNames.length === families.size);
  const settings = () => open({ name: "settings", page: "agents" });
  return (
    <main className="shell">
      <header className="top">
        {project && projectPicker}
        <span className="u-push" />
        <Popover label={t.welcome.checkAgents} width={380} className="ready-pill" caret={false}
          chip={<span>{!project || status.installed == null ? t.welcome.checkAgents : t.welcome.available(status.installed)}</span>}>
          {(close) => <div className="popbody" style={{ padding: 14, gap: 12 }}>
            <div className="row"><strong>{t.tools.title}</strong>
              <button className="btn sm ghost u-push" onClick={() => { close(); settings(); }}>
                <Settings size={13} />{t.welcome.openSettings}
              </button>
            </div>
            <ToolsStatus {...checks} disabled={status.disabledNames} />
          </div>}
        </Popover>
      </header>
      <div className="home">
        <div className="home-center">
          <Filo pose="idle" scale={3} />
          <h1 className="home-title">{!project ? t.welcome.chooseTitle : setup ? t.welcome.setup : terminal ? t.newTask.openTerminal : t.welcome.title}</h1>
          <p className="home-sub">{!project ? t.welcome.chooseHint : gitMissing ? t.welcome.gitMissing : setup ? t.welcome.setupHint : terminal ? t.newTask.openTerminalHint : t.welcome.text}</p>
          {!project ? <button className="btn white" onClick={choose}><FolderOpen size={15}/>{t.welcome.pickFolder}</button>
            : setup ? <div className="row">
              <button className="btn white" onClick={settings}>{t.welcome.openSettings}</button>
              <button className="btn" disabled={checks.busy} onClick={checks.check}>{t.tools.recheck}</button>
            </div>
            : !terminal && <div className="home-starters">
              {t.welcome.starters.map((label, i) => {
                const Icon = icons[i];
                return <button key={label} className="home-chip" onClick={() => start(label)}><Icon size={14}/>{label}</button>;
              })}
            </div>}
          {sessions[0] && <button className="home-chip" onClick={() => open({ name: "session", session: sessions[0] })}>
            <span className={`dot ${sessions[0].busy ? "working" : "idle"}`} />
            <span className="ell" style={{ maxWidth: 200 }}>{sessions[0].title || t.common.untitled}</span>
          </button>}
        </div>
        {project && <div className="home-foot">{children}</div>}
      </div>
    </main>
  );
}
