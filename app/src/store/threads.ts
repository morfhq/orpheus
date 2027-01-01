import type { Agent } from "../lib/ipc";
export type Mark = { pin?:boolean; group?:string; until?:number; rank?:number };
export type Marks = Record<string,Mark>;
export const threadKey = "orpheus.thread-marks";
export function loadMarks():Marks {
  try {
    const raw = JSON.parse(localStorage.getItem(threadKey) ?? "{}");
    return Object.fromEntries(Object.entries(raw).filter(([,v])=>v && typeof v === "object")) as Marks;
  } catch { return {}; }
}
export function organize(list:Agent[], marks:Marks, now:number, show:boolean, open?:string) {
  const muted = (a:Agent) => (marks[a.id]?.until ?? 0) > now && a.state !== "needs_you" && a.id !== open;
  return list.filter(a=>show || !muted(a)).sort((a,b)=>{
    const x=marks[a.id] ?? {}, y=marks[b.id] ?? {};
    return Number(!!y.pin)-Number(!!x.pin) || String(x.group??"").localeCompare(String(y.group??"")) || (x.rank ?? Infinity)-(y.rank ?? Infinity);
  });
}
export function moveBefore(list:Agent[], marks:Marks, from:string, to:string):Marks {
  if (from===to || ![from,to].every(id=>list.some(a=>a.id===id))) return marks;
  const order=list.map(a=>a.id).filter(id=>id!==from);
  order.splice(order.indexOf(to),0,from);
  const next={...marks,[from]:{...marks[from],pin:marks[to]?.pin,group:marks[to]?.group}};
  order.forEach((id,rank)=>{next[id]={...next[id],rank};});
  return next;
}
