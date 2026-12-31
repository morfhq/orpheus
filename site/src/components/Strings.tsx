import { type PointerEvent, useRef, useState } from "react";
import cord from "../assets/hero/cord.png";
import cordBent from "../assets/hero/cordBent.png";
import note from "../assets/hero/note.png";
import stringA from "../assets/hero/stringA.png";
import stringB from "../assets/hero/stringB.png";
import { at } from "../dots";
import type { Copy } from "../i18n";
import { pluck } from "../pluck";

// Where each string is, in dots from the middle. The one in the middle is the lit one.
const STRINGS = [-26, -13, 0, 13, 26];
/** Half of the width in which the pointer plays. */
const REACH = 46;

/** The strings of the lyre, to be played with the mouse or a finger. */
export function Strings({ t }: { t: Copy }) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<number | null>(null);
  const [sound, setSound] = useState(false);

  const play = (i: number, audible: boolean, delay = 0) => {
    if (audible) pluck(i, delay);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timing = { duration: 700, delay: delay * 1000 };
    const [straight, bent] = root.current!.querySelectorAll(`[data-string="${i}"]`);
    straight.animate({ opacity: [0, 1, 0, 1, 0, 1, 1], easing: "steps(1)" }, timing);
    bent.animate({ opacity: [1, 0, 1, 0, 1, 0, 0], easing: "steps(1)" }, timing);
    const image = Object.assign(new Image(), { src: note, alt: "" });
    for (const [key, value] of Object.entries(at(STRINGS[i] * 1.6 - 2, 92, 5, 6))) image.style.setProperty(key, String(value));
    image.style.opacity = "0";
    root.current!.append(image);
    image.animate({ opacity: [0, 1, 1, 0], transform: ["translateY(0)", "translateY(-400%)", "translateY(-800%)", "translateY(-1200%)"] }, { duration: 1500, delay: timing.delay, easing: "steps(20)" }).onfinish = () => image.remove();
  };

  const move = (event: PointerEvent) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - left) / width) * 2 * REACH - REACH;
    const from = last.current;
    last.current = x;
    // Every string that the pointer went over, or the closest one to a tap.
    if (from !== null) STRINGS.forEach((string, i) => from < string !== x < string && play(i, sound));
    else if (event.type === "pointerdown") {
      const i = STRINGS.findIndex((string) => Math.abs(string - x) <= 6.5);
      if (i >= 0) play(i, sound);
    }
  };
  const leave = () => (last.current = null);

  return (
    <>
      <div ref={root} aria-hidden="true">
        {STRINGS.map((x, i) =>
          x ? (
            <div key={x}>
              <img src={cord} alt="" data-layer="lyre" data-string={i} style={at(x - 5, 115, 12, 99)} />
              <img src={cordBent} alt="" data-layer="lyre" data-string={i} className="opacity-0" style={at(x - 5, 115, 12, 99)} />
            </div>
          ) : (
            <div key={x}>
              <img src={stringA} alt="" data-layer="lyre" data-string={i} className="hstr" style={at(-12, 115, 24, 111)} />
              <img src={stringB} alt="" data-layer="lyre" data-string={i} className="hbend" style={at(-12, 115, 24, 111)} />
            </div>
          ),
        )}
        <div data-layer="lyre" className="hplay" style={at(-REACH, 109, REACH * 2, 116)} onPointerDown={move} onPointerMove={move} onPointerLeave={leave} onPointerUp={(event) => event.pointerType !== "mouse" && leave()} onPointerCancel={leave} />
      </div>
      <button
        type="button"
        aria-pressed={sound}
        onClick={() => {
          setSound(!sound);
          if (!sound) STRINGS.forEach((_, i) => play(i, true, i * 0.11));
        }}
        className="absolute bottom-0 left-1/2 min-h-10 -translate-x-1/2 rounded-md border border-line bg-bg px-3.5 text-[13px] text-muted hover:border-line2 hover:text-text aria-pressed:text-text"
      >
        {sound ? t.hero.soundOn : t.hero.soundOff}
      </button>
    </>
  );
}
