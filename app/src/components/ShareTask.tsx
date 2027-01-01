import { useState } from "react";
import { useT } from "../i18n/useT";
import { api, type WebLink } from "../lib/ipc";
import { useApp } from "../store/app";
import { LinkBox } from "./LinkBox";
import { Option } from "./settingsParts";
import { CloseButton, Dialog } from "./ui";

const HOURS = [1, 24, 24 * 7];

/** Makes a link that shows one task to somebody else. */
export function ShareTask({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const { fail, open } = useApp.getState();
  const agent = useApp((s) => s.agents[id]);
  const on = useApp((s) => !!s.settings.web?.enabled);
  const [label, setLabel] = useState("");
  const [writes, setWrites] = useState(false);
  const [hours, setHours] = useState(24);
  const [link, setLink] = useState<WebLink>();
  const make = () => void api.guestLink(id, label.trim(), writes, hours).then(setLink).catch((e) => fail(e));
  return (
    <Dialog label={t.web.shareTitle} width={520} top={130} onClose={onClose} onConfirm={on && !link ? make : undefined}>
      <div className="dhead">
        <div className="u-grow"><h2>{t.web.shareTitle}</h2><span className="muted ell u-sm">{agent?.title}</span></div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="dbody">
        {!on ? <div className="row"><span className="meta u-fill">{t.web.off}</span><button className="btn" onClick={() => (onClose(), open({ name: "settings", page: "web" }))}>{t.web.openSettings}</button></div>
          : link ? <LinkBox link={link} /> : (
            <>
              <input className="field" autoFocus aria-label={t.web.guestName} placeholder={t.web.guestName} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
              <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                <Option on={!writes} onClick={() => setWrites(false)}>{t.web.canLook}</Option>
                <Option on={writes} onClick={() => setWrites(true)}>{t.web.canWrite}</Option>
                <span className="u-push" />
                {HOURS.map((h) => <Option key={h} on={hours === h} onClick={() => setHours(h)}>{t.web.hours(h)}</Option>)}
              </div>
              <span className={writes ? "err u-sm" : "meta"}>{writes ? t.web.writeHint : t.web.lookHint}</span>
            </>
          )}
      </div>
      {on && !link && <div className="dfoot"><button className="btn ghost" onClick={onClose}>{t.common.cancel}</button><button className="btn white" onClick={make}>{t.web.make}</button></div>}
    </Dialog>
  );
}
