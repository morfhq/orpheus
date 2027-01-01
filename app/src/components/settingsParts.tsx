import type { ReactNode } from "react";
import { useT } from "../i18n/useT";
import { Switch } from "./ui";

export function Card({ children }: { children: ReactNode }) {
  return <div className="setcard">{children}</div>;
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <span style={{ fontWeight: 600, fontSize: 13 }}>{title}</span>
      {children}
    </div>
  );
}

/** One setting: title and description on the left, its controls on the right (or under, when `stack`). */
export function Item({ id, hit, title, desc, stack, children }: { id?: string; hit?: string | null; title: string; desc?: string; stack?: boolean; children?: ReactNode }) {
  return (
    <div className="setitem">
      <div className={`setrow ${stack ? "stack" : ""}`} data-setting={id} data-hit={id && id === hit ? "" : undefined}>
        <div className="settext">
          <span style={{ fontWeight: 500 }}>{title}</span>
          {desc && <span className="hint" style={{ fontSize: 12, color: "var(--muted)" }}>{desc}</span>}
        </div>
        {children && <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>{children}</div>}
      </div>
    </div>
  );
}

export function Option({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className={`opt ${on ? "on" : ""}`} aria-pressed={on} onClick={onClick}>{children}</button>;
}

export function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  const t = useT();
  return (
    <Switch on={on} label={label} onClick={onClick}>{on ? t.settings.on : t.settings.off}</Switch>
  );
}
