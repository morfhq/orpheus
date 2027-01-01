// What the model and effort pickers show, without React so it can be tested.
import type { Catalog, Model } from "../lib/ipc";
import { t } from "../i18n";
import { EFFORTS } from "./board";

export type Family = keyof typeof EFFORTS;

/** The listed model a saved value stands for. An alias like `fable` may be listed under a full id. */
export function findModel(catalog: Catalog | undefined, value: string): Model | undefined {
  const models = catalog?.models ?? [];
  return (
    models.find((m) => m.value === value) ??
    models.find((m) => !m.folded && m.name.toLowerCase().split(" ")[0] === value.toLowerCase())
  );
}

/**
 * A saved pick as the lists show it now. A name with its level in it, such as
 * `gemini-helium-high`, is the model and that level, which is also what runs.
 */
export function splitChoice(catalog: Catalog | undefined, model: string, effort = ""): { model: string; effort: string } {
  const cut = model.lastIndexOf("-");
  if (cut < 1 || findModel(catalog, model)) return { model, effort };
  const level = model.slice(cut + 1);
  const base = catalog?.models.find((m) => m.value === model.slice(0, cut));
  return base?.efforts?.includes(level) ? { model: base.value, effort: level } : { model, effort };
}

export const modelName = (catalog: Catalog | undefined, value: string) => findModel(catalog, splitChoice(catalog, value).model)?.name ?? value;

/** The effort levels to offer for a model; without one, every level the agent knows. */
export function effortsFor(catalog: Catalog | undefined, family: Family, model: string): string[] {
  if (model) return findModel(catalog, model)?.efforts ?? EFFORTS[family];
  return catalog?.default_efforts.length ? catalog.default_efforts : EFFORTS[family];
}

/** The effort that goes with a newly picked model: the one in use if it takes it, or where its CLI starts. */
export function effortFor(catalog: Catalog | undefined, family: Family, model: string, current: string): string {
  return effortsFor(catalog, family, model).includes(current) ? current : (findModel(catalog, model)?.default_effort ?? "");
}

export const effortLabel = (level: string) => t().providerChoices.levels[level] ?? level.charAt(0).toUpperCase() + level.slice(1);

export interface ModelRow {
  value: string;
  name: string;
  hint: string;
  custom?: boolean;
}

export interface ModelRows {
  top: ModelRow[];
  /** Older models, behind a toggle unless the search found them. */
  folded: ModelRow[];
  /** A search that matches nothing can be used as a model name. */
  custom: string | null;
}

export function modelRows(catalog: Catalog | undefined, query: string, current: string): ModelRows {
  const q = query.trim().toLowerCase();
  const matches = (row: ModelRow) => `${row.name} ${row.value} ${row.hint}`.toLowerCase().includes(q);
  const row = ({ value, name, hint }: Model): ModelRow => ({ value, name, hint });
  const models = catalog?.models ?? [];
  const unlisted: ModelRow[] = current && catalog && !findModel(catalog, current) ? [{ value: current, name: current, hint: t().models.custom, custom: true }] : [];
  const top = [...unlisted, ...models.filter((m) => !m.folded).map(row)].filter(matches);
  const folded = models.filter((m) => m.folded).map(row).filter(matches);
  const nothing = q !== "" && !!catalog && !top.length && !folded.length;
  return { top, folded, custom: nothing ? query.trim() : null };
}
