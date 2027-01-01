import { FolderGit2 } from "lucide-react";
import { useT } from "../i18n/useT";
import type { Agent } from "../lib/ipc";

/** Which checkout of a task an action is about; nothing when it has only one. `""` is the project's own. */
export function RepoSelect({ agent, value, onPick, disabled }: { agent: Agent; value: string; onPick: (repo: string) => void; disabled?: boolean }) {
  const t = useT();
  if (!agent.repos?.length) return null;
  return (
    <label className="row">
      <FolderGit2 size={14} style={{ flex: "none" }} />
      <select className="field" aria-label={t.repos.one} value={value} disabled={disabled} onChange={(e) => onPick(e.target.value)}>
        {ownRepo(agent) && <option value="">{t.repos.main}</option>}
        {agent.repos.map((r) => <option key={r.name} value={r.name}>{r.name}{r.branch ? ` · ${r.branch}` : ""}</option>)}
      </select>
    </label>
  );
}

/** Whether the project is a repository itself, and not only a folder with some. */
const ownRepo = (agent: Agent) => !!agent.base_branch || !agent.repos?.some((r) => r.worktree);

export const firstRepo = (agent: Agent) => (ownRepo(agent) ? "" : agent.repos?.[0]?.name ?? "");
