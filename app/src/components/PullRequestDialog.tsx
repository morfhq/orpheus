import { useEffect, useRef, useState } from "react";
import { type Agent, api } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { CloseButton, Dialog, Switch } from "./ui";

export function PullRequestDialog({ agent, onClose, onOpened }: { agent: Agent; onClose: () => void; onOpened?: (url: string) => void }) {
  const t = useT();
  const { fail, toast } = useApp.getState();
  const [title, setTitle] = useState(agent.title);
  const [body, setBody] = useState("");
  const [base, setBase] = useState(agent.base_branch ?? "");
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The branch may have one already, opened by the agent or on GitHub. */
  const [existing, setExisting] = useState<{ number: number; url: string | null }>();
  // The suggested text arrives after the dialog opens; it must not erase what was already typed.
  const typed = useRef(false);

  useEffect(() => {
    api
      .prDraft(agent.id)
      .then((d) => (typed.current || setBody(d.body), setBase(d.base)))
      .catch((e) => fail(e));
  }, [agent.id, fail]);

  useEffect(() => {
    let stale = false;
    api
      .mergePlan(agent.id)
      .then((p) => {
        if (stale || !p.pr) return;
        useApp.getState().notePr(agent.id, true);
        setExisting({ number: p.pr, url: p.pr_url });
      })
      // Creating it says what is wrong.
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [agent.id]);

  const create = () => {
    if (busy || existing || !title.trim()) return;
    setBusy(true);
    api
      .createPr(agent.id, title, body, draft)
      .then((url) => {
        useApp.getState().notePr(agent.id, true);
        onOpened?.(url);
        onClose();
        toast({ text: texts().pr.opened });
      })
      .catch((e) => {
        fail(e, texts().pr.notOpened);
        setBusy(false);
      });
  };

  if (existing) {
    const show = () => (onClose(), useApp.getState().open({ name: "agent", id: agent.id, tab: "pr" }));
    return (
      <Dialog label={t.panel.openPr} width={520} top={80} onClose={onClose} onConfirm={show}>
        <div className="dhead">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2>{t.pr.exists(existing.number)}</h2>
            <span className="meta ell">{agent.branch}</span>
          </div>
          <CloseButton onClick={onClose} />
        </div>
        <div className="dfoot" style={{ marginTop: 16 }}>
          {existing.url && <button className="btn" onClick={() => api.openUrl(existing.url!).catch((e) => fail(e))}>{t.pr.viewOnGitHub}</button>}
          <button className="btn white" autoFocus onClick={show}>{t.panel.viewPr}</button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog label={t.panel.openPr} width={620} top={80} onClose={onClose} onConfirm={create}>
      <div className="dhead">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>{t.panel.openPr}</h2>
          <span className="meta ell">
            {agent.branch} → {base}. {t.pr.pushedFirst}
          </span>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="dbody">
        <input aria-label={t.pr.titleField} className="field" autoFocus placeholder={t.pr.titleField} value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea aria-label={t.pr.description} className="docedit" style={{ height: 200 }} placeholder={t.pr.description} value={body} onChange={(e) => ((typed.current = true), setBody(e.target.value))} />
        <Switch on={draft} style={{ alignSelf: "flex-start" }} onClick={() => setDraft(!draft)}>{t.pr.draft}</Switch>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={onClose}>{t.common.cancel}</button>
        <button className="btn white" disabled={busy || !title.trim()} onClick={create}>
          {busy ? t.pr.opening : t.panel.openPr}<span className="kbd">Ctrl Enter</span>
        </button>
      </div>
    </Dialog>
  );
}
