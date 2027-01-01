import { ask } from "@tauri-apps/plugin-dialog";
import { GitFork } from "lucide-react";
import { t } from "../i18n";
import { useT } from "../i18n/useT";
import { useState } from "react";
import { api, type Agent, type AgentKind } from "../lib/ipc";
import { useApp } from "../store/app";
import { settingsForProject } from "../store/task";
import { KINDS } from "../store/board";
import { ModelChip } from "./ModelPicker";
import { CloseButton, Dialog } from "./ui";

export async function replay(agent: Agent, before: string, text: string, retry: boolean) {
  const { fail, apply, editChat } = useApp.getState();
  try {
    const fork = agent.state !== "exited" || !!agent.parent || agent.coordinator;
    const copy = t().conversation;
    const prompt = fork ? copy.forkPrompt : copy.rewind;
    if (!await ask(prompt + (retry ? copy.resend : ""), { kind: "warning" })) return;
    const next = await api.continueThread(agent.id, fork, before, agent.kind, agent.model);
    apply({ type: "agent", agent: next });
    editChat(next.id, box => ({ draft: text + (box.draft ? "\n" + box.draft : ""), pending: [] }));
    if (fork) useApp.getState().open({ name: "agent", id: next.id });
    if (retry) {
      await api.instruct(next.id, text);
      editChat(next.id, box => ({ draft: box.draft === text ? "" : box.draft }));
    }
  } catch (e) { fail(e); }
}

export function ThreadActions({ agent }: { agent: Agent }) {
  const { conversation: copy, models } = useT();
  const [dialog, show] = useState(false);
  const [kind, pick] = useState(agent.kind);
  const [model, setModel] = useState(agent.model ?? "");
  const [busy, setBusy] = useState(false);
  const settings = settingsForProject(useApp(s => s.settings), agent.project);
  const providers = settings.providers;
  const choices = KINDS.filter(([id]) => id !== "shell" && providers?.[id]?.enabled !== false);
  const enabled = choices.some(([id]) => id === kind);
  const ready = enabled && (!!model || (kind === agent.kind && !agent.model));
  const start = async (how: "switch" | "fork" | "side") => {
    if (!ready) return;
    const { apply, open, fail } = useApp.getState();
    setBusy(true);
    try {
      const next = await api.continueThread(agent.id, how !== "switch", null, kind, model.trim() || null);
      apply({ type: "agent", agent: next });
      show(false);
      if (how === "side") {
        window.dispatchEvent(new CustomEvent("orpheus-side", { detail: { from: agent.id, to: next.id } }));
      } else open({ name: "agent", id: next.id });
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return <>
    <button className="btn sm ghost" title={copy.continueHint} aria-label={copy.continue} onClick={() => show(true)}><GitFork size={15}/></button>
    {dialog && <Dialog width={500} label={copy.continue} onClose={() => show(false)}>
      <div className="task-sheet">
        <div className="row">
          <strong>{copy.continue}</strong>
          <span className="u-push" />
          <CloseButton onClick={() => show(false)} />
        </div>
        <select className="field" aria-label={copy.provider} value={kind} onChange={e => {
          const next = e.target.value as Exclude<AgentKind, "shell">;
          pick(next);
          setModel((next === agent.kind ? agent.model : settings[next]?.model) ?? "");
        }}>
          {!enabled && <option disabled value={kind}>{kind}</option>}
          {choices.map(([id,name]) =>
            <option key={id} value={id}>{name}</option>)}
        </select>
        {kind !== "shell" && <ModelChip label={models.model} family={kind} value={model} onPick={setModel} icon full />}
        <span className="meta">{copy.note}</span>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button disabled={busy || !ready} className="btn sm" onClick={() => void start("side")}>{copy.side}</button>
          <button disabled={busy || !ready} className="btn sm" onClick={() => void start("fork")}>{copy.fork}</button>
          <button disabled={busy || !ready || agent.state !== "exited" || !!agent.parent || agent.coordinator} title={copy.switchHint} className="btn sm white u-push" onClick={() => void start("switch")}>{copy.switch}</button>
        </div>
      </div>
    </Dialog>}
  </>;
}
