import { Check, Shield } from "lucide-react";
import { Popover } from "./Popover";

export type PermissionMode = "default" | "accept-edits" | "auto" | "plan";

const MODES: { id: PermissionMode; label: string; hint: string }[] = [
  { id: "default", label: "Supervised", hint: "Ask before edits and commands" },
  { id: "accept-edits", label: "Accept edits", hint: "Auto-approve file edits, ask for shell" },
  { id: "auto", label: "Full access", hint: "Auto-approve tools in this worktree" },
  { id: "plan", label: "Plan", hint: "Draft a plan before editing files" },
];

export function ModeSelector({ value, onPick, disabled }: {
  value: string | null | undefined;
  onPick: (mode: PermissionMode) => void;
  disabled?: boolean;
}) {
  const current = MODES.find((m) => m.id === value) ?? MODES[0];
  if (disabled) return null;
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
          {MODES.map((m) => (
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
