import { Bot, Check, ChevronDown, ChevronRight, Plus, RefreshCw, Search, Star } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { type AgentKind, type Bot as BotType, type CustomAgentDef } from "../lib/ipc";
import { tabKeys } from "./tabKeys";
import { useT } from "../i18n/useT";
import { settingsForProject } from "../store/task";
import { catalogKey, useApp } from "../store/app";
import { KINDS, takesModel } from "../store/board";
import { effortsFor, type Family, findModel, modelName, modelRows } from "../store/models";
import { AgentIcon } from "./AgentIcon";
import { Popover } from "./Popover";
import { Avatar } from "./Sprite";

const PROVIDERS: Exclude<AgentKind, "shell">[] = ["codex", "claude", "opencode", "antigravity"];
const CLI_NAMES: Record<Family, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  antigravity: "Antigravity",
};

const EFFORT_LABELS: Record<string, string> = {
  "": "Default",
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
};

export function effortLabel(level: string, fallback?: string | null): string {
  if (!level) return fallback ? `Default (${EFFORT_LABELS[fallback] ?? fallback})` : "Default";
  return EFFORT_LABELS[level] ?? level.charAt(0).toUpperCase() + level.slice(1);
}

export interface UnifiedPickerProps {
  project?: string;
  account?: string;
  who: string;
  model: string;
  effort: string;
  fallbackModel?: string | null;
  fallbackEffort?: string | null;
  allowShell?: boolean;
  allowBots?: boolean;
  allowCustom?: boolean;
  lockWho?: boolean;
  saving?: { on: boolean; toggle: () => void; brief: boolean };
  onChange: (next: { who: string; model: string; effort: string }) => void;
  label?: string;
  className?: string;
}

function AgentFace({ who, size = 16 }: { who: string; size?: 16 | 32 | 48 | 64 }) {
  if (who.startsWith("bot:")) return <Avatar bot={who.slice(4)} size={size} />;
  if (who.startsWith("custom:")) return <Bot size={size} style={{ flex: "none" }} />;
  return <AgentIcon kind={who as AgentKind} size={size} />;
}

/**
 * Unified 3-column provider, model search, and reasoning-effort selector,
 * anchored as a single compact pill in task and chat composers.
 */
export function UnifiedPicker(props: UnifiedPickerProps) {
  const t = useT();
  const bots = useApp((s) => s.bots);
  const customAgents = useApp((s) => s.customAgents);
  const catalogs = useApp((s) => s.catalogs);
  const raw = useApp(s => s.settings);
  const providers = useMemo(() => settingsForProject(raw, props.project).providers, [raw, props.project]);
  const { who, model, effort, fallbackModel, fallbackEffort } = props;

  const customDef = who.startsWith("custom:") ? customAgents.find((c) => c.id === who.slice(7)) : undefined;
  const bot = who.startsWith("bot:") ? bots.find((b) => b.name === who.slice(4)) : undefined;
  const kind: AgentKind = bot?.agent ?? (PROVIDERS.some(p => p === who) ? who as AgentKind : "shell");
  const family: Family = kind === "shell" ? "claude" : kind;
  const catalog = catalogs[catalogKey(family, props.account)];

  useEffect(() => {
    if (kind !== "shell") useApp.getState().loadModels(family, false, props.account);
  }, [family, kind, props.account, providers]);

  const effectiveModel = model || fallbackModel || "";
  const effectiveEffort = effort || fallbackEffort || "";
  const kindLabel = customDef?.name ?? bot?.name ?? providers?.[kind]?.display_name ?? KINDS.find(([k]) => k === who)?.[1] ?? who;
  const chipModel = customDef
    ? effectiveModel
      ? `${customDef.name} · ${effectiveModel}`
      : customDef.name
    : kind === "shell"
      ? kindLabel
      : !takesModel(kind)
        ? kindLabel
        : effectiveModel
          ? modelName(catalog, effectiveModel)
          : `${kindLabel} · Default`;
  const chipEffort = takesModel(kind) && effectiveEffort ? ` ${effortLabel(effectiveEffort)}` : "";

  return (
    <Popover
      label={props.label ?? t.newTask.agent}
      width={620}
      className={props.className ?? "pick upick-trigger"}
      chip={
        <>
          <AgentFace who={who} />
          <span className="ell">{chipModel}{chipEffort}</span>
        </>
      }
    >
      {(close) => (
        <UnifiedPanel
          {...props}
          bots={bots.filter(b => providers?.[b.agent]?.enabled !== false)}
          customAgents={customAgents.filter(c => providers?.[c.id]?.enabled !== false)}
          close={close}
        />
      )}
    </Popover>
  );
}

