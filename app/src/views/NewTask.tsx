import { appendPrompt, claimPrompt, useComposer } from "../store/composer";
import { availability, Welcome } from "./Welcome";
import { useToolCheck } from "../components/ToolsStatus";
import { VoiceButton } from "../components/VoiceButton";
import { saveMode } from "../store/chat";
import { approveCommands } from "../lib/approveCommands";
import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { ArrowUp, Check, ChevronDown, ChevronRight, CircleDot, FileText, GitBranch, MessageSquare, Paperclip, Pencil, Plus, Search, Shield, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AgentIcon } from "../components/AgentIcon";
import { Popover } from "../components/Popover";
import { addProject } from "../components/Sidebar";
import { Avatar } from "../components/Sprite";
import { ModeSelector, type PermissionMode } from "../components/ModeSelector";
import { UnifiedPicker } from "../components/UnifiedPicker";
import { CloseButton, Dialog, Switch } from "../components/ui";
import { type AgentKind, api, type Branches, type Issue, type IssueRef, type ProjectRepo, type ProjectSetup, type Runner, type Tracker } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useFileDrop } from "../lib/useFileDrop";
import { useApp } from "../store/app";
import { clock, KINDS, nearlyOut, PROVIDERS, scratch } from "../store/board";
import { type Family } from "../store/models";
import { baseRows, type Choices, insertText, issueName, loadChoices, type Mode, projectPermissionMode, proposedBranch, saveChoices, settingsForProject, taskDefault, teamChoice, templatesFor, withTemplate } from "../store/task";
import { useProjectName } from "../lib/useProjectName";
import { TRACKER_NAMES, TRACKERS } from "../components/TrackersSettings";

type Entry = { who: string; model: string; effort: string };



const toRunner = ({ who, model, effort }: Entry): Runner => ({
  ...(who.startsWith("bot:") ? { bot: who.slice(4) }
    : who.startsWith("custom:") ? { custom_agent: who.slice(7) } : { kind: who as AgentKind }),
  model: model || undefined,
  effort: effort || undefined,
});

/** The key shown for the dialog's Enter. */
const MOD = /Mac/.test(navigator.userAgent) ? "Cmd" : "Ctrl";

/** What an agent choice (`claude`, `shell` or `bot:name`) runs, and what it gets when nothing is picked. */
function resolveAgent({ bots, customAgents, settings: raw }: Pick<ReturnType<typeof useApp.getState>, "bots" | "customAgents" | "settings">, who: string, saving: boolean, project?: string) {
  const custom = customAgents.find(c => who === `custom:${c.id}`);
  const settings = settingsForProject(raw, project);
  const bot = who.startsWith("bot:") ? bots.find((b) => b.name === who.slice(4)) : undefined;
  const kind = bot?.agent ?? (who.startsWith("custom:") ? "shell" : who as AgentKind);
  // Unused where the kind takes no model.
  const family: Family = kind === "shell" ? "claude" : kind;
  // An older daemon may not have the newer kinds in its settings.
  const none = { model: null, effort: null };
  const cheap = (saving && settings.saving[family]) || none;
  const own = settings[family] ?? none;
  const model = custom ? undefined : cheap.model ?? bot?.model ?? own.model;
  return {
    bot,
    kind,
    family,
    name: bot?.name ?? custom?.name ?? settings.providers?.[kind]?.display_name ?? KINDS.find(([k]) => k === who)?.[1] ?? who.replace("bot:", ""),
    model,
    effort: cheap.effort ?? bot?.effort ?? own.effort,
    /** Nothing says which model to run, so the person has to. */
    asks: !model && (custom ? custom.models.length > 0 : kind !== "shell"),
  };
}

function useAgent(who: string, saving: boolean, project?: string) {
  const bots = useApp((s) => s.bots);
  const customAgents = useApp((s) => s.customAgents);
  const settings = useApp((s) => s.settings);
  return resolveAgent({ bots, customAgents, settings }, who, saving, project);
}

