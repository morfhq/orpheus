import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, ChevronDown, ChevronRight, KeyRound, Paperclip, Square, Target, Volume2, VolumeX, X } from "lucide-react";
import { type KeyboardEvent, memo, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { saveSecret } from "../lib/projectSecrets";
import { extractSecret, quote, sensitive } from "../store/drafts";
import { Dialog } from "../components/ui";
import { useReferences } from "../components/References";
import { Outbox } from "../components/Outbox";
import { ThreadActions, replay } from "../components/ThreadActions";
import { TurnHistory } from "../components/TurnHistory";
import { FileLinks } from "../components/FileLinks";
import { Markdown } from "../components/Markdown";
import { modeLabel, ModeSelector, type PermissionMode } from "../components/ModeSelector";
import { AgentQuestion } from "../components/QuestionActions";
import { useSlashMenu } from "../components/SlashMenu";
import { Filo } from "../components/Sprite";
import { UnifiedPicker } from "../components/UnifiedPicker";
import { VoiceButton } from "../components/VoiceButton";
import { type Agent, api, type ChatSubagent } from "../lib/ipc";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { hush, speak, spoken } from "../lib/speech";
import { type Fetch, useChat, useConversation } from "../lib/useChat";
import { takePastedImages, useDroppedPaths } from "../lib/useFileDrop";
import { useApp } from "../store/app";
import { baseName, canResume, contextIsFull, limitNote } from "../store/board";
import { acted } from "../store/queueState";
import { composed, duration, EMPTY_BOX, type Item, relative, settle, userCount, verb } from "../store/chat";

/** Lines drawn at once: a long conversation shows its end. */
const PAGE = 200;

let nextPending = 1;

export function ChatView({ agent, now, covered, autoFocus = true, drops, keys, field, footer, screen, onTerminal, onDiff }: {
  agent: Agent;
  now: number;
  /** The sidebar hides it: nothing is read. */
  covered: boolean;
  /** Puts the focus in the composer whenever it can be written in. */
  autoFocus?: boolean;
  /** Takes dropped files. */
  drops: boolean;
  /** Answers a question by number. */
  keys: boolean;
  /** The composer's text area. */
  field: RefObject<HTMLTextAreaElement | null>;
  /** Shown above the composer. */
  footer: ReactNode;
  /** The last lines of the terminal. */
  screen: () => string;
  onTerminal: () => void;
  onDiff: () => void;
}) {
  const t = useT();
  const id = agent.id;
  const who = agent.bot ?? agent.kind;
  const editChat = useApp((s) => s.editChat);
  const fail = useApp((s) => s.fail);
  const toast = useApp((s) => s.toast);
  const usage = useApp((s) => s.usage);
  const [secretModal, setSecretModal] = useState(false);
  const [secName, setSecName] = useState("");
  const [secVal, setSecVal] = useState("");
  const [secDesc, setSecDesc] = useState("");
  const [secBusy, setSecBusy] = useState(false);
  const { draft, files, pending } = useApp((s) => s.chats[id] ?? EMPTY_BOX);
  // Another session: what was sent to the old one will not show up.
  const chat = useChat(id, null, !covered, () => editChat(id, () => ({ pending: [] })));
  const [open, setOpen] = useState<{ sub: ChatSubagent; description: string } | null>(null);
  const [sending, setSending] = useState(false);

  const waiting = settle(pending, chat.items);
  useEffect(() => {
    if (waiting !== pending) editChat(id, (box) => ({ pending: settle(box.pending, chat.items) }));
  }, [waiting, pending, chat.items, editChat, id]);

  const exited = agent.state === "exited";
  const working = agent.state === "working";
  const question = exited ? null : agent.question;
  const blocked = !exited && !question && (agent.native ? !!agent.setup : agent.state === "needs_you" || !!agent.setup);
  const starting = agent.state === "starting";
  const limit = limitNote(agent, usage, now);
  const disabled = blocked || starting || (exited && !canResume(agent));

  const attach = (paths: string[]) => {
    editChat(id, (box) => ({ files: [...new Set([...box.files, ...paths])] }));
    field.current?.focus();
  };
  const composing = !open;
  const over = useDroppedPaths(attach, drops && composing);
  const choose = async () => {
    const picked = await pickFiles({ multiple: true });
    if (picked?.length) attach(picked);
  };

  const refs = useReferences(agent, draft, field, !disabled && !question);
  const slash = useSlashMenu(agent, draft, !disabled && !question, (next) => editChat(id, () => ({ draft: next })));

  const message = composed(draft, files);
  const [queueRevision, refreshQueue] = useState(0);
  const send = (steer = false) => {
    // Before the first reading there is nothing to tell the message apart by.
    if (!message || disabled || sending || !chat.loaded) return;
    setSending(true);
    const after = userCount(chat.items);
    // Neither an answer nor a command is sure to show as a message of its own.
    const unseen = !!question || message.startsWith("/");
    const queue = working && !question && (!steer || (agent.native && agent.kind !== "codex"));
    const delivery = queue ? api.outbox(id, "queue", undefined, message) : api.instruct(id, message);
    delivery.then(() => {
        if (queue) refreshQueue(r => r + 1);
        editChat(id, (box) => ({
          draft: box.draft === draft ? "" : box.draft,
          files: box.files.filter((f) => !files.includes(f)),
          pending: unseen || queue ? box.pending : [...box.pending, { id: nextPending++, text: message, after }],
        }));
        acted(id, question?.id);
      })
      .catch((e) => fail(e, texts().chat.notSent))
      .finally(() => setSending(false));
  };
  const stop = () => void api.pause(id).catch((e) => fail(e));
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || refs.onKey(e) || slash.onKey(e)) return;
    if (e.key === "Enter" && !e.shiftKey) send(e.metaKey || e.ctrlKey);
    else if (e.key === "Escape" && working) stop();
    else return;
    e.preventDefault();
  };

  useEffect(() => {
    if (autoFocus && !disabled && composing && !covered) field.current?.focus();
  }, [autoFocus, disabled, composing, covered, field]);

  const running = working ? [...chat.items].reverse().find((i) => i.type === "tool" && !i.result) : undefined;

  return (
    <div className="chat">
      {open ? (
        <Subagent key={open.sub.agent} sessionKey={`${id}:${open.sub.agent}`} read={(after) => api.chat(id, after, open.sub.agent)} who={who} cwd={agent.cwd} sub={chat.subagents.find((s) => s.agent === open.sub.agent) ?? open.sub} description={open.description} covered={covered} onBack={() => setOpen(null)} />
      ) : (
        <Scroll follow={[chat.items, waiting.length, question?.id, blocked, limit, working]}>
          {chat.error ? (
            <div className="chat-note">
              <span className="err">{t.chat.readFailed}</span>
              <span className="meta">{chat.error}</span>
              <div className="row">
                <button className="btn sm" onClick={chat.retry}>{t.common.retry}</button>
                <button className="btn sm" onClick={onTerminal}>{t.chat.openTerminal}</button>
              </div>
            </div>
          ) : !chat.loaded ? (
            <p className="meta">{t.common.loading}</p>
          ) : (
            chat.items.length === 0 && !blocked && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: 32, textAlign: "center" }}>
                <Filo pose="idle" scale={2} />
                <span>{t.chat.empty}</span>
                <span className="meta">{t.chat.emptyHint(who)}</span>
              </div>
            )
          )}
          <Items onQuote={text => { editChat(id,box => ({draft:box.draft + (box.draft ? "\n" : "") + quote(text)})); field.current?.focus(); }} onReplay={(before,text,retry) => void replay(agent,before,text,retry)} agentId={id} items={chat.items} subagents={chat.subagents} cwd={agent.cwd} live={working || agent.state === "needs_you"} onDiff={onDiff} onOpen={(sub, description) => setOpen({ sub, description })} />
          {(working || starting) && (
            <div className="row" role="status">
              <span className="dot working" />
              <span className="u-sm">{agent.setup === "running" ? t.chat.settingUp : starting ? t.chat.starting : t.columns.working.title}</span>
              {running?.type === "tool" && <span className="meta ell">{relative(running.summary, agent.cwd)}</span>}
            </div>
          )}
          {agent.state === "done" && (agent.added > 0 || agent.removed > 0) && (
            <div className="chat-note" style={{ flexDirection: "row", alignItems: "center" }}>
              <span style={{ fontSize: 12 }}>
                <span className="u-done">+{agent.added}</span> <span className="u-del">−{agent.removed}</span>
              </span>
              <span className="meta">{t.chat.inThisTask}</span>
              <button className="btn sm u-push" onClick={onDiff}>{t.chat.viewDiff}</button>
            </div>
          )}
          {question && <AgentQuestion key={question.id} agent={agent} keys={keys && composing} />}
          {limit && !exited && (
            <Turn title={limit}>
              <span>{t.chat.afterReset}</span>
              <div className="row">
                <button className="btn sm" onClick={onTerminal}>{t.chat.openTerminal}</button>
              </div>
            </Turn>
          )}
          {blocked && agent.native && agent.setup === "failed" && (
            <Turn title={t.card.setupFailed}>
              <div className="row">
                <button className="btn sm turn" onClick={() => void api.continueSetup(id, true).catch((e) => fail(e))}>{t.chat.setupAgain}</button>
                <button className="btn sm" onClick={() => void api.continueSetup(id, false).catch((e) => fail(e))}>{t.chat.setupSkip}</button>
              </div>
            </Turn>
          )}
          {blocked && !agent.native && <Waiting who={who} setup={!!agent.setup} screen={screen} onTerminal={onTerminal} />}
        </Scroll>
      )}
      {footer}
      {composing && (
        <div className="chat-foot">
          {agent.goal && (
            <div className="pending">
              <Target size={14} style={{ flex: "none" }} />
              <span className="ell" title={agent.goal}>{agent.goal}</span>
              <button className="btn sm ghost u-push" onClick={() => void api.instruct(id, "/goal clear").catch((e) => fail(e, t.chat.notSent))}>{t.chat.clearGoal}</button>
            </div>
          )}
          <Outbox agent={agent} revision={queueRevision}/>
          {waiting.map((p) => (
            <div key={p.id} className="pending">
              <span className="meta">{working ? t.chat.queued : t.chat.sent}</span>
              <span className="ell" title={p.text}>{p.text}</span>
              <button className="btn sm ghost" style={{ marginLeft: "auto", padding: "0 6px" }} aria-label={t.common.dismiss} title={t.chat.stopWaiting} onClick={() => editChat(id, (box) => ({ pending: box.pending.filter((q) => q.id !== p.id) }))}>
                <X size={13} />
              </button>
            </div>
          ))}
          {contextIsFull(agent) && !exited && (agent.kind === "claude" || agent.native) && (
            <div className="pending">
              <span className="ell">{t.chat.contextFull(agent.context_percent ?? 0)}</span>
              <button
                className="btn sm"
                style={{ marginLeft: "auto" }}
                disabled={working || sending || blocked}
                title={working ? t.chat.compactWhenIdle : t.chat.compactHint}
                onClick={() => void api.instruct(id, "/compact").catch((e) => fail(e, t.chat.notSent))}
              >
                {t.chat.compact}
              </button>
            </div>
          )}
          <div className={`chatbox ${over ? "dropping" : ""}`}>
            {slash.menu}{refs.menu}
            {sensitive(draft) && (() => {
              const detected = extractSecret(draft);
              return (
                <div role="alert" className="pending" style={{ gap: 8, flexWrap: "wrap" }}>
                  <span style={{ flex: 1 }}>{t.conversation.warning}</span>
                  {detected && (
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => {
                        void saveSecret(detected.suggestedName, detected.value, t.conversation.fromDraft, agent.project)
                          .then((meta) => {
                            if (!meta) return;
                            editChat(id, (box) => ({ draft: box.draft.replaceAll(detected.value, `{{secret:${meta.name}}}`) }));
                            toast({ text: t.conversation.redacted(meta.name) });
                          })
                          .catch((e) => fail(e));
                      }}
                    >
                      {t.conversation.redact(detected.suggestedName, agent.project)}
                    </button>
                  )}
                </div>
              );
            })()}
            {files.length > 0 && (
              <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                {files.map((f) => (
                  <button key={f} className="btn sm" title={`${f} · ${t.chat.remove}`} onClick={() => editChat(id, (box) => ({ files: box.files.filter((x) => x !== f) }))}>
                    {baseName(f)}
                    <X size={12} />
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={field}
              aria-label={t.chat.message}
              rows={2}
              value={draft}
              disabled={blocked || (exited && !canResume(agent))}
              placeholder={
                blocked ? (agent.native ? t.card.setupFailed : t.chat.answerInTerminal)
                : question?.kind === "permission" ? t.chat.denies(who)
                : question?.kind === "plan" ? t.chat.asksChanges(who)
                : question ? t.chat.asAnswer
                : exited ? (canResume(agent) ? t.chat.messageResumes(who) : t.chat.nothingToResume)
                : t.chat.messageTo(who)
              }
              onChange={(e) => { refs.move(e.target.selectionStart); editChat(id, () => ({ draft: e.target.value })); }}
              onSelect={e => refs.move(e.currentTarget.selectionStart)}
              onKeyDown={onKey}
              {...slash.field}
              {...refs.attributes}
              onPaste={(e) => void takePastedImages(e, attach)}
            />
            <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
              <button className="btn sm ghost" style={{ padding: "0 6px" }} aria-label={t.newTask.attach} title={t.newTask.attach} onClick={() => void choose().catch((e) => fail(e))}>
                <Paperclip size={15} />
              </button>
              <button
                type="button"
                className="btn sm ghost"
                style={{ padding: "0 6px" }}
                aria-label={t.secrets.provide}
                title={t.secrets.target(agent.project)}
                onClick={() => setSecretModal(true)}
              >
                <KeyRound size={15} />
              </button>
              <ThreadActions agent={agent} />
              <TurnHistory agent={agent} />
              <VoiceButton
                disabled={blocked || (exited && !canResume(agent))}
                onText={(spoken) => editChat(id, (box) => ({ draft: box.draft ? `${box.draft.trimEnd()} ${spoken}` : spoken }))}
              />
              {agent.kind !== "shell" && exited && !question && (
                <ModeSelector
                  kind={agent.kind}
                  value={agent.permission_mode}
                  onPick={(permission_mode: PermissionMode) => {
                    api
                      .updateAgentConfig(id, {
                        model: agent.model,
                        effort: agent.effort,
                        permission_mode,
                      })
                      .then((updated) => useApp.getState().apply({ type: "agent", agent: updated }))
                      .catch((e) => fail(e));
                  }}
                />
              )}
              {over && <span className="meta ell">{t.chat.dropToAttach}</span>}
              <span className="u-push row compose-actions">
                {agent.kind !== "shell" && !exited && <span className="meta ell" title={[agent.model, agent.effort].filter(Boolean).join(" · ")}>{modeLabel(agent.kind, agent.permission_mode, t.execution)}</span>}
                {exited && !question && agent.kind !== "shell" && <span className="meta">{t.execution.onResume}</span>}
                {agent.kind !== "shell" && exited && !question && (
                  <UnifiedPicker
                    project={agent.project}
                    account={agent.account ?? undefined}
                    lockWho
                    allowShell={false}
                    allowBots={false}
                    who={agent.bot ? `bot:${agent.bot}` : agent.kind}
                    model={agent.model ?? ""}
                    effort={agent.effort ?? ""}
                    onChange={(next) => {
                      api
                        .updateAgentConfig(id, {
                          model: next.model || null,
                          effort: next.effort || null,
                          permission_mode: agent.permission_mode ?? null,
                        })
                        .then((updated) => useApp.getState().apply({ type: "agent", agent: updated }))
                        .catch((e) => fail(e));
                    }}
                  />
                )}
                {working && (
                  <button className="btn sm" onClick={stop} title={`${t.agent.stopHint} (Esc)`}>
                    <Square size={12} />{t.agent.stop}
                  </button>
                )}
                {working && (!agent.native || agent.kind === "codex") && <button className="btn sm" disabled={!message || sending || !chat.loaded} title={t.chat.immediate} onClick={() => send(true)}>{t.chat.steer}</button>}
                <button className="btn sm white" disabled={!message || disabled || sending || !chat.loaded} onClick={() => send()}>
                  {working ? t.chat.queue : t.chat.send}
                </button>
              </span>
            </div>
          </div>
        </div>
      )}
      {secretModal && (
        <Dialog width={460} label={t.conversation.privateTitle} onClose={() => setSecretModal(false)}>
          <form
            className="task-sheet"
            onSubmit={(e) => {
              e.preventDefault();
              if (secBusy || !secName.trim() || !secVal) return;
              setSecBusy(true);
              void saveSecret(secName, secVal, secDesc, agent.project)
                .then((meta) => {
                  if (!meta) return;
                  setSecretModal(false);
                  setSecName("");
                  setSecVal("");
                  setSecDesc("");
                  toast({ text: t.secrets.saved(meta.name, agent.project) });
                })
                .catch((err) => fail(err))
                .finally(() => setSecBusy(false));
            }}
          >
            <div className="row">
              <strong>{t.conversation.privateTitle}</strong>
              <button type="button" className="btn sm ghost u-push" onClick={() => setSecretModal(false)}>{t.common.close}</button>
            </div>
            <p className="meta">{t.secrets.target(agent.project)}. {t.secrets.storage}</p>
            <input
              aria-label={t.toolForms.secretName}
              className="field"
              placeholder="SECRET_NAME"
              autoFocus
              value={secName}
              onChange={(e) => setSecName(e.target.value)}
            />
            <input
              aria-label={t.toolForms.secretValue}
              type="password"
              className="field"
              placeholder={t.toolForms.secretValue}
              value={secVal}
              onChange={(e) => setSecVal(e.target.value)}
            />
            <input
              aria-label={t.conversation.noteLabel}
              className="field"
              placeholder={t.toolForms.note}
              value={secDesc}
              onChange={(e) => setSecDesc(e.target.value)}
            />
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="submit" className="btn sm white" disabled={secBusy || !secName.trim() || !secVal}>
                {secBusy ? t.settings.savingChange : t.conversation.save}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}

/** Stays at the end while what follows changes, unless the user scrolled up. */
export function Scroll({ follow, children }: { follow: unknown[]; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // Expanding the queue or shell changes the viewport without adding a message.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const viewport = box.current!;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) viewport.scrollTop = viewport.scrollHeight;
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (atEnd.current) box.current!.scrollTop = box.current!.scrollHeight;
  }, follow);
  return (
    <div
      ref={box}
      className="chat-scroll"
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      <div className="chat-col">{children}</div>
    </div>
  );
}

type OpenSubagent = (sub: ChatSubagent, description: string) => void;

export function Items({ onQuote, onReplay, agentId, items, subagents, cwd, live, onDiff, noDiff, onOpen }: {
  onQuote?: (text:string) => void;
  onReplay?: (before: string, text: string, retry: boolean) => void;
  agentId?: string;
  items: Item[];
  subagents: ChatSubagent[];
  cwd: string;
  /** A call with no result is still running. */
  live: boolean;
  onDiff: () => void;
  /** There is no diff to go to. */
  noDiff?: boolean;
  onOpen: OpenSubagent;
}) {
  const t = useT();
  const [shown, setShown] = useState(PAGE);
  const target = useApp(s=>s.searchTarget);
  const position = target && agentId && target.agentId === agentId ? items.findIndex(i=>i.id === target.message) : -1;
  useEffect(()=>{
    if (position < 0 || !target) return;
    setShown(n=>Math.max(n, items.length-position));
    const frame = requestAnimationFrame(()=>{
      const node = Array.from(document.querySelectorAll<HTMLElement>("[data-message]")).find(el=>el.dataset.message===target.message && el.offsetHeight);
      node?.scrollIntoView({block:"center"});
      node?.animate?.([{background:"var(--accent)"},{background:"transparent"}],1800);
      if(useApp.getState().searchTarget === target) useApp.setState({searchTarget:undefined});
    });
    return ()=>cancelAnimationFrame(frame);
  },[position,target,items.length]);
  const from = Math.max(0, items.length - shown);
  // Calls in a row sit closer than the messages around them.
  const groups: Item[][] = [];
  for (const item of items.slice(from)) {
    const call = item.type === "tool" || item.type === "subagent";
    const last = groups[groups.length - 1];
    if (call && last && (last[0].type === "tool" || last[0].type === "subagent")) last.push(item);
    else groups.push([item]);
  }
  return (
    <>
      {from > 0 && (
        <button className="btn sm ghost" style={{ alignSelf: "center" }} onClick={() => setShown(shown + PAGE)}>
          {t.chat.earlier}
        </button>
      )}
      {groups.map((group) => {
        const [first] = group;
        const reply = onQuote && "text" in first && <button className="btn sm ghost" onMouseDown={e=>e.preventDefault()} onClick={e=>{
          const selection = window.getSelection();
          const parent = e.currentTarget.closest("[data-message]");
          onQuote(selection && parent?.contains(selection.anchorNode) && parent.contains(selection.focusNode) && selection.toString().trim() || first.text);
        }}>{t.chat.quote}</button>;
        if (first.type === "user") return <div key={first.id} data-message={first.id} className="said">{first.text}
          {onReplay && <div className="row message-actions">{reply}
            <button className="btn sm ghost" onClick={() => onReplay(first.id, first.text, false)}>{t.chat.editFrom}</button>
            <button className="btn sm ghost" onClick={() => onReplay(first.id, first.text, true)}>{t.common.retry}</button>
          </div>}
        </div>;
        if (first.type === "agent") return <div data-message={first.id} key={first.id}><Markdown text={first.text} /><FileLinks agentId={agentId} cwd={cwd} text={first.text} /><div className="row message-actions">{reply}<ReadAloud text={first.text} /></div></div>;
        return (
          <div key={first.id} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {group.map((item) => {
              if (item.type === "tool") return <div data-message={item.id} key={item.id}><Tool agentId={agentId} item={item} cwd={cwd} live={live} onDiff={onDiff} noDiff={noDiff} /></div>;
              if (item.type !== "subagent") return null;
              const sub = subagents.find((s) => s.id === item.id);
              const done = sub?.finished || !!item.result;
              return (
                <button data-message={item.id} key={item.id} className="subrow" disabled={!sub} onClick={() => sub && onOpen(sub, item.description)}>
                  <span className={`dot ${done ? "done" : live ? "working" : "idle"}`} />
                  <span className="muted">{t.chat.subagent}</span>
                  <span className="ell">{item.description}</span>
                  {sub && <span className="meta u-push u-nowrap">{t.chat.tools(sub.tools)} · {duration(sub.seconds)}</span>}
                  {sub && <ChevronRight size={14} />}
                </button>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

function ReadAloud({ text }: { text: string }) {
  const t = useT();
  const [speaking, setSpeaking] = useState(false);
  // What it reads goes with it: leaving the conversation ends it.
  const on = useRef(false);
  on.current = speaking;
  useEffect(() => () => void (on.current && hush()), []);
  const toggle = () => {
    if (speaking) return hush();
    setSpeaking(true);
    void speak(spoken(text, t.speech.code)).catch((e) => useApp.getState().fail(e)).finally(() => setSpeaking(false));
  };
  const label = speaking ? t.speech.stop : t.speech.read;
  return <button className="btn sm ghost" aria-label={label} title={label} aria-pressed={speaking} onClick={toggle}>{speaking ? <VolumeX size={13} /> : <Volume2 size={13} />}</button>;
}

const Tool = memo(
  function Tool({ agentId, item, cwd, live, onDiff, noDiff }: { agentId?: string; item: Extract<Item, { type: "tool" }>; cwd: string; live: boolean; onDiff: () => void; noDiff?: boolean }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const result = item.result;
    // Only files of the task show in its diff.
    const inTask = !noDiff && !!item.file && relative(item.file, cwd) !== item.file;
    const summary = relative(item.file ?? item.summary, cwd);
    return (
      <div>
        <div className="toolrow">
          <button aria-expanded={open} disabled={!result?.output} style={item.file && agentId ? { flex: "none" } : undefined} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span style={{ color: "var(--text)", fontWeight: 500, flex: "none" }}>{verb(item.name)}</span>
            {!(item.file && agentId) && <span className="ell" style={{ fontSize: 12 }}>{summary}</span>}
          </button>
          {item.file && <FileLinks agentId={agentId} cwd={cwd} text="" file={item.file} />}
          <span className="u-push toolstate">
            {!result ? (
              live ? <span className="dot working" /> : <span className="meta">{t.chat.noResult}</span>
            ) : !result.ok ? (
              <span className="err">{result.note ?? t.chat.failed}</span>
            ) : result.added > 0 || result.removed > 0 ? (
              <><span className="u-done">+{result.added}</span> <span className="u-del">−{result.removed}</span></>
            ) : (
              result.note && <span className="meta">{result.note}</span>
            )}
          </span>
          {inTask && result?.ok && (
            <button className="mdlink" style={{ flex: "none", fontSize: 12 }} onClick={onDiff}>{t.chat.viewDiff}</button>
          )}
        </div>
        {open && <FileLinks agentId={agentId} cwd={cwd} text={result?.output ?? ""} />}
        {open && result && <pre className="cmd toolout">{result.output}</pre>}
      </div>
    );
  },
  // `onDiff` is made anew each render and always does the same.
  (a, b) => a.agentId === b.agentId && a.item === b.item && a.cwd === b.cwd && a.live === b.live,
);

export function Subagent({ sessionKey, read, who, cwd, sub, description, covered, onBack }: { sessionKey: string; read: Fetch; who: string; cwd: string; sub: ChatSubagent; description: string; covered: boolean; onBack: () => void }) {
  const t = useT();
  const chat = useConversation(read, sessionKey, !covered);
  return (
    <Scroll follow={[chat.items]}>
      <div className="row">
        <button className="btn sm ghost" onClick={onBack}>
          <ArrowLeft size={14} />{t.chat.backTo(who)}
        </button>
        <span className="meta u-push">{t.chat.tools(sub.tools)} · {duration(sub.seconds)}</span>
      </div>
      <strong className="u-bold">{description}</strong>
      {chat.error && <span className="err">{chat.error}</span>}
      <Items items={chat.items} subagents={chat.subagents} cwd={cwd} live={!sub.finished} onDiff={() => {}} onOpen={() => {}} />
    </Scroll>
  );
}

function Turn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="askbox">
      <span className="row" style={{ color: "var(--turn)", fontWeight: 600, fontSize: 13 }}>
        <span className="dot turn" />
        {title}
      </span>
      {children}
    </div>
  );
}

/** What the chat can't show: a login, folder trust, a plan or a menu. */
function Waiting({ who, setup, screen, onTerminal }: { who: string; setup: boolean; screen: () => string; onTerminal: () => void }) {
  const t = useT();
  const [tail, setTail] = useState("");
  const read = useRef(screen);
  read.current = screen;
  useEffect(() => {
    const update = () => setTail(read.current());
    update();
    const timer = setInterval(update, 700);
    return () => clearInterval(timer);
  }, []);
  return (
    <Turn title={setup ? t.chat.setupInTerminal : t.chat.waitingInTerminal(who)}>
      <span>
        {setup
          ? t.chat.setupHint
          : t.chat.waitingHint}
      </span>
      {tail && <pre className="cmd">{tail}</pre>}
      <div className="row">
        <button className="btn sm white" onClick={onTerminal}>{t.chat.continueInTerminal}</button>
      </div>
    </Turn>
  );
}
