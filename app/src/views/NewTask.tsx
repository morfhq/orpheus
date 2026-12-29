import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { Check, ChevronDown, ChevronRight, CircleDot, FileText, GitBranch, Paperclip, Pencil, Plus, Search, Shield, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AgentIcon } from "../components/AgentIcon";
import { ModelChip, useCatalog } from "../components/ModelPicker";
import { Popover } from "../components/Popover";
import { addProject } from "../components/Sidebar";
import { Avatar } from "../components/Sprite";
import { CloseButton, Dialog, Switch } from "../components/ui";
import { type AgentKind, api, type Bot, type Branches, type Issue, type IssueRef, type ProjectSetup, type Runner } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useFileDrop } from "../lib/useFileDrop";
import { useApp } from "../store/app";
import { clock, KINDS, nearlyOut, PROVIDERS, takesModel } from "../store/board";
import { effortsFor, type Family } from "../store/models";
import { baseRows, type Choices, insertText, loadChoices, type Mode, proposedBranch, saveChoices, teamChoice, templatesFor, withTemplate } from "../store/task";
import { useProjectName } from "../lib/useProjectName";

type Entry = { who: string; model: string; effort: string };

const NEW_ENTRY: Entry = { who: "claude", model: "", effort: "" };

const toRunner = ({ who, model, effort }: Entry): Runner => ({
  ...(who.startsWith("bot:") ? { bot: who.slice(4) } : { kind: who as AgentKind }),
  model: model || undefined,
  effort: effort || undefined,
});

/** The key shown for the dialog's Enter. */
const MOD = /Mac/.test(navigator.userAgent) ? "Cmd" : "Ctrl";

/** The text survives if the dialog closes or creation fails. */
let draft = "";
let draftIssue: { project: string; ref: IssueRef } | undefined;

/** What an agent choice (`claude`, `shell` or `bot:name`) runs, and what it gets when nothing is picked. */
function useAgent(who: string, saving: boolean) {
  const bots = useApp((s) => s.bots);
  const settings = useApp((s) => s.settings);
  const bot = who.startsWith("bot:") ? bots.find((b) => b.name === who.slice(4)) : undefined;
  const kind = bot?.agent ?? (who as AgentKind);
  // Unused where the kind takes no model.
  const family: Family = kind === "shell" ? "claude" : kind;
  // An older daemon may not have the newer kinds in its settings.
  const none = { model: null, effort: null };
  const cheap = (saving && settings.saving[family]) || none;
  const own = settings[family] ?? none;
  return {
    bot,
    kind,
    family,
    name: bot?.name ?? KINDS.find(([k]) => k === who)?.[1] ?? who.replace("bot:", ""),
    model: cheap.model ?? bot?.model ?? own.model,
    effort: cheap.effort ?? bot?.effort ?? own.effort,
  };
}

