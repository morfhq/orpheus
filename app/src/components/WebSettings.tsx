import { useEffect, useState } from "react";
import { useT } from "../i18n/useT";
import { api, type Settings, type Visitor, type WebConfig, type WebLink } from "../lib/ipc";
import { useApp } from "../store/app";
import { LinkBox } from "./LinkBox";
import { Card, Group, Item, Option, Toggle } from "./settingsParts";

/** Lets the owner's phone and guests in, and shows who is. */
export function WebSettings({ settings, save, hit }: { settings: Settings; save: (change: Partial<Settings>) => Promise<unknown>; hit: string | null }) {
  const t = useT();
  const fail = useApp((s) => s.fail);
  const agents = useApp((s) => s.agents);
  const web = settings.web ?? { enabled: false, network: false, port: 4181, address: "" };
  const [status, setStatus] = useState<{ address: string; error: string | null; visitors: Visitor[] }>();
  const [link, setLink] = useState<WebLink>();
  const update = (patch: Partial<WebConfig>) => {
    setLink(undefined);
    return save({ web: { ...web, ...patch } });
  };
  const load = () => api.webStatus().then(setStatus).catch((e) => fail(e));
  useEffect(() => {
    void load();
    // A phone that has just scanned the code shows up by itself.
    const timer = setInterval(() => void api.webStatus().then(setStatus).catch(() => {}), 2000);
    return () => clearInterval(timer);
  }, [web.enabled, web.network, web.port, web.address]);
  return (
    <>
      <Card>
        <Item id="web" hit={hit} title={t.web.enable} desc={web.enabled ? status?.address : undefined}>
          <Toggle label={t.web.enable} on={web.enabled} onClick={() => void update({ enabled: !web.enabled })} />
        </Item>
        {web.enabled && status?.error && <div className="setitem"><span role="alert" className="err">{status.error}</span></div>}
        <Item title={t.web.from} desc={web.network ? t.web.networkHint : t.web.localHint} stack>
          <Option on={!web.network} onClick={() => void update({ network: false })}>{t.web.local}</Option>
          <Option on={web.network} onClick={() => void update({ network: true })}>{t.web.network}</Option>
        </Item>
        <Item title={t.web.port}>
          <input className="field" style={{ width: 100 }} type="number" min={1024} max={65535} aria-label={t.web.port} defaultValue={web.port} onBlur={(e) => {
            const port = Number(e.target.value);
            if (Number.isInteger(port) && port >= 1024 && port <= 65535 && port !== web.port) void update({ port });
          }} />
        </Item>
        <Item title={t.web.address} desc={t.web.addressHint}>
          <input className="field" style={{ width: 260 }} aria-label={t.web.address} placeholder="https://" defaultValue={web.address} onBlur={(e) => e.target.value.trim() !== web.address && void update({ address: e.target.value.trim() })} />
        </Item>
      </Card>
      {web.enabled && (
        <Group title={t.web.people}>
          <Card>
            <div className="setitem">
              {link && link.expires > Date.now() ? <LinkBox link={link} />
                : <button type="button" className="btn sm white" onClick={() => void api.webPairLink().then(setLink).catch((e) => fail(e))}>{t.web.add}</button>}
            </div>
            {status?.visitors.map((v) => (
              <Item key={v.id} title={v.label} desc={[
                v.task ? t.web.guestOf(agents[v.task]?.title ?? "") : t.web.owner,
                v.task && (v.writes ? t.web.canWrite : t.web.canLook),
                v.expires && t.web.until(new Date(v.expires).toLocaleString([], { dateStyle: "short", timeStyle: "short" })),
              ].filter(Boolean).join(" · ")}>
                <button type="button" className="btn sm ghost" onClick={() => void api.revokeVisitor(v.id).then(load).catch((e) => fail(e))}>{t.web.revoke}</button>
              </Item>
            ))}
          </Card>
        </Group>
      )}
    </>
  );
}
