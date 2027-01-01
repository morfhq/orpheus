import { useT } from "../i18n/useT";
import { useNow } from "../lib/useNow";
import { useApp } from "../store/app";
import { clock, limitWarnings, usageLabel } from "../store/board";

/** The plan window closest to stopping the agents, from any screen. */
export function LimitChip() {
  const t = useT();
  const settings = useApp(s => s.settings);
  const usage = useApp((s) => s.usage);
  const now = useNow(30_000);
  const warnings = limitWarnings(usage, now);
  if (!warnings.length) return null;
  const describe = ({ provider, account, window: w }: (typeof warnings)[number]) =>
    `${usageLabel(settings, provider, account)} ${w.label} ${Math.floor(w.used_percent)}%${w.resets_at === null ? "" : ` · ${t.limits.resets(clock(w.resets_at, now))}`}`;
  const [{ provider, account, window: w, state }] = warnings;

  return (
    <button className={`limitchip ${state}`} title={warnings.map(describe).join("\n")} onClick={() => useApp.getState().open({ name: "spend" })}>
      <span className="row" style={{ gap: 6 }}>
        <span className="ell">{usageLabel(settings, provider, account)} · {w.label}</span>
        <span className="u-push">{Math.floor(w.used_percent)}%</span>
      </span>
      <span className="row meta" style={{ gap: 6 }}>
        <span className="ell">{w.resets_at === null ? t.limits.unknownReset : t.limits.resets(clock(w.resets_at, now))}</span>
        {warnings.length > 1 && <span className="u-push">+{warnings.length - 1}</span>}
      </span>
    </button>
  );
}
