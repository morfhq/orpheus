import { ask } from "@tauri-apps/plugin-dialog";
import { t } from "../i18n";
import { api } from "./ipc";

export async function approveCommands(project: string, isolated: boolean, shell: boolean, race = false) {
  if (shell && !isolated) return true;
  const { setup, archive, check, trusted } = await api.projectSetup(project);
  if (trusted || (!isolated && !check)) return true;
  const copy = t().newTask;
  const lines = Object.entries({ setup, archive, check })
    .filter(([, value]) => value).map(([name, value]) => name + "\n" + value);
  const title = race ? copy.trustRace : copy.trustCreate;
  if (!await ask([copy.untrusted, project, ...lines].join("\n\n"), {
    title, kind: "warning", okLabel: title, cancelLabel: t().common.cancel,
  })) return false;
  await api.trustProject(project, { setup, archive, check });
  return true;
}
