import { ask } from "@tauri-apps/plugin-dialog";
import { useT } from "../i18n/useT";
import { useState } from "react";
import { type Agent, api, type Source } from "../lib/ipc";
import { firstRepo, RepoSelect } from "./RepoSelect";
import { Dialog } from "./ui";

export function SourceControl({agent,refresh}:{agent:Agent; refresh:()=>void}) {
  const id=agent.id;
  const [place,setPlace]=useState(()=>firstRepo(agent));
  const { sourceControl: copy, common } = useT();
  const [open,show]=useState(false);
  const [repo,setRepo]=useState<Source>();
  const [busy,wait]=useState(false);
  const [message,write]=useState("");
  const [error,warn]=useState("");
  const run=async(action="list",value="",where=place)=>{
    if(busy) return;
    if(["push","pull","switch"].includes(action) && !await ask(
      action==="switch" ? copy.switchPrompt(value) :
      action==="push" ? copy.pushPrompt(repo?.branch ?? "", repo?.upstream ?? "origin") : copy.pullPrompt(repo?.upstream ?? "")
    )) return;
    wait(true); warn("");
    try{
      setRepo(await api.source(id,action,value,where));
      if(action==="commit") write("");
      if(!["list","show"].includes(action)) refresh();
    }catch(e){warn(String(e));}finally{wait(false);}
  };
  return <>
    <div className="row" style={{ padding: "6px 10px", borderBottom: "1px solid var(--line)", flex: "none" }}>
      <button className="btn sm" onClick={() => { show(true); void run(); }}>{copy.title}</button>
    </div>
    {open && <Dialog width={780} label={copy.title} onClose={()=>show(false)}>
      <div className="task-sheet">
        <div className="row" style={{flexWrap:"wrap"}}><strong>{copy.title}</strong><RepoSelect agent={agent} value={place} disabled={busy} onPick={r=>{setPlace(r);void run("list","",r);}}/><button className="btn sm" disabled={busy} onClick={()=>void run()}>{busy?copy.working:copy.refresh}</button>
          <button className="btn sm ghost u-push" onClick={()=>show(false)}>{common.close}</button></div>
        {error && <span role="alert">{error}</span>}
        {repo && <fieldset disabled={busy} style={{display:"grid",gap:10,border:0,padding:0,minWidth:0}}>
          <div className="row" style={{flexWrap:"wrap"}}>
            <select className="field" aria-label={copy.branch} value={repo.branch??""} onChange={e=>{if(e.target.value)void run("switch",e.target.value);}}>
              {!repo.branch && <option value="">{copy.detached}</option>}
              {repo.branches.map(b=><option key={b}>{b}</option>)}
            </select>
            <span className="meta ell">{repo.upstream}</span>
            <button className="btn sm u-push" disabled={!repo.upstream} onClick={()=>void run("pull")}>{copy.pull}</button>
            <button className="btn sm" disabled={!repo.branch} onClick={()=>void run("push")}>{copy.push}</button>
          </div>
          <div style={{maxHeight:"23vh",overflow:"auto"}}>
            {!repo.changes.length && <span className="meta">{copy.clean}</span>}
            {repo.changes.map(f=><div key={f.path} className="row">
              <code style={{whiteSpace:"pre"}}>{f.index}{f.working}</code><span className="ell u-fill" title={f.path}>{f.path}</span>
              {f.index.trim() && f.index!=="?" && <button className="btn sm" onClick={()=>void run("unstage",f.path)}>{copy.unstage}</button>}
              {f.working.trim() && <button className="btn sm" onClick={()=>void run("stage",f.path)}>{copy.stage}</button>}
            </div>)}
          </div>
          <div className="row" style={{flexWrap:"wrap"}}><input className="field u-fill" aria-label={copy.message} placeholder={copy.message} value={message} onChange={e=>write(e.target.value)}/>
            <button className="btn sm white" disabled={!message.trim() || !repo.changes.some(f=>f.index.trim() && f.index!=="?")} onClick={()=>void run("commit",message)}>{copy.commit}</button>
          </div>
          <select className="field" aria-label={copy.history} value="" onChange={e=>void run("show",e.target.value)}>
            <option value="" disabled>{copy.inspect}</option>
            {repo.history.map(([sha,title])=><option key={sha} value={sha}>{sha.slice(0,8)} · {title}</option>)}
          </select>
          {repo.patch && <pre className="task-patch">{repo.patch}</pre>}
        </fieldset>}
      </div>
    </Dialog>}
  </>;
}
