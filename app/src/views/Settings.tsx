import { settingsForProject, taskDefault } from "../store/task";
import { exportPreferences, restorePreferences } from "../store/backup";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, Bell, Bot, Check, Clock, Code, Copy as CopyIcon, DollarSign, Download, FileText, FolderOpen, GitBranch, KeyRound, Keyboard, Languages, Laptop, type LucideIcon, MinusCircle, Plus, Radio, RotateCw, Search, Trash2, Upload, UserRound, Wrench, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { AgentIcon } from "../components/AgentIcon";
import { EditorIcon } from "../components/EditorIcon";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EffortOptions, ModelChip, useCatalog } from "../components/ModelPicker";
import { ProvidersSettings } from "../components/ProvidersSettings";
import { ToolsAndSecretsSettings } from "../components/ToolsAndSecretsSettings";
import { modesFor } from "../components/ModeSelector";
import { UnifiedPicker } from "../components/UnifiedPicker";
import { type AgentKind, api, type EditorProgress, type EditorStatus, type FoundEditor, type ImportableEditor, type Price, type ProjectRepo, type ProjectSettings, type Settings, type Template, type WorktreeInfo } from "../lib/ipc";
import { defaultEditorPrefs } from "../store/settingsUtils";
import { type Copy, t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { useProjectName } from "../lib/useProjectName";
import { effortFor, splitChoice } from "../store/models";
import { type Action, ACTIONS, bindings, comboOf } from "../store/shortcuts";
import { Switch } from "../components/ui";

type Change = Partial<Settings> | ((latest: Settings) => Partial<Settings>);
type Save = (change: Change) => Promise<unknown>;
// The daemon replaces the full snapshot. Rebase queued edits on the last acknowledgement.
let writes = Promise.resolve<unknown>(undefined);
type PageId = keyof Copy["settings"]["pages"];

type Page = { id: PageId; icon: LucideIcon; soon?: boolean };

const PAGES: Page[] = [
  { id: "agents", icon: Bot },
  { id: "accounts", icon: UserRound },
  { id: "tools", icon: KeyRound },
  { id: "reach", icon: Radio },
  { id: "templates", icon: FileText },
  { id: "saving", icon: MinusCircle },
  { id: "autofix", icon: Wrench },
  { id: "workers", icon: Clock },
  { id: "worktrees", icon: GitBranch },
  { id: "editor", icon: Code },
  { id: "language", icon: Languages },
  { id: "notifications", icon: Bell },
  { id: "shortcuts", icon: Keyboard },
  { id: "prices", icon: DollarSign },
];

const OVERRIDE_PAGES: PageId[] = ["agents", "saving", "autofix", "worktrees"];

const GROUPS: [keyof Copy["settings"]["groups"], PageId[]][] = [
  ["agents", ["agents", "accounts", "tools", "reach"]],
  ["tasks", ["templates", "saving", "autofix", "workers", "worktrees", "editor"]],
  ["app", ["language", "notifications", "shortcuts", "prices"]],
];

/** Every row the search can reach. `id` matches the row's `data-setting`. */
type Row = { id: string; page: PageId; label: string; words: string };

function indexOf(t: Copy): Row[] {
  const rows = t.settings.index;
  const row = (id: keyof typeof rows, page: PageId): Row => ({ id, page, label: rows[id][0], words: rows[id][1] });
  return [
    row("default-agent", "agents"),
    { id: "project-permission", page: "agents", label: t.settings.permission, words: "permission permissions permissões permissao acesso plan" },
    row("claude-model", "agents"),
    row("claude-effort", "agents"),
    row("codex-model", "agents"),
    row("codex-effort", "agents"),
    row("opencode-model", "agents"),
    row("antigravity-model", "agents"),
    row("antigravity-effort", "agents"),
    row("custom-agents", "agents"),
    row("accounts", "accounts"),
    row("mcp-servers", "tools"),
    row("skills", "tools"),
    row("secrets", "tools"),
    row("reach", "reach"),
    row("templates", "templates"),
    row("saving-default", "saving"),
    row("saving-brief", "saving"),
    row("cheap-explore", "saving"),
    row("saving-claude-model", "saving"),
    row("saving-claude-effort", "saving"),
    row("saving-codex-model", "saving"),
    row("saving-codex-effort", "saving"),
    row("saving-antigravity-model", "saving"),
    row("saving-antigravity-effort", "saving"),
    row("saving-messages", "saving"),
    row("saving-agents", "saving"),
    row("compact-at", "saving"),
    row("spend-warning", "saving"),
    row("autofix-default", "autofix"),
    row("autofix-minutes", "autofix"),
    row("workers-waiting", "workers"),
    row("workers-quiet", "workers"),
    row("workers-claude-model", "workers"),
    row("workers-claude-effort", "workers"),
    row("workers-codex-model", "workers"),
    row("workers-codex-effort", "workers"),
    row("worktrees-folder", "worktrees"),
    row("worktrees-cleanup", "worktrees"),
    row("editor-import", "editor"),
    row("editor-font", "editor"),
    row("editor-vim", "editor"),
    row("editor-command", "editor"),
    row("editor-server", "editor"),
    row("language", "language"),
    row("notify-needs", "notifications"),
    row("notify-done", "notifications"),
    ...ACTIONS.map((a): Row => ({ id: `shortcut-${a.id}`, page: "shortcuts", label: t.shortcuts[a.id], words: t.settings.shortcutWords })),
    row("prices-custom", "prices"),
  ];
}

function matches(query: string, t: Copy) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return indexOf(t).filter((r) => {
    const hay = `${r.label} ${r.words} ${t.settings.pages[r.page].title}`.toLowerCase();
    return terms.every((term) => hay.includes(term));
  });
}

