import type { Copy, Lang } from "../i18n";
import { GUIDE_PAGES, guidePath } from "../guide/pages";
import { downloadUrl, type Os, OS_NAMES, PACKAGES, usePlatform } from "../release";
import type { Download } from "../useDownload";
import { OsIcon } from "./OsIcon";
import { Button, Rich, Section, TEXT } from "./ui";

export function Install({ t, lang, download: { os: mine, release } }: { t: Copy; lang: Lang; download: Download }) {
  const platform = usePlatform();
  const { install } = t;

  return (
    <Section
      id="install"
      title={install.title}
      intro={
        <>
          <p className={TEXT}>{install.text}</p>
          <p aria-live="polite" className={TEXT}>
            {release && `${install.latest} ${release.version}. `}
            {install.updates}{" "}
            <a href={guidePath(lang, GUIDE_PAGES[0])} className="text-text underline underline-offset-4">
              {install.guide}
            </a>
            .
          </p>
        </>
      }
      statue="hermes"
      side="left"
      peek={196}
    >
      <div className="grid border-t border-line2 md:grid-cols-3">
        {(Object.keys(OS_NAMES) as Os[]).map((os) => (
          <div key={os} className="flex flex-col gap-4 border-line py-8 max-md:border-b md:border-l md:px-7 md:first:border-l-0 md:first:pl-0 md:last:pr-0">
            <h3 className="flex items-center gap-2.5 text-xl font-semibold">
              <OsIcon os={os} className="size-6" />
              {OS_NAMES[os]}
              {os === platform.os && !platform.mobile && <span className="ml-auto text-[13px] font-normal text-faint">{install.yours}</span>}
            </h3>
            <p className="flex-1 text-[15px] leading-relaxed text-muted">
              <Rich>{install.systems[os]}</Rich>
            </p>
            <div className="flex flex-wrap gap-2">
              {PACKAGES[os].map((pack, n) => (
                <Button key={pack.suffix} href={downloadUrl(release, pack.suffix)} variant={os === mine && n === 0 ? "primary" : "secondary"}>
                  {pack.label}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}