export function NewTask() {
  const t = useT();
  const projects = useApp((s) => s.projects);
  const filter = useApp((s) => s.filter);
  const settings = useApp((s) => s.settings);
  const bots = useApp((s) => s.bots);
  const [project, setProject] = useState(filter ?? projects[projects.length - 1] ?? "");
  const [linked, setLinked] = useState(draftIssue);
  // Asked from a bot: that wins over what was remembered.
  const [asked] = useState(() => useApp.getState().newTaskBot);
  useEffect(() => useApp.setState({ newTaskBot: null }), []);
  const recall = (p: string): Choices => {
    const { settings, bots } = useApp.getState();
    const last = loadChoices(p, settings.default_agent, bots.map((b) => b.name));
    return asked ? { ...last, who: `bot:${asked}`, model: "", effort: "", mode: "coordinate" } : last;
  };
  const [first] = useState(() => recall(project));
  /** Once a choice is made here, changing the project no longer brings back its own. */
  const touched = useRef(false);
  const [who, setWho] = useState(first.who);
  const [worktree, setWorktree] = useState(linked?.project === project || first.worktree);
  const [branches, setBranches] = useState<Branches>();
  /** `undefined` is the main branch, `""` the current commit. */
  const [base, setBase] = useState<string>();
  // Empty means "no choice": the bot's or the settings' value applies.
  const [model, setModel] = useState(first.model);
  const [effort, setEffort] = useState(first.effort);
  /** `null` until a branch name is typed. */
  const [typed, setTyped] = useState<string | null>(null);
  const [saving, setSaving] = useState(settings.saving.enabled);
  const [mode, setMode] = useState<Mode>(first.mode);
  const [unchecked, setUnchecked] = useState(first.unchecked);
  const pickProject = (next: string) => {
    setProject(next);
    if (touched.current) return;
    const last = recall(next);
    setWho(last.who);
    setModel(last.model);
    setEffort(last.effort);
    setMode(last.mode);
    setWorktree(last.worktree);
    setUnchecked(last.unchecked);
  };
  /** A choice made by hand. */
  const touch = <T,>(set: (value: T) => void) => (value: T) => {
    touched.current = true;
    set(value);
  };
  const [autoFix, setAutoFix] = useState(settings.auto_fix.enabled);
  const [entries, setEntries] = useState<Entry[]>([NEW_ENTRY, NEW_ENTRY]);
  const maxRunners = saving ? 2 : 4;
  const runners = entries.slice(0, maxRunners);
  const [prompt, setPrompt] = useState(draft);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<ProjectSetup>();
  const issue = linked?.project === project ? linked.ref : undefined;
  const link = (next?: { project: string; ref: IssueRef }) => {
    draftIssue = next;
    setLinked(next);
  };
  const write = (next: (text: string) => string) => {
    setPrompt((text) => (draft = next(text)));
    setMissing(false);
  };

  const agent = useAgent(who, saving);
  const usage = useApp((s) => s.usage);
  const out = nearlyOut(usage, agent.kind, Date.now());
  const shell = who === "shell";
  const racing = mode === "race";
  const coordinating = mode === "coordinate" && !shell;
  const terminal = shell && !racing;
  // An older daemon would ignore a team, so none is offered with it.
  const mates = coordinating && settings.templates ? bots.filter((b) => who !== `bot:${b.name}`) : [];
  const isolated = racing || worktree;
  const fixing = !racing && !shell && worktree && autoFix;

  const field = useRef<HTMLTextAreaElement>(null);
  const drop = useFileDrop(field, write, !terminal);
  const attach = async () => {
    const picked = await pickFiles({ multiple: true });
    if (picked?.length) drop.insert(picked);
  };
  const fromIssue = ({ number, title, body, url }: Issue) => {
    write(() => [`#${number} ${title}`, body.trim(), url].filter(Boolean).join("\n\n"));
    setWorktree(true);
    link({ project, ref: { number, url } });
    field.current?.focus();
  };

  useEffect(() => {
    let stale = false;
    setSetup(undefined);
    // A broken file is reported when the task is created.
    if (project) api.projectSetup(project).then((s) => !stale && setSetup(s)).catch(() => {});
    return () => {
      stale = true;
    };
  }, [project]);
  useEffect(() => {
    let stale = false;
    setBase(undefined);
    setBranches(undefined);
    if (project) api.branches(project).then((b) => !stale && setBranches(b)).catch((e) => !stale && useApp.getState().fail(e, texts().newTask.branchesFailed));
    return () => {
      stale = true;
    };
  }, [project]);

  const close = () => useApp.setState({ modal: null });
  const choose = (next: string) => {
    touch(setWho)(next);
    // The bot's own model shows as the default; sending it would override token saving.
    setModel("");
    setEffort("");
  };
  const title = prompt.trim().split("\n")[0];
  const proposed = proposedBranch(prompt, issue, terminal);
  const baseBranch = base ?? branches?.default ?? "";
  // The check also runs on tasks without a worktree.
  const untrusted = (isolated || (!shell && !!setup?.check)) && setup && !setup.trusted ? setup : undefined;

  /** A second press can come before the dialog shows that the first one is at work. */
  const running = useRef(false);
  const create = async (again = false) => {
    if (running.current || !project) return;
    if (!terminal && !title) return setMissing(true);
    running.current = true;
    setBusy(true);
    /** The task is in: the dialog closes, or empties for the next one. */
    const done = (message: string) => {
      draft = "";
      link(undefined);
      if (again) {
        setPrompt("");
        setTyped(null);
        running.current = false;
        setBusy(false);
        field.current?.focus();
      } else {
        useApp.setState({ modal: null, filter: null });
        useApp.getState().open({ name: "board" });
      }
      useApp.getState().toast({ text: message });
    };
    try {
      if (untrusted) {
        await api.trustProject(project, { setup: untrusted.setup, archive: untrusted.archive, check: untrusted.check });
        setSetup({ ...untrusted, trusted: true });
      }
      // Ctrl+Enter can beat the branch list, and the core would start from what is checked out.
      const known = base ?? (branches ?? (await api.branches(project).catch(() => undefined)))?.default;
      const from = isolated ? known || undefined : undefined;
      const { apply, open } = useApp.getState();
      if (racing) {
        const agents = await api.createRace({ project, prompt, saving, base_branch: from, issue, runners: runners.map(toRunner) });
        saveChoices(project, { mode: "race" });
        agents.forEach((a) => apply({ type: "agent", agent: a }));
        done(texts().newTask.raceStarted(agents.length));
        return;
      }
      const botName = agent.bot?.name;
      const created = await api.createAgent({
        project,
        bot: botName,
        kind: botName ? undefined : (who as AgentKind),
        model: shell ? undefined : model,
        effort: shell ? undefined : effort,
        saving: shell ? undefined : saving,
        coordinator: coordinating,
        ...(mates.length ? teamChoice(bots.map((b) => b.name), who, unchecked) : {}),
        prompt: shell ? "" : prompt,
        worktree,
        branch: worktree ? typed?.trim() || undefined : undefined,
        base_branch: from,
        issue: shell ? undefined : issue,
        auto_fix: fixing,
      });
      // A terminal is not the agent to start the next task with.
      saveChoices(project, shell ? { worktree } : { who, model, effort, worktree, mode: coordinating ? "coordinate" : "one", ...(mates.length ? { unchecked } : {}) });
      apply({ type: "agent", agent: created });
      if (shell) {
        draft = "";
        link(undefined);
        open({ name: "agent", id: created.id });
      } else done(texts().newTask.created(botName ?? who, created.branch));
    } catch (e) {
      useApp.getState().fail(e, texts().newTask.notCreated);
      running.current = false;
      setBusy(false);
    }
  };
  const createMore = () => {
    if (!terminal) void create(true);
  };
  /** Where the cursor goes once an inserted template is in the field. */
  const cursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (cursor.current === null) return;
    field.current?.focus();
    field.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [prompt]);
  const insertTemplate = (text: string) => {
    const next = insertText(prompt, field.current?.selectionEnd ?? prompt.length, text);
    cursor.current = next.cursor;
    write(() => next.text);
  };

  const baseChip = branches && branches.all.length > 0 && (
    <BaseChip branches={branches} value={baseBranch} onPick={setBase} />
  );

  return (
    <Dialog label={t.newTask.title} width={760} top={64} onClose={close} onConfirm={() => void create()} onConfirmMore={createMore}>
      <div className="row" style={{ padding: "14px 14px 0 18px", gap: 10 }}>
        <ProjectChip projects={projects} value={project} onPick={pickProject} />
        <span className="meta">/</span>
        <span className="u-bold">{t.newTask.title}</span>
        <span className="u-push"/>
        <CloseButton onClick={close} />
      </div>

      {terminal ? (
        <div className="row" style={{ gap: 16, padding: "28px 22px 30px" }}>
          <AgentIcon kind="shell" />
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: 16, fontWeight: 600 }}>{t.newTask.openTerminal}</span>
            <span className="meta">{t.newTask.openTerminalHint}</span>
          </div>
        </div>
      ) : (
        <div style={{ position: "relative", flex: "none", display: "flex", flexDirection: "column" }}>
          <textarea
            aria-label={t.newTask.describe}
            className="prompt composed"
            ref={field}
            onPaste={drop.onPaste}
            autoFocus
            readOnly={busy}
            placeholder={t.newTask.placeholder}
            value={prompt}
            onChange={(e) => write(() => e.target.value)}
          />
          {missing && <span className="err" style={{ padding: "0 22px 6px", fontSize: 13 }}>{t.newTask.missing}</span>}
          <div className="row" style={{ flexWrap: "wrap", gap: 4, padding: "0 18px 12px 12px" }}>
            {project && (issue ? (
              <>
                <span className="pick on"><CircleDot size={14} />#{issue.number}</span>
                <button type="button" className="btn sm ghost" aria-label={t.newTask.unlinkIssue} onClick={() => (link(undefined), field.current?.focus())}><X size={14} /></button>
                <span className="meta">{t.newTask.willClose}</span>
              </>
            ) : (
              <IssueChip key={project} project={project} onPick={fromIssue} />
            ))}
            <button type="button" className="pick quiet" onClick={() => void attach()}><Paperclip size={14} />{t.newTask.attach}</button>
            {settings.templates && <TemplateChip project={project} text={prompt} onPick={insertTemplate} />}
            <span className="meta u-push">{t.newTask.dropOrPaste}</span>
          </div>
          {drop.over && (
            <div className="dropzone">
              <Paperclip size={16} />
              <div style={{ display: "flex", flexDirection: "column" }}>
                <span>{t.newTask.dropHere}</span>
                <span className="meta">{t.newTask.dropHint}</span>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="options">
        <div className="line">
          <span className="what">{t.newTask.run}</span>
          {!racing && (
            <>
              <AgentChip value={who} onPick={choose} />
              {takesModel(agent.kind) && (
                <>
                  <ModelChip
                    key={agent.family}
                    family={agent.family}
                    value={model}
                    fallback={agent.model}
                    onPick={(next) => {
                      touch(setModel)(next);
                      setEffort("");
                    }}
                  />
                  <EffortChip
                    family={agent.family}
                    model={model || agent.model || ""}
                    value={effort}
                    fallback={agent.effort}
                    onPick={touch(setEffort)}
                    saving={{ on: saving, toggle: () => setSaving(!saving), brief: settings.saving.brief }}
                  />
                </>
              )}
            </>
          )}
          <ModeChip
            mode={coordinating ? "coordinate" : racing ? "race" : "one"}
            runners={runners.length}
            coordinate={!shell}
            autoFix={!racing && !shell && worktree ? { on: autoFix, toggle: () => setAutoFix(!autoFix) } : undefined}
            onPick={touch(setMode)}
          />
          {racing && (
            <>
              <Switch look="chip" on={saving} onClick={() => setSaving(!saving)}>{t.newTask.saveTokens}</Switch>
              <span className="meta">{saving ? t.newTask.raceSavingOn : t.newTask.raceSavingOff}</span>
            </>
          )}
        </div>

        {coordinating && <div className="line sub"><span className="meta">{t.newTask.modes.coordinate.hint}</span></div>}
        {mates.length > 0 && (
          <div className="line" style={{ alignItems: "flex-start" }} role="group" aria-label={t.newTask.team}>
            <span className="what" style={{ lineHeight: "32px" }}>{t.newTask.team}</span>
            <div className="line u-grow">
              {mates.map((b) => (
                <Switch
                  key={b.name}
                  look="chip"
                  on={!unchecked.includes(b.name)}
                  title={b.role || t.bots.noRole}
                  onClick={() => touch(setUnchecked)(unchecked.includes(b.name) ? unchecked.filter((n) => n !== b.name) : [...unchecked, b.name])}
                >
                  <Avatar bot={b.name} size={16} />
                  <span>{b.name}</span>
                  <span className="meta ell">{b.role || t.bots.noRole}</span>
                </Switch>
              ))}
            </div>
          </div>
        )}
        {!racing && !shell && (fixing || saving) && (
          <div className="line sub">
            {fixing && <Switch look="chip" on title={t.newTask.autoFixTitle} onClick={() => setAutoFix(false)}>{t.newTask.autoFix}</Switch>}
            {saving && (
              <>
                <Switch look="chip" on onClick={() => setSaving(false)}>{t.newTask.saveTokens}</Switch>
                <span className="meta">{t.newTask.savingHint(settings.saving.brief)}</span>
              </>
            )}
          </div>
        )}

        {racing && (
          <>
            {runners.map((entry, i) => (
              <RunnerRow
                key={i}
                n={i + 1}
                entry={entry}
                saving={saving}
                change={(next) => setEntries(entries.map((e, j) => (j === i ? next : e)))}
                remove={entries.length > 2 ? () => setEntries(entries.filter((_, j) => j !== i)) : undefined}
              />
            ))}
            <div className="line">
              {entries.length < maxRunners && (
                <button type="button" className="pick" onClick={() => setEntries([...entries, NEW_ENTRY])}><Plus size={14} />{t.newTask.addRunner}</button>
              )}
              <span className="meta">{t.newTask.upTo(maxRunners)}</span>
            </div>
          </>
        )}
      </div>

      <div className="options">
        <div className="line">
          <span className="what">{t.newTask.in}</span>
          {racing ? (
            <>
              <span className="meta">{t.newTask.worktreeEach(!!baseChip)}</span>
              {baseChip}
              <span className="meta ell">{t.newTask.onRaceBranch}</span>
            </>
          ) : (
            <>
              <Switch look="chip" on={worktree} onClick={() => touch(setWorktree)(!worktree)}>Worktree</Switch>
              {worktree ? (
                <>
                  {baseChip && <><span className="meta">{t.newTask.from}</span>{baseChip}<span className="meta">{t.newTask.to}</span></>}
                  <label className="branchname">
                    <input
                      aria-label={t.newTask.branchName}
                      className="mono"
                      spellCheck={false}
                      placeholder={proposed || t.newTask.namedFromTask}
                      size={Math.min(44, Math.max(4, (typed ?? (proposed || t.newTask.namedFromTask)).length))}
                      value={typed ?? proposed}
                      onChange={(e) => setTyped(e.target.value.replace(/\s/g, "-"))}
                      onBlur={() => !typed?.trim() && setTyped(null)}
                    />
                    <Pencil size={13} />
                  </label>
                </>
              ) : (
                <span className="meta ell">{t.newTask.currentBranch}{branches?.current && ` (${branches.current})`}</span>
              )}
            </>
          )}
        </div>
      </div>

      {untrusted && (
        <div className="options">
          <div className="row" style={{ alignItems: "flex-start" }}>
            <Shield size={16} />
            <span className="u-sm">{t.newTask.untrusted}</span>
          </div>
          <div className="cmd" style={{ maxHeight: 120, overflow: "auto" }}>
            {untrusted.setup && <div>setup: {untrusted.setup}</div>}
            {untrusted.archive && <div>archive: {untrusted.archive}</div>}
            {untrusted.check && <div>check: {untrusted.check}</div>}
          </div>
        </div>
      )}

      {out && !shell && (
        <div className="options">
          <span className="err u-sm" role="status">
            {t.newTask.planNearlyOut(PROVIDERS[agent.kind as keyof typeof PROVIDERS] ?? agent.name, out.label, Math.round(out.used_percent), clock(out.resets_at, Date.now()))}
          </span>
        </div>
      )}

      <div className="dfoot">
        <span className="meta ell">{!project ? t.newTask.chooseProjectFirst : racing ? t.newTask.pickWinner : shell ? t.newTask.terminalInFolder : t.newTask.willNotify(agent.bot?.name ?? who)}</span>
        <span className="row">
          {!terminal && !untrusted && (
            <button type="button" className="btn" disabled={!project || busy} onClick={createMore}>
              {t.newTask.createMore}<span className="kbd">{MOD} Shift Enter</span>
            </button>
          )}
          <button type="button" className="btn white" disabled={!project || busy} onClick={() => void create()}>
            {busy ? t.newTask.creating : untrusted ? (racing ? t.newTask.trustRace : t.newTask.trustCreate) : racing ? t.newTask.startRace : t.newTask.create}<span className="kbd">{MOD} Enter</span>
          </button>
        </span>
      </div>
    </Dialog>
  );
}

/** A switch inside a panel, with what it does under its name. */
function SwitchItem({ on, onClick, label, hint }: { on: boolean; onClick: () => void; label: string; hint: string }) {
  return (
    <button type="button" data-item className={`item tall ${on ? "checked" : ""}`} role="switch" aria-checked={on} onClick={onClick}>
      <span className="sw" aria-hidden />
      <span className="stack"><span>{label}</span><span className="meta">{hint}</span></span>
    </button>
  );
}

function Item({ on, onClick, disabled, children }: { on?: boolean; onClick?: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" data-item className="item" aria-pressed={on} disabled={disabled} onClick={onClick}>
      {children}
      {on && <Check size={14} className="tick" />}
    </button>
  );
}

/** The parent folder of a project, with the home folder shortened. */
const parentOf = (path: string) =>
  path
    .slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")))
    .replace(/^\/(?:home|Users)\/[^/]+/, "~")
    .replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/, "~");