export function SettingsView() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const projects = useApp((s) => s.projects);
  const filter = useApp((s) => s.filter);
  const pname = useProjectName();
  const view = useApp((s) => s.view);
  const { fail, apply, closeSettings } = useApp.getState();
  const [page, setPage] = useState<PageId>(() => (view.name === "settings" && view.page ? view.page : "agents"));
  const [scope, setScope] = useState<string>(() => (filter && projects.includes(filter) ? filter : ""));
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [hit, setHit] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const supportsScope = OVERRIDE_PAGES.includes(page) || page === "tools";
  const activeScope = supportsScope && scope && projects.includes(scope) ? scope : "";

  useEffect(() => {
    if (view.name === "settings" && view.page) {
      setPage(view.page);
      setHit(null);
      body.current?.scrollTo?.({ top: 0 });
    }
  }, [view]);

  // Focus Settings search with `/` like T3 Code.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const save: Save = (change) => {
    writes = writes.then(async () => {
      const current = useApp.getState().settings;
      const patch = typeof change === "function" ? change(current) : change;
      const saved = await api.saveSettings({ ...current, ...patch });
      apply({ type: "settings", settings: saved });
      return true;
    }).catch((e) => {
      fail(e, texts().settings.notSaved);
      return false;
    });
    return writes;
  };

  const results = useMemo(() => matches(query, t), [query, t]);
  const searching = query.trim() !== "";
  const shown = searching && results.length > 0 ? results : null;

  // Show the matched row: open its page, outline it and scroll to it.
  useEffect(() => {
    if (!hit) return;
    const row = body.current?.querySelector(`[data-setting="${hit}"]`);
    row?.scrollIntoView?.({ block: "center" });
  }, [hit, page]);

  const go = (id: PageId) => {
    setPage(id);
    setHit(null);
    body.current?.scrollTo?.({ top: 0 });
  };
  const choose = (r: Row) => {
    if (r.id === "project-permission" && !scope && projects.length === 1) setScope(projects[0]);
    setPage(r.page);
    setHit(r.id);
  };
  const clear = () => {
    setQuery("");
    setCursor(0);
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (query) clear();
      else (e.currentTarget as HTMLElement).blur();
    } else if (shown && e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, shown.length - 1));
    } else if (shown && e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (shown && e.key === "Enter") {
      e.preventDefault();
      choose(shown[Math.min(cursor, shown.length - 1)]);
    }
  };

  const ctx = { settings, save, hit, scope: activeScope, setScope, projectName: pname };

  return (
    <div className="page" style={{ flex: 1, minWidth: 0 }}>
      <nav aria-label={t.settings.title} className="setnav">
        <button type="button" className="btn ghost" style={{ justifyContent: "flex-start", padding: "0 8px", alignSelf: "flex-start" }} onClick={closeSettings}>
          <ArrowLeft size={14} aria-hidden />{t.settings.back}
        </button>
        <h1 style={{ fontSize: 18, fontWeight: 600, padding: "0 8px" }}>{t.settings.title}</h1>
        <div role="search" className="setsearch">
          <Search size={14} aria-hidden style={{ color: "var(--faint)" }} />
          <input
            ref={searchRef}
            aria-label={t.settings.search}
            placeholder={t.settings.search}
            value={query}
            onChange={(e) => (setQuery(e.target.value), setCursor(0))}
            onKeyDown={onSearchKey}
          />
          {!query && <span className="kbd" style={{ fontSize: 10 }}>/</span>}
          {query && (
            <button type="button" className="btn sm ghost" aria-label={t.settings.clearSearch} style={{ height: 24, padding: "0 4px" }} onClick={clear}>
              <X size={13} aria-hidden />
            </button>
          )}
        </div>
        {searching ? (
          shown ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }} role="listbox" aria-label={t.settings.results}>
              <span className="meta" style={{ padding: "0 10px" }}>
                {t.settings.resultCount(shown.length)}
              </span>
              {shown.map((r, i) => (
                <button
                  key={r.id}
                  type="button"
                  role="option"
                  aria-selected={i === cursor}
                  className={`hitrow ${i === cursor ? "on" : ""}`}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => choose(r)}
                >
                  <span>{r.label}</span>
                  <span className="meta">{t.settings.pages[r.page].title}</span>
                </button>
              ))}
            </div>
          ) : (
            <span className="hint" style={{ padding: "0 10px" }}>{t.settings.noMatch(query.trim())}</span>
          )
        ) : (
          GROUPS.map(([group, ids]) => (
            <div key={group} style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
              <span className="grp">{t.settings.groups[group]}</span>
              {ids.map((id) => {
                const p = PAGES.find((x) => x.id === id)!;
                return (
                  <button key={id} type="button" className={`nav ${page === id ? "on" : ""}`} aria-current={page === id ? "page" : undefined} onClick={() => go(id)}>
                    <p.icon size={15} aria-hidden />
                    {t.settings.pages[id].title}
                    {p.soon && <span className="kbd u-push">{t.settings.comingTag}</span>}
                  </button>
                );
              })}
            </div>
          ))
        )}
      </nav>
      <main className="shell" style={{ margin: "8px 8px 8px 0" }}>
        {searching && !shown ? (
          <div className="empty" style={{ margin: 32, border: 0 }}>
            <span style={{ color: "var(--muted)" }}>{t.settings.noMatch(query.trim())}</span>
            <button type="button" className="btn sm" onClick={clear}>{t.settings.clearSearch}</button>
          </div>
        ) : (
          <>
            <header className="sethead">
              <div style={{ maxWidth: 820, margin: "0 auto" }}>
                <div className="row" style={{ gap: 10 }}>
                  <span className="meta">{t.settings.title}</span>
                  <span className="meta">/</span>
                  <h2 style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-.02em" }}>{t.settings.pages[page].title}</h2>
                  <span className="u-push" />
                  {supportsScope ? <div className="setscope">
                    <select
                      aria-label={t.settings.scope}
                      className="field"
                      style={{ height: 22, fontSize: 12, padding: "0 4px", border: 0, background: "transparent", width: "auto" }}
                      value={activeScope}
                      onChange={(e) => setScope(e.target.value)}
                    >
                      <option value="">{t.secrets.global}</option>
                      {projects.map((p) => (
                        <option key={p} value={p}>{pname(p)}</option>
                      ))}
                    </select>
                    <span className="meta">·</span>
                    <Laptop size={12} />
                    <span>{settings.reach?.device_name || "local"}</span>
                  </div> : <strong className="meta">{t.settings.appliesToAll}</strong>}
                </div>
                <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 2 }}>{t.settings.pages[page].hint}</p>
              </div>
            </header>
            <div ref={body} className="setbody">
              <div style={{ maxWidth: 820, margin: "0 auto", display: "flex", flexDirection: "column", gap: 24 }}>
                {hit === "project-permission" && !activeScope && <p role="status">{t.settings.selectProject}</p>}
                <PageBody page={page} {...ctx} />
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

type Ctx = {
  settings: Settings;
  save: Save;
  hit: string | null;
  scope?: string;
  setScope?: (scope: string) => void;
  projectName?: (path: string) => string;
};

export function OverrideField({ label, value, placeholder, onSave }: {
  label: string;
  value: string;
  placeholder: string;
  onSave: (value: string) => Promise<unknown>;
}) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "failed" | "saved">("idle");
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revision = useRef(0);
  const flush = useRef(() => {});
  useEffect(() => () => flush.current(), []);
  const edit = (next: string) => {
    const version = ++revision.current;
    setDraft(next);
    setStatus("saving");
    if (pending.current) clearTimeout(pending.current);
    flush.current = () => {
      if (!pending.current) return;
      clearTimeout(pending.current);
      pending.current = null;
      void onSave(next).then((ok) => {
        if (version !== revision.current) return;
        if (ok === false) setStatus("failed");
        else {
          setDraft(null);
          setStatus("saved");
        }
      });
    };
    pending.current = setTimeout(flush.current, 350);
  };
  return <div style={{ flex: 1, minWidth: 160 }}>
    <input className="field" style={{ width: "100%" }} aria-label={label}
      value={draft ?? value} placeholder={placeholder} onChange={(e) => edit(e.target.value)}
      onBlur={() => flush.current()} onKeyDown={(e) => { if (e.key === "Enter") flush.current(); }} />
    <span role="status" className="meta">
      {status === "saving" && t.settings.savingChange}
      {status === "saved" && t.settings.savedChange}
      {status === "failed" && <button className="btn sm" onClick={() => { edit(draft ?? ""); flush.current(); }}>
        {t.settings.notSaved} · {t.settings.retryChange}
      </button>}
    </span>
  </div>;
}

