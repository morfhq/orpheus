import { appendPrompt, claimPrompt, useComposer } from "../store/composer";
import { loadChoices, projectPermissionMode, saveChoices, settingsForProject, taskDefault } from "../store/task";
import { approveCommands } from "../lib/approveCommands";
import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { ArrowUp, FlaskConical, FolderOpen, GitBranch, GitCompareArrows, Paperclip, Settings, Sparkles } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { addProject } from "../components/Sidebar";
import { Filo } from "../components/Sprite";
import { ModeSelector, type PermissionMode } from "../components/ModeSelector";
import { Popover } from "../components/Popover";
import { ToolsStatus } from "../components/ToolsStatus";
import { UnifiedPicker } from "../components/UnifiedPicker";
import { VoiceButton } from "../components/VoiceButton";
import { Switch } from "../components/ui";
import { type AgentKind, api, type Branches, type Tool } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useFileDrop } from "../lib/useFileDrop";
import { useApp } from "../store/app";
import { saveMode } from "../store/chat";
import { type Family } from "../store/models";
import { ProjectChip } from "./NewTask";

const AGENT_TOOLS = new Set(["claude", "codex", "opencode", "antigravity"]);

export function Welcome() {
  const t = useT();
  const projects = useApp((s) => s.projects);
  const filter = useApp((s) => s.filter);
  const settings = useApp((s) => s.settings);
  const bots = useApp((s) => s.bots);
  const sessions = useApp((s) => s.sessions);

  const [project, setProject] = useState(() => filter ?? projects[projects.length - 1] ?? "");
  useEffect(() => {
    if (!project && projects.length > 0) setProject(projects[projects.length - 1]);
  }, [project, projects]);

  const recall = (p: string) => {
    const { settings, bots, customAgents } = useApp.getState();
    const eff = settingsForProject(settings, p);
    const fallbackWho = taskDefault(eff, customAgents);
    const enabled = (id: string) => eff.providers?.[id]?.enabled !== false;
    const loaded = loadChoices(p, fallbackWho, bots.filter(b => enabled(b.agent)).map(b => b.name),
      customAgents.filter(c => enabled(c.id)).map(c => c.id), Object.keys(eff.providers ?? {}).filter(k => !enabled(k)));
    if (!loaded.model && fallbackWho.startsWith("custom:") && loaded.who === fallbackWho && eff.custom_default_model) {
      loaded.model = eff.custom_default_model;
    }
    return loaded;
  };
  const effectiveSettings = settingsForProject(settings, project);
  const [initial] = useState(() => recall(project));
  const [who, setWho] = useState(initial.who);
  const [model, setModel] = useState(initial.model);
  const [effort, setEffort] = useState(initial.effort);
  const [worktree, setWorktree] = useState(initial.worktree);
  const [native, setNative] = useState(false);
  const bot = who.startsWith("bot:") ? bots.find((b) => b.name === who.slice(4)) : undefined;
  const isCustom = who.startsWith("custom:");
  const kind: AgentKind = bot?.agent ?? (isCustom ? "shell" : (who as AgentKind));
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(() => projectPermissionMode(settings, project, kind));
  useEffect(() => setPermissionMode(projectPermissionMode(settings, project, kind)), [who, project, kind]);
  const [saving, setSaving] = useState(effectiveSettings.saving.enabled);
  useEffect(() => setSaving(effectiveSettings.saving.enabled), [project, effectiveSettings.saving.enabled]);
  const composer = useComposer(project);
  const { prompt } = composer.draft;
  const setPrompt = composer.write;
  const [busy, setBusy] = useState(false);
  const [branches, setBranches] = useState<Branches>();
  const submitting = useRef(false);
  const [tools, setTools] = useState<Tool[]>();

  useEffect(() => {
    let stale = false;
    api.checkTools().then((list) => !stale && setTools(list)).catch(() => {});
    return () => {
      stale = true;
    };
  }, []);

  useEffect(() => {
    let stale = false;
    setBranches(undefined);
    if (project) {
      api.branches(project).then((b) => !stale && setBranches(b)).catch(() => {});
    }
    return () => {
      stale = true;
    };
  }, [project]);

  const field = useRef<HTMLTextAreaElement>(null);
  const drop = useFileDrop(field, (next) => setPrompt((cur) => next(cur)), who !== "shell");

  const family: Family = kind === "shell" ? "claude" : kind;
  const fallbackModel = isCustom ? (effectiveSettings.custom_default_model ?? null) : ((saving ? effectiveSettings.saving[family]?.model : null) ?? bot?.model ?? effectiveSettings[family]?.model ?? null);
  const fallbackEffort = (saving ? effectiveSettings.saving[family]?.effort : null) ?? bot?.effort ?? effectiveSettings[family]?.effort ?? null;

  const pickProject = (next: string) => {
    if (!project) claimPrompt(next);
    setProject(next);
    const last = recall(next);
    setWho(last.who);
    setModel(last.model);
    setEffort(last.effort);
    setWorktree(last.worktree);
  };

  const chooseFolder = async () => {
    const root = await addProject();
    if (root) pickProject(root);
    return root;
  };

  const attach = async () => {
    const picked = await pickFiles({ multiple: true });
    if (picked?.length) drop.insert(picked);
  };

  const submit = async () => {
    const shell = who === "shell";
    if (submitting.current || (!shell && !prompt.trim())) return;
    submitting.current = true;
    setBusy(true);
    try {
      const targetProject = project || (await chooseFolder());
      if (!targetProject || !await approveCommands(targetProject, worktree, shell)) return;
      const known = (branches ?? (await api.branches(targetProject).catch(() => undefined)))?.default;
      const created = await api.createAgent({
        project: targetProject,
        bot: bot?.name,
        custom_agent: isCustom ? who.slice(7) : undefined,
        kind: bot || isCustom ? undefined : kind,
        model: shell && !isCustom ? undefined : model,
        effort: shell ? undefined : effort,
        native: native && (who === "codex" || who === "claude"),
        permission_mode: shell || isCustom ? undefined : permissionMode,
        saving: shell ? undefined : saving,
        coordinator: false,
        prompt: shell && !isCustom ? "" : prompt,
        worktree,
        base_branch: worktree ? known || undefined : undefined,
        auto_fix: !shell && worktree && effectiveSettings.auto_fix.enabled,
      });
      saveChoices(targetProject, shell ? { worktree } : { who, model, effort, worktree, mode: "one" });
      if (!shell) composer.clearSubmitted();
      saveMode("chat");
      useApp.getState().apply({ type: "agent", agent: created });
      useApp.getState().open({ name: "agent", id: created.id });
    } catch (e) {
      useApp.getState().fail(e, texts().newTask.notCreated);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const readyCount = tools?.filter((tool) => AGENT_TOOLS.has(tool.name) && tool.found && tool.signed_in !== false).length ?? 0;
  const gitOk = tools?.some((tool) => tool.name === "git" && tool.found) ?? true;
  const starterIcons = [FlaskConical, GitCompareArrows, Sparkles];

  return (
    <main className="shell">
      <header className="top">
        {projects.length === 0 ? (
          <button type="button" className="pick" onClick={() => void chooseFolder()}>
            <FolderOpen size={14} />
            <span>{t.welcome.pickFolder}</span>
          </button>
        ) : (
          <>
            <ProjectChip projects={projects} value={project} onPick={pickProject} />
            {(branches?.default || branches?.current) && (
              <span className="meta row" style={{ gap: 5 }}>
                <GitBranch size={13} />
                {branches.default ?? branches.current}
              </span>
            )}
          </>
        )}
        <span className="u-push" />
        <Popover
          label={t.welcome.checkAgents}
          width={380}
          className="ready-pill"
          caret={false}
          chip={
            <>
              <span className={`dot ${tools && (!gitOk || readyCount === 0) ? "turn" : "done"}`} />
              <span>{tools ? t.welcome.agentsReady(readyCount) : t.welcome.checkAgents}</span>
            </>
          }
        >
          {(close) => (
            <div className="popbody" style={{ padding: 14, gap: 12 }}>
              <div className="row">
                <strong style={{ fontWeight: 600 }}>{t.tools.title}</strong>
                <button
                  type="button"
                  className="btn sm ghost u-push"
                  onClick={() => {
                    close();
                    useApp.getState().open({ name: "settings" });
                  }}
                >
                  <Settings size={13} />
                  {t.welcome.openSettings}
                </button>
              </div>
              <ToolsStatus />
            </div>
          )}
        </Popover>
      </header>

      <div className="home">
        <div className="home-center">
          <Filo pose="idle" scale={3} />
          <h1 className="home-title">{t.welcome.title}</h1>
          <p className="home-sub">{t.welcome.text}</p>
          <div className="home-starters">
            {t.welcome.starters.map((text, i) => {
              const Icon = starterIcons[i] ?? Sparkles;
              return (
                <button
                  key={text}
                  type="button"
                  className="home-chip"
                  onClick={() => {
                    setPrompt(cur => appendPrompt(cur, text));
                    field.current?.focus();
                  }}
                >
                  <Icon size={14} />
                  <span>{text}</span>
                </button>
              );
            })}
            {sessions[0] && (
              <button
                type="button"
                className="home-chip"
                onClick={() => useApp.getState().open({ name: "session", session: sessions[0] })}
              >
                <span className={`dot ${sessions[0].busy ? "working" : "idle"}`} />
                <span className="ell" style={{ maxWidth: 200 }}>{sessions[0].title || t.common.untitled}</span>
              </button>
            )}
          </div>
        </div>

        <div className="home-foot">
          <div className={`chatbox ${drop.over ? "dropping" : ""}`}>
            <textarea
              ref={field}
              aria-label={t.newTask.describe}
              placeholder={t.welcome.askPlaceholder}
              value={prompt}
              readOnly={busy}
              autoFocus
              onPaste={drop.onPaste}
              onKeyDown={onKey}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
              <button type="button" className="btn sm ghost" aria-label={t.newTask.attach} onClick={() => void attach()}>
                <Paperclip size={14} />
              </button>
              <VoiceButton
                disabled={busy || who === "shell"}
                onText={(spoken) => setPrompt((cur) => (cur ? `${cur.trimEnd()} ${spoken}` : spoken))}
              />
              <Switch look="chip" on={worktree} onClick={() => setWorktree(!worktree)}>
                Worktree
              </Switch>
              {who !== "shell" && <ModeSelector kind={kind} value={permissionMode} onPick={setPermissionMode} />}
              {(who === "codex" || who === "claude") && <button type="button" className="btn sm" aria-pressed={native}
                title="Use a structured chat process. Tasks with setup commands or coordination use the interactive terminal."
                onClick={() => setNative(!native)}>{native ? "Streaming chat" : "Interactive CLI"}</button>}
              <span className="u-push row" style={{ gap: 8 }}>
                <UnifiedPicker
                  project={project}
                who={who}
                  model={model}
                  effort={effort}
                  fallbackModel={fallbackModel}
                  fallbackEffort={fallbackEffort}
                  saving={{ on: saving, toggle: () => setSaving(!saving), brief: settings.saving.brief }}
                  onChange={(next) => {
                    setWho(next.who);
                    setModel(next.model);
                    setEffort(next.effort);
                  }}
                />
                <button
                  type="button"
                  className="home-send"
                  aria-label={t.newTask.create}
                  disabled={busy || (who !== "shell" && !prompt.trim())}
                  onClick={() => void submit()}
                >
                  <ArrowUp size={16} />
                </button>
              </span>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
