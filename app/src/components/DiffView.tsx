import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api, type FileStat } from "../lib/ipc";
import { SourceControl } from "./SourceControl";
import { ConfirmDialog } from "./ConfirmDialog";
import { EditorIcon } from "./EditorIcon";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { type Comment, formatReview, parsePatch, sameLine } from "../store/board";
import { nextUnviewed, splitPatch, stillViewed } from "../store/queue";
import { acted } from "../store/queueState";

const CLASS = { add: "a", del: "d", hunk: "h", context: "" };

const sum = (files: FileStat[], key: "added" | "removed") => files.reduce((total, f) => total + f[key], 0);

export function DiffView({ id }: { id: string }) {
  const agent = useApp((s) => s.agents[id]);
  const [revision,refresh]=useState(0);
  return <>{agent && <SourceControl key={id} agent={agent} refresh={()=>refresh(n=>n+1)}/>}<WorkingDiff id={id} revision={revision}/></>;
}

function WorkingDiff({id,revision}:{id:string;revision:number}){
  const t = useT();
  const fail = useApp((s) => s.fail);
  // The state too: a turn can change a file and keep the counts.
  const stamp = useApp((s) => `${s.agents[id]?.added}:${s.agents[id]?.removed}:${s.agents[id]?.state_since}`);
  const [diff, setDiff] = useState<{ files: FileStat[]; patch: string }>();
  const [selected, setSelected] = useState<string>();
  /** The line being commented. */
  const [editing, setEditing] = useState<string>();
  const [listed, setListed] = useState(true);
  const comments = useApp(useShallow((s) => s.reviews[id] ?? []));
  const comment = useApp((s) => s.comment);
  const parsed = useMemo(() => parsePatch(diff?.patch ?? ""), [diff]);

  const viewed = useApp((s) => s.viewed[id]);
  const setViewed = useApp((s) => s.setViewed);
  const patches = useMemo(() => splitPatch(diff?.patch ?? ""), [diff]);
  // A file whose diff changed is to be viewed again.
  const seen = useMemo(() => stillViewed(viewed ?? {}, patches), [viewed, patches]);
  useEffect(() => {
    if (diff && viewed && Object.keys(seen).length !== Object.keys(viewed).length) setViewed(id, seen);
  }, [diff, viewed, seen, id, setViewed]);

  const current = diff?.files.find((f) => f.path === selected)?.path ?? diff?.files[0]?.path;
  const row = useRef<HTMLButtonElement>(null);
  // Braces: scrollIntoView may return a promise, which React would take for the clean-up.
  useEffect(() => {
    row.current?.scrollIntoView({ block: "nearest" });
  }, [current, listed]);
  const select = (path: string) => (setSelected(path), setEditing(undefined));
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const target = e.target as HTMLElement;
    // In a field or the terminal they are letters.
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!diff || !current || useApp.getState().modal || document.querySelector(".scrim")) return;
    const paths = diff.files.map((f) => f.path);
    const at = paths.indexOf(current);
    if (e.key === "j") select(paths[Math.min(at + 1, paths.length - 1)]);
    else if (e.key === "k") select(paths[Math.max(at - 1, 0)]);
    else if (e.key === "v" && !e.repeat) {
      const next = { ...seen };
      if (current in next) delete next[current];
      else next[current] = patches.get(current) ?? "";
      setViewed(id, next);
      select(nextUnviewed(paths, next, current));
    } else return;
    e.preventDefault();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    let stale = false;
    Promise.all([api.diffStats(id), api.diffPatch(id)])
      .then(([files, patch]) => !stale && setDiff({ files, patch }))
      .catch((e) => fail(e, texts().diff.readFailed));
    return () => {
      stale = true;
    };
  }, [id, stamp, fail, revision]);

  if (!diff) return <p className="meta" style={{ padding: 16, flex: 1 }}>{t.common.loading}</p>;
  if (diff.files.length === 0) return <p className="meta" style={{ padding: 16, flex: 1 }}>{t.diff.noChanges}</p>;
  const file = diff.files.find((f) => f.path === selected) ?? diff.files[0];

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div className="filelist">
        <button className="row" style={{ flex: "none", height: 26, padding: "0 10px", fontSize: 12 }} aria-expanded={listed} onClick={() => setListed(!listed)}>
          {listed ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {t.race.files(diff.files.length)}
          <span>
            <span className="u-done">+{sum(diff.files, "added")}</span> <span className="u-del">−{sum(diff.files, "removed")}</span>
          </span>
          <span className="meta u-push u-nowrap" title={t.diff.keys}>{t.diff.viewed(diff.files.filter((f) => f.path in seen).length, diff.files.length)}</span>
        </button>
        {listed &&
          diff.files.map((f) => {
            const noted = comments.filter((c) => c.path === f.path).length;
            return (
              <button key={f.path} ref={f.path === file.path ? row : undefined} title={f.path} className={`file ${f.path === file.path ? "on" : ""}`} onClick={() => select(f.path)}>
                {f.path in seen && <Check size={13} color="var(--done)" style={{ flex: "none" }} aria-label={t.diff.viewedFile} />}
                <span className="ell path">
                  <bdi dir="ltr">{f.path}</bdi>
                </span>
                <span className="u-push u-nowrap">
                  {noted > 0 && <span style={{ color: "var(--turn)", marginRight: 8 }}>{noted} ✎</span>}
                  <span className="u-done">+{f.added}</span> <span className="u-del">−{f.removed}</span>
                </span>
              </button>
            );
          })}
      </div>
      <div key={file.path} style={{ flex: 1, minHeight: 0, overflow: "auto", background: "var(--sunken)", padding: "4px 0" }}>
        <div className="row" style={{ padding: "8px 12px", gap: 8 }}>
          <span className="meta u-fill" style={{ overflowWrap: "anywhere" }}>{file.path}</span>
          <button
            type="button"
            className="btn sm ghost"
            title={t.fileEditor.diffOpen}
            onClick={() => useApp.getState().openInBuiltInEditor(id, file.path)}
          >
            <EditorIcon id="zed" size={13} />
            {t.openIn.button}
          </button>
        </div>
        {(parsed.get(file.path) ?? []).map((line, i) => {
          if (line.kind === "hunk") {
            return (
              <div key={i} className="dl h">
                <span /><span /><span>{line.text}</span>
              </div>
            );
          }
          const removed = line.kind === "del";
          const at = { path: file.path, line: Number(removed ? line.old : line.new), removed };
          const note = comments.find((c) => sameLine(c, at));
          const key = `${removed}:${at.line}`;
          const open = editing === key;
          return (
            <Fragment key={key}>
              <div className={`dl ${CLASS[line.kind]}`}>
                <button className="gutter" aria-label={t.diff.commentOnLine(at.line)} title={t.diff.commentOnThisLine} onClick={() => setEditing(key)}>
                  <span>{line.old}</span>
                  <span>{line.new}</span>
                </button>
                <span className="code">{line.text}</span>
              </div>
              {open ? (
                <Editor
                  initial={note?.text ?? ""}
                  onCancel={() => setEditing(undefined)}
                  onSave={(text) => (comment(id, { ...at, code: line.text, text }), setEditing(undefined))}
                />
              ) : (
                note && (
                  <div className="note">
                    <span>{note.text}</span>
                    <div className="row">
                      <button className="btn sm ghost" onClick={() => setEditing(key)}>{t.common.edit}</button>
                      <button className="btn sm ghost" onClick={() => comment(id, { ...note, text: "" })}>{t.common.delete}</button>
                    </div>
                  </div>
                )
              )}
            </Fragment>
          );
        })}
      </div>
      {comments.length > 0 && <Review id={id} comments={comments} />}
    </div>
  );
}

