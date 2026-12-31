import type { CSSProperties } from "react";
import filoShut from "../../../design/sprites/filo.svg";
import filoSings from "../../../design/sprites/filo-singing.svg";
import claude from "../assets/hero/claude.png";
import codex from "../assets/hero/codex.png";
import gemini from "../assets/hero/gemini.png";
import note from "../assets/hero/note.png";
import opencode from "../assets/hero/opencode.png";
import scene from "../assets/hero/scene.png";
import stars1 from "../assets/hero/stars1.png";
import stars2 from "../assets/hero/stars2.png";
import stringA from "../assets/hero/stringA.png";
import stringB from "../assets/hero/stringB.png";
import type { Copy } from "../i18n";
import { OS_NAMES, type Os, platform } from "../release";
import type { Download } from "../useDownload";
import { REPO } from "../links";
import { DownloadButton } from "./DownloadButton";
import { Button, Rich, WRAP } from "./ui";

// Every place is in dots: x from the middle of the scene, y from its top.
const at = (x: number, y: number, w: number, h: number) => ({ "--x": x, "--y": y, "--w": w, "--h": h }) as CSSProperties;

const COINS = [
  { src: claude, x: -170, y: 14 },
  { src: codex, x: -84, y: 2 },
  { src: opencode, x: 36, y: 2 },
  { src: gemini, x: 122, y: 14 },
];

// Position, brightness and animation delay of each note.
const NOTES = [
  [30, 66, 1, 0],
  [-40, 84, 0.55, 1.6],
  [52, 96, 0.85, 0.8],
  [-62, 60, 0.45, 2.8],
  [66, 58, 0.4, 3.6],
];

/** Gods around a lyre, under the agents. design/hero/generate.py draws it. */
function Scene({ label }: { label: string }) {
  return (
    <div role="img" aria-label={label} className="hero w-full">
      <div className="hlit absolute inset-0">
        <img src={scene} alt="" style={at(-720, 0, 1440, 300)} />
        <img src={stars1} alt="" className="htw" style={at(-720, 0, 1440, 300)} />
        <img src={stars2} alt="" className="htw [animation-delay:-1.6s]" style={at(-720, 0, 1440, 300)} />
      </div>
      <img src={stringA} alt="" className="hstr" style={at(-12, 115, 24, 111)} />
      <img src={stringB} alt="" className="hbend" style={at(-12, 115, 24, 111)} />
      {COINS.map(({ src, x, y }, i) => (
        <img key={src} src={src} alt="" className="hcoin" style={{ ...at(x, y, 48, 48), animationDelay: `${i * -0.9}s` }} />
      ))}
      <div className="hfilo">
        <img src={filoSings} alt="" className="hsing" style={at(-23, 61, 46, 42)} />
        <img src={filoShut} alt="" className="hshut" style={at(-23, 61, 46, 42)} />
      </div>
      {NOTES.map(([x, y, opacity, delay]) => (
        <div key={delay} style={{ opacity }}>
          <img src={note} alt="" className="hn" style={{ ...at(x, y, 5, 6), animationDelay: `${delay}s` }} />
        </div>
      ))}
    </div>
  );
}

export function Hero({ t, download }: { t: Copy; download: Download }) {
  const others = (Object.keys(OS_NAMES) as Os[]).filter((os) => os !== download.os);
  return (
    <div id="top" className="flex flex-col items-center">
      <Scene label={t.hero.alt} />
      <div className={`${WRAP} flex flex-col items-center gap-6 pt-4 text-center`}>
        <p className="rise flex items-center gap-2.5 rounded-full border border-line bg-s1 py-1.5 pr-3.5 pl-1.5 text-[13px] text-muted">
          <span className="rounded-full bg-text px-2 py-0.5 font-mono text-[11px] text-bg">{t.hero.badge}</span>
          {t.hero.news}
        </p>
        <h1 className="text-[clamp(34px,6.4vw,80px)] leading-none font-bold tracking-[-0.045em] text-balance">
          <span className="rise block [animation-delay:120ms]">{t.hero.line1}</span>
          <span className="rise block [animation-delay:240ms]">
            <Rich>{t.hero.line2}</Rich>
          </span>
        </h1>
        <p className="rise [animation-delay:360ms] max-w-[34em] text-[19px] leading-relaxed text-muted">{t.hero.text}</p>
        <div className="rise flex flex-wrap justify-center gap-3 [animation-delay:460ms]">
          <DownloadButton t={t} download={download} />
          <Button href={REPO} variant="secondary" className="min-h-12">
            {t.hero.github}
          </Button>
        </div>
        <div className="rise flex flex-col gap-2 font-mono text-xs text-faint [animation-delay:560ms]">
          <p>{platform.mobile ? t.hero.mobileNote : t.hero.meta}</p>
          {!platform.mobile && (
            <p className="flex flex-wrap items-center justify-center gap-x-3">
              {t.hero.alsoFor}
              {others.map((os) => (
                <button key={os} type="button" onClick={() => download.setOs(os)} className="min-h-9 text-text underline underline-offset-4">
                  {OS_NAMES[os]}
                </button>
              ))}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
