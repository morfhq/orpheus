import { ask } from "@tauri-apps/plugin-dialog";
import { GitFork } from "lucide-react";
import { useState } from "react";
import { api, type Agent, type AgentKind } from "../lib/ipc";
import { useApp } from "../store/app";
import { settingsForProject } from "../store/task";
import { KINDS } from "../store/board";
import { CloseButton, Dialog } from "./ui";

export async function replay(agent: Agent, before: string, text: string, retry: boolean) {
  const { fail, apply, editChat } = useApp.getState();
  try {
    const fork = agent.state !== "exited" || !!agent.parent || agent.coordinator;
    const prompt = fork ? "Create a fork from before this message? It will share this folder." :
      "Rewind this chat to before the selected message? Files stay as they are. Use Turn history to restore files separately.";
    if (!await ask(prompt + (retry ? " Resend the original prompt immediately?" : ""), { kind: "warning" })) return;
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
  const [dialog, show] = useState(false);
  const [kind, pick] = useState(agent.kind);
  const [model, setModel] = useState(agent.model ?? "");
  const [busy, setBusy] = useState(false);
  const providers = settingsForProject(useApp(s => s.settings), agent.project).providers;
  const choices = KINDS.filter(([id]) => id !== "shell" && providers?.[id]?.enabled !== false);
  const enabled = choices.some(([id]) => id === kind);
  const start = async (how: "switch" | "fork" | "side") => {
    if (!enabled) return;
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
    <button className="btn sm ghost" title="Continue with another provider or fork" aria-label="Continue conversation" onClick={() => show(true)}><GitFork size={15}/></button>
    {dialog && <Dialog width={500} label="Continue conversation" onClose={() => show(false)}>
      <div className="task-sheet">
        <div className="row">
          <strong>Continue conversation</strong>
          <span className="u-push" />
          <CloseButton onClick={() => show(false)} />
        </div>
        <select className="field" aria-label="Provider" value={kind} onChange={e => {pick(e.target.value as AgentKind); setModel("");}}>
          {!enabled && <option disabled value={kind}>{kind}</option>}
          {choices.map(([id,name]) =>
            <option key={id} value={id}>{name}</option>)}
        </select>
        <input className="field" placeholder="Model ID or CLI default" aria-label="Model" value={model} onChange={e => setModel(e.target.value)}/>
        <span className="meta">The next message starts a fresh session with recent conversation text. Files stay in this folder. Reattach any attachments. Changing provider uses its default account.</span>
        <div className="row">
          <button disabled={busy || !enabled} className="btn sm" onClick={() => void start("side")}>Side chat</button>
          <button disabled={busy || !enabled} className="btn sm" onClick={() => void start("fork")}>Fork thread</button>
          <button disabled={busy || !enabled || agent.state !== "exited" || !!agent.parent || agent.coordinator} title="End the running task before switching" className="btn sm white u-push" onClick={() => void start("switch")}>Switch in place</button>
        </div>
      </div>
    </Dialog>}
  </>;
}