function ProjectChip({ projects, value, onPick }: { projects: string[]; value: string; onPick: (project: string) => void }) {
  const t = useT();
  const pname = useProjectName();
  const mark = (p: string) => <span className="pmark">{pname(p)[0]?.toUpperCase()}</span>;
  return (
    <Popover label={t.newTask.project} width={320} title={value} chip={value ? <>{mark(value)}{pname(value)}</> : t.newTask.chooseProject}>
      {(close) => (
        <div className="popbody">
          <span className="pophead">{t.newTask.project}</span>
          {projects.map((p) => (
            <Item key={p} on={p === value} onClick={() => (onPick(p), close())}>
              {mark(p)}
              <span className="name">{pname(p)}</span>
              <span className="meta ell">{parentOf(p)}</span>
            </Item>
          ))}
          <hr />
          <Item
            onClick={async () => {
              close();
              const added = await addProject();
              if (added) onPick(added);
            }}
          >
            <Plus size={14} />{t.sidebar.addProject}…
          </Item>
        </div>
      )}
    </Popover>
  );
}

const agentOf = (bot: Bot) => KINDS.find(([k]) => k === bot.agent)?.[1] ?? bot.agent;

function AgentFace({ who }: { who: string }) {
  return who.startsWith("bot:") ? <Avatar bot={who.slice(4)} size={16} /> : <AgentIcon kind={who as AgentKind} />;
}

