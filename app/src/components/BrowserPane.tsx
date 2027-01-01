import { ArrowLeft, ArrowRight, Camera, Circle, Globe, MousePointerClick, RotateCw, Send, Square, Users, X } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState, type WheelEvent } from "react";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { api, type BrowserFrame, type BrowserInput, type PreviewElement } from "../lib/ipc";
import { useApp } from "../store/app";
import { isLocal, keyInput, loadProfile, modifiers, places, queued, saveProfile } from "../store/browser";
import { Popover } from "./Popover";
import { formatElementForAgent, PreviewPane } from "./PreviewPane";

const BUTTONS = ["left", "middle", "right"];

/** The browser of a task: the preview for this machine's pages, a real browser for the others. */
export function WebPane({ agentId }: { agentId: string }) {
  const [url, setUrl] = useState(() => places.get(agentId) ?? "");
  const go = (next: string) => {
    if (next) places.set(agentId, next);
    else places.delete(agentId);
    setUrl(next);
  };
  return url && !isLocal(url) ? <BrowserPane key={agentId} id={agentId} first={url} onLocal={go} /> : <PreviewPane agentId={agentId} first={url || undefined} onWeb={go} />;
}

export function BrowserPane({ id, first, onLocal }: { id: string; first: string; onLocal: (url: string) => void }) {
  const t = useT();
  const { fail, toast, editChat } = useApp.getState();
  const [profiles, setProfiles] = useState<string[]>([]);
  const [profile, setProfile] = useState(loadProfile);
  const [frame, setFrame] = useState<BrowserFrame>();
  const [image, setImage] = useState("");
  const [address, setAddress] = useState(first);
  const [error, setError] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [selected, setSelected] = useState<PreviewElement>();
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const size = () => [Math.round(box.current?.clientWidth || 800), Math.round(box.current?.clientHeight || 600)] as const;
  const open = async (url: string, name = profile) => {
    if (isLocal(url)) return onLocal(url);
    setError("");
    setSelected(undefined);
    try {
      await api.browserOpen(id, url, name, ...size());
      setRound((n) => n + 1);
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => void api.browserProfiles().then((p) => setProfiles(p.profiles)).catch(() => {}), []);
  useEffect(() => {
    // Still open from before: goes on where it was.
    void api.browserFrame(id, 0).then((f) => (f.closed ? open(first) : setRound((n) => n + 1))).catch((e) => setError(String(e)));
  }, [id]);
  useEffect(() => {
    if (!round) return;
    let stale = false;
    void (async () => {
      let after = 0;
      while (!stale) {
        const next = await api.browserFrame(id, after);
        if (stale) return;
        if (next.closed) return setError(texts().browser.closed);
        if (next.seq === after) continue;
        after = next.seq;
        setFrame(next);
        if (next.image) setImage(next.image);
        if (next.url && next.url !== "about:blank") {
          places.set(id, next.url);
          if (document.activeElement !== field.current) setAddress(next.url);
        }
      }
    })().catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
    };
  }, [id, round]);
  useEffect(() => {
    if (!round || !box.current) return;
    let timer = 0;
    const watch = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void api.browserResize(id, ...size()).catch(() => {}), 200);
    });
    watch.observe(box.current);
    return () => {
      clearTimeout(timer);
      watch.disconnect();
    };
  }, [id, round]);

  // One request at a time keeps the order, and what piles up goes together.
  const waiting = useRef<BrowserInput[]>([]);
  const sending = useRef(false);
  const send = (event: BrowserInput) => {
    waiting.current = queued(waiting.current, event);
    if (sending.current) return;
    sending.current = true;
    void (async () => {
      while (waiting.current.length) {
        const events = waiting.current;
        waiting.current = [];
        await api.browserInput(id, events).catch(() => {});
      }
      sending.current = false;
    })();
  };
  const at = (e: MouseEvent | WheelEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * (frame?.width ?? r.width)) / r.width, y: ((e.clientY - r.top) * (frame?.height ?? r.height)) / r.height };
  };
  const mouse = (action: "mousePressed" | "mouseReleased" | "mouseMoved") => (e: MouseEvent) => {
    if (action !== "mouseMoved") e.preventDefault();
    if (inspecting) {
      if (action === "mousePressed") {
        setInspecting(false);
        const { x, y } = at(e);
        void api.browserPick(id, x, y).then(setSelected).catch((e) => fail(e));
      }
      return;
    }
    if (action === "mousePressed") keys.current?.focus();
    const button = action === "mouseMoved" ? (e.buttons & 1 ? "left" : "none") : (BUTTONS[e.button] ?? "none");
    send({ type: "mouse", action, ...at(e), button, buttons: e.buttons, clicks: action === "mouseMoved" ? 0 : Math.max(1, e.detail), modifiers: modifiers(e) });
  };
  const onKey = (down: boolean) => (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.key === "Dead" || e.key === "Process") return;
    const command = (e.ctrlKey || e.metaKey) && !e.altKey;
    // Pasting comes as an event of its own, with the text.
    if (command && e.key.toLowerCase() === "v") return;
    e.preventDefault();
    e.stopPropagation();
    if (down && command && (e.key.toLowerCase() === "c" || e.key.toLowerCase() === "x")) void api.browserSelection(id).then((text) => (text ? navigator.clipboard.writeText(text) : undefined)).catch(() => {});
    send(keyInput(e, down));
  };

  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    await work().catch((e) => fail(e));
    setBusy(false);
  };
  const shot = () =>
    run(async () => {
      const path = await api.browserScreenshot(id);
      editChat(id, (b) => ({ files: [...b.files, path] }));
      toast({ text: texts().preview.attached });
    });
  const record = () =>
    run(async () => {
      const path = await api.browserRecord(id, !frame?.recording);
      if (path) toast({ text: `${texts().browser.recorded} · ${path}` });
    });
  const pick = (name: string) => {
    saveProfile(name);
    setProfile(name);
    void open(frame?.url || first, name);
  };
  const forget = () =>
    useApp.setState({ ask: { title: texts().browser.forgetTitle(profile), hint: texts().browser.forgetHint, action: texts().browser.forget, run: () =>
      void api.browserForget(profile).then(async () => {
        setProfiles((await api.browserProfiles()).profiles);
        pick("default");
      }).catch((e) => fail(e)) } });

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div className="row" style={{ padding: "8px 10px", gap: 4, borderBottom: "1px solid var(--line)" }}>
        <button type="button" className="btn sm ghost" aria-label={t.browser.back} title={t.browser.back} onClick={() => void api.browserAct(id, "back").catch((e) => fail(e))}><ArrowLeft size={14} /></button>
        <button type="button" className="btn sm ghost" aria-label={t.browser.forward} title={t.browser.forward} onClick={() => void api.browserAct(id, "forward").catch((e) => fail(e))}><ArrowRight size={14} /></button>
        <button type="button" className="btn sm ghost" aria-label={frame?.loading ? t.browser.stop : t.browser.reload} title={frame?.loading ? t.browser.stop : t.browser.reload}
          onClick={() => (error ? void open(frame?.url || first) : void api.browserAct(id, frame?.loading ? "stop" : "reload").catch((e) => fail(e)))}>
          {frame?.loading ? <X size={14} /> : <RotateCw size={14} />}
        </button>
        <form className="row u-fill" onSubmit={(e) => { e.preventDefault(); field.current?.blur(); void open(address); }}>
          <input ref={field} className="field u-fill" style={{ height: 28, fontSize: 12 }} aria-label={t.browser.address} value={address} title={frame?.title} onFocus={(e) => e.target.select()} onChange={(e) => setAddress(e.target.value)} />
        </form>
        <button type="button" className={`btn sm ${inspecting ? "white" : "ghost"}`} aria-pressed={inspecting} aria-label={t.preview.inspect} title={t.preview.inspect} onClick={() => setInspecting(!inspecting)}><MousePointerClick size={14} /></button>
        <button type="button" className="btn sm ghost" disabled={busy} aria-label={t.preview.shot} title={t.preview.shot} onClick={() => void shot()}><Camera size={14} /></button>
        <button type="button" className={`btn sm ${frame?.recording ? "turn" : "ghost"}`} disabled={busy} aria-pressed={!!frame?.recording} aria-label={frame?.recording ? t.browser.endRecording : t.browser.record} title={frame?.recording ? t.browser.endRecording : t.browser.record} onClick={() => void record()}>
          {frame?.recording ? <Square size={12} /> : <Circle size={13} />}
        </button>
        <Popover label={t.browser.profile} width={250} className="btn sm ghost" chip={<><Users size={14} />{profile !== "default" && profile}</>}>
          {(close) => (
            <div className="popbody">
              {profiles.map((p) => <button key={p} data-item className="item" aria-current={p === profile || undefined} onClick={() => (close(), pick(p))}><span className={`dot ${p === profile ? "done" : "idle"}`} />{p === "default" ? t.browser.defaultProfile : p}</button>)}
              <NewProfile add={(name) => { close(); setProfiles([...new Set([...profiles, name])]); pick(name); }} />
              <hr />
              <button data-item className="item" onClick={() => (close(), void api.browserWindow(profile, frame?.url || first).then(() => setError(texts().browser.inWindow)).catch((e) => fail(e)))}><Globe size={14} />{t.browser.signIn}</button>
              <button data-item className="item" onClick={() => (close(), forget())}><X size={14} />{t.browser.forget}</button>
            </div>
          )}
        </Popover>
      </div>
      {selected && (
        <div className="row" style={{ padding: "6px 10px", borderBottom: "1px solid var(--line)", background: "var(--s2)" }}>
          <code className="ell u-fill" style={{ fontSize: 11 }} title={selected.selector}>&lt;{selected.tag}&gt; {selected.selector}</code>
          <button type="button" className="btn sm white" onClick={() => {
            const text = formatElementForAgent(selected, frame?.url ?? first);
            editChat(id, (b) => ({ draft: b.draft ? `${b.draft.trimEnd()}\n\n${text}` : text }));
            setSelected(undefined);
            toast({ text: texts().preview.added });
          }}><Send size={12} />{t.preview.send}</button>
          <button type="button" className="btn sm ghost" aria-label={t.preview.clear} onClick={() => setSelected(undefined)}><X size={12} /></button>
        </div>
      )}
      <div ref={box} className={`webview ${inspecting ? "picking" : ""}`}
        onMouseDown={mouse("mousePressed")} onMouseUp={mouse("mouseReleased")} onMouseMove={mouse("mouseMoved")} onContextMenu={(e) => e.preventDefault()}
        onWheel={(e) => send({ type: "wheel", ...at(e), dx: e.deltaX, dy: e.deltaY })}>
        {image && <img src={`data:image/jpeg;base64,${image}`} alt={frame?.title ?? ""} draggable={false} />}
        {/* Takes the keys: a picture can't, and input methods need a field. */}
        <textarea ref={keys} aria-label={t.browser.page} value="" onChange={() => {}} onKeyDown={onKey(true)} onKeyUp={onKey(false)}
          onPaste={(e) => { e.preventDefault(); const text = e.clipboardData.getData("text"); if (text) send({ type: "text", text }); }}
          onCompositionEnd={(e) => e.data && send({ type: "text", text: e.data })} />
        {error && <div role="alert" className="webview-note"><span>{error}</span><button type="button" className="btn sm" onClick={() => void open(frame?.url || first)}>{t.common.retry}</button></div>}
      </div>
    </div>
  );
}

function NewProfile({ add }: { add: (name: string) => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const clean = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return (
    <form className="row" style={{ padding: "4px 8px" }} onSubmit={(e) => { e.preventDefault(); if (clean) add(clean); }}>
      <input className="field u-fill" style={{ height: 28 }} aria-label={t.browser.newProfile} placeholder={t.browser.newProfile} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn sm" disabled={!clean}>{t.browser.add}</button>
    </form>
  );
}
