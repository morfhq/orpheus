import { ask } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { api, type Source } from "../lib/ipc";
import { Dialog } from "./ui";

export function SourceControl({id,refresh}:{id:string; refresh:()=>void}) {
  const [open,show]=useState(false);
  const [repo,setRepo]=useState<Source>();
  const [busy,wait]=useState(false);
  const [message,write]=useState("");
  const [error,warn]=useState("");
  const run=async(action="list",value="")=>{
    if(busy) return;
    if(["push","pull","switch"].includes(action) && !await ask(
      action==="switch" ? `Switch this checkout to ${value}? Automatic PR fixes will be turned off.` :
      action==="push" ? `Push ${repo?.branch} to ${repo?.upstream ?? "origin"}?` : `Fast-forward from ${repo?.upstream}?`
    )) return;
    wait(true); warn("");
    try{
      setRepo(await api.source(id,action,value));
      if(action==="commit") write("");
      if(!["list","show"].includes(action)) refresh();
    }catch(e){warn(String(e));}finally{wait(false);}
  };
  return <>
    <div className="row" style={{ padding: "6px 10px", borderBottom: "1px solid var(--line)", flex: "none" }}>
      <button className="btn sm" onClick={() => { show(true); void run(); }}>Source control</button>
    </div>
    {open && <Dialog width={780} label="Source control" onClose={()=>show(false)}>
      <div className="task-sheet">
        <div className="row"><strong>Source control</strong><button className="btn sm" disabled={busy} onClick={()=>void run()}>{busy?"Working…":"Refresh"}</button>
          <button className="btn sm ghost u-push" onClick={()=>show(false)}>Close</button></div>
        {error && <span role="alert">{error}</span>}
        {repo && <fieldset disabled={busy} style={{display:"grid",gap:10,border:0,padding:0,minWidth:0}}>
          <div className="row">
            <select className="field" aria-label="Local branch" value={repo.branch??""} onChange={e=>{if(e.target.value)void run("switch",e.target.value);}}>
              {!repo.branch && <option value="">Detached HEAD</option>}
              {repo.branches.map(b=><option key={b}>{b}</option>)}
            </select>
            <span className="meta ell">{repo.upstream}</span>
            <button className="btn sm u-push" disabled={!repo.upstream} onClick={()=>void run("pull")}>Pull</button>
            <button className="btn sm" disabled={!repo.branch} onClick={()=>void run("push")}>Push</button>
          </div>
          <div style={{maxHeight:"23vh",overflow:"auto"}}>
            {!repo.changes.length && <span className="meta">Clean working tree</span>}
            {repo.changes.map(f=><div key={f.path} className="row">
              <code style={{whiteSpace:"pre"}}>{f.index}{f.working}</code><span className="ell u-fill" title={f.path}>{f.path}</span>
              {f.index.trim() && f.index!=="?" && <button className="btn sm" onClick={()=>void run("unstage",f.path)}>Unstage</button>}
              {f.working.trim() && <button className="btn sm" onClick={()=>void run("stage",f.path)}>Stage</button>}
            </div>)}
          </div>
          <div className="row"><input className="field u-fill" placeholder="Commit message" value={message} onChange={e=>write(e.target.value)}/>
            <button className="btn sm white" disabled={!message.trim() || !repo.changes.some(f=>f.index.trim() && f.index!=="?")} onClick={()=>void run("commit",message)}>Commit staged</button>
          </div>
          <select className="field" aria-label="Commit history" value="" onChange={e=>void run("show",e.target.value)}>
            <option value="" disabled>Inspect recent commits</option>
            {repo.history.map(([sha,title])=><option key={sha} value={sha}>{sha.slice(0,8)} · {title}</option>)}
          </select>
          {repo.patch && <pre className="task-patch">{repo.patch}</pre>}
        </fieldset>}
      </div>
    </Dialog>}
  </>;
}
