import { ask } from "@tauri-apps/plugin-dialog";
import { t } from "../i18n";
import { api, type SecretMeta } from "./ipc";

export function inScope(secret: SecretMeta, project?: string) {
  return project
    ? secret.scopes.some(s => s === project || s === `project:${project}`)
    : !secret.scopes.length || secret.scopes.includes("global");
}

export async function saveSecret(name: string, value: string, note: string, project?: string) {
  const copy = t().secrets;
  const target = project || copy.global;
  const scopes = project ? [`project:${project}`] : [];
  const records = (await api.listSecrets()).filter(s => s.name === name.trim());
  const existing = records.find(s => inScope(s, project));
  if (!project && !existing && records.length && !await ask(copy.widen(name.trim()), { kind: "warning" })) return;
  if (!existing) return api.setSecret(name.trim(), value, note, scopes);
  if (!existing.id) throw new Error(copy.changed);
  if (!await ask(copy.replace(existing.name, target), { kind: "warning" })) return;
  return api.setSecret(existing.name, value, note, scopes, existing.id);
}

export async function removeSecret(secret: SecretMeta) {
  const copy = t().secrets;
  if (!secret.id) throw new Error(copy.changed);
  if (await ask(copy.remove(secret.name, secret.scopes.join(", ") || copy.global), { kind: "warning" })) {
    await api.deleteSecret(secret.name, secret.id);
  }
}
