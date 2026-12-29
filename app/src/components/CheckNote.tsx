import { useT } from "../i18n/useT";
import type { Agent } from "../lib/ipc";

/** How the project's check went, with what it printed on demand. Never amber. */
export function CheckNote({ agent, output }: { agent: Agent; output?: boolean }) {
  const t = useT();
  const check = agent.check;
  if (!check) return null;
  const tone = { running: "meta", passed: "meta u-done", failed: "err", timed_out: "err", untrusted: "meta" }[check.state];
  const label = <span className={tone} title={check.state === "untrusted" ? t.check.untrustedHint : undefined}>{t.check[check.state]}</span>;
  if (!output || !check.output) return label;
  return (
    <details className="lift" style={{ minWidth: 0 }}>
      <summary>{label} <span className="meta">{t.check.output}</span></summary>
      <pre className="cmd" style={{ maxHeight: 200, overflow: "auto" }}>{check.output}</pre>
    </details>
  );
}