function ProjectOverridesView({
  page, hit,
  settings,
  save,
  scope,
  setScope,
  projectName,
}: {
  page: PageId;
  hit: string | null;
  settings: Settings;
  save: Save;
  scope: string;
  setScope: (scope: string) => void;
  projectName: (path: string) => string;
}) {
  const customAgents = useApp((s) => s.customAgents);
  const t = useT();
  const s = t.settings;
  const effective = settingsForProject(settings, scope);
  const override = settings.project_overrides?.[scope] ?? {};
  const [resetting, setResetting] = useState(false);
  const affected = new Set(Object.keys(override).map(key => {
    if (key === "saving_enabled") return s.pages.saving.title;
    if (key === "worktrees_dir" || key === "folders") return s.pages.worktrees.title;
    if (key === "auto_fix_enabled") return s.pages.autofix.title;
    return s.pages.agents.title;
  }));
  const hasOverrides = affected.size > 0;
  const patchOverride = (patch: Partial<ProjectSettings> | ((latest: ProjectSettings) => Partial<ProjectSettings>)) =>
    save((current) => {
      const next = { ...current.project_overrides };
      const prev = next[scope] ?? {};
      next[scope] = { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) };
      return { project_overrides: next };
    });
  const resetOverrides = () => save((current) => {
    const next = { ...current.project_overrides };
    delete next[scope];
    return { project_overrides: next };
  });

  const banner = (
    <Card>
      <div className="setitem">
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontWeight: 600 }}>{projectName(scope)}</div>
            <div className="meta ell">{scope} · {s.inherited}</div>
          </div>
          {resetting && <ConfirmDialog title={s.resetProject} action={s.resetProject}
            hint={s.resetProjectHint(projectName(scope), [...affected].join(", "))}
            onClose={() => setResetting(false)} onConfirm={() => { setResetting(false); void resetOverrides(); }} />}
          {hasOverrides && (
            <button type="button" className="btn sm" onClick={() => setResetting(true)}>
              {s.resetProject}
            </button>
          )}
          <button type="button" className="btn sm ghost" onClick={() => setScope("")}>
            {s.editGlobal}
          </button>
        </div>
      </div>
    </Card>
  );

  if (page === "agents") {
    const defWho = taskDefault(effective, customAgents);
    const defFamily = effective.default_agent === "shell" ? "claude" : effective.default_agent;
    const defModel = defWho.startsWith("custom:")
      ? (effective.custom_default_model ?? "")
      : (effective[defFamily]?.model ?? "");
    const defEffort = defWho.startsWith("custom:") ? "" : (effective[defFamily]?.effort ?? "");
    const modes = modesFor(defWho.startsWith("custom:") ? "shell" : defWho as AgentKind, t.execution);
    const mode = modes.find(m => m.id === override.permission_mode)?.id ?? "";
    return (
      <>
        {banner}
        <Card>
          <Item
            title={s.projectModel}
            desc={override.default_agent || override.default_custom_agent ? s.localValue : s.globalValue}
          >
            <UnifiedPicker
              allowBots={false}
              allowCustom
              project={scope}
              label={s.projectModel}
              who={defWho}
              model={defModel}
              effort={defEffort}
              onChange={({ who: nextWho, model: nextModel, effort: nextEffort }) => {
                if (nextWho.startsWith("custom:")) {
                  void patchOverride({
                    default_agent: null,
                    permission_mode: null,
                    default_custom_agent: nextWho.slice(7),
                    custom_default_model: nextModel || null,
                  });
                } else if (nextWho === "shell") {
                  void patchOverride({ default_agent: "shell", permission_mode: null, default_custom_agent: null, custom_default_model: null });
                } else {
                  const f = nextWho as Exclude<AgentKind, "shell">;
                  void patchOverride({
                    default_agent: f,
                    permission_mode: nextWho === defWho ? mode || null : null,
                    default_custom_agent: null,
                    custom_default_model: null,
                    [f]: { model: nextModel || null, effort: nextEffort || null },
                  });
                }
              }}
            />
          </Item>
          {modes.length > 0 && <Item
            id="project-permission" hit={hit} title={s.permission}
            stack
          >
            {[{ id: "", label: s.inherit }, ...modes].map(({ id, label }) => (
              <Option key={id} on={mode === id} onClick={() => void patchOverride({ permission_mode: id || null })}>
                {label}
              </Option>
            ))}
            <span className="meta">{(modes.find(m => m.id === mode) ?? modes[0]).hint}</span>
          </Item>}
        </Card>
        <Group title={s.providerOverrides}>
          <Card>
            {(["codex", "claude", "opencode", "antigravity"] as const).map((kind) => {
              const pov = override.providers?.[kind] ?? {};
              const inherited = settings.providers?.[kind]?.enabled !== false;
              const state = pov.enabled === undefined || pov.enabled === null ? "inherit" : pov.enabled ? "on" : "off";
              const updateProv = (patch: Partial<NonNullable<ProjectSettings["providers"]>[string]>) => {
                return patchOverride((latest) => ({
                  providers: { ...latest.providers, [kind]: { ...latest.providers?.[kind], ...patch } },
                }));
              };
              return (
                <div key={kind} className="setitem" style={{ display: "grid", gap: 10 }}>
                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <AgentIcon kind={kind} size={15} />
                    <strong style={{ fontSize: 13 }}>{kind}</strong>
                    <span className="meta u-push">
                      {state === "inherit" ? `${s.inherit} (${inherited ? s.on : s.off})` : state === "on" ? s.on : s.off}
                    </span>
                    {([
                      ["inherit", s.inherit],
                      ["on", s.enable],
                      ["off", s.disable],
                    ] as const).map(([id, label]) => (
                      <Option
                        key={id}
                        on={state === id}
                        onClick={() => void updateProv({ enabled: id === "inherit" ? null : id === "on" })}
                      >
                        {label}
                      </Option>
                    ))}
                  </div>
                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <OverrideField label={t.providerChoices.projectCommand(kind)} value={pov.command ?? ""}
                      placeholder={settings.providers?.[kind]?.command || s.inheritCommand(kind)}
                      onSave={(command) => updateProv({ command: command || null })} />
                    <OverrideField label={t.providerChoices.projectConfig(kind)} value={pov.config_dir ?? ""}
                      placeholder={settings.providers?.[kind]?.config_dir || s.inheritFolder}
                      onSave={(dir) => updateProv({ config_dir: dir || null })} />
                  </div>
                </div>
              );
            })}
          </Card>
        </Group>
      </>
    );
  }

  if (page === "saving") {
    const state = override.saving_enabled == null ? "inherit" : override.saving_enabled ? "on" : "off";
    return (
      <>
        {banner}
        <Card>
          <Item title={s.saveByDefault} desc={s.overrideSaving} stack>
            {([
              ["inherit", `${s.inherit} (${settings.saving.enabled ? s.on : s.off})`],
              ["on", s.on],
              ["off", s.off],
            ] as const).map(([id, label]) => (
              <Option key={id} on={state === id} onClick={() => void patchOverride({ saving_enabled: id === "inherit" ? null : id === "on" })}>
                {label}
              </Option>
            ))}
          </Item>
        </Card>
      </>
    );
  }

  if (page === "autofix") {
    const state = override.auto_fix_enabled == null ? "inherit" : override.auto_fix_enabled ? "on" : "off";
    return (
      <>
        {banner}
        <Card>
          <Item title={s.onByDefault} desc={s.overrideFix} stack>
            {([
              ["inherit", `${s.inherit} (${settings.auto_fix.enabled ? s.on : s.off})`],
              ["on", s.on],
              ["off", s.off],
            ] as const).map(([id, label]) => (
              <Option key={id} on={state === id} onClick={() => void patchOverride({ auto_fix_enabled: id === "inherit" ? null : id === "on" })}>
                {label}
              </Option>
            ))}
          </Item>
        </Card>
      </>
    );
  }

  if (page === "worktrees") {
    return (
      <>
        {banner}
        <ProjectFolders project={scope} folders={override.folders ?? []} save={(folders) => patchOverride({ folders })} />
        <Card>
          <Item title={s.folder} desc={s.overrideFolder} stack>
            <div className="pathbox" title={override.worktrees_dir ?? undefined}>
              <span className="ell">{override.worktrees_dir ?? `${s.inherit} (${settings.worktrees_dir ?? "~/.orpheus/worktrees"})`}</span>
            </div>
            <button
              type="button"
              className="btn sm"
              style={{ height: 32 }}
              onClick={async () => {
                const dir = await pickFolder({ directory: true });
                if (dir) void patchOverride({ worktrees_dir: dir });
              }}
            >
              {s.choose}
            </button>
            {override.worktrees_dir && (
              <button type="button" className="btn sm ghost" style={{ height: 32 }} onClick={() => void patchOverride({ worktrees_dir: null })}>
                {t.providerChoices.inherit}
              </button>
            )}
          </Item>
        </Card>
      </>
    );
  }

  return banner;
}

/** The repositories a project's tasks can work in, the ones found and the ones added. */
function ProjectFolders({ project, folders, save }: { project: string; folders: string[]; save: (folders: string[]) => Promise<unknown> }) {
  const t = useT();
  const [repos, setRepos] = useState<ProjectRepo[]>([]);
  useEffect(() => {
    let stale = false;
    api.projectRepos(project).then((list) => !stale && setRepos(list ?? [])).catch(() => {});
    return () => {
      stale = true;
    };
  }, [project, folders]);
  return (
    <Group title={t.repos.title}>
      <Card>
        {repos.map((r) => (
          <Item key={r.path} title={r.name} desc={r.path}>
            {r.added ? <button type="button" className="btn sm ghost" onClick={() => void save(folders.filter((f) => f !== r.path))}>{t.settings.remove}</button>
              : <span className="meta">{t.repos.found}</span>}
          </Item>
        ))}
        <Item title={t.repos.add} desc={t.repos.hint}>
          <button type="button" className="btn sm" onClick={async () => {
            const dir = await pickFolder({ directory: true });
            if (dir && !folders.includes(dir) && dir !== project) void save([...folders, dir]);
          }}>{t.settings.choose}</button>
        </Item>
      </Card>
    </Group>
  );
}