function AgentChip({ value, onPick, label, terminal = true }: { value: string; onPick: (who: string) => void; label?: string; terminal?: boolean }) {
  const t = useT();
  const bots = useApp((s) => s.bots);
  const name = value.startsWith("bot:") ? value.slice(4) : KINDS.find(([k]) => k === value)?.[1];
  return (
    <Popover label={label ?? t.newTask.agent} width={300} chip={<><AgentFace who={value} /><span className="ell">{name}</span></>}>
      {(close) => {
        const row = (who: string, text: string, hint?: string) => (
          <Item key={who} on={value === who} onClick={() => (onPick(who), close())}>
            <AgentFace who={who} />
            <span className="name">{text}</span>
            {hint && <span className="meta ell">{hint}</span>}
          </Item>
        );
        return (
          <div className="popbody">
            <span className="pophead">{t.newTask.runBy}</span>
            {row("claude", "Claude Code")}
            {row("codex", "Codex")}
            {row("opencode", "OpenCode")}
            {row("antigravity", "Antigravity")}
            {terminal && row("shell", "Terminal", t.newTask.noPrompt)}
            {bots.length > 0 && (
              <>
                <hr />
                <span className="pophead">{t.sidebar.bots}</span>
                {bots.map((b) => row(`bot:${b.name}`, b.name, [b.role, agentOf(b)].filter(Boolean).join(" · ")))}
              </>
            )}
          </div>
        );
      }}
    </Popover>
  );
}

