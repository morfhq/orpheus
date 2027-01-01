import { useEffect, useState } from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { showMenu } from "../components/ContextMenu";
import { automationMenu } from "../components/menus";
import { EffortOptions, ModelChip, useCatalog } from "../components/ModelPicker";
import { addProject } from "../components/Sidebar";
import { Filo } from "../components/Sprite";
import { CloseButton, Dialog, Skeleton, Switch } from "../components/ui";
import { type AgentKind, api, type Automation, type AutomationRun, type Scheduled } from "../lib/ipc";
import { locale, t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { describeSchedule, parseSchedule, type Schedule, scheduleText } from "../store/board";
import { effortFor, splitChoice } from "../store/models";
import { useProjectName } from "../lib/useProjectName";

const when = (at: number) => new Date(at).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" });

export function AutomationsView() {
  const t = useT();
  const pname = useProjectName();
  const { fail, open, toast } = useApp.getState();
  const [list, setList] = useState<Scheduled[]>();
  const [editing, setEditing] = useState<Automation>();
  const [history, setHistory] = useState<{ id: string; runs: AutomationRun[] }>();
  const [removing, setRemoving] = useState<Scheduled>();
  const [round, setRound] = useState(0);
  const reload = () => setRound((n) => n + 1);

  useEffect(() => {
    let stale = false;
    const load = () => api.automations().then((l) => !stale && setList(l)).catch((e) => fail(e, texts().automations.listFailed));
    void load();
    // Runs happen in the daemon, with no event of their own.
    const timer = setInterval(load, 15000);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [round, fail]);

  const save = (automation: Automation) => api.saveAutomation(automation).then(reload).catch((e) => fail(e, texts().automations.notSaved));
  const run = (id: string) =>
    api
      .runAutomation(id)
      .then((r) => {
        toast({ text: r.status === "ran" ? texts().automations.started : texts().automations.notStarted(texts().automations.outcomes[r.status], r.detail) });
        reload();
      })
      .catch((e) => fail(e, texts().automations.didNotRun));
  const showRuns = (id: string) =>
    history?.id === id ? setHistory(undefined) : api.automationRuns(id).then((runs) => setHistory({ id, runs })).catch((e) => fail(e));

  return (
    <main className="shell">
      <header className="top">
        <h1>{t.sidebar.automations}</h1>
        <span className="u-push"/>
        <button className="btn white" onClick={() => setEditing(blank())}>{t.automations.create}</button>
      </header>
      <div style={{ flex: 1, overflow: "auto", padding: "20px 24px" }}>
        {!list && <Skeleton rows={3} height={84} />}
        {list && !list.length && (
          <div className="empty" style={{ border: 0 }}>
            <Filo pose="idle" scale={2} />
            <span>{t.automations.empty}</span>
          </div>
        )}
        <div style={{ maxWidth: 820, display: "flex", flexDirection: "column", gap: 10 }}>
          {list?.map((a) => (
            <article
              key={a.id}
              className="card"
              style={{ gap: 8 }}
              onContextMenu={(e) =>
                showMenu(e, automationMenu(a, {
                  run: () => run(a.id),
                  edit: () => setEditing(a),
                  toggle: () => void save({ ...a, enabled: !a.enabled }),
                  history: () => showRuns(a.id),
                  remove: () => setRemoving(a),
                }))
              }
            >
              <div className="row u-gap8">
                <Switch on={a.enabled} label={t.automations.enabled(a.name)} onClick={() => save({ ...a, enabled: !a.enabled })} />
                <strong className="ell u-bold">{a.name}</strong>
                <span className="meta ell">{pname(a.project)} · {describeSchedule(a.schedule)}</span>
                <span className="u-push"/>
                <button className="btn sm" onClick={() => run(a.id)}>{t.automations.runNow}</button>
                <button className="btn sm ghost" onClick={() => setEditing(a)}>{t.common.edit}</button>
                <button className="btn sm danger" onClick={() => setRemoving(a)}>{t.common.delete}</button>
              </div>
              <span className="clamp muted">{a.prompt}</span>
              <div className="row meta u-gap8">
                <span>{a.next_run_at ? t.automations.next(when(a.next_run_at)) : t.automations.off}</span>
                {a.last_run && <span className="ell" title={a.last_run.detail}>· {t.automations.last(when(a.last_run.at), t.automations.outcomes[a.last_run.status])}</span>}
                <span className="u-push"/>
                <button className="btn sm ghost" aria-expanded={history?.id === a.id} onClick={() => showRuns(a.id)}>{t.automations.history}</button>
              </div>
              {history?.id === a.id && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {!history.runs.length && <span className="meta">{t.automations.notRunYet}</span>}
                  {history.runs.map((r) => (
                    <div key={r.at} className="row" style={{ gap: 8, fontSize: 13 }}>
                      <span>{when(r.at)}</span>
                      <span className="ell" title={r.detail}>{t.automations.outcomes[r.status]}{r.detail && `: ${r.detail}`}</span>
                      <span className="u-push"/>
                      {r.agent && <button className="btn sm ghost" onClick={() => open({ name: "agent", id: r.agent! })}>{t.common.open}</button>}
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
      {editing && <Editor initial={editing} onClose={() => setEditing(undefined)} onSaved={() => (setEditing(undefined), reload())} />}
      {removing && (
        <ConfirmDialog
          title={t.automations.deleteTitle(removing.name)}
          hint={t.automations.deleteHint}
          action={t.common.delete}
          onClose={() => setRemoving(undefined)}
          onConfirm={() => api.deleteAutomation(removing.id).then(() => (setRemoving(undefined), reload())).catch((e) => fail(e))}
        />
      )}
      </main>
  );
}

const blank = (): Automation => {
  const { projects, filter } = useApp.getState();
  return {
    id: "",
    name: "",
    project: filter ?? projects[projects.length - 1] ?? "",
    prompt: "",
    kind: null,
    bot: null,
    model: null,
    effort: null,
    saving: null,
    schedule: "daily 09:00",
    precheck: null,
    worktree: true,
    native: true,
    enabled: true,
    since: 0,
    last_run_at: null,
  };
};

function Editor({ initial, onClose, onSaved }: { initial: Automation; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const pname = useProjectName();
  const projects = useApp((s) => s.projects);
  const bots = useApp((s) => s.bots);
  const settings = useApp((s) => s.settings);
  const starting = (kind: AgentKind) => (kind === "shell" ? undefined : settings[kind]);
  const fallback = settings.default_agent === "shell" ? "claude" : settings.default_agent;
  const [a, setA] = useState<Automation>(() => (initial.id ? initial : { ...initial, model: starting(fallback)?.model ?? null, effort: starting(fallback)?.effort ?? null }));
  const [schedule, setSchedule] = useState<Schedule>(() => parseSchedule(initial.schedule));
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<Automation>) => setA({ ...a, ...change });
  const who = a.bot ? `bot:${a.bot}` : (a.kind ?? fallback);
  const kind = bots.find((b) => b.name === a.bot)?.agent ?? a.kind ?? fallback;
  const family = kind === "shell" ? "claude" : kind;
  const catalog = useCatalog(family);
  const choice = splitChoice(catalog, a.model ?? "", a.effort ?? "");
  // One saved before models were picked by hand keeps working without one.
  const ready = !!a.model || !!a.bot || (!!initial.id && !initial.model && !initial.bot && (initial.kind ?? fallback) === kind);

  const save = () => {
    if (busy || !ready) return;
    setBusy(true);
    api
      .saveAutomation({ ...a, schedule: scheduleText(schedule) })
      .then(onSaved)
      .catch((e) => (useApp.getState().fail(e, texts().automations.notSaved), setBusy(false)));
  };

  return (
    <Dialog label={t.automations.one} width={600} onClose={onClose} onConfirm={save}>
      <div className="dhead">
        <h2 className="u-fill">{a.id ? t.automations.edit : t.automations.create}</h2>
        <CloseButton onClick={onClose} />
      </div>
      <div className="dbody" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <input aria-label={t.automations.name} className="field" autoFocus placeholder={t.automations.namePlaceholder} value={a.name} onChange={(e) => set({ name: e.target.value })} />
        <textarea aria-label="Prompt" className="field" rows={4} style={{ height: "auto", padding: 10 }} placeholder={t.automations.promptPlaceholder} value={a.prompt} onChange={(e) => set({ prompt: e.target.value })} />
        <div className="row u-gap8">
          <select aria-label={t.newTask.project} className="field" style={{ flex: 1 }} value={a.project} onChange={(e) => set({ project: e.target.value })}>
            {projects.map((p) => <option key={p} value={p}>{pname(p)}</option>)}
          </select>
          <button className="btn sm" onClick={async () => set({ project: (await addProject()) ?? a.project })}>{t.sidebar.addProject}</button>
        </div>
        <div className="row u-gap8">
          <select
            aria-label={t.newTask.runBy}
            className="field"
            value={who}
            onChange={(e) => {
              const v = e.target.value;
              set(v.startsWith("bot:") ? { bot: v.slice(4), kind: null, model: null, effort: null } : { bot: null, kind: v as AgentKind, model: starting(v as AgentKind)?.model ?? null, effort: starting(v as AgentKind)?.effort ?? null });
            }}
          >
            <option value="claude">Claude</option>
            <option value="codex">Codex</option>
            <option value="opencode">OpenCode</option>
            <option value="antigravity">Antigravity</option>
            {bots.map((b) => <option key={b.name} value={`bot:${b.name}`}>{b.name}</option>)}
          </select>
          <ModelChip label={t.models.model} family={family} value={a.model ?? ""} none={a.bot ? t.models.sameAsBot : undefined} icon wide
            onPick={(model) => set({ model: model || null, effort: model ? effortFor(catalog, family, model, choice.effort) || null : null })} />
        </div>
        {choice.model && <EffortOptions family={family} model={choice.model} value={choice.effort}
          onPick={(effort) => set({ model: choice.model, effort })} />}
        <div className="row u-gap8">
          <select aria-label={t.automations.repeats} className="field" value={schedule.every} onChange={(e) => setSchedule({ ...schedule, every: e.target.value as Schedule["every"] })}>
            <option value="hourly">{t.automations.every.hourly}</option>
            <option value="daily">{t.automations.every.daily}</option>
            <option value="weekdays">{t.automations.every.weekdays}</option>
            <option value="weekly">{t.automations.every.weekly}</option>
            <option value="cron">Cron</option>
          </select>
          {schedule.every === "weekly" && (
            <select aria-label={t.automations.day} className="field" value={schedule.day} onChange={(e) => setSchedule({ ...schedule, day: e.target.value })}>
              {["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => <option key={d} value={d}>{t.schedule.days[d]}</option>)}
            </select>
          )}
          {["daily", "weekdays", "weekly"].includes(schedule.every) && (
            <input aria-label={t.automations.time} type="time" className="field" value={schedule.time} onChange={(e) => setSchedule({ ...schedule, time: e.target.value })} />
          )}
          {schedule.every === "cron" && (
            <input aria-label={t.automations.cron} className="field" style={{ flex: 1 }} placeholder={t.automations.cronPlaceholder} value={schedule.cron} onChange={(e) => setSchedule({ ...schedule, cron: e.target.value })} />
          )}
        </div>
        <input aria-label={t.automations.precheck} className="field" placeholder={t.automations.precheckPlaceholder} value={a.precheck ?? ""} onChange={(e) => set({ precheck: e.target.value || null })} />
        <div className="row u-gap8">
          <Switch on={a.worktree} onClick={() => set({ worktree: !a.worktree })}>{t.automations.separateWorktree}</Switch>
          <Switch on={!!a.saving} onClick={() => set({ saving: a.saving ? null : true })}>{t.newTask.saveTokens}</Switch>
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={onClose}>{t.common.cancel}</button>
        <button className="btn white" disabled={busy || !ready} onClick={save}>{t.common.save}</button>
      </div>
    </Dialog>
  );
}
