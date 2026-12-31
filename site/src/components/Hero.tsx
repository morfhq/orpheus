import gsap from "gsap";
import filoShut from "../../../design/sprites/filo.svg";
import filoSings from "../../../design/sprites/filo-singing.svg";
import antigravity from "../assets/hero/antigravity.png";
import claude from "../assets/hero/claude.png";
import codex from "../assets/hero/codex.png";
import note from "../assets/hero/note.png";
import opencode from "../assets/hero/opencode.png";
import { layers } from "../assets/hero/layers";
import stars1 from "../assets/hero/stars1.png";
import stars2 from "../assets/hero/stars2.png";
import { at } from "../dots";
import type { Copy } from "../i18n";
import { OS_NAMES, type Os, usePlatform } from "../release";
import type { Download } from "../useDownload";
import { REPO } from "../links";
import { useScroll } from "../motion";
import { usePointer } from "../pointer";
import { PAD } from "../scatter";
import { Dots } from "./Dots";
import { DownloadButton } from "./DownloadButton";
import { Strings } from "./Strings";
import { Button, Rich, WRAP } from "./ui";

const COINS = [
  { src: claude, x: -170, y: 14 },
  { src: codex, x: -84, y: 2 },
  { src: opencode, x: 36, y: 2 },
  { src: antigravity, x: 122, y: 14 },
];

// Position, brightness and animation delay of each note.
const NOTES = [
  [30, 66, 1, 0],
  [-40, 84, 0.55, 1.6],
  [52, 96, 0.85, 0.8],
  [-62, 60, 0.45, 2.8],
  [66, 58, 0.4, 3.6],
];

// How far each layer goes, in dots, while the scene leaves the screen: the gods make way for the lyre.
const DRIFT: Record<keyof typeof layers, [x: number, y: number]> = {
  sky: [0, 90],
  athena: [-90, 44],
  goddess: [90, 44],
  zeus: [-56, 24],
  hermes: [56, 24],
  lyre: [0, 60],
  mist: [0, 10],
};

/** Gods around a lyre, under the agents. design/hero/generate.py draws it. */
function Scene({ t }: { t: Copy }) {
  const ref = useScroll<HTMLDivElement>((root) => {
    const leave = gsap.timeline({ defaults: { ease: "none", duration: 1 }, scrollTrigger: { trigger: root, start: "top top+=68", end: "bottom top", scrub: true } });
    for (const [name, [x, y]] of Object.entries(DRIFT)) leave.fromTo(root.querySelectorAll(`[data-layer="${name}"]`), { "--dx": 0, "--dy": 0 }, { "--dx": x, "--dy": y }, 0);
    root.querySelectorAll(".hcoin").forEach((coin, i) => leave.fromTo(coin, { "--dx": 0, "--dy": 0 }, { "--dx": [-60, -20, 20, 60][i], "--dy": 70 }, 0));
  });
  // The closer a layer is, the more it moves away from the mouse. How much is in index.css.
  usePointer((x, y) => {
    if (y + scrollY > ref.current!.offsetHeight * 1.5) return;
    gsap.to(ref.current, { "--mx": 1 - (2 * x) / innerWidth, "--my": 1 - (2 * y) / innerHeight, duration: 0.9, ease: "power2.out", overwrite: "auto" });
  });
  const { sky, mist, lyre, ...gods } = layers;
  const place = ({ x, y, w, h }: (typeof layers)["sky"]) => at(x, y, w, h);
  return (
    <div ref={ref} className="hero w-full">
      <div role="img" aria-label={t.hero.alt} className="absolute inset-0">
      <img src={sky.src} alt="" data-layer="sky" className="hlit" style={place(sky)} />
      <img src={stars1} alt="" data-layer="sky" className="htw" style={place(sky)} />
      <img src={stars2} alt="" data-layer="sky" className="htw [animation-delay:-1.6s]" style={place(sky)} />
      {Object.entries(gods).map(([name, god]) => (
        <Dots key={name} src={god.src} width={god.w} height={god.h} layer={name} className="hlit" style={place(god)} padded={at(god.x - PAD, god.y - PAD, god.w + 2 * PAD, god.h + 2 * PAD)} />
      ))}
      {COINS.map(({ src, x, y }, i) => (
        <img key={src} src={src} alt="" className="hcoin" style={{ ...at(x, y, 48, 48), animationDelay: `${i * -0.9}s` }} />
      ))}
      <img src={lyre.src} alt="" data-layer="lyre" className="hlit" style={place(lyre)} />
      <div className="hfilo">
        <img src={filoSings} alt="" data-layer="lyre" className="hsing" style={at(-23, 61, 46, 42)} />
        <img src={filoShut} alt="" data-layer="lyre" className="hshut" style={at(-23, 61, 46, 42)} />
      </div>
      {NOTES.map(([x, y, opacity, delay]) => (
        <div key={delay} style={{ opacity }}>
          <img src={note} alt="" data-layer="lyre" className="hn" style={{ ...at(x, y, 5, 6), animationDelay: `${delay}s` }} />
        </div>
      ))}
      <img src={mist.src} alt="" data-layer="mist" className="hlit" style={place(mist)} />
      </div>
      <Strings t={t} />
    </div>
  );
}

export function Hero({ t, download }: { t: Copy; download: Download }) {
  const platform = usePlatform();
  const others = (Object.keys(OS_NAMES) as Os[]).filter((os) => os !== download.os);
  return (
    <div id="top">
      <Scene t={t} />
      <div className={`${WRAP} grid gap-x-16 gap-y-6 pt-6 lg:grid-cols-[1.45fr_1fr]`}>
        <h1 className="text-[clamp(36px,5vw,62px)] leading-[1.02] font-bold tracking-[-0.04em] text-balance">
          <span className="block">{t.hero.line1}</span>
          <span className="block">
            <Rich>{t.hero.line2}</Rich>
          </span>
        </h1>
        <div className="flex flex-col gap-5">
          <p className="max-w-[34em] text-[17px] leading-relaxed text-muted">{t.hero.text}</p>
          <div className="flex flex-wrap gap-3">
            <DownloadButton t={t} download={download} />
            <Button href={REPO} variant="secondary" className="min-h-12">
              {t.hero.github}
            </Button>
          </div>
          <p className="text-sm leading-relaxed text-faint">
            {t.hero.meta}{" "}
            {platform.mobile ? (
              t.hero.mobileNote
            ) : (
              <>
                {t.hero.alsoFor}{" "}
                {others.map((os, i) => (
                  <span key={os}>
                    {i > 0 && ` ${t.hero.and} `}
                    <button type="button" onClick={() => download.setOs(os)} className="min-h-9 text-text underline underline-offset-4">
                      {OS_NAMES[os]}
                    </button>
                  </span>
                ))}
                .
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
