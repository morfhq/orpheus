import { Check, ChevronDown, ChevronRight, Plus, RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "../i18n/useT";
import { catalogKey, useApp } from "../store/app";
import { effortLabel, effortsFor, type Family, findModel, type ModelRow, modelName, modelRows, splitChoice } from "../store/models";
import { AgentIcon } from "./AgentIcon";
import { Popover } from "./Popover";

const CLI = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", antigravity: "Antigravity CLI" };

/** The CLI's list, asked for the first time something shows it. */
export function useCatalog(family: Family, account?: string) {
  const catalog = useApp((s) => s.catalogs[catalogKey(family, account)]);
  const providers = useApp(s => s.settings.providers);
  const accounts = useApp(s => s.settings.accounts);
  useEffect(() => useApp.getState().loadModels(family, false, account), [family, account, providers, accounts]);
  return catalog;
}

/** A dropdown of the models of one CLI. `value` is `""` while none is picked. */
export function ModelChip(props: {
  family: Family;
  value: string;
  onPick: (value: string) => void;
  label?: string;
  /** What having no model is called, where that is a choice. */
  none?: string;
  icon?: boolean;
  wide?: boolean;
  /** Fills the width of its field, like an input. */
  full?: boolean;
}) {
  const t = useT();
  const { family, value, none } = props;
  const catalog = useCatalog(family);
  const shown = value ? modelName(catalog, value) : (none ?? t.models.choose);
  return (
    <Popover
      label={props.label ?? t.models.model}
      width={380}
      className={`pick ${props.wide ? "wide" : ""} ${props.full ? "full" : ""}`}
      chip={
        <>
          {props.icon && <AgentIcon kind={family} />}
          <span className="ell">{shown}</span>
        </>
      }
    >
      {(close) => (
        <ModelPanel
          family={family}
          value={value}
          none={none}
          onPick={(next) => {
            props.onPick(next);
            close();
          }}
        />
      )}
    </Popover>
  );
}

function ModelPanel({ family, value, none, onPick }: { family: Family; value: string; none?: string; onPick: (value: string) => void }) {
  const t = useT();
  const catalog = useCatalog(family);
  const model = splitChoice(catalog, value).model;
  const selected = findModel(catalog, model)?.value ?? model;
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(() => !!findModel(catalog, value)?.folded);
  const { top, folded, custom } = modelRows(catalog, query, selected);
  const open = expanded || query.trim() !== "";
  const missing = catalog?.source === "missing";

  const row = (r: ModelRow) => (
    <button key={r.value} type="button" data-item className="item" aria-pressed={r.value === selected} onClick={() => onPick(r.value)} title={r.hint}>
      <span className="name">{r.name}</span>
      {r.value === selected && <Check size={14} className="tick" />}
    </button>
  );

  return (
    <>
      <div className="popsearch">
        <AgentIcon kind={family} />
        <input
          aria-label={t.models.search(CLI[family])}
          placeholder={`${t.models.search(CLI[family])}…`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.ctrlKey) return;
            e.preventDefault();
            const match = query.trim() ? (top[0] ?? folded[0])?.value : selected;
            if (match) onPick(match);
            else if (custom) onPick(custom);
          }}
        />
        <Search size={14} />
      </div>
      <div className="popbody">
        {none && !query.trim() && (
          <button type="button" data-item className="item" aria-pressed={!value} onClick={() => onPick("")}>
            <span className="name">{none}</span>
            {!value && <Check size={14} className="tick" />}
          </button>
        )}
        {top.map(row)}
        {!catalog && <p className="popnote">{t.models.asking(CLI[family])}</p>}
        {folded.length > 0 && !query.trim() && (
          <button type="button" data-item className="item fold-item" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? t.models.fewer : family === "claude" ? t.models.pinned : t.models.more(folded.length)}
            {expanded ? <ChevronDown size={14} className="tick" /> : <ChevronRight size={14} className="tick" />}
          </button>
        )}
        {open && folded.map(row)}
        {custom && (
          <>
            <p className="popnote">{t.models.noMatch}</p>
            <button type="button" data-item className="item" onClick={() => onPick(custom)}>
              <Plus size={14} />
              <span className="ell">{t.models.useCustom(custom)}</span>
            </button>
          </>
        )}
        {catalog?.problem && <p className={`popnote ${missing ? "" : "warn"}`}>{catalog.problem}</p>}
      </div>
      <div className="popfoot">
        <button type="button" className="btn sm ghost u-push" aria-label={t.models.refresh} onClick={() => useApp.getState().loadModels(family, true)}>
          <RefreshCw size={14} />
        </button>
      </div>
    </>
  );
}

/** The effort levels of a model as a row of options. A saved level stays in sight even if the model doesn't list it. */
export function EffortOptions({ family, model, value, none, onPick }: { family: Family; model: string; value: string; none?: string; onPick: (value: string) => void }) {
  const t = useT();
  const catalog = useCatalog(family);
  const choice = splitChoice(catalog, model, value);
  const levels = effortsFor(catalog, family, choice.model);
  const all = [...(none ? [""] : []), ...levels, ...(choice.effort && !levels.includes(choice.effort) ? [choice.effort] : [])];
  if (!levels.length && !choice.effort) return <span className="meta">{t.providerChoices.noLevels}</span>;
  return (
    <div className="row" role="group" aria-label={t.newTask.effort} style={{ flexWrap: "wrap", gap: 6 }}>
      {all.map((level) => (
        <button key={level} type="button" className={`opt ${choice.effort === level ? "on" : ""}`} aria-pressed={choice.effort === level} onClick={() => onPick(level)}>
          {level ? effortLabel(level) : none}
        </button>
      ))}
    </div>
  );
}
