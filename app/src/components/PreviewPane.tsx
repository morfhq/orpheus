import { Camera, ExternalLink, Globe, Monitor, MousePointerClick, RotateCw, ScanText, Send, Smartphone, Tablet, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type PreviewElement, type PreviewSnapshot } from "../lib/ipc";
import { useApp } from "../store/app";

type Viewport = "desktop" | "tablet" | "mobile";
const PORTS = [3000, 5173, 1420, 8080];
const WIDTHS: Record<Viewport, string> = { desktop: "100%", tablet: "768px", mobile: "390px" };

export function sanitizeLocalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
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
export function PreviewPane({ agentId }: { agentId?: string }) {
  const { fail, toast, editChat } = useApp.getState();
  const [input, setInput] = useState("http://127.0.0.1:5173");
  const [url, setUrl] = useState("http://127.0.0.1:5173");
  const [iframeSrc, setIframeSrc] = useState("http://127.0.0.1:5173");
  const [nonce, setNonce] = useState(0);
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [error, setError] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [selected, setSelected] = useState<PreviewElement | null>(null);
  const [snapshot, setSnapshot] = useState<PreviewSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const postToFrame = (payload: Record<string, unknown>) => {
    frameRef.current?.contentWindow?.postMessage({ type: "orpheus-preview-cmd", ...payload }, "*");
  };

  const startProxy = async (valid: string) => {
    setUrl(valid);
    setNonce((n) => n + 1);
    try {
      const state = await api.previewStart(valid);
      setIframeSrc(state.proxy_url ?? valid);
    } catch {
      setIframeSrc(valid);
    }
  };

  useEffect(() => {
    void startProxy("http://127.0.0.1:5173");
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== "object") return;
      if (e.data.type === "orpheus-preview-element" && e.data.element) {
        const el = e.data.element as PreviewElement;
        setInspecting(false);
        setSelected(el);
        void api.previewReport(el, null).catch(() => {});
      } else if (e.data.type === "orpheus-preview-snapshot" && e.data.snapshot) {
        const snap = e.data.snapshot as PreviewSnapshot;
        setSnapshot(snap);
        void api.previewReport(null, snap).catch(() => {});
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      api.previewPollCommands()
        .then((cmds) => {
          for (const cmd of cmds) {
            if (cmd.kind === "navigate" && cmd.url) {
              const valid = sanitizeLocalUrl(cmd.url);
              if (valid) {
                setInput(valid);
                void startProxy(valid);
              }
            } else {
              postToFrame({ kind: cmd.kind, selector: cmd.selector, value: cmd.value });
            }
          }
        })
        .catch(() => {});
    }, 800);
    return () => clearInterval(timer);
  }, []);

  const navigate = (raw: string) => {
    const valid = sanitizeLocalUrl(raw);
    if (!valid) {
      setError("Only local dev servers (localhost / 127.0.0.1) can be embedded.");
      return;
    }
    setError("");
    setInput(valid);
    setInspecting(false);
    void startProxy(valid);
  };

  const toggleInspect = () => {
    const next = !inspecting;
    setInspecting(next);
    postToFrame({ kind: "inspect", enabled: next });
  };

  const takeSnapshot = () => {
    postToFrame({ kind: "snapshot" });
    toast({ text: "Requested DOM & console snapshot" });
  };

  const takeScreenshot = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const path = await api.previewScreenshot(url);
      if (path) {
        if (agentId) {
          editChat(agentId, (box) => ({ files: [...box.files, path] }));
        }
        toast({ text: agentId ? "Screenshot attached to chat" : `Screenshot saved: ${path}` });
      } else {
        postToFrame({ kind: "snapshot" });
        toast({ text: "No headless Chromium found — captured DOM snapshot instead" });
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const sendElementToChat = () => {
    if (!selected || !agentId) return;
    const snippet = formatElementForAgent(selected, url, snapshot?.console_errors);
    editChat(agentId, (box) => ({
      draft: box.draft ? `${box.draft.trimEnd()}\n\n${snippet}` : snippet,
    }));
    toast({ text: `Added ${selected.selector} to chat draft` });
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
            aria-label="Preview URL"
            className="field mono"
            style={{ height: 28, flex: 1, fontSize: 12 }}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button type="button" className="btn sm ghost" aria-label="Reload preview" title="Reload" onClick={() => setNonce((n) => n + 1)}>
            <RotateCw size={13} />
          </button>
          <button type="button" className="btn sm ghost" aria-label="Open in external browser" title="Open in browser" onClick={() => void api.openUrl(url).catch((e) => fail(e))}>
            <ExternalLink size={13} />
          </button>
        </form>
        <div className="row" style={{ gap: 4 }}>
          <button
            type="button"
            className={`btn sm ${inspecting ? "white" : "ghost"}`}
            aria-pressed={inspecting}
            aria-label="Select element"
            title="Pick an element in the preview"
            onClick={toggleInspect}
          >
            <MousePointerClick size={13} />
          </button>
          <button
            type="button"
            className="btn sm ghost"
            aria-label="Capture DOM snapshot"
            title="Capture DOM & console snapshot"
            onClick={takeSnapshot}
          >
            <ScanText size={13} />
          </button>
          <button
            type="button"
            className="btn sm ghost"
            aria-label="Take screenshot"
            title="Capture PNG screenshot"
            disabled={busy}
            onClick={() => void takeScreenshot()}
          >
            <Camera size={13} />
          </button>
        </div>
        <div className="switch" role="group" aria-label="Viewport size">
          <button type="button" aria-pressed={viewport === "desktop"} title="Desktop" onClick={() => setViewport("desktop")}><Monitor size={12} /></button>
          <button type="button" aria-pressed={viewport === "tablet"} title="Tablet (768px)" onClick={() => setViewport("tablet")}><Tablet size={12} /></button>
          <button type="button" aria-pressed={viewport === "mobile"} title="Mobile (390px)" onClick={() => setViewport("mobile")}><Smartphone size={12} /></button>
        </div>
      </div>

      <div className="row" style={{ padding: "4px 10px", gap: 6, borderBottom: "1px solid var(--line)", background: "var(--bg)" }}>
        <span className="meta">Ports:</span>
        {PORTS.map((port) => (
          <button
            key={port}
            type="button"
            className="btn sm ghost mono"
            style={{ height: 22, padding: "0 8px", fontSize: 11 }}
            onClick={() => navigate(`http://127.0.0.1:${port}`)}
          >
            :{port}
          </button>
        ))}
        {snapshot && (
          <span className="meta u-push ell" title={snapshot.title}>
            {snapshot.elements.length} interactive · {snapshot.console_errors.length} errors
          </span>
        )}
        {error && <span className="err u-push" style={{ fontSize: 11 }}>{error}</span>}
      </div>

      {selected && (
        <div className="row" style={{ padding: "6px 10px", gap: 8, borderBottom: "1px solid var(--line)", background: "var(--s2)" }}>
          <code className="mono ell" style={{ fontSize: 11, flex: 1 }} title={selected.selector}>
            &lt;{selected.tag}&gt; {selected.selector} {selected.text ? `· "${selected.text}"` : ""}
          </code>
          {agentId && (
            <button type="button" className="btn sm white" onClick={sendElementToChat}>
              <Send size={12} />
              Send to chat
            </button>
          )}
          <button type="button" className="btn sm ghost" aria-label="Clear selection" onClick={() => setSelected(null)}>
            <X size={12} />
          </button>
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", justifyContent: "center", background: "#050505", padding: viewport === "desktop" ? 0 : 12 }}>
        <iframe
          ref={frameRef}
          key={`${iframeSrc}:${nonce}`}
          title="Dev server preview"
          src={iframeSrc}
          style={{
            width: WIDTHS[viewport],
            maxWidth: "100%",
            height: "100%",
            border: viewport === "desktop" ? 0 : "1px solid var(--line2)",
            borderRadius: viewport === "desktop" ? 0 : 10,
            background: "#fff",
          }}
        />
      </div>
    </div>
  );
}
