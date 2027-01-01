import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { useT } from "../i18n/useT";
import { type DiffLine, parsePatch } from "../store/board";

const CLASS: Record<DiffLine["kind"], string> = { add: "a", del: "d", hunk: "h", context: "" };

export interface LineAt {
  path: string;
  line: number;
  old: boolean;
}

/** A patch file by file, with something under any of its lines. */
export function PatchView({ patch, under, onLine }: { patch: string; under: (at: LineAt) => ReactNode; onLine?: (at: LineAt) => void }) {
  const t = useT();
  const files = useMemo(() => [...parsePatch(patch)], [patch]);
  const [closed, setClosed] = useState<string[]>([]);
  return (
    <>
      {files.map(([path, lines]) => {
        const open = !closed.includes(path);
        return (
          <section key={path} className="patchfile">
            <button type="button" className="row" aria-expanded={open} onClick={() => setClosed(open ? [...closed, path] : closed.filter((p) => p !== path))}>
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span className="ell u-fill">{path}</span>
              <span className="u-done">+{lines.filter((l) => l.kind === "add").length}</span>
              <span className="u-del">−{lines.filter((l) => l.kind === "del").length}</span>
            </button>
            {open && lines.map((line, i) => {
              if (line.kind === "hunk") return <div key={i} className="dl h"><span /><span /><span>{line.text}</span></div>;
              const old = line.kind === "del";
              const at = { path, line: Number(old ? line.old : line.new), old };
              return (
                <Fragment key={i}>
                  <div className={`dl ${CLASS[line.kind]}`}>
                    <button type="button" className="gutter" disabled={!onLine} aria-label={t.diff.commentOnLine(at.line)} onClick={() => onLine?.(at)}>
                      <span>{line.old}</span>
                      <span>{line.new}</span>
                    </button>
                    <span className="code">{line.text}</span>
                  </div>
                  {under(at)}
                </Fragment>
              );
            })}
          </section>
        );
      })}
    </>
  );
}
