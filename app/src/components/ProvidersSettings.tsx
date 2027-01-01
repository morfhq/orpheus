import { forgetProvider } from "../store/task";
import { Activity, Bot, LogIn, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type AccountProfile, type AgentKind, type CustomAgentDef, type ProviderConfig, type ProviderDiagnostic, type Settings, type Tool } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { effortsFor, type Family } from "../store/models";
import { defaultProviderConfig, mergeProviderConfig, formatArgsLine, parseArgsLine, parseVersionTag } from "../store/settingsUtils";
import { AgentIcon } from "./AgentIcon";
import { ModelChip, useCatalog } from "./ModelPicker";
import { Switch } from "./ui";

type Save = (change: Partial<Settings>) => Promise<unknown>;

type ProviderEntry =
  | { uid: string; kind: "builtin"; family: Family; name: string; defaultCmd: string; defaultDir: string }
  | { uid: string; kind: "account"; profile: AccountProfile; defaultCmd: string }
  | { uid: string; kind: "custom"; def: CustomAgentDef };

const BUILTIN_PROVIDERS: { family: Family; name: string; defaultCmd: string; defaultDir: string }[] = [
  { family: "codex", name: "Codex", defaultCmd: "codex", defaultDir: "~/.codex" },
  { family: "claude", name: "Claude Code", defaultCmd: "claude", defaultDir: "~/.claude" },
  { family: "opencode", name: "OpenCode", defaultCmd: "opencode", defaultDir: "~/.config/opencode" },
  { family: "antigravity", name: "Antigravity", defaultCmd: "agy", defaultDir: "~/.gemini/antigravity" },
];

