import { useState } from "react";
import { useT } from "../i18n/useT";
import { api, type Settings, type Tracker } from "../lib/ipc";
import { useApp } from "../store/app";
import { Card, Group, Item } from "./settingsParts";

export const TRACKERS: Tracker[] = ["linear", "jira"];
export const TRACKER_NAMES: Record<Tracker, string> = { linear: "Linear", jira: "Jira" };

const TOKENS: Record<Tracker, string> = {
  linear: "https://linear.app/settings/account/security",
  jira: "https://id.atlassian.com/manage-profile/security/api-tokens",
};

/** Connects the trackers a task can start from. */
export function TrackersSettings({ settings }: { settings: Settings }) {
  const t = useT();
  const fail = useApp((s) => s.fail);
  const [adding, setAdding] = useState<Tracker>();
  return (
    <Group title={t.trackers.title}>
      <Card>
        {TRACKERS.map((k) => {
          const on = settings.trackers?.[k];
          return (
            <div key={k}>
              <Item title={TRACKER_NAMES[k]} desc={on ? [on.name, on.site].filter(Boolean).join(" · ") : undefined}>
                {on ? <button type="button" className="btn sm ghost" onClick={() => void api.disconnectTracker(k).catch((e) => fail(e))}>{t.trackers.disconnect}</button>
                  : <button type="button" className="btn sm" aria-expanded={adding === k} onClick={() => setAdding(adding === k ? undefined : k)}>{t.trackers.connect}</button>}
              </Item>
              {adding === k && !on && <Connect tracker={k} onDone={() => setAdding(undefined)} />}
            </div>
          );
        })}
      </Card>
    </Group>
  );
}

function Connect({ tracker, onDone }: { tracker: Tracker; onDone: () => void }) {
  const t = useT();
  const fail = useApp((s) => s.fail);
  const [site, setSite] = useState("");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const jira = tracker === "jira";
  const connect = () => {
    setBusy(true);
    setError("");
    api.connectTracker(tracker, site, email, token).then(onDone).catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  return (
    <form className="setitem" style={{ display: "grid", gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (!busy) connect(); }}>
      {jira && <input className="field" autoFocus aria-label={t.trackers.site} placeholder="https://team.atlassian.net" value={site} onChange={(e) => setSite(e.target.value)} />}
      {jira && <input className="field" type="email" aria-label={t.trackers.email} placeholder={t.trackers.email} value={email} onChange={(e) => setEmail(e.target.value)} />}
      <input className="field" type="password" autoFocus={!jira} autoComplete="off" aria-label={t.trackers.token} placeholder={t.trackers.token} value={token} onChange={(e) => setToken(e.target.value)} />
      {error && <span role="alert" className="err">{error}</span>}
      <div className="row">
        <span className="meta u-fill">{t.trackers.kept}</span>
        <button type="button" className="btn sm ghost" onClick={() => void api.openUrl(TOKENS[tracker]).catch((e) => fail(e))}>{t.trackers.create}</button>
        <button className="btn sm white" disabled={busy || !token.trim() || (jira && !site.trim())}>{t.trackers.connect}</button>
      </div>
    </form>
  );
}