function PageBody({ page, settings, save, hit, scope, setScope, projectName }: Ctx & { page: PageId }) {
  const customAgents = useApp((s) => s.customAgents);
  const t = useT();
  const s = t.settings;
  const ctx = { settings, save, hit };
  const savingSave = (change: Partial<Settings["saving"]>) => save({ saving: { ...settings.saving, ...change } });
  if (scope && setScope && projectName && OVERRIDE_PAGES.includes(page)) {
    return <ProjectOverridesView hit={hit} key={scope} page={page} settings={settings} save={save} scope={scope} setScope={setScope} projectName={projectName} />;
  }
  switch (page) {
    case "agents": {
      const defWho = taskDefault(settings, customAgents);
      const defFamily = settings.default_agent === "shell" ? "claude" : settings.default_agent;
      const defModel = defWho.startsWith("custom:")
        ? (settings.custom_default_model ?? "")
        : (settings[defFamily]?.model ?? "");
      const defEffort = defWho.startsWith("custom:") ? "" : (settings[defFamily]?.effort ?? "");
      return (
        <>
          <Card>
            <Item
              id="default-agent"
              hit={hit}
              title={t.providerSettings.defaultModel}
            >
              <UnifiedPicker
                allowBots={false} allowCustom
                label={t.providerSettings.defaultModel}
                who={defWho}
                model={defModel}
                effort={defEffort}
                onChange={({ who: nextWho, model: nextModel, effort: nextEffort }) => {
                  if (nextWho.startsWith("custom:")) {
                    void save({
                      default_custom_agent: nextWho.slice(7),
                      custom_default_model: nextModel || null,
                    });
                  } else if (nextWho === "shell") {
                    void save({ default_agent: "shell", default_custom_agent: null, custom_default_model: null });
                  } else {
                    const f = nextWho as Exclude<AgentKind, "shell">;
                    void save({
                      default_agent: f,
                      default_custom_agent: null,
                      custom_default_model: null,
                      [f]: { model: nextModel || null, effort: nextEffort || null },
                    });
                  }
                }}
              />
            </Item>
          </Card>
          <ProvidersSettings settings={settings} save={save} hit={hit} />
        </>
      );
    }
    case "templates":
      return <Templates settings={settings} save={save} hit={hit} />;
    case "accounts":
      return <ProvidersSettings settings={settings} save={save} hit="accounts" />;
    case "tools":
      return <ToolsAndSecretsSettings scope={scope} hit={hit} />;
    case "reach":
      return <ReachPage settings={settings} save={save} hit={hit} />;
    case "saving":
      return (
        <>
          <Card>
            <Item id="saving-default" hit={hit} title={s.saveByDefault} desc={s.saveByDefaultDesc}>
              <Toggle label={s.saveByDefault} on={settings.saving.enabled} onClick={() => savingSave({ enabled: !settings.saving.enabled })} />
            </Item>
            <Item id="saving-brief" hit={hit} title={s.shortAnswers}>
              <Toggle label={s.shortAnswers} on={settings.saving.brief} onClick={() => savingSave({ brief: !settings.saving.brief })} />
            </Item>
          </Card>
          <Card>
            <Item id="cheap-explore" hit={hit} title={s.cheapExplore} desc={s.cheapExploreDesc}>
              <Toggle label={s.cheapExplore} on={settings.cheap_explore} onClick={() => save({ cheap_explore: !settings.cheap_explore })} />
            </Item>
          </Card>
          {(["claude", "codex", "opencode", "antigravity"] as const).map((kind) => (
            <AgentCard key={kind} kind={kind} settings={settings.saving} save={savingSave} hit={hit} prefix="saving-" note={s.whenSaving} />
          ))}
          <Group title={s.limits}>
            <Card>
              <Limit id="saving-messages" hit={hit} label={s.messagesPerChat} desc={s.messagesPerChatDesc} value={settings.saving.max_thread_messages} min={2} save={(n) => savingSave({ max_thread_messages: n })} />
              <Limit id="saving-agents" hit={hit} label={s.runningAgents} value={settings.saving.max_live_agents} min={1} save={(n) => savingSave({ max_live_agents: n })} />
            </Card>
          </Group>
          <Group title={s.contextAndSpend}>
            <Card>
              <Item id="compact-at" hit={hit} title={s.compactAt} desc={s.compactAtDesc}>
                {[null, 70, 80, 90].map((v) => (
                  <Option key={v ?? 0} on={(settings.compact_at ?? null) === v} onClick={() => save({ compact_at: v })}>{v === null ? s.off : `${v}%`}</Option>
                ))}
              </Item>
              <SpendWarning hit={hit} value={settings.spend_warning ?? null} save={(n) => save({ spend_warning: n })} />
            </Card>
          </Group>
        </>
      );
    case "autofix":
      return (
        <Card>
          <Item id="autofix-default" hit={hit} title={s.onByDefault} desc={s.onByDefaultDesc}>
            <Toggle label={s.onByDefault} on={settings.auto_fix.enabled} onClick={() => save({ auto_fix: { ...settings.auto_fix, enabled: !settings.auto_fix.enabled } })} />
          </Item>
          <Limit id="autofix-minutes" hit={hit} label={s.minutesBetween} value={settings.auto_fix.minutes} min={1} save={(n) => save({ auto_fix: { ...settings.auto_fix, minutes: n } })} />
        </Card>
      );
    case "workers":
      return (
        <>
          <Card>
            <Limit id="workers-waiting" hit={hit} label={s.minutesWaiting} desc={s.minutesWaitingDesc} value={settings.workers.waiting_minutes} min={1} save={(n) => save({ workers: { ...settings.workers, waiting_minutes: n } })} />
            <Limit id="workers-quiet" hit={hit} label={s.minutesQuiet} desc={s.minutesQuietDesc} value={settings.workers.quiet_minutes} min={1} save={(n) => save({ workers: { ...settings.workers, quiet_minutes: n } })} />
          </Card>
          {(["claude", "codex"] as const).map((kind) => (
            <AgentCard key={kind} kind={kind} settings={settings.workers} save={(change) => save({ workers: { ...settings.workers, ...change } })} hit={hit} prefix="workers-" note={s.forWorkers} />
          ))}
        </>
      );
    case "worktrees":
      return (
        <>
          <Card>
            <Item id="worktrees-folder" hit={hit} title={s.folder} stack>
              <div className="pathbox" title={settings.worktrees_dir ?? undefined}>
                <span className="ell">{settings.worktrees_dir ?? `~/.orpheus/worktrees (${t.newTask.default})`}</span>
              </div>
              <button
                type="button"
                className="btn sm"
                style={{ height: 32 }}
                onClick={async () => {
                  const dir = await pickFolder({ directory: true });
                  if (dir) void save({ worktrees_dir: dir });
                }}
              >
                {s.choose}
              </button>
              {settings.worktrees_dir && (
                <button type="button" className="btn sm ghost" style={{ height: 32 }} onClick={() => save({ worktrees_dir: null })}>
                  {s.useDefault}
                </button>
              )}
            </Item>
          </Card>
          <WorktreesCleanup hit={hit} />
        </>
      );
    case "editor":
      return <EditorPage {...ctx} />;
    case "language":
      return (
        <>
          <Card>
            <Item id="language" hit={hit} title={s.language} desc={s.languageDesc} stack>
              {/* Each language is named in itself, so it can be found from the other one. */}
              {([["auto", s.languageAuto], ["en", "English"], ["pt-BR", "Português (Brasil)"]] as const).map(([value, label]) => (
                <Option key={value} on={(settings.language ?? "auto") === value} onClick={() => save({ language: value })}>{label}</Option>
              ))}
            </Item>
          </Card>
          <BackupSettings settings={settings} />
        </>
      );
    case "notifications":
      return (
        <Card>
          <Item id="notify-needs" hit={hit} title={s.notifyNeeds}>
            <Toggle label={s.notifyNeeds} on={settings.notifications.needs_you} onClick={() => save({ notifications: { ...settings.notifications, needs_you: !settings.notifications.needs_you } })} />
          </Item>
          <Item id="notify-done" hit={hit} title={s.notifyDone}>
            <Toggle label={s.notifyDone} on={settings.notifications.done} onClick={() => save({ notifications: { ...settings.notifications, done: !settings.notifications.done } })} />
          </Item>
        </Card>
      );
    case "shortcuts":
      return (
        <>
          {Object.keys(settings.shortcuts ?? {}).length > 0 && (
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn sm" onClick={() => void save({ shortcuts: {} })}>
                Reset all shortcuts
              </button>
            </div>
          )}
          <Card>
            {ACTIONS.map((a) => (
              <Shortcut key={a.id} action={a.id} label={t.shortcuts[a.id]} custom={settings.shortcuts} save={save} hit={hit} />
            ))}
          </Card>
        </>
      );
    case "prices":
      return <Prices {...ctx} custom={settings.prices} />;
  }
}

const mb = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

