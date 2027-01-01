import { FolderOpen, Settings } from "lucide-react";
import type { ReactNode } from "react";
import orpheus from "../assets/orpheus.png";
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
export function Welcome({ project, choose, skip, projectPicker, status, checks, terminal, gitMissing, children }: {
  project: string; choose: () => void; skip: () => void; projectPicker: ReactNode;
  status: ReturnType<typeof availability>; checks: ReturnType<typeof useToolCheck>;
  terminal: boolean; gitMissing: boolean; children: ReactNode;
}) {
  const t = useT();
  const { open } = useApp.getState();
  const setup = status.blocked || gitMissing || (terminal && status.disabledNames.length === families.size);
  const settings = () => open({ name: "settings", page: "agents" });
  const hint = !project ? "" : gitMissing ? t.welcome.gitMissing : setup ? t.welcome.setupHint : "";
  return (
    <main className="shell">
      <header className="top bare">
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
          <img className="home-art" src={orpheus} alt="" draggable={false} />
          <h1 className="home-title">{!project ? t.welcome.chooseTitle : setup ? t.welcome.setup : terminal ? t.newTask.openTerminal : t.welcome.title}</h1>
          {hint && <p className="home-sub">{hint}</p>}
          {!project ? <div className="row">
              <button className="btn white" onClick={choose}><FolderOpen size={15}/>{t.welcome.pickFolder}</button>
              <button className="btn" onClick={skip}>{t.welcome.skip}</button>
            </div>
            : setup && <div className="row">
              <button className="btn white" onClick={settings}>{t.welcome.openSettings}</button>
              <button className="btn" disabled={checks.busy} onClick={checks.check}>{t.tools.recheck}</button>
            </div>}
        </div>
        {project && <div className="home-foot">{children}</div>}
      </div>
    </main>
  );
}
