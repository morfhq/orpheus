import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import type { AgentKind } from "../lib/ipc";
import { Check, Shield } from "lucide-react";
import { Popover } from "./Popover";

export type PermissionMode = "default" | "accept-edits" | "auto" | "plan";

export function modesFor(kind: AgentKind, copy = texts().execution) {
  const cli = { id: "default" as const, label: copy.cliDefault, hint: copy.cliHint };
  const automatic = { id: "auto" as const, label: copy.automatic, hint: copy.autoHint };
  if (kind === "shell") return [];
  if (kind === "codex") return [
    { id: "default" as const, label: copy.readOnly, hint: copy.readOnlyHint },
    { id: "accept-edits" as const, label: copy.workspace, hint: copy.workspaceHint },
    { ...automatic, hint: copy.automaticHint },
  ];
  if (kind === "opencode") return [cli, automatic];
  return [
    kind === "antigravity" ? cli : { id: "default" as const, label: copy.supervised, hint: copy.supervisedHint },
    { id: "accept-edits" as const, label: copy.accept, hint: copy.acceptHint },
    kind === "antigravity" ? automatic : { ...automatic, label: copy.full, hint: copy.fullHint },
    { id: "plan" as const, label: copy.plan, hint: copy.planHint },
  ];
}

export function modeLabel(kind: AgentKind, value: string | null | undefined, copy = texts().execution) {
  return modesFor(kind, copy).find((mode) => mode.id === value)?.label ?? copy.cliDefault;
}

export function ModeSelector({ kind, value, onPick, disabled }: {
  kind: AgentKind;
  value: string | null | undefined;
  onPick: (mode: PermissionMode) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const modes = modesFor(kind, t.execution);
  if (disabled || !modes.length) return null;
  return (
    <Popover
      label={t.execution.execution}
      width={300}
      className="pick quiet"
      chip={
        <>
          <Shield size={13} />
          <span>{modeLabel(kind, value, t.execution)}</span>
        </>
      }
    >
      {(close) => (
        <div className="popbody">
          <span className="pophead">{t.execution.execution}</span>
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              data-item
              className="item tall"
              aria-pressed={value === m.id}
              onClick={() => {
                onPick(m.id);
                close();
              }}
            >
              <span className="stack">
                <span>{m.label}</span>
                <span className="meta">{m.hint}</span>
              </span>
              {value === m.id && <Check size={14} className="tick" />}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}