export function NewTask({ inline = false }: { inline?: boolean }) {
  const modal = useApp(s => s.modal);
  const advanced = !inline || modal === "new";
  const checks = useToolCheck();
  const t = useT();
  const projects = useApp((s) => s.projects);
  const filter = useApp((s) => s.filter);
  const settings = useApp((s) => s.settings);
  const bots = useApp((s) => s.bots);
  const [project, setProject] = useState(() => filter && projects.includes(filter) ? filter : projects[projects.length - 1] ?? "");
  const composer = useComposer(project);
  const { prompt, issue } = composer.draft;
  // Asked from a bot: that wins over what was remembered.
  const [asked] = useState(() => useApp.getState().newTaskBot);
  const [pull, setPull] = useState(() => useApp.getState().newTaskPull);
  useEffect(() => useApp.setState({ newTaskBot: null, newTaskPull: null }), []);
  const recall = (p: string): Choices => {
    const { settings, bots, customAgents } = useApp.getState();
    const eff = settingsForProject(settings, p);
    const fallbackWho = taskDefault(eff, customAgents);
    const enabled = (id: string) => eff.providers?.[id]?.enabled !== false;
    const last = loadChoices(p, fallbackWho, bots.filter(b => enabled(b.agent)).map(b => b.name),
      customAgents.filter(c => enabled(c.id)).map(c => c.id), Object.keys(eff.providers ?? {}).filter(k => !enabled(k)));
    if (!last.model && fallbackWho.startsWith("custom:") && last.who === fallbackWho && eff.custom_default_model) {
      last.model = eff.custom_default_model;
    }
    return asked ? { ...last, who: `bot:${asked}`, model: "", effort: "", mode: "coordinate" } : last;
  };
  const effectiveSettings = settingsForProject(settings, project);
  const [first] = useState(() => recall(project));
  const [who, setWho] = useState(first.who);
  const [wantsTree, setWorktree] = useState(!!issue || first.worktree);
  // There is no repository to branch from without a project.
  const noProject = !!project && project === scratch.path;
  const onPull = pull && pull.dir === project ? pull : null;
  const worktree = (wantsTree || !!onPull) && !noProject;
  const [repos, setRepos] = useState<ProjectRepo[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  useEffect(() => {
    let stale = false;
    setRepos([]);
    setSkipped([]);
    if (project) api.projectRepos(project).then((list) => !stale && setRepos(list ?? [])).catch(() => {});
    return () => {
      stale = true;
    };
  }, [project]);
  const [branches, setBranches] = useState<Branches | null>();
  /** `undefined` is the main branch, `""` the current commit. */
  const [base, setBase] = useState<string>();
  // Empty means "no choice": the bot's or the settings' value applies.
  const [model, setModel] = useState(first.model);
  const [effort, setEffort] = useState(first.effort);
  /** `null` until a branch name is typed. */
  const [typed, setTyped] = useState<string | null>(null);
  const [saving, setSaving] = useState(effectiveSettings.saving.enabled);
  const [native, setNative] = useState(true);
  const agent = useAgent(who, saving, project);
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(() => projectPermissionMode(settings, project, agent.kind));
  useEffect(() => setPermissionMode(projectPermissionMode(settings, project, agent.kind)), [who, project, agent.kind]);
  const [account, setAccount] = useState("");
  useEffect(() => setAccount(""), [who]);
  const [mode, setMode] = useState<Mode>(inline ? "one" : first.mode);
  const [unchecked, setUnchecked] = useState(first.unchecked);
  const pickProject = (next: string) => {
    if (next === project) return;
    if (!project) claimPrompt(next);
    setProject(next);
    if (inline) useApp.setState({ filter: next });
    setTyped(null);
    setEntries([firstRunner(next), firstRunner(next)]);
    setMissing(false);
    setAccount("");
    const eff = settingsForProject(settings, next);
    const last = recall(next);
    setWho(last.who);
    setModel(last.model);
    setEffort(last.effort);
    setMode(advanced ? last.mode : "one");
    setWorktree(last.worktree);
    setUnchecked(last.unchecked);
    setSaving(eff.saving.enabled);
    setAutoFix(eff.auto_fix.enabled);
  };
  useEffect(() => {
    if (!project || !projects.includes(project)) {
      const next = projects.at(-1) ?? "";
      if (next !== project) pickProject(next);
    }
  }, [projects, project]);
  useEffect(() => { if (issue) setWorktree(true); }, [project, issue]);
  const [autoFix, setAutoFix] = useState(effectiveSettings.auto_fix.enabled);
  const firstRunner = (where: string): Entry => {
    const eff = settingsForProject(settings, where);
    const preferred = recall(where).who;
    const who = preferred === "shell" ? KINDS.find(([k]) => k !== "shell" && eff.providers?.[k]?.enabled !== false)?.[0] ?? "" : preferred;
    return { who, model: "", effort: "" };
  };
  const [entries, setEntries] = useState<Entry[]>(() => [firstRunner(project), firstRunner(project)]);
  const maxRunners = saving ? 2 : 4;
  const runners = entries.slice(0, maxRunners);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<ProjectSetup>();
  const link = (next?: { project: string; ref: IssueRef }) => composer.link(next?.ref);
  const write = (next: (text: string) => string) => {
    composer.write(next);
    setMissing(false);
  };

  const accounts = (effectiveSettings.accounts ?? []).filter((a) => a.provider === agent.kind && effectiveSettings.providers?.[a.id]?.enabled !== false);
  const usage = useApp((s) => s.usage);
  const out = nearlyOut(usage, agent.kind, Date.now(), account);
  const shell = who === "shell";
  const racing = advanced && mode === "race";
  const coordinating = advanced && mode === "coordinate" && !shell;
  const terminal = shell && !racing;
  // An older daemon would ignore a team, so none is offered with it.
  const mates = coordinating && settings.templates ? bots.filter((b) => who !== `bot:${b.name}`) : [];
  const isolated = racing || worktree;
  const fixing = !racing && !shell && worktree && autoFix;

  const status = availability(effectiveSettings, checks.tools, agent.kind, account);
  const gitMissing = isolated && checks.tools?.some(tool => tool.name === "git" && !tool.found) === true;
  const checkingBranch = !!project && branches === undefined;
  const unavailableRunner = (runner: Entry) => {
    if (runner.who.startsWith("custom:")) return effectiveSettings.providers?.[runner.who.slice(7)]?.enabled === false;
    const provider = runner.who.startsWith("bot:") ? bots.find(bot => bot.name === runner.who.slice(4))?.agent : runner.who as AgentKind;
    return !provider || availability(effectiveSettings, checks.tools, provider).blocked;
  };
  const unpicked = (entry: { who: string; model: string }) => !entry.model && resolveAgent(useApp.getState(), entry.who, saving, project).asks;
  const needsSetup = gitMissing || (racing ? runners.some(unavailableRunner) : status.blocked);
  const blocked = needsSetup || (isolated && checkingBranch);
  const field = useRef<HTMLTextAreaElement>(null);
  const drop = useFileDrop(field, write, !terminal && !!project && modal !== "palette");
  const attach = async () => {
    const picked = await pickFiles({ multiple: true });
    if (picked?.length) drop.insert(picked);
  };
  const fromIssue = ({ number, key, title, body, url }: Issue) => {
    write(text => appendPrompt(text, [`${issueName({ number, key, url })} ${title}`, body.trim(), url].filter(Boolean).join("\n\n")));
    setWorktree(true);
    link({ project, ref: { number, key, url } });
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
    if (project) api.branches(project).then((b) => !stale && setBranches(b)).catch((e) => {
      if (stale) return;
      setBranches(null);
      useApp.getState().fail(e, texts().newTask.branchesFailed);
    });
    return () => {
      stale = true;
    };
  }, [project]);

  const close = () => {
    if (!busy) useApp.setState({ modal: null });
  };
  const title = prompt.trim().split("\n")[0];
  const proposed = proposedBranch(prompt, issue, terminal);
  const baseBranch = base ?? branches?.default ?? "";
  // The check also runs on tasks without a worktree.
  const untrusted = (isolated || (!shell && !!setup?.check)) && setup && !setup.trusted ? setup : undefined;

  /** A second press can come before the dialog shows that the first one is at work. */
  const running = useRef(false);
  const create = async (again = false) => {
    if (running.current || !project || blocked || !projects.includes(project)) return;
    if (!terminal && !title) return setMissing(true);
    if ((racing ? runners : [{ who, model }]).some(unpicked)) {
      // What runs is always picked by hand, so the picker opens instead.
      const scope = document.querySelector(".dialog") ?? document;
      return scope.querySelector<HTMLButtonElement>(".upick-trigger.unset")?.click();
    }
    running.current = true;
    setBusy(true);
    /** The task is in: the dialog closes, or empties for the next one. */
    const done = (message: string, createdId?: string) => {
      composer.clearSubmitted();
      if (again) {
        setTyped(null);
        running.current = false;
        setBusy(false);
        field.current?.focus();
      } else {
        useApp.setState({ modal: null, filter: null });
        if (createdId) saveMode("chat");
        useApp.getState().open(createdId ? { name: "agent", id: createdId } : { name: "board" });
      }
      useApp.getState().toast({ text: message });
    };
    try {
      if (!await approveCommands(project, isolated, shell, racing)) {
        running.current = false;
        setBusy(false);
        return;
      }
      // Submit the same base that was shown before the user approved this launch.
      const from = isolated ? baseBranch || undefined : undefined;
      const { apply, open } = useApp.getState();
      if (racing) {
        const agents = await api.createRace({ project, prompt, saving, native, base_branch: from, issue, runners: runners.map(toRunner) });
        saveChoices(project, { mode: "race" });
        agents.forEach((a) => apply({ type: "agent", agent: a }));
        done(texts().newTask.raceStarted(agents.length));
        return;
      }
      const isCustom = who.startsWith("custom:");
      const botName = agent.bot?.name;
      const created = await api.createAgent({
        project,
        bot: botName,
        custom_agent: isCustom ? who.slice(7) : undefined,
        kind: botName || isCustom ? undefined : (who as AgentKind),
        model: shell && !isCustom ? undefined : model,
        effort: shell ? undefined : effort,
        native: native && !shell && !isCustom,
        permission_mode: shell || isCustom ? undefined : permissionMode,
        account: shell || !account ? undefined : account,
        saving: shell ? undefined : saving,
        coordinator: coordinating,
        ...(mates.length ? teamChoice(bots.map((b) => b.name), who, unchecked) : {}),
        prompt: shell && !isCustom ? "" : prompt,
        worktree,
        branch: worktree && !onPull ? typed?.trim() || undefined : undefined,
        base_branch: from,
        issue: shell ? undefined : issue,
        auto_fix: fixing,
        pull: onPull?.number,
        repos: repos.length ? repos.map((r) => r.name).filter((n) => !skipped.includes(n)) : undefined,
      });
      // A terminal is not the agent to start the next task with.
      saveChoices(project, shell ? { worktree } : { who, model, effort, worktree, mode: coordinating ? "coordinate" : "one", ...(mates.length ? { unchecked } : {}) });
      apply({ type: "agent", agent: created });
      if (shell) {
        open({ name: "agent", id: created.id });
      } else done(texts().newTask.created(botName ?? who, created.branch), created.id);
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

  /** Said only when something is in the way. */
  const providerState = (status: ReturnType<typeof availability>) => status.disabled ? t.providerSettings.disabled
    : status.missing ? t.tools.notFound : status.signedOut ? t.tools.notSignedIn
    : "";
  const modelPicker = (
    <UnifiedPicker
      project={project}
      account={account || undefined}
      statusFor={(kind, profile) => providerState(availability(effectiveSettings, checks.tools, kind, profile))}
      who={who}
      model={model}
      effort={effort}
      fallbackModel={agent.model}
      fallbackEffort={agent.effort}
      saving={{ on: saving, toggle: () => setSaving(!saving), brief: settings.saving.brief }}
      onChange={(next) => {
        if (next.who !== who) setAccount("");
        setWho(next.who);
        setModel(next.model);
        setEffort(next.effort);
      }}
    />
  );
  const providerControls = <>
    {!shell && <ModeSelector kind={agent.kind} value={permissionMode} onPick={setPermissionMode} />}
    {advanced && !shell && agent.kind !== "shell" && <button type="button" className="btn sm" aria-pressed={native}
      title={t.welcome.executionHint}
      onClick={() => setNative(!native)}>{native ? t.welcome.stream : t.welcome.interactive}</button>}
    {!shell && accounts.length > 0 && (
      <Popover
        label={t.execution.account}
        width={260}
        chip={<span>{accounts.find((a) => a.id === account)?.label ?? t.execution.defaultAccount}</span>}
      >
        {(close) => (
          <div className="popbody">
            <span className="pophead">{t.execution.account}</span>
            <Item on={!account} onClick={() => (setAccount(""), close())}>{t.execution.defaultAccount}</Item>
            {accounts.map((a) => (
              <Item key={a.id} on={account === a.id} onClick={() => (setAccount(a.id), close())}>
                <span className="name">{a.label}</span>
                <span className="meta ell">{a.config_dir}</span>
              </Item>
            ))}
          </div>
        )}
      </Popover>
    )}
  </>;
  const projectPicker = <ProjectChip projects={projects} value={project} onPick={pickProject} />;
  const location = checkingBranch ? t.welcome.checkingBranch : worktree ? t.welcome.isolation(baseBranch || t.welcome.head)
    : t.welcome.checkout(branches?.current || t.welcome.head);
  const input = <textarea aria-label={t.newTask.describe} className={advanced ? "prompt composed" : undefined}
    ref={field} onPaste={drop.onPaste} autoFocus readOnly={busy}
    placeholder={advanced ? t.newTask.placeholder : t.welcome.askPlaceholder} value={prompt}
    onKeyDown={e => {
      if (!advanced && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        void create();
      }
    }}
    onChange={e => write(() => e.target.value)} />;
  const home = inline && <Welcome project={project} projectPicker={!advanced && projectPicker}
    choose={() => void addProject().then(next => { if (next) pickProject(next); })}
    skip={() => void withoutProject().then(next => { if (next) pickProject(next); })}
    terminal={terminal} gitMissing={gitMissing} status={status} checks={checks}
>
    {!advanced && <>
      <div className={`chatbox ${drop.over ? "dropping" : ""}`}>
        {!terminal && input}
        <div className="row launch-controls">
          {!terminal && <>
            <button type="button" className="btn sm ghost" aria-label={t.newTask.attach} title={t.newTask.attach} onClick={() => void attach()}><Paperclip size={15}/></button>
            <VoiceButton disabled={busy} onText={text => write(cur => appendPrompt(cur, text))} />
            {issue && <span className="meta">#{issue.number}</span>}
          </>}
          {!noProject && <Switch look="chip" on={worktree} onClick={() => setWorktree(!worktree)}>Worktree</Switch>}
          {!noProject && <span className="meta ell launch-destination" title={location}>{location}</span>}
          {providerControls}
          <span className="row u-push">
            {modelPicker}
            <button type="button" className="btn sm ghost" aria-label={t.welcome.advanced} title={t.welcome.advanced}
              onClick={() => useApp.setState({ modal: "new" })}><SlidersHorizontal size={15}/></button>
            {terminal
              ? <button type="button" className="btn white" disabled={busy || blocked} onClick={() => void create()}>{t.newTask.openTerminal}</button>
              : <button type="button" className="btn white launch-start" aria-label={t.welcome.start} title={t.welcome.start}
                disabled={busy || blocked || !prompt.trim()} onClick={() => void create()}><ArrowUp size={16} /></button>}
          </span>
        </div>
      </div>
    </>}
  </Welcome>;
  if (!advanced) return home;
  return (<>
    {home}
    <Dialog label={t.newTask.title} width={760} top={64} onClose={close} onConfirm={() => void create()} onConfirmMore={createMore}>
      <div className="row" style={{ padding: "14px 14px 0 18px", gap: 10 }}>
        {projectPicker}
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
          {input}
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
          {!racing && <>{modelPicker}{providerControls}</>}
          <ModeChip
            mode={coordinating ? "coordinate" : racing ? "race" : "one"}
            runners={runners.length}
            coordinate={!shell}
            autoFix={!racing && !shell && worktree ? { on: autoFix, toggle: () => setAutoFix(!autoFix) } : undefined}
            onPick={setMode}
          />
          {racing && (
            <>
              <Switch look="chip" on={saving} onClick={() => setSaving(!saving)}>{t.newTask.saveTokens}</Switch>
              {saving && <span className="meta">{t.newTask.raceSavingOn}</span>}
            </>
          )}
        </div>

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
                  onClick={() => setUnchecked(unchecked.includes(b.name) ? unchecked.filter((n) => n !== b.name) : [...unchecked, b.name])}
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
                project={project}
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
                <button type="button" className="pick" onClick={() => setEntries([...entries, firstRunner(project)])}><Plus size={14} />{t.newTask.addRunner}</button>
              )}
              <span className="meta">{t.newTask.upTo(maxRunners)}</span>
            </div>
          </>
        )}
      </div>

      {repos.length > 0 && (
        <div className="options">
          <div className="line" role="group" aria-label={t.repos.title}>
            <span className="what">{t.repos.title}</span>
            {repos.map((r) => (
              <Switch key={r.name} look="chip" title={r.path} on={!skipped.includes(r.name)}
                onClick={() => setSkipped(skipped.includes(r.name) ? skipped.filter((n) => n !== r.name) : [...skipped, r.name])}>
                {r.name}
              </Switch>
            ))}
          </div>
        </div>
      )}

      {!noProject && <div className="options">
        <div className="line">
          <span className="what">{t.newTask.in}</span>
          {onPull ? (
            <>
              <span className="pick on">{t.pulls.onPull(onPull.number)}</span>
              <span className="meta ell">{onPull.title}</span>
              <button type="button" className="btn sm ghost" aria-label={t.common.dismiss} onClick={() => setPull(null)}><X size={14} /></button>
            </>
          ) : racing ? (
            <>
              <span className="meta">{t.newTask.worktreeEach(!!baseChip)}</span>
              {baseChip}
              <span className="meta ell">{t.newTask.onRaceBranch}</span>
            </>
          ) : (
            <>
              <Switch look="chip" on={worktree} onClick={() => setWorktree(!worktree)}>Worktree</Switch>
              {worktree ? (
                <>
                  {baseChip && <><span className="meta">{t.newTask.from}</span>{baseChip}<span className="meta">{t.newTask.to}</span></>}
                  <label className="branchname">
                    <input
                      aria-label={t.newTask.branchName}
                     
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
      </div>}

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

      {checkingBranch && isolated && <span className="meta" role="status" style={{padding: "0 18px 10px"}}>{t.welcome.checkingBranch}</span>}
      {needsSetup && <div role="status" className="row launch-controls" style={{padding: "0 18px 10px"}}>
        <span className="meta">{gitMissing ? t.welcome.gitMissing : t.welcome.setupHint}</span>
        <button className="btn sm" onClick={() => useApp.getState().open({name:"settings", page:"agents"})}>{t.welcome.openSettings}</button>
      </div>}
      <div className="dfoot">
        <span className="meta ell">{!project && t.newTask.chooseProjectFirst}</span>
        <span className="row">
          {!terminal && !untrusted && (
            <button type="button" className="btn" disabled={!project || busy || blocked} onClick={createMore}>
              {t.newTask.createMore}<span className="kbd">{MOD} Shift Enter</span>
            </button>
          )}
          <button type="button" className="btn white" disabled={!project || busy || blocked} onClick={() => void create()}>
            {busy ? t.newTask.creating : untrusted ? (racing ? t.newTask.trustRace : t.newTask.trustCreate) : racing ? t.newTask.startRace : terminal ? t.newTask.openTerminal : t.newTask.create}<span className="kbd">{MOD} Enter</span>
          </button>
        </span>
      </div>
    </Dialog>
  </>);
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

export function ProjectChip({ projects, value, onPick }: { projects: string[]; value: string; onPick: (project: string) => void }) {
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
          {scratch.path && value !== scratch.path && (
            <Item onClick={() => (close(), void withoutProject().then((p) => p && onPick(p)))}>
              <MessageSquare size={14} />{t.sidebar.noProject}
            </Item>
          )}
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

/** Lists the folder of the chats without a project, and gives it back. */
export async function withoutProject(): Promise<string | null> {
  try {
    const path = await api.addProject(await api.scratch());
    useApp.setState({ projects: await api.projects() });
    return path;
  } catch (e) {
    useApp.getState().fail(e);
    return null;
  }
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
    <Popover label={t.newTask.baseBranch} width={340} chip={<><GitBranch size={14} /><span className="ell">{shown}</span></>}>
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
      <span className="ell">{name}</span>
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

/** Where issues were last taken from. */
let lastSource: Tracker | null = null;

function IssuePanel({ project, onPick }: { project: string; onPick: (issue: Issue) => void }) {
  const t = useT();
  const [search, setSearch] = useState("");
  const connected = useApp((s) => s.settings.trackers) ?? {};
  const sources = TRACKERS.filter((k) => connected[k]);
  const [source, setSource] = useState<Tracker | null>(() => lastSource && connected[lastSource] ? lastSource : null);
  const [issues, setIssues] = useState<Issue[]>();
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    setIssues(undefined);
    setError("");
    const timer = setTimeout(
      () => api.issues(project, search, source).then((list) => !stale && setIssues(list)).catch((e) => !stale && setError(String(e))),
      search ? 300 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [project, search, source]);
  const pick = (next: Tracker | null) => {
    lastSource = next;
    setSource(next);
  };

  return (
    <>
      {sources.length > 0 && (
        <div className="switch" role="group" aria-label={t.trackers.title} style={{ margin: "8px 8px 0" }}>
          {[null, ...sources].map((k) => <button key={k ?? "github"} type="button" aria-pressed={source === k} onClick={() => pick(k)}>{k ? TRACKER_NAMES[k] : "GitHub"}</button>)}
        </div>
      )}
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
          <p className="popnote">{source ? t.common.loading : t.newTask.askingGitHub}</p>
        ) : issues.length === 0 ? (
          <p className="popnote">{t.newTask.noIssues}</p>
        ) : (
          issues.map((i) => (
            <Item key={i.url} onClick={() => onPick(i)}>
              <span className="meta">{issueName(i)}</span>
              <span className="ell">{i.title}</span>
              {i.labels.length > 0 && <span className="meta ell">{i.labels.join(", ")}</span>}
            </Item>
          ))
        )}
      </div>
    </>
  );
}

function RunnerRow({ project, n, entry, saving, change, remove }: { project: string; n: number; entry: Entry; saving: boolean; change: (e: Entry) => void; remove?: () => void }) {
  const t = useT();
  const agent = useAgent(entry.who, saving, project);
  return (
    <div className="line runner">
      <span className="meta" style={{ width: 14, flex: "none" }}>{n}</span>
      <UnifiedPicker
        project={project}
        label={t.newTask.agentOfRunner(n)}
        allowShell={false}
        who={entry.who}
        model={entry.model}
        effort={entry.effort}
        fallbackModel={agent.model}
        fallbackEffort={agent.effort}
        onChange={(next) => change({ who: next.who, model: next.model, effort: next.effort })}
      />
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