export function ProvidersSettings({
  settings,
  save,
  hit,
}: {
  settings: Settings;
  save: Save;
  hit: string | null;
}) {
  const t = useT();
  const customAgents = useApp((s) => s.customAgents);
  const { fail, toast, reloadCustomAgents } = useApp.getState();

  const [tools, setTools] = useState<Tool[]>([]);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState("");
  const [selected, setSelected] = useState<string>("codex");
  const [adding, setAdding] = useState<"profile" | "custom" | null>(null);

  // Add account profile draft
  const [profFamily, setProfFamily] = useState<Family>("codex");
  const [profLabel, setProfLabel] = useState("");
  const [profDir, setProfDir] = useState("");

  // Custom CLI agent draft (both for add + edit)
  const [customDraft, setCustomDraft] = useState<CustomAgentDef>({
    id: "",
    name: "",
    command: "",
    args: [],
    model_flag: "--model",
    prompt_flag: "",
    models: [],
    env: {},
  });
  const [customArgsText, setCustomArgsText] = useState("");
  const [customModelsText, setCustomModelsText] = useState("");
  const [cEnvKey, setCEnvKey] = useState("");
  const [cEnvVal, setCEnvVal] = useState("");
  const [addingCEnv, setAddingCEnv] = useState(false);

  const refreshTools = () => {
    setChecking(true);
    api
      .checkTools()
      .then((list) => {
        setTools(list);
        setCheckedAt(new Date().toLocaleTimeString());
      })
      .catch(() => {})
      .finally(() => setChecking(false));
  };

  useEffect(() => {
    refreshTools();
  }, []);

  // Build master list: built-in CLIs, extra account profiles, and custom TOML CLIs.
  const entries: ProviderEntry[] = [
    ...BUILTIN_PROVIDERS.map((b) => ({ uid: b.family, kind: "builtin" as const, ...b })),
    ...(settings.accounts ?? []).map((profile) => ({
      uid: `account:${profile.id}`,
      kind: "account" as const,
      profile,
      defaultCmd: BUILTIN_PROVIDERS.find((b) => b.family === profile.provider)?.defaultCmd ?? profile.provider,
    })),
    ...customAgents.map((def) => ({
      uid: `custom:${def.id}`,
      kind: "custom" as const,
      def,
    })),
  ];

  // Auto-select matching provider when jumped to via Settings search (`claude-model`, etc.).
  useEffect(() => {
    if (!hit) return;
    if (hit === "accounts") setSelected(settings.accounts?.[0] ? `account:${settings.accounts[0].id}` : "codex");
    else if (hit.startsWith("claude")) setSelected("claude");
    else if (hit.startsWith("codex")) setSelected("codex");
    else if (hit.startsWith("opencode")) setSelected("opencode");
    else if (hit.startsWith("antigravity")) setSelected("antigravity");
    else if (hit === "custom-agents" && customAgents[0]) setSelected(`custom:${customAgents[0].id}`);
  }, [hit, customAgents]);

  const active = entries.find((e) => e.uid === selected) ?? entries[0];

  // Sync custom agent draft whenever a custom TOML entry is selected.
  useEffect(() => {
    if (active?.kind === "custom") {
      setCustomDraft(active.def);
      setCustomArgsText(formatArgsLine(active.def.args));
      setCustomModelsText(active.def.models.join(", "));
    }
  }, [active?.uid]);

  const updateProvider = (key: string, patch: Partial<ProviderConfig>) =>
    void save({ providers: mergeProviderConfig(settings.providers, key, patch) });

  const createProfile = async () => {
    if (!profLabel.trim() || !profDir.trim()) return;
    const profile: AccountProfile = {
      id: `${profFamily}-${Date.now()}`,
      provider: profFamily,
      label: profLabel.trim(),
      config_dir: profDir.trim(),
    };
    if (await save({ accounts: [...(settings.accounts ?? []), profile] }) === false) return;
    setSelected(`account:${profile.id}`);
    setAdding(null);
    setProfLabel("");
    setProfDir("");
  };

  const saveCustom = async (defInput: CustomAgentDef, argsLine: string, modelsLine: string) => {
    try {
      const saved = await api.saveCustomAgent({
        ...defInput,
        args: parseArgsLine(argsLine),
        models: modelsLine
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean),
      });
      await reloadCustomAgents();
      setSelected(`custom:${saved.id}`);
      setAdding(null);
      toast({ text: t.providerSettings.saved(saved.name) });
    } catch (e) {
      fail(e, t.providerSettings.saveFailed);
    }
  };

  const deleteCustom = async (id: string) => {
    try {
      await api.deleteCustomAgent(id);
      forgetProvider(id);
      await reloadCustomAgents();
      setSelected("codex");
      toast({ text: t.providerSettings.removed(id) });
    } catch (e) {
      fail(e);
    }
  };

  const toolFor = (family: AgentKind | string) => tools.find((item) => item.name === family);

  return (
    <div className="prov-shell" data-setting="custom-agents" data-hit={hit === "custom-agents" ? "" : undefined}>
      {/* Top master-detail bar matching T3 Code Providers */}
      <div className="prov-bar">
        <span style={{ fontWeight: 600, fontSize: 13.5 }}>{t.providerSettings.providers}</span>
        <span className="u-fill" />
        <span className="meta">{checkedAt && t.providerSettings.checked(checkedAt)}</span>
        <button type="button" className="btn sm ghost" title={t.providerSettings.recheck} onClick={refreshTools}>
          <RefreshCw size={12} className={checking ? "spin" : undefined} />
        </button>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            if (adding) return setAdding(null);
            setCustomDraft({ id: "", name: "", command: "", args: [], model_flag: "--model", prompt_flag: "", models: [], env: {} });
            setCustomArgsText("");
            setCustomModelsText("");
            setAdding("custom");
          }}
        >
          <Plus size={13} />
          {t.providerSettings.addProvider}
        </button>
      </div>

      {adding && (
        <div className="prov-add">
          <div className="row" style={{ gap: 8, marginBottom: 8 }}>
            <button
              type="button"
              className={`opt ${adding === "custom" ? "on" : ""}`}
              onClick={() => setAdding("custom")}
            >
              {t.providerSettings.custom}
            </button>
            <button
              type="button"
              className={`opt ${adding === "profile" ? "on" : ""}`}
              onClick={() => setAdding("profile")}
            >
              {t.providerSettings.accountProfile}
            </button>
            <span className="u-fill" />
            <button type="button" className="btn sm ghost" onClick={() => setAdding(null)}>
              <X size={13} />
            </button>
          </div>
          {adding === "profile" ? (
            <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
              <select
                className="field"
                value={profFamily}
                onChange={(e) => setProfFamily(e.target.value as Family)}
              >
                <option value="codex">Codex</option>
                <option value="claude">Claude Code</option>
                <option value="opencode">OpenCode</option>
                <option value="antigravity">Antigravity</option>
              </select>
              <input
                className="field"
                style={{ flex: 1, minWidth: 140 }}
                placeholder={t.providerSettings.label}
                value={profLabel}
                onChange={(e) => setProfLabel(e.target.value)}
              />
              <input
                className="field mono"
                style={{ flex: 1.6, minWidth: 190 }}
                placeholder="~/.codex-work"
                value={profDir}
                onChange={(e) => setProfDir(e.target.value)}
              />
              <button
                type="button"
                className="btn sm white"
                disabled={!profLabel.trim() || !profDir.trim()}
                onClick={() => void createProfile()}
              >
                {t.providerSettings.addProfile}
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                <span className="meta">{t.providerSettings.presets}</span>
                {([
                  {
                    label: "OpenRouter",
                    name: "OpenRouter",
                    cmd: "aider",
                    args: "--no-auto-commits",
                    model_flag: "--model",
                    models: "openrouter/anthropic/claude-sonnet-4.6, openrouter/openai/gpt-5",
                    env: { OPENROUTER_API_KEY: "" },
                  },
                  {
                    label: "Ollama (Local)",
                    name: "Ollama",
                    cmd: "aider",
                    args: "--no-auto-commits",
                    model_flag: "--model",
                    models: "ollama_chat/qwen2.5-coder:32b, ollama_chat/llama3.3",
                    env: { OLLAMA_API_BASE: "http://127.0.0.1:11434" },
                  },
                  {
                    label: "Grok / xAI",
                    name: "Grok",
                    cmd: "aider",
                    args: "--no-auto-commits",
                    model_flag: "--model",
                    models: "xai/grok-4",
                    env: { XAI_API_KEY: "" },
                  },
                ] as { label: string; name: string; cmd: string; args: string; model_flag: string; models: string; env: Record<string, string> }[]).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="btn sm ghost"
                    onClick={() => {
                      setCustomDraft({
                        id: "",
                        name: preset.name,
                        command: preset.cmd,
                        args: [],
                        model_flag: preset.model_flag,
                        prompt_flag: "--message",
                        models: [],
                        env: preset.env,
                      });
                      setCustomArgsText(preset.args);
                      setCustomModelsText(preset.models);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                <input
                  className="field"
                  style={{ flex: 1, minWidth: 130 }}
                  placeholder={t.providerSettings.name}
                  value={customDraft.name}
                  onChange={(e) => setCustomDraft({ ...customDraft, name: e.target.value })}
                />
                <input
                  className="field mono"
                  style={{ flex: 1, minWidth: 130 }}
                  placeholder={t.providerSettings.commandExample}
                  value={customDraft.command}
                  onChange={(e) => setCustomDraft({ ...customDraft, command: e.target.value })}
                />
                <input
                  className="field mono"
                  style={{ flex: 1.2, minWidth: 140 }}
                  placeholder={t.providerSettings.argsExample}
                  value={customArgsText}
                  onChange={(e) => setCustomArgsText(e.target.value)}
                />
              </div>
              <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                <input
                  className="field mono"
                  style={{ width: 130 }}
                  placeholder={t.providerSettings.modelExample}
                  value={customDraft.model_flag ?? ""}
                  onChange={(e) => setCustomDraft({ ...customDraft, model_flag: e.target.value || null })}
                />
                <input
                  className="field mono"
                  style={{ width: 130 }}
                  placeholder={t.providerSettings.promptExample}
                  value={customDraft.prompt_flag ?? ""}
                  onChange={(e) => setCustomDraft({ ...customDraft, prompt_flag: e.target.value || null })}
                />
                <input
                  className="field mono u-fill"
                  placeholder={t.providerSettings.modelsExample}
                  value={customModelsText}
                  onChange={(e) => setCustomModelsText(e.target.value)}
                />
                <button
                  type="button"
                  className="btn sm white"
                  disabled={!customDraft.command.trim()}
                  onClick={() => void saveCustom(customDraft, customArgsText, customModelsText)}
                >
                  {t.providerSettings.saveToml}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="prov-grid">
        {/* Left Provider Rail */}
        <div className="prov-list" role="listbox" aria-label={t.providerSettings.configured}>
          {entries.map((entry) => {
            const on = active?.uid === entry.uid;
            if (entry.kind === "custom") {
              return (
                <button
                  key={entry.uid}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`prov-item ${on ? "on" : ""}`}
                  onClick={() => setSelected(entry.uid)}
                >
                  <Bot size={16} style={{ flex: "none" }} />
                  <div className="prov-item-text">
                    <div className="row" style={{ gap: 6 }}>
                      <span className="ell u-bold">{entry.def.name}</span>
                      <span className="meta mono ell">{entry.def.command}</span>
                    </div>
                    <div className="row" style={{ gap: 5 }}>
                      <span className="prov-dot ok" />
                      <span className="meta">{t.providerSettings.custom}</span>
                    </div>
                  </div>
                </button>
              );
            }

            const family = entry.kind === "builtin" ? entry.family : entry.profile.provider;
            const cfgKey = entry.kind === "builtin" ? entry.family : entry.profile.id;
            const cfg = settings.providers?.[cfgKey] ?? defaultProviderConfig();
            const label =
              cfg.display_name ?? (entry.kind === "builtin" ? entry.name : entry.profile.label);
            const tool = toolFor(family);
            const ver = parseVersionTag(tool?.version);
            const statusText = !cfg.enabled
              ? t.providerSettings.disabled
              : tool?.found
                ? entry.kind === "account"
                  ? t.providerSettings.profileReady
                  : tool.signed_in === true
                    ? t.providerSettings.ready
                    : tool.signed_in === false ? t.tools.notSignedIn : t.welcome.unchecked
                : t.providerSettings.missing;
            const dotClass = !cfg.enabled ? "off" : !tool?.found || tool.signed_in === false ? "bad" : tool.signed_in ? "ok" : "off";

            return (
              <button
                key={entry.uid}
                type="button"
                role="option"
                aria-selected={on}
                className={`prov-item ${on ? "on" : ""}`}
                onClick={() => setSelected(entry.uid)}
              >
                <AgentIcon kind={family} size={17} />
                <div className="prov-item-text">
                  <div className="row" style={{ gap: 6 }}>
                    <span className="ell u-bold">{label}</span>
                    {ver && <span className="meta mono">{ver}</span>}
                  </div>
                  <div className="row" style={{ gap: 5 }}>
                    <span className={`prov-dot ${dotClass}`} />
                    <span className="meta ell">{statusText}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Detail Panel */}
        <div className="prov-detail">
          {active?.kind === "custom" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="row" style={{ gap: 10, paddingBottom: 12, borderBottom: "1px solid var(--line)" }}>
                <Bot size={20} />
                <div className="u-fill">
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{active.def.name}</div>
                  <div className="meta mono">agents/{active.def.id}.toml</div>
                </div>
                {settings.default_custom_agent === active.def.id ? (
                  <span className="kbd">{t.providerSettings.default}</span>
                ) : (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() =>
                      void save({
                        default_custom_agent: active.def.id,
                        custom_default_model: active.def.models[0] ?? null,
                      })
                    }
                  >
                    {t.providerSettings.setDefault}
                  </button>
                )}
                <button type="button" className="btn sm danger" onClick={() => void deleteCustom(active.def.id)}>
                  <Trash2 size={13} />
                  {t.settings.remove}
                </button>
              </div>
              <div className="prov-field-grid">
                <label className="prov-field">
                  <span className="u-bold">{t.providerSettings.displayName}</span>
                  <input
                    className="field"
                    value={customDraft.name}
                    onChange={(e) => setCustomDraft({ ...customDraft, name: e.target.value })}
                  />
                </label>
                <label className="prov-field">
                  <span className="u-bold">{t.providerSettings.command}</span>
                  <input
                    className="field mono"
                    value={customDraft.command}
                    onChange={(e) => setCustomDraft({ ...customDraft, command: e.target.value })}
                  />
                </label>
                <label className="prov-field">
                  <span className="u-bold">{t.providerSettings.args}</span>
                  <input
                    className="field mono"
                    placeholder="--no-auto-commits"
                    value={customArgsText}
                    onChange={(e) => setCustomArgsText(e.target.value)}
                  />
                </label>
                <label className="prov-field">
                  <span className="u-bold">{t.providerSettings.modelFlag}</span>
                  <input
                    className="field mono"
                    placeholder="--model"
                    value={customDraft.model_flag ?? ""}
                    onChange={(e) => setCustomDraft({ ...customDraft, model_flag: e.target.value || null })}
                  />
                </label>
                <label className="prov-field">
                  <span className="u-bold">{t.providerSettings.promptFlag}</span>
                  <input
                    className="field mono"
                    placeholder={t.providerSettings.positional}
                    value={customDraft.prompt_flag ?? ""}
                    onChange={(e) => setCustomDraft({ ...customDraft, prompt_flag: e.target.value || null })}
                  />
                </label>
                <label className="prov-field">
                  <span className="u-bold">{t.providerSettings.models}</span>
                  <input
                    className="field mono"
                    placeholder="sonnet, gpt-4o"
                    value={customModelsText}
                    onChange={(e) => setCustomModelsText(e.target.value)}
                  />
                </label>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="prov-row">
                  <div>
                    <div style={{ fontWeight: 500 }}>{t.providerSettings.env}</div>
                    <div className="meta">{t.providerSettings.customEnv(active.def.id)}</div>
                  </div>
                  <button type="button" className="btn sm" onClick={() => setAddingCEnv((v) => !v)}>
                    <Plus size={12} />
                    {t.providerSettings.addVariable}
                  </button>
                </div>
                {Object.entries(customDraft.env ?? {}).map(([k, v]) => (
                  <div key={k} className="row" style={{ gap: 8 }}>
                    <input className="field mono" style={{ flex: 1 }} readOnly value={k} />
                    <input
                      className="field mono"
                      style={{ flex: 1.4 }}
                      type="password"
                      value={v}
                      onChange={(e) =>
                        setCustomDraft({
                          ...customDraft,
                          env: { ...(customDraft.env ?? {}), [k]: e.target.value },
                        })
                      }
                    />
                    <button
                      type="button"
                      className="btn sm ghost"
                      aria-label={t.providerSettings.remove(k)}
                      onClick={() => {
                        const next = { ...(customDraft.env ?? {}) };
                        delete next[k];
                        setCustomDraft({ ...customDraft, env: next });
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                {addingCEnv && (
                  <div className="row" style={{ gap: 8 }}>
                    <input
                      className="field mono"
                      style={{ flex: 1 }}
                      placeholder={t.providerSettings.key("OPENROUTER_API_KEY")}
                      value={cEnvKey}
                      onChange={(e) => setCEnvKey(e.target.value)}
                    />
                    <input
                      className="field mono"
                      style={{ flex: 1.4 }}
                      placeholder={t.providerSettings.value}
                      value={cEnvVal}
                      onChange={(e) => setCEnvVal(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn sm white"
                      disabled={!cEnvKey.trim()}
                      onClick={() => {
                        setCustomDraft({
                          ...customDraft,
                          env: { ...(customDraft.env ?? {}), [cEnvKey.trim()]: cEnvVal },
                        });
                        setCEnvKey("");
                        setCEnvVal("");
                        setAddingCEnv(false);
                      }}
                    >
                      {t.providerSettings.add}
                    </button>
                  </div>
                )}
              </div>
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn sm white"
                  disabled={!customDraft.command.trim()}
                  onClick={() => void saveCustom(customDraft, customArgsText, customModelsText)}
                >
                  {t.common.save} {active.def.id}.toml
                </button>
              </div>
            </div>
          ) : active ? (
            <BuiltinProviderDetail
              key={active.uid}
              entry={active}
              settings={settings}
              save={save}
              hit={hit}
              tool={toolFor(active.kind === "builtin" ? active.family : active.profile.provider)}
              onUpdateProvider={updateProvider}
              onDeleteProfile={(profileId) => {
                const providers = { ...settings.providers };
                delete providers[profileId];
                void save({ accounts: (settings.accounts ?? []).filter((a) => a.id !== profileId), providers })
                  .then((saved) => { if (saved !== false) setSelected("codex"); });
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function BuiltinProviderDetail({
  entry,
  settings,
  save,
  hit,
  tool,
  onUpdateProvider,
  onDeleteProfile,
}: {
  entry: Extract<ProviderEntry, { kind: "builtin" | "account" }>;
  settings: Settings;
  save: Save;
  hit: string | null;
  tool: Tool | undefined;
  onUpdateProvider: (key: string, patch: Partial<ProviderConfig>) => void;
  onDeleteProfile: (id: string) => void;
}) {
  const t = useT();
  const rawFamily = entry.kind === "builtin" ? entry.family : entry.profile.provider;
  const family: Family = rawFamily === "shell" ? "claude" : rawFamily;
  const cfgKey = entry.kind === "builtin" ? entry.family : entry.profile.id;
  const baseName = entry.kind === "builtin" ? entry.name : entry.profile.label;
  const defaultCmd = entry.defaultCmd;
  const defaultDir = entry.kind === "builtin" ? entry.defaultDir : entry.profile.config_dir;

  const cfg = settings.providers?.[cfgKey] ?? defaultProviderConfig();
  const displayName = cfg.display_name ?? baseName;
  const ver = parseVersionTag(tool?.version);
  const catalog = useCatalog(family, entry.kind === "account" ? entry.profile.id : undefined);
  const defaults = settings[family] ?? { model: null, effort: null };
  const levels = effortsFor(catalog, family, defaults.model ?? "");
  const efforts = defaults.effort && !levels.includes(defaults.effort) ? [...levels, defaults.effort] : levels;

  const [cmdDraft, setCmdDraft] = useState(cfg.command ?? "");
  const [dirDraft, setDirDraft] = useState(entry.kind === "account" ? entry.profile.config_dir : cfg.config_dir ?? "");
  const [argsDraft, setArgsDraft] = useState(formatArgsLine(cfg.args));
  const [nameDraft, setNameDraft] = useState(cfg.display_name ?? "");
  const [envKey, setEnvKey] = useState("");
  const [envVal, setEnvVal] = useState("");
  const [addingEnv, setAddingEnv] = useState(false);
  const [diag, setDiag] = useState<ProviderDiagnostic | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);

  const runDiagnostics = () => {
    setDiagnosing(true);
    api
      .diagnoseProvider(family, entry.kind === "account" ? entry.profile.id : undefined)
      .then(setDiag)
      .catch((e) => useApp.getState().fail(e))
      .finally(() => setDiagnosing(false));
  };

  const signIn = () => {
    const dir = entry.kind === "account" ? entry.profile.config_dir : cfg.config_dir ?? undefined;
    api
      .authLogin(family, dir, entry.kind === "account" ? entry.profile.id : undefined)
      .then((term) => {
        useApp.getState().apply({ type: "terminal_opened", terminal: term });
        useApp.getState().open({ name: "terminal", id: term.id });
      })
      .catch((e) => useApp.getState().fail(e));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Top Identity & Enable Switch */}
      <div className="row" style={{ gap: 12, paddingBottom: 14, borderBottom: "1px solid var(--line)" }}>
        <AgentIcon kind={family} size={22} />
        <div className="u-fill" style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 15 }}>{displayName}</div>
          <div className="meta">
            {tool?.found ? `${t.providerSettings.installed}${ver ? ` · ${ver}` : ""}` : t.providerSettings.notDetected}
            {entry.kind === "account" ? ` · ${t.providerSettings.profile}` : ""}
          </div>
        </div>
        {entry.kind === "builtin" &&
          (!settings.default_custom_agent && settings.default_agent === entry.family ? (
            <span className="kbd">{t.providerSettings.default}</span>
          ) : (
            <button
              type="button"
              className="btn sm"
              onClick={() => void save({ default_agent: entry.family, default_custom_agent: null, custom_default_model: null })}
            >
              {t.providerSettings.setDefault}
            </button>
          ))}
        {entry.kind === "account" && (
          <button
            type="button"
            className="btn sm ghost"
            aria-label={t.common.delete}
            onClick={() => onDeleteProfile(entry.profile.id)}
          >
            <Trash2 size={13} />
          </button>
        )}
        <Switch
          label={t.providerSettings.enable(displayName)}
          on={cfg.enabled}
          onClick={() => onUpdateProvider(cfgKey, { enabled: !cfg.enabled })}
        >
          {cfg.enabled ? t.settings.on : t.settings.off}
        </Switch>
      </div>

      {/* Account & Show in Usage */}
      <div className="prov-row">
        <div>
          <div style={{ fontWeight: 500 }}>{t.execution.account}</div>
          <div className="meta">
            {entry.kind === "account" ? entry.profile.config_dir : t.settings.cliLogin}
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn sm" disabled={diagnosing} onClick={runDiagnostics}>
            <Activity size={13} />
            {diagnosing ? t.providerChoices.checking : t.providerChoices.diagnose}
          </button>
          <button type="button" className="btn sm" onClick={signIn}>
            <LogIn size={13} />
            {t.providerSettings.signIn}
          </button>
        </div>
      </div>

      {diag && (
        <div style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--bg)", display: "grid", gap: 6, fontSize: 12 }}>
          <div className="row" style={{ gap: 8 }}>
            <strong>{t.providerChoices.diagnostics}</strong>
            <span className="kbd">{diag.latency_ms}ms</span>
            <span className={`meta u-push ${diag.issues.length === 0 ? "u-done" : "err"}`}>
              {diag.issues.length === 0 ? t.providerChoices.healthy : t.providerChoices.problems(diag.issues.length)}
            </span>
          </div>
          <div className="meta mono ell">{t.providerChoices.binary} · {diag.resolved_path ?? `${t.providerChoices.missing} (${diag.command})`}</div>
          {diag.version && <div className="meta mono ell">{t.providerChoices.version} · {diag.version}</div>}
          {diag.config_dir && (
            <div className="meta mono ell">
              {t.providerChoices.config} · {diag.config_dir} ({diag.config_dir_exists ? t.providerChoices.exists : t.providerChoices.absent})
            </div>
          )}
          <div className="meta">
            {t.providerChoices.auth} · {diag.auth_ok === true ? t.providerChoices.ready : diag.auth_ok === false ? t.providerChoices.signIn : "N/A"} · {t.providerChoices.models} · {diag.catalog_count} ({diag.catalog_source})
          </div>
          {diag.issues.map((issue, idx) => (
            <div key={idx} className="err">{issue}</div>
          ))}
          {diag.suggestions.map((tip, idx) => (
            <div key={idx} className="meta">{t.providerChoices.fix} · {tip}</div>
          ))}
        </div>
      )}

      <div className="prov-row">
        <div>
          <div style={{ fontWeight: 500 }}>{t.providerSettings.usage}</div>
          <div className="meta">{t.providerSettings.usageHint}</div>
        </div>
        <Switch
          label={t.providerSettings.usage}
          on={cfg.show_in_usage}
          onClick={() => onUpdateProvider(cfgKey, { show_in_usage: !cfg.show_in_usage })}
        >
          {cfg.show_in_usage ? t.settings.on : t.settings.off}
        </Switch>
      </div>

      {/* Model & Reasoning Effort Defaults */}
      {entry.kind === "builtin" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 4 }}>
          <div className="meta u-bold">{t.providerSettings.modelDefaults}</div>
          <div className="prov-row" data-setting={`${family}-model`} data-hit={hit === `${family}-model` ? "" : undefined}>
            <div>
              <div style={{ fontWeight: 500 }}>{t.models.model}</div>
              <div className="meta">{t.providerSettings.modelHint(displayName)}</div>
            </div>
            <ModelChip
              label={t.settings.modelOf(displayName)}
              family={family}
              value={defaults.model ?? ""}
              onPick={(model) => {
                const accepted = effortsFor(catalog, family, model);
                const effort = defaults.effort && accepted.includes(defaults.effort) ? defaults.effort : null;
                void save({ [family]: { model: model || null, effort } });
              }}
              icon
              wide
            />
          </div>
          {efforts.length > 0 && (
            <div className="prov-row stack" data-setting={`${family}-effort`} data-hit={hit === `${family}-effort` ? "" : undefined}>
              <div style={{ fontWeight: 500 }}>{t.newTask.effort}</div>
              <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                {["", ...efforts].map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`opt ${(defaults.effort ?? "") === v ? "on" : ""}`}
                    onClick={() => void save({ [family]: { ...defaults, effort: v || null } })}
                  >
                    {v || t.newTask.default}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Launch settings matching T3 Code */}
      <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 4 }}>
        <div className="meta u-bold">{t.providerSettings.launch}</div>
        <div className="prov-row">
          <div>
            <div style={{ fontWeight: 500 }}>{t.providerSettings.command}</div>
            <div className="meta">{t.providerSettings.program}</div>
          </div>
          <input
            className="field mono"
            style={{ width: 220 }}
            placeholder={defaultCmd}
            value={cmdDraft}
            onChange={(e) => setCmdDraft(e.target.value)}
            onBlur={() => onUpdateProvider(cfgKey, { command: cmdDraft.trim() || null })}
          />
        </div>
        <div className="prov-row">
          <div>
            <div style={{ fontWeight: 500 }}>{entry.kind === "account" ? t.providerSettings.accountFolder : t.providerSettings.configFolder}</div>
            <div className="meta">{t.providerSettings.folderHint}</div>
          </div>
          <input
            className="field mono"
            style={{ width: 220 }}
            placeholder={defaultDir}
            value={dirDraft}
            onChange={(e) => setDirDraft(e.target.value)}
            onBlur={() => {
              const dir = dirDraft.trim();
              if (entry.kind !== "account") return onUpdateProvider(cfgKey, { config_dir: dir || null });
              if (!dir) return setDirDraft(entry.profile.config_dir);
              void save({ accounts: settings.accounts?.map((a) => a.id === cfgKey ? { ...a, config_dir: dir } : a) });
            }}
          />
        </div>
        <div className="prov-row">
          <div>
            <div style={{ fontWeight: 500 }}>{t.providerSettings.args}</div>
            <div className="meta">{t.providerSettings.flags(displayName)}</div>
          </div>
          <input
            className="field mono"
            style={{ width: 220 }}
            placeholder="--verbose"
            value={argsDraft}
            onChange={(e) => setArgsDraft(e.target.value)}
            onBlur={() => {
              try {
                onUpdateProvider(cfgKey, { args: parseArgsLine(argsDraft) });
              } catch (e) {
                useApp.getState().fail(e);
              }
            }}
          />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="prov-row">
            <div>
              <div style={{ fontWeight: 500 }}>{t.providerSettings.env}</div>
              <div className="meta">{t.providerSettings.envHint}</div>
            </div>
            <button type="button" className="btn sm" onClick={() => setAddingEnv((v) => !v)}>
              <Plus size={12} />
              {t.providerSettings.addVariable}
            </button>
          </div>
          {Object.entries(cfg.env).map(([k, v]) => (
            <div key={k} className="row" style={{ gap: 8 }}>
              <input className="field mono" style={{ flex: 1 }} readOnly value={k} />
              <input className="field mono" style={{ flex: 1.4 }} type="password" readOnly value={v} />
              <button
                type="button"
                className="btn sm ghost"
                aria-label={t.providerSettings.remove(k)}
                onClick={() => {
                  const next = { ...cfg.env };
                  delete next[k];
                  onUpdateProvider(cfgKey, { env: next });
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {addingEnv && (
            <div className="row" style={{ gap: 8 }}>
              <input
                className="field mono"
                style={{ flex: 1 }}
                placeholder={t.providerSettings.key("OPENAI_BASE_URL")}
                value={envKey}
                onChange={(e) => setEnvKey(e.target.value)}
              />
              <input
                className="field mono"
                style={{ flex: 1.4 }}
                placeholder={t.providerSettings.value}
                value={envVal}
                onChange={(e) => setEnvVal(e.target.value)}
              />
              <button
                type="button"
                className="btn sm white"
                disabled={!envKey.trim()}
                onClick={() => {
                  onUpdateProvider(cfgKey, {
                    env: { ...cfg.env, [envKey.trim()]: envVal },
                  });
                  setEnvKey("");
                  setEnvVal("");
                  setAddingEnv(false);
                }}
              >
                {t.providerSettings.add}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Appearance */}
      <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 4 }}>
        <div className="meta u-bold">{t.providerSettings.appearance}</div>
        <div className="prov-row">
          <div>
            <div style={{ fontWeight: 500 }}>{t.providerSettings.displayName}</div>
            <div className="meta">{t.providerSettings.nameHint}</div>
          </div>
          <input
            className="field"
            style={{ width: 220 }}
            placeholder={baseName}
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => onUpdateProvider(cfgKey, { display_name: nameDraft.trim() || null })}
          />
        </div>
      </div>
    </div>
  );
}
