import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { type Agent, api, type MergeMethod, type MergePlan } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { acted } from "../store/queueState";
import { CheckNote } from "./CheckNote";
import { firstRepo, RepoSelect } from "./RepoSelect";
import { CloseButton, Dialog, Skeleton } from "./ui";

const METHODS: MergeMethod[] = ["squash", "merge", "rebase"];

export function MergeDialog({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const t = useT();
  const { toast, fail, open } = useApp.getState();
  const [repo, setRepo] = useState(() => firstRepo(agent));
  const [plan, setPlan] = useState<MergePlan>();
  const [error, setError] = useState("");
  const [method, setMethod] = useState<MergeMethod>("squash");
  // With several repositories there is more to merge before the task is over.
  const [cleanup, setCleanup] = useState(!agent.repos?.length);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stale = false;
    setPlan(undefined);
    setError("");
    api.mergePlan(agent.id, repo).then((p) => !stale && setPlan(p)).catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
    };
  }, [agent.id, repo]);

  const ask = (instruction: string) =>
    api
      .instruct(agent.id, instruction)
      .then(() => (toast({ text: texts().merge.instructionSent }), onClose(), acted(agent.id)))
      .catch((e) => fail(e, texts().merge.instructionNotSent));

  const run = async () => {
    if (!plan || plan.blocker || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.merge(agent.id, plan.pr, plan.head, method, repo);
    } catch (e) {
      setError(String(e));
      setBusy(false);
      return;
    }
    onClose();
    toast({ text: texts().merge.merged(plan.pr ? `PR #${plan.pr}` : plan.branch, plan.base) });
    // The queue stays on screen and goes on to its next item.
    const queued = useApp.getState().view.name === "queue";
    acted(agent.id);
    if (cleanup) {
      // The worktree is only removed if it is clean.
      await api.archive(agent.id, true).then(() => { if (!queued) open({ name: "board" }); }).catch((e) => fail(e, texts().merge.worktreeStayed));
    }
  };

  const command = !plan ? "" : plan.pr ? `gh pr merge ${plan.pr} --${method}` : `git merge --no-ff ${plan.branch}`;
  const conflict = error.includes("conflict:");

  return (
    <Dialog label={t.panel.approveMerge} width={620} top={140} onClose={onClose} onConfirm={run}>
      <div className="dhead">
        <div className="u-grow">
          <h2>{t.panel.approveMerge}</h2>
          <span className="muted u-sm">
            {!plan ? t.merge.checking : plan.pr ? t.merge.withGh : t.merge.local}
          </span>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="dbody">
        <RepoSelect agent={agent} value={repo} disabled={busy} onPick={setRepo} />
        {!plan && !error && <Skeleton rows={3} height={24} />}
        {plan && (
          <div className="facts">
            {plan.pr_url && (
              <>
                <span>PR</span>
                <span className="ell">#{plan.pr} · {plan.pr_url}</span>
              </>
            )}
            <span>{t.merge.from}</span>
            <span className="ell">{plan.branch}</span>
            <span>{t.merge.into}</span>
            <span className="ell">{plan.base}</span>
            <span>{t.merge.changes}</span>
            <span>
              {plan.commits} commits · <span className="u-done">+{agent.added}</span>{" "}
              <span className="u-del">−{agent.removed}</span>
            </span>
          </div>
        )}
        {/* A warning: it does not stop the merge. */}
        <CheckNote agent={agent} output />
        {plan?.blocker && (
          <div className="row" style={{ flexWrap: "wrap" }}>
            <span className="err u-sm">{t.merge.blockers[plan.blocker]}</span>
            {plan.blocker === "dirty" && (
              <button className="btn sm" onClick={() => ask("Commit the pending changes.")}>{t.merge.askToCommit}</button>
            )}
          </div>
        )}
        {error && <pre className="cmd" style={{ maxHeight: 160, overflow: "auto" }}>{error}</pre>}
        {conflict && plan && (
          <button className="btn" onClick={() => ask(`Update the branch with ${plan.base} and resolve the conflicts.`)}>
            {t.merge.askToResolve}
          </button>
        )}
        {plan?.pr && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="lbl">{t.merge.method}</span>
            <div className="row">
              {METHODS.map((value) => (
                <button key={value} className={`opt ${method === value ? "on" : ""}`} onClick={() => setMethod(value)}>{t.merge.methods[value]}</button>
              ))}
            </div>
          </div>
        )}
        {!plan?.pr && plan && <span className="muted u-sm">{t.merge.nothingSent} <span>{plan.base}</span> {t.merge.whenever}</span>}
        <button className="checkrow" role="checkbox" aria-checked={cleanup} onClick={() => setCleanup(!cleanup)}>
          <span className={`check ${cleanup ? "on" : ""}`}>{cleanup && <Check size={12} />}</span>
          {t.merge.cleanup}
        </button>
      </div>
      <div className="dfoot">
        <span className="meta ell">{command}</span>
        <button className="btn ghost" onClick={onClose}>{t.common.cancel}</button>
        <button className="btn white" disabled={!plan || !!plan.blocker || busy} onClick={run}>
          {plan?.pr ? t.merge.mergePr(plan.pr) : t.merge.mergeInto(plan?.base ?? "…")}
          <span className="kbd">Ctrl Enter</span>
        </button>
      </div>
    </Dialog>
  );
}