function EffortChip(props: {
  family: Family;
  /** The model that will run, `""` for the CLI's default. */
  model: string;
  value: string;
  fallback?: string | null;
  onPick: (effort: string) => void;
  label?: string;
  unset?: string;
  saving?: { on: boolean; toggle: () => void; brief: boolean };
}) {
  const t = useT();
  const { value, fallback, saving } = props;
  const levels = effortsFor(useCatalog(props.family), props.family, props.model);
  const unset = props.unset ?? (fallback ? t.newTask.defaultOf(fallback) : t.newTask.defaultEffort);
  return (
    <Popover label={props.label ?? t.newTask.effort} width={290} chip={value || unset}>
      {(close) => (
        <div className="popbody">
          <span className="pophead">{levels.length ? t.newTask.effortHead : t.newTask.noEfforts}</span>
          {["", ...levels].map((v) => (
            <Item key={v} on={value === v} onClick={() => (props.onPick(v), close())}>
              {v || (fallback ? t.newTask.defaultOf(fallback) : t.newTask.default)}
            </Item>
          ))}
          {saving && (
            <>
              <hr />
              <SwitchItem on={saving.on} onClick={saving.toggle} label={t.newTask.saveTokens} hint={t.newTask.savingHint(saving.brief)} />
            </>
          )}
        </div>
      )}
    </Popover>
  );
}

