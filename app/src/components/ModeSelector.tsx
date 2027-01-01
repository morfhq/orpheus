import type { AgentKind } from "../lib/ipc";
import { Check, Shield } from "lucide-react";
import { Popover } from "./Popover";

export type PermissionMode = "default" | "accept-edits" | "auto" | "plan";

const MODES: { id: PermissionMode; label: string; hint: string }[] = [
  { id: "default", label: "Supervised", hint: "Ask before edits and commands" },
  { id: "accept-edits", label: "Accept edits", hint: "Auto-approve file edits, ask for shell" },
  { id: "auto", label: "Full access", hint: "Auto-approve tools in this worktree" },
  { id: "plan", label: "Plan", hint: "Draft a plan before editing files" },
];

export function modesFor(kind: AgentKind) {
  if (kind === "shell") return [];
  if (kind === "codex") return [
    { id: "default" as const, label: "Read only", hint: "Read-only sandbox with approval on request" },
    { id: "accept-edits" as const, label: "Workspace write", hint: "Allow workspace writes with approval on request" },
    { id: "auto" as const, label: "Automatic", hint: "Workspace writes without approval prompts" },
  ];
  if (kind === "opencode") return [
    { id: "default" as const, label: "CLI default", hint: "Follow OpenCode permissions" },
    { id: "auto" as const, label: "Automatic", hint: "Use OpenCode auto mode" },
  ];
  return MODES;
}

export function ModeSelector({ kind, value, onPick, disabled }: {
  kind: AgentKind;
  value: string | null | undefined;
  onPick: (mode: PermissionMode) => void;
  disabled?: boolean;
}) {
  const modes = modesFor(kind);
  const current = modes.find((m) => m.id === (value ?? "default")) ?? modes[0];
  if (disabled || !current) return null;
  return (
    <Popover
      label="Execution mode"
      width={300}
      className="pick quiet"
      chip={
        <>
          <Shield size={13} />
          <span>{current.label}</span>
        </>
      }
    >
      {(close) => (
        <div className="popbody">
          <span className="pophead">Execution mode</span>
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              data-item
              className="item tall"
              aria-pressed={current.id === m.id}
              onClick={() => {
                onPick(m.id);
                close();
              }}
            >
              <span className="stack">
                <span>{m.label}</span>
                <span className="meta">{m.hint}</span>
              </span>
              {current.id === m.id && <Check size={14} className="tick" />}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}
