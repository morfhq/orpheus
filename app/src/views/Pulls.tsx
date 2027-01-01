import { ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Markdown } from "../components/Markdown";
import { type LineAt, PatchView } from "../components/PatchView";
import { Popover } from "../components/Popover";
import { t as texts } from "../i18n";
import { useT } from "../i18n/useT";
import { api, type MergeMethod, type ProjectRepo, type Pull, type PullDetail, type PullDraft, type PullFilter, type PullThread, type Verdict } from "../lib/ipc";
import { useProjectName } from "../lib/useProjectName";
import { useApp } from "../store/app";
import { elapsed, scratch } from "../store/board";

const FILTERS: PullFilter[] = ["open", "review", "mine", "closed"];
const METHODS: MergeMethod[] = ["squash", "merge", "rebase"];
const DOT: Record<string, string> = { approved: "done", changes_requested: "turn", review_required: "idle" };

const ago = (at: string) => elapsed(Date.parse(at), Date.now());
const sameLine = (a: LineAt, b: { path: string; line: number | null; old: boolean }) => a.path === b.path && a.line === b.line && a.old === b.old;

/** The pull requests of a repository, whoever opened them. */
export function PullsView() {
  const t = useT();
  const pname = useProjectName();
  const projects = useApp((s) => s.projects).filter((p) => p !== scratch.path);
  const filtered = useApp((s) => s.filter);
  const fail = useApp((s) => s.fail);
  const [project, setProject] = useState(() => (filtered && projects.includes(filtered) ? filtered : projects.at(-1) ?? ""));
  const [repos, setRepos] = useState<ProjectRepo[]>([]);
  const [dir, setDir] = useState(project);
  const [filter, setFilter] = useState<PullFilter>("open");
  const [search, setSearch] = useState("");
  const [pulls, setPulls] = useState<Pull[]>();
  const [error, setError] = useState("");
  const [number, setNumber] = useState<number>();
  const [round, setRound] = useState(0);

  useEffect(() => {
    let stale = false;
    setDir(project);
    setRepos([]);
    if (project) api.projectRepos(project).then((list) => {
      if (stale || !list?.length) return;
      setRepos(list);
      // A folder that only holds repositories has no pull requests of its own.
      if (list.some((r) => !r.added)) setDir(list[0].path);
    }).catch(() => {});
    return () => {
      stale = true;
    };
  }, [project]);
  useEffect(() => setNumber(undefined), [dir]);
  useEffect(() => {
    if (!dir) return;
    let stale = false;
    setPulls(undefined);
    setError("");
    const timer = setTimeout(
      () => api.pulls(dir, filter, search).then((list) => !stale && setPulls(list)).catch((e) => !stale && setError(String(e))),
      search ? 350 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [dir, filter, search, round]);

  const own = !repos.some((r) => !r.added);
  return (
    <main className="shell">
      <header className="top">
        <h1>{t.pulls.title}</h1>
        <select className="field" aria-label={t.newTask.project} value={project} onChange={(e) => setProject(e.target.value)}>
          {projects.map((p) => <option key={p} value={p}>{pname(p)}</option>)}
        </select>
        {repos.length > 0 && (
          <select className="field" aria-label={t.repos.one} value={dir} onChange={(e) => setDir(e.target.value)}>
            {own && <option value={project}>{t.repos.main}</option>}
            {repos.map((r) => <option key={r.path} value={r.path}>{r.name}</option>)}
          </select>
        )}
        <span className="u-push" />
        <button className="btn sm ghost" aria-label={t.info.refresh} title={t.info.refresh} onClick={() => setRound((n) => n + 1)}><RefreshCw size={14} /></button>
      </header>
      <div className="pulls">
        <div className="pulls-list">
          <input className="field" aria-label={t.pulls.search} placeholder={t.pulls.search} value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="switch" role="group" aria-label={t.pulls.show}>
            {FILTERS.map((f) => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{t.pulls.filters[f]}</button>)}
          </div>
          {error ? <p className="err" style={{ whiteSpace: "pre-wrap" }}>{error}</p>
            : !dir ? <p className="meta">{t.newTask.chooseProjectFirst}</p>
            : !pulls ? <p className="meta">{t.newTask.askingGitHub}</p>
            : pulls.length === 0 ? <p className="meta">{t.pulls.none}</p>
            : pulls.map((p) => (
              <button key={p.number} className={`pull ${p.number === number ? "on" : ""}`} aria-current={p.number === number || undefined} onClick={() => setNumber(p.number)}>
                <span className="row"><span className={`dot ${DOT[p.decision] ?? "idle"}`} /><span className="ell">{p.title}</span></span>
                <span className="meta ell">#{p.number} · {p.author} · {ago(p.updated)}{p.draft && ` · ${t.pr.draft}`}</span>
              </button>
            ))}
        </div>
        {number && dir ? <PullPane key={`${dir}#${number}#${round}`} project={project} dir={dir} number={number} onChanged={() => setRound((n) => n + 1)} fail={fail} />
          : <div className="pulls-empty meta">{pulls?.length ? t.pulls.pick : ""}</div>}
      </div>
    </main>
  );
}

function PullPane({ project, dir, number, onChanged, fail }: { project: string; dir: string; number: number; onChanged: () => void; fail: (e: unknown, title?: string) => void }) {
  const t = useT();
  const [pull, setPull] = useState<PullDetail>();
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"talk" | "files">("talk");
  const [drafts, setDrafts] = useState<PullDraft[]>([]);
  const [editing, setEditing] = useState<LineAt>();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api.pull(dir, number).then(setPull).catch((e) => setError(String(e)));
  useEffect(() => void load(), [dir, number]);

  if (error) return <div className="pulls-empty err" style={{ whiteSpace: "pre-wrap" }}>{error}</div>;
  if (!pull) return <div className="pulls-empty meta">{t.newTask.askingGitHub}</div>;

  const act = async (work: () => Promise<unknown>, done?: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      done?.();
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const review = (verdict: Verdict) =>
    act(() => api.reviewPull(dir, number, pull.commit, verdict, body, drafts), () => {
      setDrafts([]);
      setBody("");
      useApp.getState().toast({ text: texts().pulls.sent });
    });
  const merge = (method: MergeMethod) =>
    useApp.setState({ ask: { title: texts().pulls.mergeTitle(number, pull.base), action: texts().merge.methods[method], run: () => void act(() => api.mergePull(dir, number, pull.commit, method), onChanged) } });
  const work = async () => {
    try {
      // A repository inside a project takes the task as a project of its own.
      const target = dir === project ? project : await api.addProject(dir);
      if (target !== project) useApp.setState({ projects: await api.projects() });
      useApp.setState({ newTaskPull: { dir: target, number, title: pull.title }, filter: target, modal: "new" });
    } catch (e) {
      fail(e);
    }
  };
  const talk = (thread: PullThread) => (
    <ThreadTalk thread={thread} busy={busy}
      reply={(text) => act(() => api.replyPull(dir, number, thread.comments[0].id, text))}
      resolve={() => act(() => api.resolvePull(dir, thread.id, true))} />
  );
  const threads = pull.threads.filter((th) => !th.resolved);
  const open = pull.state === "open";
  const canSend = !!body.trim() || drafts.length > 0;

  return (
    <section className="pullpane">
      <div className="pullhead">
        <div className="row">
          <h2 className="u-fill">{pull.title}</h2>
          <button className="btn sm ghost" aria-label={t.pr.viewOnGitHub} title={t.pr.viewOnGitHub} onClick={() => void api.openUrl(pull.url).catch((e) => fail(e))}><ExternalLink size={14} /></button>
          {open && <button className="btn sm" onClick={() => void work()}>{t.pulls.work}</button>}
          {open && !pull.draft && (
            <Popover label={t.merge.method} width={220} className="btn sm white" chip={t.pulls.merge}>
              {(close) => <div className="popbody">{METHODS.map((m) => <button key={m} data-item className="item" disabled={pull.conflicts || busy} onClick={() => (close(), merge(m))}>{t.merge.methods[m]}</button>)}
                {pull.conflicts && <p className="popnote err">{t.pulls.conflicts}</p>}</div>}
            </Popover>
          )}
        </div>
        <span className="meta">#{pull.number} · {pull.author} · {pull.head} → {pull.base} · {t.pulls.states[pull.state]} · <span className="u-done">+{pull.added}</span> <span className="u-del">−{pull.removed}</span></span>
        {pull.checks.length > 0 && (
          <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
            {pull.checks.map((c) => (
              <button key={c.key} className="row meta" disabled={!c.url} onClick={() => void api.openUrl(c.url).catch((e) => fail(e))}>
                <span className={`dot ${{ passed: "done", failed: "turn", pending: "working", skipped: "idle" }[c.outcome]}`} />{c.name}
              </button>
            ))}
          </div>
        )}
        <div className="switch" role="tablist" style={{ alignSelf: "flex-start" }}>
          {(["talk", "files"] as const).map((id) => <button key={id} role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>{t.pulls.tabs[id]}{id === "files" && threads.length > 0 ? ` · ${threads.length}` : ""}</button>)}
        </div>
      </div>
      <div className="pullbody">
        {tab === "talk" ? (
          <>
            {pull.body.trim() && <Markdown text={pull.body} />}
            {pull.talk.map((r) => (
              <article key={r.id} className="remark">
                <span className="meta">{r.author} · {ago(r.at)}{r.decision && ` · ${t.pulls.decisions[r.decision as "approved"] ?? r.decision}`}</span>
                {r.body.trim() && <Markdown text={r.body} />}
              </article>
            ))}
            {threads.map((th) => <article key={th.id} className="remark"><span className="meta">{th.path}{th.line ? `:${th.line}` : ""}{th.outdated && ` · ${t.pulls.outdated}`}</span>{talk(th)}</article>)}
          </>
        ) : (
          <PatchView
            patch={pull.patch}
            onLine={open ? setEditing : undefined}
            under={(at) => {
              const here = drafts.find((d) => sameLine(at, d));
              return (
                <>
                  {pull.threads.filter((th) => !th.outdated && !th.resolved && sameLine(at, th)).map((th) => <div key={th.id} className="note">{talk(th)}</div>)}
                  {editing && sameLine(at, editing) ? (
                    <LineNote initial={here?.body ?? ""} onCancel={() => setEditing(undefined)} onSave={(text) => {
                      setDrafts([...drafts.filter((d) => !sameLine(at, d)), ...(text.trim() ? [{ ...at, body: text.trim() }] : [])]);
                      setEditing(undefined);
                    }} />
                  ) : here && <div className="note"><span>{here.body}</span><button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setEditing(at)}>{t.common.edit}</button></div>}
                </>
              );
            }}
          />
        )}
      </div>
      {open && (
        <div className="pullfoot">
          <textarea className="field" aria-label={t.pulls.say} placeholder={t.pulls.say} rows={2} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="row">
            {drafts.length > 0 && <span className="meta">{t.diff.comments(drafts.length)}</span>}
            <span className="u-push" />
            <button className="btn sm" disabled={busy || !canSend} onClick={() => void review("comment")}>{t.diff.comment}</button>
            {/* GitHub refuses either on one's own pull request. */}
            {!pull.own && <button className="btn sm" disabled={busy || !canSend} onClick={() => void review("request_changes")}>{t.panel.requestChanges}</button>}
            {!pull.own && <button className="btn sm white" disabled={busy} onClick={() => void review("approve")}>{t.question.approve}</button>}
          </div>
        </div>
      )}
    </section>
  );
}

function ThreadTalk({ thread, busy, reply, resolve }: { thread: PullThread; busy: boolean; reply: (text: string) => Promise<void>; resolve: () => Promise<void> }) {
  const t = useT();
  const [text, setText] = useState("");
  return (
    <>
      {thread.comments.map((c) => <div key={c.id}><span className="meta">{c.author} · {ago(c.at)}</span><Markdown text={c.body} /></div>)}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void reply(text).then(() => setText("")); }}>
        <input className="field u-fill" aria-label={t.pulls.reply} placeholder={t.pulls.reply} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn sm" disabled={busy || !text.trim()}>{t.chat.send}</button>
        <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void resolve()}>{t.pulls.resolve}</button>
      </form>
    </>
  );
}

function LineNote({ initial, onSave, onCancel }: { initial: string; onSave: (text: string) => void; onCancel: () => void }) {
  const t = useT();
  const [text, setText] = useState(initial);
  return (
    <div className="note">
      <textarea className="field" autoFocus data-draft="" aria-label={t.diff.comment} placeholder={t.diff.placeholder} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) onSave(text);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }} />
      <div className="row">
        <button className="btn sm white" onClick={() => onSave(text)}>{t.common.save}</button>
        <button className="btn sm ghost" onClick={onCancel}>{t.common.cancel}</button>
      </div>
    </div>
  );
}