function Templates({ settings, save, hit }: Ctx) {
  const t = useT();
  const s = t.settings;
  const projects = useApp((state) => state.projects);
  const projectName = useProjectName();
  const [removing, setRemoving] = useState<number>();
  const templates = settings.templates ?? [];
  // Read when the change is made: a field saves as it is left.
  const current = () => useApp.getState().settings.templates ?? [];
  const change = (at: number, next: Partial<Template>) => save({ templates: current().map((x, i) => (i === at ? { ...x, ...next } : x)) });
  return (
    <>
      <Card>
        <Item id="templates" hit={hit} title={s.templatesTitle} desc={templates.length ? s.templatesDesc : s.noTemplates}>
          <button
            type="button"
            className="btn sm white"
            onClick={() =>
              void save({
                templates: [...templates, { name: `Template ${templates.length + 1}`, text: "Describe the task...", project: null }],
              })
            }
          >
            <Plus size={13} />
            New template
          </button>
        </Item>
        {templates.map((template, i) => (
          <div key={JSON.stringify([i, template])} className="setitem">
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                <input
                  aria-label={t.newTask.templateName}
                  className="field u-grow"
                  defaultValue={template.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (!name) e.target.value = template.name;
                    else if (name !== template.name) void change(i, { name });
                  }}
                />
                <select aria-label={s.templateScope} className="field" value={template.project ?? ""} onChange={(e) => void change(i, { project: e.target.value || null })}>
                  <option value="">{t.newTask.everyProject}</option>
                  {[...new Set([...projects, ...(template.project ? [template.project] : [])])].map((p) => (
                    <option key={p} value={p}>{projectName(p)}</option>
                  ))}
                </select>
                <button type="button" className="btn sm ghost" onClick={() => setRemoving(i)}>{t.common.delete}</button>
              </div>
              <textarea
                aria-label={s.templateText(template.name)}
                className="field"
                rows={3}
                style={{ height: "auto", padding: "8px 12px", resize: "vertical" }}
                defaultValue={template.text}
                onBlur={(e) => {
                  const text = e.target.value;
                  if (!text.trim()) e.target.value = template.text;
                  else if (text !== template.text) void change(i, { text });
                }}
              />
            </div>
          </div>
        ))}
      </Card>
      {removing !== undefined && templates[removing] && (
        <ConfirmDialog
          title={s.deleteTemplate(templates[removing].name)}
          hint={t.agent.cantUndo}
          action={t.common.delete}
          onClose={() => setRemoving(undefined)}
          onConfirm={() => (setRemoving(undefined), void save({ templates: current().filter((_, i) => i !== removing) }))}
        />
      )}
    </>
  );
}