const MODES: Mode[] = ["one", "race", "coordinate"];

function ModeChip(props: { mode: Mode; runners: number; coordinate: boolean; autoFix?: { on: boolean; toggle: () => void }; onPick: (mode: Mode) => void }) {
  const t = useT();
  const chip = props.mode === "race" ? t.newTask.raceChip(props.runners) : t.newTask.modes[props.mode].name;
  return (
    <Popover label={t.newTask.howItRuns} width={340} chip={chip}>
      {(close) => (
        <div className="popbody">
          <span className="pophead">{t.newTask.howItRuns}</span>
          {MODES.filter((m) => m !== "coordinate" || props.coordinate).map((mode) => (
            <button key={mode} type="button" data-item className="item tall" aria-pressed={props.mode === mode} onClick={() => (props.onPick(mode), close())}>
              <span className="stack"><span>{t.newTask.modes[mode].name}</span><span className="meta">{t.newTask.modes[mode].hint}</span></span>
              {props.mode === mode && <Check size={14} className="tick" />}
            </button>
          ))}
          {props.autoFix && (
            <>
              <hr />
              <span className="pophead">{t.newTask.afterPr}</span>
              <SwitchItem on={props.autoFix.on} onClick={props.autoFix.toggle} label={t.newTask.autoFix} hint={t.newTask.autoFixHint} />
            </>
          )}
        </div>
      )}
    </Popover>
  );
}

