import { Ellipsis, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type FoundEditor } from "../lib/ipc";
import { useT } from "../i18n/useT";
import { useApp } from "../store/app";
import { EditorIcon } from "./EditorIcon";
import { Popover } from "./Popover";

type Actions = { agent: string; onEnd?: () => void; race?: string; runners: number };

export function TaskActions(props: Actions) {
  const t = useT();
  return <Popover label={t.agent.actions} width={280} className="btn sm" caret={false} chip={<Ellipsis size={16}/>}>
    {close => <Menu {...props} close={close} />}
  </Popover>;
}

function Menu({ agent, onEnd, race, runners, close }: Actions & { close: () => void }) {
  const t = useT();
  const { fail, open } = useApp.getState();
  const configured = useApp(s => s.settings.editor.open_command);
  const [found, setFound] = useState<FoundEditor[]>([]);
  useEffect(() => {
    let stale = false;
    api.detectEditors().then(list => { if (!stale) setFound(list); }).catch(() => {});
    return () => { stale = true; };
  }, []);
  const run = (command?: string) => {
    close();
    void api.openInEditor(agent, command).catch(e => fail(e, t.openIn.failed));
  };
  return <div className="popbody">
    {race && runners > 1 && <button className="item" data-item onClick={() => { close(); open({ name: "race", id: race }); }}>
      {t.agent.compareRunners(runners)}
    </button>}
    <button className="item" data-item onClick={() => run()}><ExternalLink size={14}/>{t.openIn.button}</button>
    {found.map((editor, index) => <button key={editor.id} className="item" data-item onClick={() => run(editor.command)}>
      <EditorIcon id={editor.id} size={15}/><span className="u-fill">{editor.label}</span>
      {(configured ? configured === editor.command : index === 0) && <span className="meta">{t.newTask.default}</span>}
    </button>)}
    <button className="item" data-item onClick={() => { close(); open({ name: "settings", page: "editor" }); }}>{t.openIn.settings}</button>
    {onEnd && <><hr/><button className="item danger" data-item onClick={() => { close(); onEnd(); }}>{t.agent.end}</button></>}
  </div>;
}
