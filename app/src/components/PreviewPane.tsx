import { Camera, ExternalLink, Globe, Monitor, MousePointerClick, RotateCw, ScanText, Send, Smartphone, Tablet, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type PreviewElement, type PreviewSnapshot } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { isLocal } from "../store/browser";

type Viewport = "desktop" | "tablet" | "mobile";
const PORTS = [3000, 5173, 1420, 8080];
const WIDTHS: Record<Viewport, string> = { desktop: "100%", tablet: "768px", mobile: "390px" };

export function sanitizeLocalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" || parsed.username || parsed.password) return null;
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function formatElementForAgent(el: PreviewElement, pageUrl: string, consoleErrors: string[] = []): string {
  const size = el.rect ? ` (${el.rect[2]}×${el.rect[3]} at ${el.rect[0]},${el.rect[1]})` : "";
  const lines = [
    `Preview element on ${pageUrl}:`,
    `- Selector: \`${el.selector}\` (\`<${el.tag}>\`${size})`,
    el.text ? `- Text: "${el.text}"` : "",
    el.html ? `\`\`\`html\n${el.html}\n\`\`\`` : "",
    consoleErrors.length ? `Console errors:\n${consoleErrors.map((e) => `- ${e}`).join("\n")}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * Embedded localhost browser preview inside the split right-hand pane,
 * with reverse-proxy bridge for element picking, DOM snapshots, screenshots,
 * and agent interaction.
 */
export function PreviewPane({ agentId, first = "http://127.0.0.1:5173", onWeb }: { agentId?: string; first?: string; onWeb?: (url: string) => void }) {
  const copy = useT().preview;
  const { fail, toast, editChat } = useApp.getState();
  const [input, setInput] = useState(first);
  const [url, setUrl] = useState(first);
  const [iframeSrc, setIframeSrc] = useState("");
  const [ready, setReady] = useState(false);
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [error, setError] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [selected, setSelected] = useState<PreviewElement | null>(null);
  const [snapshot, setSnapshot] = useState<PreviewSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const session = useRef(0);
  const revision = useRef(0);
  const page = useRef("");
  const pending = useRef<{ id: number; timer: number } | null>(null);
  const request = useRef(0);
  // The daemon shares one proxy and evidence store. Apply updates in navigation order.
  const writes = useRef(Promise.resolve());
  const write = (action: () => Promise<unknown>) => {
    writes.current = writes.current.then(action).then(() => {}, fail);
  };
  const cancelSnapshot = () => {
    if (pending.current) window.clearTimeout(pending.current.timer);
    pending.current = null;
  };
  const clearEvidence = () => {
    revision.current++;
    cancelSnapshot();
    setInspecting(false);
    setBusy(false);
    setSelected(null);
    setSnapshot(null);
    setError("");
  };
  const postToFrame = (payload: Record<string, unknown>) => {
    const frame = frameRef.current;
    frame?.contentWindow?.postMessage({ type: "orpheus-preview-cmd", session: session.current, ...payload },
      new URL(frame.src).origin);
  };

  const navigate = (raw: string, byUser = true) => {
    // An agent only moves between the pages of this machine.
    if (byUser && onWeb && raw.trim() && !isLocal(raw)) return onWeb(raw.trim());
    const valid = sanitizeLocalUrl(raw);
    if (!valid) {
      setError(copy.invalid);
      return;
    }
    const current = ++session.current;
    clearEvidence();
    setReady(false);
    setIframeSrc("");
    setUrl(valid);
    page.current = valid;
    setInput(valid);
    write(async () => {
      if (current !== session.current) return;
      try {
        const state = await api.previewStart(valid);
        if (current !== session.current) return;
        if (state.proxy_url) setIframeSrc(state.proxy_url);
        else setError(copy.unavailable);
      } catch (e) {
        if (current === session.current) setError(String(e));
      }
    });
  };

  const connect = () => {
    session.current++;
    clearEvidence();
    setReady(false);
    write(() => api.previewReport(null, null));
    postToFrame({ kind: "connect" });
  };

  useEffect(() => {
    navigate(first);
    let active = true;
    const timer = setInterval(() => {
      api.previewPollCommands().then((cmds) => {
        if (!active) return;
        for (const cmd of cmds) {
          if (cmd.kind === "navigate" && cmd.url) navigate(cmd.url, false);
          else postToFrame({ kind: cmd.kind, selector: cmd.selector, value: cmd.value });
        }
      }).catch(() => {});
    }, 800);
    return () => {
      active = false;
      session.current++;
      revision.current++;
      clearInterval(timer);
      cancelSnapshot();
    };
  }, []);

  useLayoutEffect(() => {
    if (!iframeSrc) return;
    const origin = new URL(iframeSrc).origin;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || !e.source || e.source !== frameRef.current?.contentWindow ||
          e.data?.session !== session.current || typeof e.data.path !== "string" || !e.data.path.startsWith("/")) return;
      const target = new URL(page.current).origin + e.data.path;
      if (e.data.type === "orpheus-preview-page") {
        if (target !== page.current) {
          clearEvidence();
          page.current = target;
          setUrl(target);
          setInput(target);
          write(() => api.previewStart(target));
        }
        setError("");
        setReady(true);
        return;
      }
      if (target !== page.current) return;
      if (e.data.type === "orpheus-preview-element" && e.data.element) {
        const el = e.data.element as PreviewElement;
        setInspecting(false);
        setSelected(el);
        write(() => api.previewReport(el, null));
      } else if (e.data.type === "orpheus-preview-snapshot" && e.data.snapshot) {
        if (e.data.request != null && pending.current?.id !== e.data.request) return;
        const snap: PreviewSnapshot = { ...e.data.snapshot, url: target };
        setSnapshot(snap);
        write(() => api.previewReport(null, snap));
        if (pending.current && pending.current.id === e.data.request) {
          cancelSnapshot();
          toast({ text: copy.captured });
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [iframeSrc, copy]);

  useEffect(() => {
    if (!iframeSrc || ready) return;
    const timer = window.setTimeout(() => setError(copy.unavailable), 6000);
    return () => window.clearTimeout(timer);
  }, [iframeSrc, ready, copy]);

  const toggleInspect = () => {
    setInspecting(!inspecting);
    postToFrame({ kind: "inspect", enabled: !inspecting });
  };

  const takeSnapshot = () => {
    cancelSnapshot();
    setError("");
    const id = ++request.current;
    pending.current = { id, timer: window.setTimeout(() => {
      pending.current = null;
      setError(copy.timeout);
    }, 5000) };
    postToFrame({ kind: "snapshot", request: id });
  };

  const takeScreenshot = async () => {
    const frame = frameRef.current;
    if (busy || !frame) return;
    const current = revision.current;
    setBusy(true);
    try {
      const path = await api.previewScreenshot(url, frame.clientWidth, frame.clientHeight);
      if (revision.current !== current) return;
      if (path) {
        if (agentId) editChat(agentId, (box) => ({ files: [...box.files, path] }));
        toast({ text: agentId ? copy.attached : `${copy.saved} · ${path}` });
      } else {
        toast({ text: copy.fallback });
        takeSnapshot();
      }
    } catch (e) {
      if (revision.current === current) fail(e);
    } finally {
      if (revision.current === current) setBusy(false);
    }
  };

  const changeViewport = (next: Viewport) => {
    if (viewport === next) return;
    clearEvidence();
    postToFrame({ kind: "inspect", enabled: false });
    write(() => api.previewReport(null, null));
    setViewport(next);
  };

  const sendElementToChat = () => {
    if (!selected || !agentId) return;
    const snippet = formatElementForAgent(selected, url, snapshot?.console_errors);
    editChat(agentId, (box) => ({
      draft: box.draft ? `${box.draft.trimEnd()}\n\n${snippet}` : snippet,
    }));
    toast({ text: copy.added });
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div className="row" style={{ padding: "8px 10px", gap: 6, borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
        <form
          className="row"
          style={{ flex: 1, minWidth: 160, gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            navigate(input);
          }}
        >
          <Globe size={14} color="var(--faint)" />
          <input
            aria-label={copy.url}
            className="field"
            style={{ height: 28, flex: 1, fontSize: 12 }}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button type="button" className="btn sm ghost" aria-label={copy.reload} title={copy.reload} onClick={() => navigate(url)}>
            <RotateCw size={13} />
          </button>
          <button type="button" className="btn sm ghost" aria-label={copy.external} title={copy.external} onClick={() => void api.openUrl(url).catch((e) => fail(e))}>
            <ExternalLink size={13} />
          </button>
        </form>
        <div className="row" style={{ gap: 4 }}>
          <button
            type="button"
            className={`btn sm ${inspecting ? "white" : "ghost"}`}
            aria-pressed={inspecting}
            disabled={!ready} aria-label={copy.inspect} title={copy.inspect}
            onClick={toggleInspect}
          >
            <MousePointerClick size={13} />
          </button>
          <button
            type="button"
            className="btn sm ghost"
            disabled={!ready} aria-label={copy.snapshot} title={copy.snapshot}
            onClick={takeSnapshot}
          >
            <ScanText size={13} />
          </button>
          <button
            type="button"
            className="btn sm ghost"
            aria-label={copy.shot} title={copy.fresh}
            disabled={busy || !ready}
            onClick={() => void takeScreenshot()}
          >
            <Camera size={13} />{busy ? "…" : copy.render}
          </button>
        </div>
        <div className="switch" role="group" aria-label={copy.viewport}>
          <button type="button" aria-pressed={viewport === "desktop"} title="Desktop" onClick={() => changeViewport("desktop")}><Monitor size={12} /></button>
          <button type="button" aria-pressed={viewport === "tablet"} title="Tablet (768px)" onClick={() => changeViewport("tablet")}><Tablet size={12} /></button>
          <button type="button" aria-pressed={viewport === "mobile"} title={copy.mobile} onClick={() => changeViewport("mobile")}><Smartphone size={12} /></button>
        </div>
      </div>

      <div className="row" style={{ padding: "4px 10px", flexWrap: "wrap", gap: 6, borderBottom: "1px solid var(--line)", background: "var(--bg)" }}>
        <span className="meta">{copy.ports}</span>
        {PORTS.map((port) => (
          <button
            key={port}
            type="button"
            className="btn sm ghost"
            style={{ height: 22, padding: "0 8px", fontSize: 11 }}
            onClick={() => navigate(`http://127.0.0.1:${port}`)}
          >
            :{port}
          </button>
        ))}
        {snapshot && (
          <span className="meta u-push ell" title={snapshot.title}>
            {copy.summary(snapshot.elements.length, snapshot.console_errors.length)}
          </span>
        )}
        {error && <span role="alert" className="err u-push" style={{ fontSize: 11 }}>{error}</span>}
      </div>

      {selected && (
        <div className="row" style={{ padding: "6px 10px", gap: 8, borderBottom: "1px solid var(--line)", background: "var(--s2)" }}>
          <code className="ell" style={{ fontSize: 11, flex: 1 }} title={selected.selector}>
            &lt;{selected.tag}&gt; {selected.selector} {selected.text ? `· "${selected.text}"` : ""}
          </code>
          {agentId && (
            <button type="button" className="btn sm white" onClick={sendElementToChat}>
              <Send size={12} />
              {copy.send}
            </button>
          )}
          <button type="button" className="btn sm ghost" aria-label={copy.clear} onClick={() => { setSelected(null); write(() => api.previewReport(null, null)); setSnapshot(null); }}>
            <X size={12} />
          </button>
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, overflow: "auto", background: "var(--sunken)", padding: viewport === "desktop" ? 0 : 12 }}>
        {iframeSrc && <iframe
          ref={frameRef}
          onLoad={connect}
          title={copy.url}
          src={iframeSrc}
          style={{
            width: WIDTHS[viewport],
            display: "block", marginInline: "auto", boxSizing: "content-box",
            height: "100%",
            border: 0,
            borderRadius: viewport === "desktop" ? 0 : 10,
            background: "#fff",
          }}
        />}
      </div>
    </div>
  );
}