function BaseChip({ branches, value, onPick }: { branches: Branches; value: string; onPick: (branch: string) => void }) {
  const t = useT();
  const shown = value || t.newTask.currentCommit;
  return (
    <Popover label={t.newTask.baseBranch} width={340} chip={<><GitBranch size={14} /><span className="mono ell">{shown}</span></>}>
      {(close) => <BasePanel branches={branches} value={value} onPick={(b) => (onPick(b), close())} />}
    </Popover>
  );
}

function BasePanel({ branches, value, onPick }: { branches: Branches; value: string; onPick: (branch: string) => void }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const { top, older } = baseRows(branches, query, value);
  const showOlder = all || query.trim() !== "";
  const row = ({ name, note }: (typeof top)[number]) => (
    <Item key={name} on={name === value} onClick={() => onPick(name)}>
      <GitBranch size={14} />
      <span className="mono ell">{name}</span>
      {note && <span className="meta">{t.newTask.notes[note]}</span>}
    </Item>
  );
  return (
    <>
      <div className="popsearch">
        <Search size={14} />
        <input
          aria-label={t.newTask.searchBranches}
          placeholder={t.newTask.searchBranches}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            const match = query.trim() ? (top[0] ?? older[0])?.name : value;
            if (match !== undefined) onPick(match);
          }}
        />
      </div>
      <div className="popbody">
        <span className="pophead">{t.newTask.startFrom}</span>
        {/* A detached HEAD is no branch, but a task can still start there. */}
        {!branches.current && !query.trim() && (
          <Item on={value === ""} onClick={() => onPick("")}>{t.newTask.currentCommit}</Item>
        )}
        {top.map(row)}
        {!top.length && !older.length && <p className="popnote">{t.newTask.noBranchMatch}</p>}
        {older.length > 0 && !query.trim() && (
          <>
            <hr />
            <button type="button" data-item className="item fold-item" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {t.newTask.olderBranches(older.length)}
            </button>
          </>
        )}
        {showOlder && older.map(row)}
      </div>
    </>
  );
}

function TemplateChip({ project, text, onPick }: { project: string; text: string; onPick: (text: string) => void }) {
  const t = useT();
  return (
    <Popover label={t.newTask.templates} width={340} className="pick quiet" chip={<><FileText size={14} />{t.newTask.templates}</>}>
      {(close) => <TemplatePanel project={project} text={text} onPick={(picked) => (close(), onPick(picked))} onSaved={close} />}
    </Popover>
  );
}

