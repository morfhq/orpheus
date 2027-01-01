import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { renderSVG } from "uqr";
import { useT } from "../i18n/useT";
import type { WebLink } from "../lib/ipc";
import { useApp } from "../store/app";

/** A link to open elsewhere: as a code for a camera and as text. */
export function LinkBox({ link }: { link: WebLink }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(link.url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch((e) => useApp.getState().fail(e));
  return (
    <div className="row" style={{ gap: 14, alignItems: "flex-start" }}>
      <img width={148} height={148} style={{ borderRadius: 8, flex: "none" }} alt={t.web.code} src={`data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(link.url, { border: 2 }))}`} />
      <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0, alignItems: "flex-start" }}>
        <code className="pathbox" style={{ overflowWrap: "anywhere", whiteSpace: "normal", height: "auto" }}>{link.url}</code>
        <button type="button" className="btn sm" onClick={copy}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? t.maintenance.copied : t.maintenance.copy}</button>
        <span className="meta">{t.web.until(new Date(link.expires).toLocaleString([], { dateStyle: "short", timeStyle: "short" }))}</span>
      </div>
    </div>
  );
}
