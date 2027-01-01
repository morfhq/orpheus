import { ExternalLink, Globe, Monitor, RotateCw, Smartphone, Tablet } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/ipc";
import { useApp } from "../store/app";

type Viewport = "desktop" | "tablet" | "mobile";
const PORTS = [3000, 5173, 1420, 8080];
const WIDTHS: Record<Viewport, string> = { desktop: "100%", tablet: "768px", mobile: "390px" };

function sanitizeLocalUrl(raw: string): string | null {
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

/**
 * Embedded localhost browser preview inside the split right-hand pane,
 * scoped to local loopback dev servers (`127.0.0.1` / `localhost`).
 */
export function PreviewPane() {
  const fail = useApp((s) => s.fail);
  const [input, setInput] = useState("http://127.0.0.1:5173");
  const [url, setUrl] = useState("http://127.0.0.1:5173");
  const [nonce, setNonce] = useState(0);
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [error, setError] = useState("");

  const navigate = (raw: string) => {
    const valid = sanitizeLocalUrl(raw);
    if (!valid) {
      setError("Only local dev servers (localhost / 127.0.0.1) can be embedded.");
      return;
    }
    setError("");
    setInput(valid);
    setUrl(valid);
    setNonce((n) => n + 1);
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div className="row" style={{ padding: "8px 10px", gap: 6, borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
        <form
          className="row"
          style={{ flex: 1, minWidth: 180, gap: 6 }}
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
        {error && <span className="err u-push" style={{ fontSize: 11 }}>{error}</span>}
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", justifyContent: "center", background: "#050505", padding: viewport === "desktop" ? 0 : 12 }}>
        <iframe
          key={`${url}:${nonce}`}
          title="Dev server preview"
          src={url}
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