function Editor({ initial, onSave, onCancel }: { initial: string; onSave: (text: string) => void; onCancel: () => void }) {
  const t = useT();
  const [text, setText] = useState(initial);
  return (
    <div className="note">
      <textarea
        aria-label={t.diff.comment}
        className="field"
        autoFocus
        data-draft=""
        value={text}
        placeholder={t.diff.placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          else if (e.key === "Enter" && e.ctrlKey) onSave(text);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <div className="row">
        <button className="btn sm white" onClick={() => onSave(text)}>{t.common.save}<span className="kbd">Ctrl Enter</span></button>
        <button className="btn sm ghost" onClick={onCancel}>{t.common.cancel}</button>
      </div>
    </div>
  );
}

/** Sends the pending comments to the agent as one instruction. */
function Review({ id, comments }: { id: string; comments: Comment[] }) {
  const t = useT();
  const state = useApp((s) => s.agents[id]?.state);
  const { fail, toast } = useApp.getState();
  const [busy, setBusy] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  // With a dialog open the text would be taken as its answer.
  const blocked = state === "exited" ? t.diff.resumeToSend : state === "needs_you" ? t.diff.answerFirst : "";

  const clear = () => useApp.setState((s) => ({ reviews: { ...s.reviews, [id]: [] } }));

  const send = () => {
    setBusy(true);
    api
      .instruct(id, formatReview(comments))
      .then(() => {
        clear();
        toast({ text: texts().diff.sent });
        acted(id);
      })
      .catch((e) => fail(e, texts().diff.notSent))
      .finally(() => setBusy(false));
  };

  return (
    <div className="banner" style={{ borderBottom: 0, borderTop: "1px solid var(--line)" }}>
      <strong className="u-bold">{t.diff.comments(comments.length)}</strong>
      {blocked && <span className="meta">{blocked}</span>}
      <span className="u-push"/>
      <button className="btn sm ghost" onClick={() => setDiscarding(true)}>{t.diff.discardAll}</button>
      {discarding && (
        <ConfirmDialog
          title={t.diff.discardTitle(comments.length)}
          hint={t.diff.discardHint}
          action={t.diff.discardAll}
          onClose={() => setDiscarding(false)}
          onConfirm={() => (setDiscarding(false), clear())}
        />
      )}
      <button className="btn sm white" disabled={busy || !!blocked} onClick={send}>{t.diff.sendToAgent}</button>
    </div>
  );
}