function TemplatePanel({ project, text, onPick, onSaved }: { project: string; text: string; onPick: (text: string) => void; onSaved: () => void }) {
  const t = useT();
  const templates = useApp((s) => s.settings.templates) ?? [];
  const [name, setName] = useState<string>();
  const [everywhere, setEverywhere] = useState(false);
  const offered = templatesFor(templates, project);
  const save = () => {
    const wanted = name?.trim();
    if (!wanted) return;
    const { settings, apply, fail, toast } = useApp.getState();
    const next = { name: wanted, text, project: everywhere || !project ? null : project };
    onSaved();
    api
      .saveSettings({ ...settings, templates: withTemplate(settings.templates ?? [], next) })
      .then((saved) => (apply({ type: "settings", settings: saved }), toast({ text: texts().newTask.templateSaved(wanted) })))
      .catch((e) => fail(e, texts().settings.notSaved));
  };

  if (name !== undefined) {
    return (
      <>
        <div className="popsearch">
          <FileText size={14} />
          <input
            aria-label={t.newTask.templateName}
            placeholder={t.newTask.templateName}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
              e.preventDefault();
              save();
            }}
          />
        </div>
        <div className="popbody">
          <SwitchItem on={everywhere} onClick={() => setEverywhere(!everywhere)} label={t.newTask.everyProject} hint={t.newTask.everyProjectHint} />
          <Item disabled={!name.trim()} onClick={save}>{t.common.save}</Item>
        </div>
      </>
    );
  }
  return (
    <div className="popbody">
      <span className="pophead">{t.newTask.templates}</span>
      {offered.map((template, i) => (
        <Item key={i} onClick={() => onPick(template.text)}>
          <span className="name">{template.name}</span>
          <span className="meta ell">{template.text}</span>
        </Item>
      ))}
      {!offered.length && <p className="popnote">{t.newTask.noTemplates}</p>}
      <hr />
      <Item disabled={!text.trim()} onClick={() => setName("")}>
        <Plus size={14} />{t.newTask.saveTemplate}
      </Item>
    </div>
  );
}

function IssueChip({ project, onPick }: { project: string; onPick: (issue: Issue) => void }) {
  const t = useT();
  return (
    <Popover label={t.newTask.fromIssue} width={440} className="pick quiet" caret={false} chip={<><CircleDot size={14} />{t.newTask.fromIssue}…</>}>
      {(close) => <IssuePanel project={project} onPick={(i) => (close(), onPick(i))} />}
    </Popover>
  );
}

function IssuePanel({ project, onPick }: { project: string; onPick: (issue: Issue) => void }) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [issues, setIssues] = useState<Issue[]>();
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    setIssues(undefined);
    setError("");
    const timer = setTimeout(
      () => api.issues(project, search).then((list) => !stale && setIssues(list)).catch((e) => !stale && setError(String(e))),
      search ? 300 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [project, search]);

  return (
    <>
      <div className="popsearch">
        <Search size={14} />
        <input
          aria-label={t.newTask.searchIssues}
          placeholder={t.newTask.searchOpenIssues}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            if (issues?.[0]) onPick(issues[0]);
          }}
        />
      </div>
      <div className="popbody">
        {error ? (
          <p className="popnote err" style={{ whiteSpace: "pre-wrap" }}>{error}</p>
        ) : !issues ? (
          <p className="popnote">{t.newTask.askingGitHub}</p>
        ) : issues.length === 0 ? (
          <p className="popnote">{t.newTask.noIssues}</p>
        ) : (
          issues.map((i) => (
            <Item key={i.number} onClick={() => onPick(i)}>
              <span className="mono meta">#{i.number}</span>
              <span className="ell">{i.title}</span>
              {i.labels.length > 0 && <span className="meta ell">{i.labels.join(", ")}</span>}
            </Item>
          ))
        )}
      </div>
    </>
  );
}

function RunnerRow({ n, entry, saving, change, remove }: { n: number; entry: Entry; saving: boolean; change: (e: Entry) => void; remove?: () => void }) {
  const t = useT();
  const agent = useAgent(entry.who, saving);
  return (
    <div className="line runner">
      <span className="meta" style={{ width: 14, flex: "none" }}>{n}</span>
      <AgentChip label={t.newTask.agentOfRunner(n)} terminal={false} value={entry.who} onPick={(who) => change({ who, model: "", effort: "" })} />
      {takesModel(agent.kind) && <ModelChip
        key={agent.family}
        label={t.newTask.modelOfRunner(n)}
        icon
        wide
        family={agent.family}
        value={entry.model}
        fallback={agent.model}
        onPick={(model) => change({ ...entry, model, effort: "" })}
      />}
      {takesModel(agent.kind) && <EffortChip
        label={t.newTask.effortOfRunner(n)}
        unset={agent.effort ? t.newTask.defaultOf(agent.effort) : t.newTask.effortUnset}
        family={agent.family}
        model={entry.model || agent.model || ""}
        value={entry.effort}
        fallback={agent.effort}
        onPick={(effort) => change({ ...entry, effort })}
      />}
      {remove && (
        <button
          type="button"
          className="btn sm ghost"
          aria-label={t.newTask.removeRunner(n)}
          onClick={(e) => {
            // The focus would leave the dialog with the row, and Esc with it.
            e.currentTarget.closest<HTMLElement>(".dialog")?.focus();
            remove();
          }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
