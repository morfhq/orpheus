import type { Terminal as XTerm } from "@xterm/xterm";
import { useEffect, useMemo, useRef, useState } from "react";
import { AgentQuestion } from "../components/QuestionActions";
import { Terminal } from "../components/Terminal";
import { ZedEditor } from "../components/ZedEditor";
import { useT } from "../i18n/useT";
import type { ChatSubagent } from "../lib/ipc";
import { remoteTask } from "../lib/remoteTask";
import { useConversation } from "../lib/useChat";
import { useComposer } from "../store/composer";
import { useApp } from "../store/app";
import { hasChat } from "../store/chat";
import { Items, Scroll, Subagent } from "./ChatView";

export function RemoteTask({ host, id }: { host: string; id: string }) {
  const t = useT();
  const snapshot = useApp(s => s.reachSnapshots.find(h => h.host_id === host));
  const agent = snapshot?.agents.find(a => a.id === id);
  const [terminalError, setTerminalError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const client = useMemo(() => remoteTask(host, id, error => setTerminalError(String(error))), [host, id, attempt]);
  const handle = useRef<XTerm | null>(null);
  const [tab, setTab] = useState(() => agent && hasChat(agent.kind) ? "chat" : "terminal");
  const [child, setChild] = useState<{ sub: ChatSubagent; description: string }>();
  const chat = useConversation(client.chat, client.key, !!agent && tab === "chat", undefined, 1500);
  const composer = useComposer(id, host);
  const draft = composer.draft.prompt;
  const [sending, setSending] = useState(false);
  const send = async () => {
    if (sending || !draft.trim() || !chat.loaded || chat.error) return;
    setSending(true);
    try {
      await client.send(draft);
      composer.clearSubmitted();
    } catch (error) {
      useApp.getState().fail(error, t.chat.notSent);
    } finally { setSending(false); }
  };
  // Nothing tells this machine what changes there, so it asks while it is looked at.
  useEffect(() => {
    const timer = setInterval(() => !document.hidden && void useApp.getState().loadReachSnapshots(true), 4000);
    return () => clearInterval(timer);
  }, [host]);
  if (!agent) return <main className="shell">
    <div className="empty">
      <span>{snapshot?.error || t.common.remoteMissing}</span>
      <button className="btn" onClick={() => void useApp.getState().loadReachSnapshots()}>{t.common.retry}</button>
    </div>
  </main>;

  return (
    <main className="shell">
      <header className="top">
        <h1 className="ell">{agent.title || t.common.untitled}</h1>
        <span className="meta ell">{snapshot?.host_name} · {agent.cwd}</span>
        <span className="u-push" />
        {agent.state === "working" && <button className="btn sm" onClick={() => void client.pause().catch((e) => useApp.getState().fail(e))}>{t.browser.stop}</button>}
        {hasChat(agent.kind) && <button className="btn sm" onClick={() => useApp.setState({ moving: { id, title: agent.title, from: host } })}>{t.move.action}</button>}
        {hasChat(agent.kind) && <button className="btn sm" aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>{t.agent.chat}</button>}
        {!agent.native && <button className="btn sm" aria-pressed={tab === "terminal"} onClick={() => setTab("terminal")}>Terminal</button>}
        <button className="btn sm" aria-pressed={tab === "editor"} onClick={() => setTab("editor")}>{t.agent.editor}</button>
      </header>
      <div style={{ position: "relative", display: "flex", flex: 1, minHeight: 0 }}>
        {tab === "editor" && <ZedEditor taskKey={client.key} agent={agent} client={client.editor} active />}
        {tab === "terminal" && (terminalError ? <div className="empty">
          <span className="err">{terminalError}</span>
          <button className="btn" onClick={() => { setTerminalError(""); setAttempt(a => a + 1); }}>{t.common.retry}</button>
        </div> : <Terminal client={client.terminal} id={id} handle={handle} drops={false} agentKeys={false} hidden={false} />)}
        {tab === "chat" && <div className="chat">
          {child ? <Subagent key={child.sub.agent} sessionKey={client.key + child.sub.agent}
            read={after => client.chat(after, child.sub.agent)} who={agent.kind} cwd={agent.cwd}
            sub={child.sub} description={child.description} covered={false} onBack={() => setChild(undefined)} />
          : <>
            <Scroll follow={[chat.items, agent.question?.id]}>
              {chat.error && <span className="err">{chat.error}</span>}
              <Items items={chat.items} subagents={chat.subagents} cwd={agent.cwd} live={agent.state !== "exited"}
                onDiff={() => {}} noDiff onOpen={(sub, description) => setChild({ sub, description })} />
              {agent.question && <AgentQuestion key={agent.question.id} agent={agent} keys reply={async (answer) => {
                await client.answer(answer);
                await useApp.getState().loadReachSnapshots(true);
              }} />}
            </Scroll>
            <div className="chat-foot">
              <div className="row">
                <textarea className="field u-fill" rows={3} value={draft} aria-label={t.chat.send}
                  onChange={e => composer.write(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send();
                    }
                  }} />
                <button className="btn white" onClick={() => void send()} disabled={sending || !draft.trim() || !chat.loaded || !!chat.error}>{t.chat.send}</button>
              </div>
            </div>
          </>}
        </div>}
      </div>
    </main>
  );
}