type RailTab = "favorites" | AgentKind | `bot:${string}` | `custom:${string}`;

function UnifiedPanel({
  project,
  account,
  who,
  model,
  effort,
  fallbackModel,
  fallbackEffort,
  allowShell = true,
  allowBots = true,
  allowCustom = allowBots,
  lockWho = false,
  saving,
  bots,
  customAgents,
  onChange,
  close,
}: UnifiedPickerProps & { bots: BotType[]; customAgents: CustomAgentDef[]; close: () => void }) {
  const t = useT();
  const catalogs = useApp((s) => s.catalogs);
  const raw = useApp(s => s.settings);
  const settings = useMemo(() => settingsForProject(raw, project), [raw, project]);

  const providers = PROVIDERS.filter(p => settings.providers?.[p]?.enabled !== false);
  const name = (p: Family) => settings.providers?.[p]?.display_name || CLI_NAMES[p];
  const [selected, setRail] = useState<RailTab>(who as RailTab);
  const rail: RailTab = selected === "favorites" || (selected === "shell" && allowShell)
    || providers.some(p => p === selected) || bots.some(b => selected === `bot:${b.name}`)
    || customAgents.some(c => selected === `custom:${c.id}`) ? selected : providers[0] ?? "favorites";
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);

  const activeCustom = rail.startsWith("custom:") ? customAgents.find((c) => c.id === rail.slice(7)) : undefined;
  const activeBot = rail.startsWith("bot:") ? bots.find((b) => b.name === rail.slice(4)) : undefined;
  const railKind: AgentKind = rail === "favorites" ? "claude" : activeCustom ? "shell" : (activeBot?.agent ?? (rail as AgentKind));
  const family: Family = railKind === "shell" ? "claude" : railKind;
  const currentAccount = rail === who ? account : undefined;
  const catalog = catalogs[catalogKey(family, currentAccount)];

  useEffect(() => {
    if (rail === "favorites") {
      for (const p of providers) useApp.getState().loadModels(p, false, p === who ? account : undefined);
    } else if (railKind !== "shell" && !activeCustom) {
      useApp.getState().loadModels(family, false, currentAccount);
    }
  }, [rail, railKind, family, activeCustom, currentAccount, settings.providers, account, who]);

  const isCurrentProvider = who === rail;
  const currentModelForRail = isCurrentProvider ? model : "";
  const currentEffortForRail = isCurrentProvider ? effort : "";

  const providerFallbackModel =
    activeBot?.model ??
    (railKind !== "shell" ? (saving?.on ? settings.saving[family]?.model : null) ?? settings[family]?.model : null) ??
    (isCurrentProvider ? fallbackModel : null);
  const providerFallbackEffort =
    activeBot?.effort ??
    (railKind !== "shell" ? (saving?.on ? settings.saving[family]?.effort : null) ?? settings[family]?.effort : null) ??
    (isCurrentProvider ? fallbackEffort : null);

  const defaultHint = providerFallbackModel
    ? t.models.fromSettings(modelName(catalog, providerFallbackModel))
    : t.models.whatCliIsSetTo(CLI_NAMES[family]);

  const { top, folded, custom } = modelRows(catalog, query, currentModelForRail, defaultHint);
  const selectedModelValue = currentModelForRail
    ? (findModel(catalog, currentModelForRail)?.value ?? currentModelForRail)
    : "";

  const activeEfforts = takesModel(railKind) && rail !== "favorites"
    ? effortsFor(catalog, family, currentModelForRail || providerFallbackModel || "")
    : [];

  const pickProviderModel = (nextWho: string, nextModel: string, nextEffort = "") => {
    onChange({
      who: nextWho,
      model: nextModel,
      effort: nextWho === who && nextModel === model ? effort : nextEffort,
    });
  };

  const handleModelClick = (nextWho: string, nextModel: string) => {
    if (nextWho === who && nextModel === model) {
      close();
      return;
    }
    pickProviderModel(nextWho, nextModel);
  };

  const handleEffortClick = (nextEffort: string) => {
    const nextWho = rail === "favorites" ? who : rail;
    const nextModel = isCurrentProvider ? model : "";
    onChange({ who: nextWho, model: nextModel, effort: nextEffort });
    close();
  };

  const favoriteRows: { who: string; model: string; name: string; hint: string }[] = providers.flatMap((p) => {
    const cat = catalogs[catalogKey(p, p === who ? account : undefined)];
    const items = (cat?.models ?? []).filter((m) => !m.folded).slice(0, 2);
    if (!items.length) {
      return [{ who: p, model: "", name: name(p), hint: p === "opencode" ? "Configured in OpenCode" : "Default" }];
    }
    return items.map((m) => ({ who: p, model: m.value, name: m.name, hint: name(p) }));
  }).filter((r) => !query.trim() || `${r.name} ${r.hint}`.toLowerCase().includes(query.trim().toLowerCase()));

  const quickItems =
    rail === "favorites"
      ? favoriteRows.slice(0, 4)
      : top.slice(0, 4).map((r) => ({ who: rail, model: r.value, name: r.name, hint: r.hint }));

  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && ["1", "2", "3", "4"].includes(e.key)) {
      const idx = Number(e.key) - 1;
      const hit = quickItems[idx];
      if (hit) {
        e.preventDefault();
        e.stopPropagation();
        onChange({ who: hit.who, model: hit.model, effort: hit.who === who ? effort : "" });
        close();
      }
    }
  };

  const fromLabel: Record<Family, string> = {
    claude: t.models.fromClaude,
    codex: t.models.fromCodex,
    opencode: t.models.fromOpenCode,
    antigravity: t.models.fromAntigravity,
  };
  const missing = catalog?.source === "missing";
  const sourceLabel = !catalog || catalog.source === "cli" ? fromLabel[family] : missing ? t.models.noList : t.models.builtIn;

  return (
    <div className="upick" onKeyDown={onPanelKeyDown} style={lockWho ? { gridTemplateColumns: "minmax(0,1fr) 186px" } : undefined}>
      {/* Left provider rail */}
      {!lockWho && <div className="upick-rail" role="tablist" onKeyDown={tabKeys} aria-label={t.providerSettings.providers} aria-orientation="vertical">
        <button
          type="button"
          className={`upick-tab ${rail === "favorites" ? "on" : ""}`}
          title={t.tabLabels.quick} aria-label={t.tabLabels.quick}
          role="tab" tabIndex={rail === "favorites" ? 0 : -1} aria-selected={rail === "favorites"}
          onClick={() => (setRail("favorites"), setExpanded(false))}
        >
          <Star size={16} />
        </button>
        {providers.map((p) => (
          <button
            key={p}
            type="button"
            className={`upick-tab ${rail === p ? "on" : ""}`}
            title={name(p)} aria-label={name(p)}
            role="tab" tabIndex={rail === p ? 0 : -1} aria-selected={rail === p}
            onClick={() => (setRail(p), setExpanded(false))}
          >
            <AgentIcon kind={p} size={17} />
          </button>
        ))}
        {allowShell && (
          <button
            type="button"
            className={`upick-tab ${rail === "shell" ? "on" : ""}`}
            title="Terminal" aria-label="Terminal"
            role="tab" tabIndex={rail === "shell" ? 0 : -1} aria-selected={rail === "shell"}
            onClick={() => (setRail("shell"), setExpanded(false))}
          >
            <AgentIcon kind="shell" size={16} />
          </button>
        )}
        {allowBots && bots.length > 0 && <hr className="upick-sep" />}
        {allowBots &&
          bots.map((b) => {
            const id: RailTab = `bot:${b.name}`;
            return (
              <button
                key={id}
                type="button"
                className={`upick-tab ${rail === id ? "on" : ""}`}
                aria-label={b.name} title={b.role ? `${b.name} · ${b.role}` : b.name}
                role="tab" tabIndex={rail === id ? 0 : -1} aria-selected={rail === id}
                onClick={() => (setRail(id), setExpanded(false))}
              >
                <Avatar bot={b.name} size={16} />
              </button>
            );
          })}
        {allowCustom && customAgents.length > 0 && <hr className="upick-sep" />}
        {allowCustom &&
          customAgents.map((c) => {
            const id: RailTab = `custom:${c.id}`;
            return (
              <button
                key={id}
                type="button"
                className={`upick-tab ${rail === id ? "on" : ""}`}
                aria-label={c.name} title={`${c.name} (${c.command})`}
                role="tab" tabIndex={rail === id ? 0 : -1} aria-selected={rail === id}
                onClick={() => (setRail(id), setExpanded(false))}
              >
                <Bot size={16} />
              </button>
            );
          })}
        <button
          type="button"
          className="upick-tab u-push-v"
          title={t.tabLabels.settings}
          onClick={() => {
            close();
            useApp.getState().open({ name: "settings", page: "agents" });
          }}
        >
          <Plus size={16} />
        </button>
      </div>}

      {/* Middle model search & list */}
      <div className="upick-mid">
        <div className="popsearch">
          <Search size={14} />
          <input
            aria-label="Search models"
            placeholder="Search models…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.ctrlKey) return;
              e.preventDefault();
              if (activeCustom) {
                const pickedModel = query.trim() || (who === rail ? model : "");
                onChange({ who: rail, model: pickedModel, effort: "" });
                close();
                return;
              }
              if (rail === "shell") {
                onChange({ who: "shell", model: "", effort: "" });
                close();
                return;
              }
              if (rail === "favorites") {
                const first = favoriteRows[0];
                if (first) {
                  onChange({ who: first.who, model: first.model, effort: "" });
                  close();
                }
                return;
              }
              const match = query.trim() ? (top[0] ?? folded[0])?.value : selectedModelValue;
              if (match !== undefined) {
                onChange({ who: rail, model: match, effort: rail === who ? effort : "" });
                close();
              } else if (custom) {
                onChange({ who: rail, model: custom, effort: rail === who ? effort : "" });
                close();
              }
            }}
          />
        </div>

        <div className="popbody upick-list">
          {activeCustom ? (
            <>
              <button
                type="button"
                data-item
                className="item"
                aria-pressed={who === rail && !model}
                onClick={() => {
                  onChange({ who: rail, model: "", effort: "" });
                  close();
                }}
              >
                <Bot size={16} />
                <span className="name ell">{activeCustom.name} · Default</span>
                <span className="meta mono ell">{activeCustom.command}</span>
                {who === rail && !model && <Check size={14} />}
              </button>
              {activeCustom.models
                .filter((m) => !query.trim() || m.toLowerCase().includes(query.trim().toLowerCase()))
                .map((m) => {
                  const selected = who === rail && model === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      data-item
                      className="item"
                      aria-pressed={selected}
                      onClick={() => {
                        onChange({ who: rail, model: m, effort: "" });
                        close();
                      }}
                    >
                      <Bot size={15} />
                      <span className="name ell">{m}</span>
                      {selected && <Check size={14} />}
                    </button>
                  );
                })}
              {query.trim() && !activeCustom.models.includes(query.trim()) && (
                <button
                  type="button"
                  data-item
                  className="item"
                  onClick={() => {
                    onChange({ who: rail, model: query.trim(), effort: "" });
                    close();
                  }}
                >
                  <Plus size={14} />
                  <span className="ell">{t.models.useCustom(query.trim())}</span>
                </button>
              )}
            </>
          ) : rail === "shell" ? (
            <button
              type="button"
              data-item
              className="item tall"
              aria-pressed={who === "shell"}
              onClick={() => {
                onChange({ who: "shell", model: "", effort: "" });
                close();
              }}
            >
              <AgentIcon kind="shell" size={16} />
              <span className="stack">
                <span>Terminal</span>
                <span className="meta">{t.newTask.openTerminalHint}</span>
              </span>
              {who === "shell" && <Check size={14} className="tick" />}
            </button>
          ) : rail === "favorites" ? (
            <>
              {favoriteRows.map((r, i) => {
                const active = who === r.who && model === r.model;
                return (
                  <button
                    key={`${r.who}:${r.model}`}
                    type="button"
                    data-item
                    className="item"
                    aria-pressed={active}
                    onClick={() => {
                      onChange({ who: r.who, model: r.model, effort: r.who === who && r.model === model ? effort : "" });
                      close();
                    }}
                  >
                    <AgentFace who={r.who} />
                    <span className="name ell">{r.name}</span>
                    {active && <Check size={14} />}
                    <span className="u-push row" style={{ gap: 6 }}>
                      {i < 4 && <span className="kbd">Ctrl+{i + 1}</span>}
                    </span>
                  </button>
                );
              })}
              {favoriteRows.length === 0 && <p className="popnote">{t.models.noMatch}</p>}
            </>
          ) : !takesModel(railKind) ? (
            <>
              <button
                type="button"
                data-item
                className="item"
                aria-pressed={who === rail}
                onClick={() => {
                  onChange({ who: rail, model: "", effort: "" });
                  close();
                }}
              >
                <AgentFace who={rail} />
                <span className="name">{CLI_NAMES[family]} Default</span>
                <span className="meta ell">Uses OpenCode config</span>
                {who === rail && <Check size={14} className="tick" />}
              </button>
              {catalog?.models.slice(0, 8).map((m) => (
                <div key={m.value} className="item" style={{ opacity: 0.7, cursor: "default" }} title={m.value}>
                  <AgentIcon kind="opencode" size={14} />
                  <span className="name ell">{m.name}</span>
                  <span className="meta ell u-push">{m.hint}</span>
                </div>
              ))}
            </>
          ) : (
            <>
              {top.map((r, i) => {
                const active = isCurrentProvider && r.value === selectedModelValue;
                return (
                  <button
                    key={r.value || "__default"}
                    type="button"
                    data-item
                    className="item"
                    aria-pressed={active}
                    title={r.hint}
                    onClick={() => handleModelClick(rail, r.value)}
                  >
                    <AgentFace who={rail} />
                    <span className="name ell">{r.name}</span>
                    {active && <Check size={14} />}
                    <span className="u-push row" style={{ gap: 6 }}>
                      {i < 4 && <span className="kbd">Ctrl+{i + 1}</span>}
                    </span>
                  </button>
                );
              })}
              {!catalog && <p className="popnote">{t.models.asking(CLI_NAMES[family])}</p>}
              {folded.length > 0 && !query.trim() && (
                <button
                  type="button"
                  data-item
                  className="item fold-item"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? t.models.fewer : "Show more"}
                  {expanded ? <ChevronDown size={14} className="tick" /> : <ChevronRight size={14} className="tick" />}
                </button>
              )}
              {(expanded || query.trim() !== "") &&
                folded.map((r) => {
                  const active = isCurrentProvider && r.value === selectedModelValue;
                  return (
                    <button
                      key={r.value}
                      type="button"
                      data-item
                      className="item"
                      aria-pressed={active}
                      title={r.hint}
                      onClick={() => handleModelClick(rail, r.value)}
                    >
                      <AgentFace who={rail} />
                      <span className="name ell">{r.name}</span>
                      {active && <Check size={14} className="tick" />}
                    </button>
                  );
                })}
              {custom && (
                <>
                  <p className="popnote">{t.models.noMatch}</p>
                  <button
                    type="button"
                    data-item
                    className="item"
                    onClick={() => {
                      onChange({ who: rail, model: custom, effort: "" });
                      close();
                    }}
                  >
                    <Plus size={14} />
                    <span className="ell">{t.models.useCustom(custom)}</span>
                  </button>
                </>
              )}
              {catalog?.problem && <p className={`popnote ${missing ? "" : "warn"}`}>{catalog.problem}</p>}
            </>
          )}
        </div>

        {rail !== "shell" && rail !== "favorites" && (
          <div className="popfoot">
            <span className="meta ell">{sourceLabel}</span>
            <button
              type="button"
              className="btn sm ghost"
              aria-label={t.models.refresh}
              onClick={() => useApp.getState().loadModels(family, true, currentAccount)}
            >
              <RefreshCw size={13} />
            </button>
          </div>
        )}
      </div>

      {/* Right reasoning effort column */}
      <div className="upick-right">
        <div className="upick-rhead">
          <span>Reasoning</span>
          <span className="meta ell">
            {rail === "favorites" ? null : rail === "shell"
              ? "Terminal"
              : !takesModel(railKind)
                ? "Auto"
                : currentModelForRail
                  ? modelName(catalog, currentModelForRail)
                  : CLI_NAMES[family]}
          </span>
        </div>
        <div className="popbody upick-efforts">
          {activeEfforts.length > 0 ? (
            [...new Set(["", ...activeEfforts])].map((lvl) => {
              const active = isCurrentProvider && currentEffortForRail === lvl;
              return (
                <button
                  key={lvl || "__default"}
                  type="button"
                  data-item
                  className="item"
                  aria-pressed={active}
                  onClick={() => handleEffortClick(lvl)}
                >
                  <span className="name">{lvl ? effortLabel(lvl) : "Default"}</span>
                  {!lvl && providerFallbackEffort && (
                    <span className="meta u-push">{effortLabel(providerFallbackEffort)}</span>
                  )}
                  {active && <Check size={14} className="tick" />}
                </button>
              );
            })
          ) : (
            <p className="popnote" style={{ fontSize: 12 }}>
              {rail === "favorites"
                ? "Select a provider on the left to adjust reasoning depth."
                : "This runner uses its own default reasoning."}
            </p>
          )}
        </div>
        {saving && (
          <div className="upick-rfoot">
            <button
              type="button"
              className={`item tall ${saving.on ? "checked" : ""}`}
              role="switch"
              aria-checked={saving.on}
              onClick={saving.toggle}
            >
              <span className="stack" style={{ flex: 1 }}>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>Save tokens</span>
                <span style={{ fontSize: 12, fontWeight: 500 }}>
                  {saving.on ? (saving.brief ? "Cheaper · brief" : "Cheaper model") : "Standard"}
                </span>
              </span>
              <span className="sw" aria-hidden />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
