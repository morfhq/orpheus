import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { api, type Agent } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { mention, quote } from "../store/drafts";

type Suggestion = {label:string; type:string; value:string; thread?:string};
export function useReferences(agent: Agent, text: string, field: RefObject<HTMLTextAreaElement|null>, enabled:boolean) {
  const copy = useT().referenceMenu;
  const id = useId();
  const active = useRef<HTMLDivElement>(null);
  const [caret, move] = useState(0);
  const [at, select] = useState(0);
  const [options, set] = useState<Suggestion[]>([]);
  const [closed, close] = useState(false);
  const token = enabled && mention(text, caret);
  const kind = token && token.kind;
  const {editChat,fail} = useApp.getState();
  useEffect(() => {
    close(false);
    select(0);
  }, [text,caret]);
  useEffect(() => {
    set([]);
    if (!kind) return;
    let stale = false;
    const threads = Object.values(useApp.getState().agents)
      .filter(a => a.id !== agent.id && a.kind !== "shell" && a.project === agent.project)
      .map(a => ({label:a.title, type:copy.thread, thread:a.id, value:a.title}));
    if (kind === "@") {
      set(threads);
      api.editorTree(agent.id).then(tree => {
        if (!stale) set([...threads,...tree.files.map(f => ({label:f.path, type:copy.file, value:JSON.stringify(f.path)}))]);
      }).catch(() => {});
    } else {
      api.pullRequests(agent.id).then(prs => {
        if (!stale) set(prs.map(p => ({label:`#${p.number} ${p.title}`, type:"PR", value:`#${p.number} (${p.url})`})));
      }).catch(() => {});
    }
    return () => { stale = true; };
  },[kind,agent.id,agent.project,copy]);
  const matches = token && !closed ? options.filter(s => s.label.toLowerCase().includes(token.query)) : [];
  const list = [...matches.filter(m=>m.thread).slice(0,4),...matches.filter(m=>!m.thread).slice(0,10)];
  const pick = async (option:Suggestion) => {
    if (!token) return;
    close(true);
    let insert = option.value + " ";
    try {
      if (option.thread) {
        const {entries} = await api.chat(option.thread,null,null);
        const excerpt = entries.flatMap(e => "text" in e ? [e.type+" — "+e.text] : []).join("\n").slice(-3000);
        if (!excerpt) throw new Error(copy.empty);
        insert = "\n"+quote("Thread “"+option.label+"”\n"+excerpt);
      }
      if (field.current?.value !== text) return;
      editChat(agent.id, () => ({draft:text.slice(0,token.start)+insert+text.slice(caret)}));
      const end = token.start + insert.length;
      requestAnimationFrame(() => field.current?.setSelectionRange(end,end));
    } catch (e) { fail(e); }
  };
  const index = Math.min(at, list.length-1);
  const onKey = (e:KeyboardEvent<HTMLTextAreaElement>) => {
    if (!list.length) return false;
    if (e.key === "Escape") close(true);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") select((index + (e.key === "ArrowDown" ? 1 : list.length-1)) % list.length);
    else if ((e.key === "Tab" || e.key === "Enter") && !e.shiftKey) void pick(list[index]);
    else return false;
    e.preventDefault();
    return true;
  };
  useLayoutEffect(() => {
    active.current?.scrollIntoView?.({ block: "nearest" });
  }, [index, list.length, text]);
  const attributes = list.length ? {
    "aria-haspopup": "listbox" as const, "aria-autocomplete": "list" as const,
    "aria-controls": id, "aria-activedescendant": `${id}-${index}`,
  } : {};
  return {move,onKey,attributes,menu:!!list.length && <div id={id} role="listbox" className="pop slash" aria-label={copy.label}>
    {list.map((o,i) => <div key={i} ref={i === index ? active : null} id={`${id}-${i}`} role="option" aria-selected={i === index} className="item" onMouseDown={e=>{ e.preventDefault(); void pick(o); }}>
      <span className="meta">{o.type}</span><span className="ell">{o.label}</span>
    </div>)}
  </div>};
}