function EditorPage({ settings, save, hit }: Ctx) {
  const t = useT();
  const s = t.settings;
  const { fail, toast } = useApp.getState();
  const [found, setFound] = useState<FoundEditor[]>([]);
  const [sources, setSources] = useState<ImportableEditor[]>([]);
  const [alsoOpenCmd, setAlsoOpenCmd] = useState(true);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [customPath, setCustomPath] = useState("");
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [status, setStatus] = useState<EditorStatus | null>(null);
  const [progress, setProgress] = useState<EditorProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [command, setCommand] = useState(settings.editor.open_command ?? "");
  const [server, setServer] = useState(settings.editor.server_path ?? "");
  const [fontFamily, setFontFamily] = useState(settings.editor.font_family ?? "");
  useEffect(() => setCommand(settings.editor.open_command ?? ""), [settings.editor.open_command]);
  useEffect(() => setServer(settings.editor.server_path ?? ""), [settings.editor.server_path]);
  useEffect(() => setFontFamily(settings.editor.font_family ?? ""), [settings.editor.font_family]);

  const refresh = () => api.editorStatus().then(setStatus).catch((e) => fail(e));
  useEffect(() => {
    void api.detectEditors().then(setFound).catch((e) => fail(e));
    void api.editorImportSources().then(setSources).catch(() => setSources([]));
    void refresh();
    const stop = api.onEditorProgress(setProgress);
    return () => void stop.then((off) => off());
  }, []);
  // The server path changes what is installed.
  useEffect(() => void refresh(), [settings.editor.server_path]);

  const editor = (change: Partial<Settings["editor"]>) => save({ editor: { ...settings.editor, ...change } });
  const commit = (key: "open_command" | "server_path" | "font_family", text: string) => {
    const value = text.trim() || null;
    if (value !== (settings.editor[key] ?? null)) void editor({ [key]: value });
  };
  const applyImport = async (args: { source_id?: string; path?: string; label: string }) => {
    setImportingId(args.source_id ?? "custom");
    try {
      const next = await api.editorImportApply({
        source_id: args.source_id,
        path: args.path,
        set_open_command: alsoOpenCmd,
      });
      useApp.setState({ settings: next });
      toast({ text: `Imported settings from ${args.label}` });
      setShowCustomInput(false);
    } catch (e) {
      fail(e, "Could not import editor settings");
    } finally {
      setImportingId(null);
    }
  };
  const pickConfigFile = async () => {
    try {
      const chosen = await pickFolder({
        directory: false,
        multiple: false,
        filters: [{ name: "Editor Settings", extensions: ["json", "jsonc", "toml", "sublime-settings"] }],
      });
      if (typeof chosen === "string") {
        await applyImport({ path: chosen, label: chosen.split(/[\\/]/).pop() ?? "file" });
      }
    } catch {
      setShowCustomInput(true);
    }
  };
  const [removingServer, setRemovingServer] = useState(false);
  const run = (job: Promise<unknown>) => {
    setBusy(true);
    job.catch((e) => fail(e)).finally(() => (setBusy(false), setProgress(null), void refresh()));
  };
  const downloading = busy || status?.installing;
  const chosen = settings.editor.open_command ?? found[0]?.command;

  const describePreview = (src: ImportableEditor) => {
    const parts: string[] = [];
    if (src.preview.font_family || src.preview.font_size) {
      parts.push([src.preview.font_family, src.preview.font_size ? `${src.preview.font_size}px` : null].filter(Boolean).join(" · "));
    }
    if (src.preview.tab_size !== null || src.preview.insert_spaces !== null) {
      const kind = src.preview.insert_spaces === false ? "Tabs" : "Spaces";
      parts.push(`${kind}: ${src.preview.tab_size ?? 2}`);
    }
    if (src.preview.word_wrap) parts.push("Word wrap");
    if (src.preview.relative_line_numbers) parts.push("Relative lines");
    if (src.preview.format_on_save) parts.push("Format on save");
    if (src.preview.vim_mode) parts.push("Vim mode");
    return parts.length ? parts.join(" · ") : "Defaults detected";
  };

  return (
    <>
      <Group title="Import settings from another editor">
        <Card>
          <Item
            id="editor-import"
            hit={hit}
            title="Detected editors"
            stack
          >
            <label className="row" style={{ gap: 8, fontSize: 12.5, color: "var(--muted)", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={alsoOpenCmd}
                onChange={(e) => setAlsoOpenCmd(e.target.checked)}
              />
              Also use it for “Open in editor”
            </label>
            {sources.length === 0 && (
              <span className="hint" style={{ color: "var(--muted)" }}>
                No editor settings found.
              </span>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
              {sources.map((src) => (
                <div key={src.id} className="row" style={{ gap: 12, padding: "8px 0", borderTop: "1px solid rgba(255,255,255,.05)" }}>
                  <EditorIcon id={src.id} size={24} />
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>{src.name}</span>
                      {settings.editor.imported_from === src.name && (
                        <span className="kbd">Imported</span>
                      )}
                    </div>
                    <span className="meta ell" title={src.config_path}>{src.config_path}</span>
                    <span className="meta">{describePreview(src)}</span>
                  </div>
                  <button
                    type="button"
                    className="btn sm white"
                    disabled={importingId !== null}
                    onClick={() => void applyImport({ source_id: src.id, label: src.name })}
                  >
                    <Download size={13} />
                    {importingId === src.id ? "Importing…" : "Import"}
                  </button>
                </div>
              ))}
            </div>
            <div className="row" style={{ gap: 8, marginTop: 4 }}>
              <button type="button" className="btn sm" onClick={() => void pickConfigFile()}>
                <FolderOpen size={13} />
                Import from file…
              </button>
              <button type="button" className="btn sm ghost" onClick={() => setShowCustomInput((v) => !v)}>
                Enter path
              </button>
            </div>
            {showCustomInput && (
              <div className="row" style={{ gap: 8, width: "100%", marginTop: 6 }}>
                <input
                  className="field u-fill"
                  placeholder="~/.config/zed/settings.json"
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                />
                <button
                  type="button"
                  className="btn sm white"
                  disabled={!customPath.trim() || importingId !== null}
                  onClick={() => void applyImport({ path: customPath, label: customPath.split(/[\\/]/).pop() ?? "file" })}
                >
                  Import
                </button>
              </div>
            )}
          </Item>
        </Card>
      </Group>
      <Group title="Built-in editor">
        <Card>
          <Item
            id="editor-font"
            hit={hit}
            title="Font family"
            desc={settings.editor.imported_from ? `Imported from ${settings.editor.imported_from}` : undefined}
          >
            <input
              aria-label="Font family"
              className="field"
              style={{ width: 210 }}
              placeholder="JetBrains Mono"
              value={fontFamily}
              onChange={(e) => setFontFamily(e.target.value)}
              onBlur={() => commit("font_family", fontFamily)}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
          </Item>
          <Item title="Font size">
            <input
              aria-label="Font size"
              type="number"
              min={10}
              max={28}
              className="field"
              style={{ width: 76 }}
              value={settings.editor.font_size ?? 13}
              onChange={(e) => void editor({ font_size: Math.min(28, Math.max(10, Number(e.target.value) || 13)) })}
            />
          </Item>
          <Item title="Tab size & indentation">
            <div className="row" style={{ gap: 8 }}>
              <select
                aria-label="Tab size"
                className="field"
                value={settings.editor.tab_size ?? 2}
                onChange={(e) => void editor({ tab_size: Number(e.target.value) })}
              >
                <option value={2}>2</option>
                <option value={4}>4</option>
                <option value={8}>8</option>
              </select>
              <button
                type="button"
                className="btn sm"
                onClick={() => void editor({ insert_spaces: !(settings.editor.insert_spaces ?? true) })}
              >
                {(settings.editor.insert_spaces ?? true) ? "Spaces" : "Tabs"}
              </button>
            </div>
          </Item>
          <Item title="Word wrap">
            <Switch
              label="Word wrap"
              on={Boolean(settings.editor.word_wrap)}
              onClick={() => void editor({ word_wrap: !settings.editor.word_wrap })}
            >
              {settings.editor.word_wrap ? s.on : s.off}
            </Switch>
          </Item>
          <Item title="Relative line numbers">
            <Switch
              label="Relative line numbers"
              on={Boolean(settings.editor.relative_line_numbers)}
              onClick={() => void editor({ relative_line_numbers: !settings.editor.relative_line_numbers })}
            >
              {settings.editor.relative_line_numbers ? s.on : s.off}
            </Switch>
          </Item>
          <Item title="Format on save" desc="With the formatter of the project.">
            <Switch
              label="Format on save"
              on={Boolean(settings.editor.format_on_save)}
              onClick={() => void editor({ format_on_save: !settings.editor.format_on_save })}
            >
              {settings.editor.format_on_save ? s.on : s.off}
            </Switch>
          </Item>
          <Item id="editor-vim" hit={hit} title="Vim mode">
            <Switch
              label="Vim mode"
              on={Boolean(settings.editor.vim_mode)}
              onClick={() => void editor({ vim_mode: !settings.editor.vim_mode })}
            >
              {settings.editor.vim_mode ? s.on : s.off}
            </Switch>
          </Item>
          <Item title="Reset editor defaults">
            <button
              type="button"
              className="btn sm"
              onClick={() => void editor(defaultEditorPrefs(settings.editor))}
            >
              {s.reset}
            </button>
          </Item>
        </Card>
      </Group>
      <Card>
        <Item id="editor-command" hit={hit} title={s.editorCommand} desc={s.editorCommandDesc} stack>
          <input
            aria-label={s.editorCommand}
            className="field"
            style={{ width: "100%" }}
            placeholder={found[0]?.command ?? "zed"}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onBlur={() => commit("open_command", command)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </Item>
        <Item title={s.found} stack>
          {found.length === 0 && <span className="hint" style={{ color: "var(--muted)" }}>{s.nothingFound}</span>}
          <div style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%" }}>
            {found.map((f) => (
              <div key={f.id} className="row" style={{ gap: 10 }}>
                <EditorIcon id={f.id} size={18} />
                <span style={{ fontWeight: 500, width: 100 }}>{f.label}</span>
                <span className="meta ell u-fill" title={f.command}>{f.command}</span>
                {chosen === f.command ? (
                  <span className="kbd">{t.newTask.default}</span>
                ) : (
                  <button type="button" className="btn sm" onClick={() => void editor({ open_command: f.command })}>{s.use}</button>
                )}
              </div>
            ))}
          </div>
        </Item>
      </Card>
      <Group title={s.vscodeInside}>
        <Card>
          <Item
            id="editor-server"
            hit={hit}
            title={status?.installed ? s.installed : s.notDownloaded}
            desc={status ? `code-server ${status.version}${status.custom ? s.fromPathBelow : status.supported ? s.aboutSize(mb(status.size)) : s.notAvailable}` : undefined}
          >
            {downloading ? (
              <span className="meta">{progress?.phase === "download" ? s.downloaded(mb(progress.done), mb(progress.total)) : progress?.phase === "verify" ? s.checking : progress?.phase === "extract" ? s.unpacking : s.starting}</span>
            ) : status?.installed && !status.custom ? (
              <>
                <button type="button" className="btn sm" onClick={() => run(api.editorInstall())}>{s.downloadAgain}</button>
                <button type="button" className="btn sm danger" onClick={() => setRemovingServer(true)}>{s.remove}</button>
              </>
            ) : !status?.installed && status?.supported ? (
              <button type="button" className="btn sm white" onClick={() => run(api.editorInstall())}>{s.download}</button>
            ) : null}
          </Item>
          <Item title={s.ownServer} desc={s.ownServerDesc} stack>
            <input
              aria-label={s.serverPath}
              className="field"
              style={{ width: "100%" }}
              placeholder="/usr/bin/code-server"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              onBlur={() => commit("server_path", server)}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
          </Item>
        </Card>
        <span className="hint" style={{ fontSize: 12, color: "var(--muted)" }}>
          {s.serverNote}
        </span>
      </Group>
      {removingServer && (
        <ConfirmDialog
          title={s.removeServerTitle}
          hint={s.removeServerHint}
          action={s.remove}
          onClose={() => setRemovingServer(false)}
          onConfirm={() => (setRemovingServer(false), run(api.editorUninstall()))}
        />
      )}
    </>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div className="setcard">{children}</div>;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <span style={{ fontWeight: 600, fontSize: 13 }}>{title}</span>
      {children}
    </div>
  );
}

/** One setting: title and description on the left, its controls on the right (or under, when `stack`). */
function Item({ id, hit, title, desc, stack, children }: { id?: string; hit?: string | null; title: string; desc?: string; stack?: boolean; children?: ReactNode }) {
  return (
    <div className="setitem">
      <div className={`setrow ${stack ? "stack" : ""}`} data-setting={id} data-hit={id && id === hit ? "" : undefined}>
        <div className="settext">
          <span style={{ fontWeight: 500 }}>{title}</span>
          {desc && <span className="hint" style={{ fontSize: 12, color: "var(--muted)" }}>{desc}</span>}
        </div>
        {children && <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>{children}</div>}
      </div>
    </div>
  );
}

function AgentCard({ kind, settings, save, hit, prefix, note }: { kind: "claude" | "codex" | "opencode" | "antigravity"; settings: Partial<Pick<Settings, "claude" | "codex" | "opencode" | "antigravity">>; save: (change: Partial<Settings>) => Promise<unknown>; hit: string | null; prefix: string; note?: string }) {
  const t = useT();
  const current = settings[kind] ?? { model: null, effort: null };
  const name = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", antigravity: "Antigravity" }[kind];
  const catalog = useCatalog(kind);
  const choice = splitChoice(catalog, current.model ?? "", current.effort ?? "");
  const none = t.models.noOverride;
  return (
    <Card>
      <div className="setitem">
        <div className="row" style={{ gap: 10 }}>
          <AgentIcon kind={kind} />
          <span className="u-bold">{name}</span>
          <span className="meta">{note ?? t.settings.builtIn}</span>
        </div>
      </div>
      <Item id={`${prefix}${kind}-model`} hit={hit} title={t.models.model}>
        <ModelChip label={t.settings.modelOf(name)} family={kind} value={current.model ?? ""} none={none} icon wide
          onPick={(model) => void save({ [kind]: { model: model || null, effort: effortFor(catalog, kind, model, choice.effort) || null } })} />
      </Item>
      <Item id={`${prefix}${kind}-effort`} hit={hit} title={t.newTask.effort} stack>
        <EffortOptions family={kind} model={choice.model} value={choice.effort} none={none}
          onPick={(effort) => void save({ [kind]: { model: choice.model || null, effort: effort || null } })} />
      </Item>
    </Card>
  );
}

function Limit({ id, hit, label, desc, value, min, save }: { id: string; hit: string | null; label: string; desc?: string; value: number; min: number; save: (n: number) => Promise<unknown> }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.floor(Number(text));
    if (n >= min && n !== value) void save(n);
    else setText(String(value));
  };
  return (
    <Item id={id} hit={hit} title={label} desc={desc}>
      <input aria-label={label} className="field" style={{ width: 92 }} type="number" min={min} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
    </Item>
  );
}

/** An amount in dollars; empty or zero turns the warning off. */
function SpendWarning({ hit, value, save }: { hit: string | null; value: number | null; save: (n: number | null) => Promise<unknown> }) {
  const s = useT().settings;
  const shown = value === null ? "" : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const n = Number(text);
    if (!Number.isFinite(n) || n < 0) return setText(shown);
    if ((n || null) !== value) void save(n || null);
  };
  return (
    <Item id="spend-warning" hit={hit} title={s.spendWarning} desc={s.spendWarningDesc}>
      <input aria-label={s.spendWarning} className="field" style={{ width: 92 }} type="number" min={0} step="any" placeholder={s.off} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
    </Item>
  );
}

const PRICE_FIELDS: (keyof Price)[] = ["input", "output", "cache_read", "cache_write"];
const EMPTY = { model: "", input: "", output: "", cache_read: "", cache_write: "" };

function Prices({ custom, save, hit }: { custom: Settings["prices"]; save: Save; hit: string | null }) {
  const t = useT();
  const [builtIn, setBuiltIn] = useState<Settings["prices"]>({});
  const [draft, setDraft] = useState(EMPTY);
  useEffect(() => void api.priceTable().then(setBuiltIn).catch(() => {}), []);

  // Picking a known model starts from its list price.
  const choose = (model: string) => {
    const known = custom[model] ?? builtIn[model];
    setDraft(
      known
        ? { model, input: String(known.input), output: String(known.output), cache_read: String(known.cache_read), cache_write: String(known.cache_write) }
        : { ...draft, model },
    );
  };
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const model = draft.model.trim();
    if (!model || draft.input === "" || draft.output === "") return;
    const price = { input: Number(draft.input), output: Number(draft.output), cache_read: Number(draft.cache_read), cache_write: Number(draft.cache_write) };
    void save({ prices: { ...custom, [model]: price } }).then(() => setDraft(EMPTY));
  };
  const entries = Object.entries(custom);
  const [removingPrice, setRemovingPrice] = useState<string>();
  const removePrice = (model: string) => {
    const rest = { ...custom };
    delete rest[model];
    void save({ prices: rest }).then(() => setRemovingPrice(undefined));
  };

  return (
    <>
      {removingPrice && (
        <ConfirmDialog
          title={t.settings.removePriceTitle(removingPrice)}
          hint={t.settings.removePriceHint}
          action={t.settings.remove}
          onClose={() => setRemovingPrice(undefined)}
          onConfirm={() => removePrice(removingPrice)}
        />
      )}
      {entries.length > 0 && (
        <Group title={t.settings.yourPrices}>
          <Card>
            {entries.map(([model, price]) => (
              <Item key={model} title={model} stack>
                <span className="meta">{PRICE_FIELDS.map((f) => `${t.settings.priceFields[f].toLowerCase()} $${price[f]}`).join(" · ")}</span>
                <span className="u-fill"/>
                <button type="button" className="btn sm ghost" onClick={() => setRemovingPrice(model)}>
                  {t.settings.remove}
                </button>
              </Item>
            ))}
          </Card>
        </Group>
      )}
      <Group title={t.settings.setAPrice}>
        <Card>
          <div className="setitem" data-setting="prices-custom" data-hit={hit === "prices-custom" ? "" : undefined}>
            <form style={{ display: "flex", flexDirection: "column", gap: 10 }} onSubmit={add}>
              <div className="row" style={{ flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
                <label className="pricefield" style={{ flex: "1 1 220px" }}>
                  <span className="hint">{t.models.model}</span>
                  <input className="field" list="price-models" placeholder={t.models.model.toLowerCase()} value={draft.model} onChange={(e) => choose(e.target.value)} />
                </label>
                <datalist id="price-models">
                  {Object.keys(builtIn).map((m) => <option key={m} value={m} />)}
                </datalist>
                {PRICE_FIELDS.map((field) => (
                  <label key={field} className="pricefield" style={{ width: 112 }}>
                    <span className="hint">{t.settings.priceFields[field]}</span>
                    <input className="field" type="number" min="0" step="any" value={draft[field]} onChange={(e) => setDraft({ ...draft, [field]: e.target.value })} />
                  </label>
                ))}
              </div>
              <div className="row">
                <span className="hint u-fill">{t.settings.priceHint}</span>
                <button type="submit" className="btn sm">{t.settings.setPrice}</button>
              </div>
            </form>
          </div>
        </Card>
      </Group>
    </>
  );
}

function Shortcut({ action, label, custom, save, hit }: { action: Action; label: string; custom: Settings["shortcuts"]; save: Save; hit: string | null }) {
  const t = useT();
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState("");
  const combos = bindings(custom);

  const record = (e: React.KeyboardEvent) => {
    if (!recording) return;
    if (e.key === "Tab") return setRecording(false);
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return (setRecording(false), setProblem(""));
    const combo = comboOf(e);
    if (!combo) {
      if (!["Control", "Alt", "Shift", "Meta"].includes(e.key)) setProblem(t.settings.useModifier);
      return;
    }
    const taken = ACTIONS.find((a) => a.id !== action && combos[a.id] === combo);
    if (taken) return setProblem(t.settings.alreadyUsed(t.shortcuts[taken.id]));
    setRecording(false);
    setProblem("");
    void save({ shortcuts: { ...custom, [action]: combo } });
  };

  const reset = () => {
    const rest = { ...custom };
    delete rest[action];
    void save({ shortcuts: rest });
  };

  return (
    <Item id={`shortcut-${action}`} hit={hit} title={label} desc={problem || undefined}>
      {custom[action] && <button type="button" className="btn sm ghost" onClick={reset}>{t.settings.reset}</button>}
      <button
        type="button"
        className={`opt ${recording ?"on" :""}`}
        data-recording={recording ? "" : undefined}
        onClick={() => setRecording(true)}
        onBlur={() => (setRecording(false), setProblem(""))}
        onKeyDown={record}
      >
        {recording ? t.settings.pressKeys : combos[action] || "—"}
      </button>
    </Item>
  );
}

function Option({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className={`opt ${on ? "on" : ""}`} aria-pressed={on} onClick={onClick}>{children}</button>;
}

function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  const t = useT();
  return (
    <Switch on={on} label={label} onClick={onClick}>{on ? t.settings.on : t.settings.off}</Switch>
  );
}

function BackupSettings({ settings }: { settings: Settings }) {
  const input = useRef<HTMLInputElement>(null);
  const t = useT();
  const { fail, toast } = useApp.getState();
  const exportSettings = () => {
    const blob = new Blob([exportPreferences(settings)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "orpheus-settings.json";
    a.click();
    URL.revokeObjectURL(url);
    toast({ text: t.maintenance.exported });
  };
  const importSettings = async (file: File) => {
    try {
      const saved = await restorePreferences(await file.text(), useApp.getState().settings);
      useApp.getState().apply({ type: "settings", settings: saved });
      toast({ text: t.common.restored });
    } catch (e) {
      fail(e, t.maintenance.failure);
    }
  };
  return (
    <Group title={t.maintenance.backup}>
      <Card>
        <Item title={t.maintenance.backupAction} desc={t.common.backupHint}>
          <button type="button" className="btn sm" onClick={exportSettings}>
            <Download size={13} />
            {t.maintenance.export}
          </button>
          <input hidden ref={input} type="file" accept=".json,application/json" onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importSettings(file);
          }} />
          <button type="button" className="btn sm" onClick={() => input.current?.click()}>
            <Upload size={13} />
            {t.maintenance.restore}
          </button>
        </Item>
      </Card>
    </Group>
  );
}

function ReachPage({ settings, save, hit }: { settings: Settings; save: Save; hit: string | null }) {
  const t = useT();
  const reach = settings.reach ?? { enabled: false, device_name: "local-machine", port: 4180, token_hash: null, hosts: [] };
  const [paired, setPaired] = useState<{ token: string; fingerprint: string; ssh_tunnel: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [port, setPort] = useState(4180);
  const [hostToken, setHostToken] = useState("");
  const [ssh, setSsh] = useState(true);
  const [results, setResults] = useState<Record<string, { ok: boolean; latency_ms: number; detail: string }>>({});

  const updateReach = (patch: Partial<typeof reach>) => save({ reach: { ...reach, ...patch } });

  const generateToken = () => {
    api
      .reachPairToken()
      .then((res) => {
        setPaired(res);
      })
      .catch((e) => useApp.getState().fail(e));
  };

  const addHost = () => {
    if (!target.trim()) return;
    api
      .reachAddHost(name.trim(), target.trim(), ssh, hostToken.trim(), ssh ? port : undefined)
      .then(() => {
        setName("");
        setTarget("");
        setHostToken("");
      })
      .catch((e) => useApp.getState().fail(e));
  };

  const testHost = (id: string) => {
    api
      .reachTestHost(id)
      .then((res) => setResults((r) => ({ ...r, [id]: res })))
      .catch((e) => useApp.getState().fail(e));
  };

  const removeHost = (id: string) => {
    api
      .reachRemoveHost(id)
      .catch((e) => useApp.getState().fail(e));
  };

  return (
    <>
      <Card>
        <Item id="reach" hit={hit} title={t.maintenance.enableReach} desc={t.maintenance.reachHint}>
          <Toggle label={t.maintenance.enableReach} on={reach.enabled} onClick={() => void updateReach({ enabled: !reach.enabled })} />
        </Item>
        <Item title={t.maintenance.device} desc={t.maintenance.deviceHint}>
          <input
            className="field"
            style={{ width: 200 }}
            defaultValue={reach.device_name}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v && v !== reach.device_name) void updateReach({ device_name: v });
            }}
          />
        </Item>
        <Item title={t.maintenance.port} desc={t.maintenance.portHint}>
          <input
            type="number"
            className="field"
            style={{ width: 110 }}
            defaultValue={reach.port}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n >= 1024 && n <= 65535 && n !== reach.port) void updateReach({ port: n });
            }}
          />
        </Item>
        <Item title={t.maintenance.token} desc={reach.token_hash ? t.maintenance.configured : t.maintenance.newToken}>
          <button type="button" className="btn sm white" onClick={generateToken}>
            <KeyRound size={13} />
            {reach.token_hash ? t.maintenance.rotate : t.maintenance.generate}
          </button>
        </Item>
        {paired && (
          <div className="setitem">
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span className="meta">{t.maintenance.copyNow}</span>
              <div className="row" style={{ gap: 8 }}>
                <code className="pathbox" style={{ flex: 1 }}>{paired.token}</code>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(paired.token).then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }).catch((e) => useApp.getState().fail(e));
                  }}
                >
                  {copied ? <Check size={13} /> : <CopyIcon size={13} />}
                  {copied ? t.maintenance.copied : t.maintenance.copy}
                </button>
              </div>
              <span className="meta">{t.maintenance.forward} · {paired.ssh_tunnel}</span>
            </div>
          </div>
        )}
      </Card>

      <Group title={t.maintenance.hosts}>
        <Card>
          {reach.hosts.map((h) => {
            const res = results[h.id];
            return (
              <div key={h.id} className="setitem">
                <div className="row" style={{ gap: 10 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <span style={{ fontWeight: 500 }}>{h.name}</span>
                      <span className="kbd">{h.ssh ? "SSH" : "TCP"}</span>
                      {h.token_fingerprint && <span className="meta">key:{h.token_fingerprint}</span>}
                      {res && (
                        <span className={`meta ${res.ok ? "u-done" : "err"}`}>
                          {res.ok ? `OK (${res.latency_ms}ms)` : res.detail || t.maintenance.failed}
                        </span>
                      )}
                    </div>
                    <div className="meta ell">{h.target}{h.ssh && ` · ${h.port ?? 4180}`}</div>
                  </div>
                  <button type="button" className="btn sm" onClick={() => testHost(h.id)}>{t.maintenance.test}</button>
                  <button type="button" className="btn sm ghost" aria-label={t.providerSettings.remove(h.name)} onClick={() => removeHost(h.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
          <div className="setitem">
            <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
              <input className="field" style={{ flex: 1, minWidth: 120 }} placeholder={t.maintenance.label} value={name} onChange={(e) => setName(e.target.value)} />
              <input className="field" style={{ flex: 1.4, minWidth: 160 }} placeholder={ssh ? "user@host" : "127.0.0.1:4180"} value={target} onChange={(e) => setTarget(e.target.value)} />
              <input className="field" style={{ flex: 1.4, minWidth: 160 }} type="password" placeholder={t.maintenance.token} value={hostToken} onChange={(e) => setHostToken(e.target.value)} />
              {ssh && <input className="field" style={{ width: 90 }} type="number" min={1} max={65535}
                aria-label={t.maintenance.remotePort} value={port} onChange={(e) => setPort(Number(e.target.value))} />}
              <Switch look="chip" on={ssh} onClick={() => setSsh(!ssh)}>SSH</Switch>
              <button type="button" className="btn sm white" disabled={!target.trim() || !hostToken.trim() || (ssh && (!Number.isInteger(port) || port < 1 || port > 65535))} onClick={addHost}>
                <Plus size={13} />
                {t.maintenance.add}
              </button>
            </div>
          </div>
        </Card>
      </Group>
    </>
  );
}

function WorktreesCleanup({ hit }: { hit: string | null }) {
  const t = useT();
  const [confirm, setConfirm] = useState<WorktreeInfo>();
  const pname = useProjectName();
  const [list, setList] = useState<WorktreeInfo[]>();
  const [busy, setBusy] = useState(false);

  const load = () => {
    setBusy(true);
    api
      .listWorktrees()
      .then(setList)
      .catch((e) => useApp.getState().fail(e))
      .finally(() => setBusy(false));
  };
  useEffect(load, []);

  const prune = (w: WorktreeInfo, force = false) => {
    api
      .pruneWorktree(w.project, w.path, force)
      .then(() => {
        useApp.getState().toast({ text: t.maintenance.removed(w.branch ?? w.path) });
        load();
      })
      .catch((e) => useApp.getState().fail(e));
  };

  return (
    <Group title={t.maintenance.cleanup}>
      {confirm && <ConfirmDialog title={t.maintenance.removeConfirm}
        hint={confirm.path} action={t.maintenance.discard} onClose={() => setConfirm(undefined)}
        onConfirm={() => { setConfirm(undefined); prune(confirm, true); }}>
        {t.maintenance.warning}
      </ConfirmDialog>}
      <Card>
        <div className="setitem" data-setting="worktrees-cleanup" data-hit={hit === "worktrees-cleanup" ? "" : undefined}>
          <div className="row">
            <span className="meta">{t.maintenance.worktreeHint}</span>
            <button type="button" className="btn sm ghost u-push" disabled={busy} onClick={load}>
              <RotateCw size={13} />
              {t.maintenance.refresh}
            </button>
          </div>
        </div>
        {list && list.length === 0 && (
          <div className="setitem">
            <span className="meta">{t.maintenance.empty}</span>
          </div>
        )}
        {list?.map((w) => {
          const active = w.agent_state && w.agent_state !== "exited";
          const unknown = w.dirty == null || w.unmerged_commits == null;
          const blocked = !!w.dirty || (w.unmerged_commits ?? 0) > 0;
          return (
            <div key={w.path} className="setitem">
              <div className="row" style={{ gap: 10 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <span style={{ fontWeight: 500 }}>{w.branch ?? "(detached)"}</span>
                    <span className="meta">{pname(w.project)}</span>
                    <span className="meta">{mb(w.size_bytes)}</span>
                    {active && <span className="kbd">{t.maintenance.active}</span>}
                    {w.dirty && <span className="err" style={{ fontSize: 12 }}>{t.maintenance.uncommitted}</span>}
                    {unknown && <span className="err">{t.maintenance.unknown}</span>}
                    {(w.unmerged_commits ?? 0) > 0 && <span className="err" style={{ fontSize: 12 }}>{t.maintenance.unmerged(String(w.unmerged_commits))}</span>}
                  </div>
                  <div className="meta ell">{w.path}</div>
                </div>
                {!active && (
                  <button
                    type="button"
                    className={`btn sm ${blocked ? "danger" : ""}`}
                    disabled={unknown || (!w.branch && !!w.unmerged_commits)}
                    onClick={() => blocked ? setConfirm(w) : prune(w)}
                  >
                    <Trash2 size={13} />
                    {blocked ? t.maintenance.force : t.settings.remove}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </Card>
    </Group>
  );
}
