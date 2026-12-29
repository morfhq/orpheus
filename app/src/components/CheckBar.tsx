import { useT } from "../i18n/useT";
import { type Agent, api } from "../lib/ipc";
import { useApp } from "../store/app";
import { CheckNote } from "./CheckNote";

/** The check under the header of a task, with a way to run it again. */
export function CheckBar({ agent }: { agent: Agent }) {
  const t = useT();
  if (!agent.check) return null;
  const busy = agent.check.state === "running" || agent.state === "working" || agent.state === "needs_you" || agent.state === "starting";
  return (
    <div className="row" style={{ flex: "none", alignItems: "flex-start", padding: "6px 16px", borderBottom: "1px solid var(--line)" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <CheckNote agent={agent} output />
      </div>
      {/* An older daemon sends no check, and so never shows this. */}
      <button className="btn sm ghost" disabled={busy} onClick={() => void api.runCheck(agent.id).catch((e) => useApp.getState().fail(e, t.check.notRun))}>
        {t.check.again}
      </button>
    </div>
  );
}
