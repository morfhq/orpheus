import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useRef, useState } from "react";

const MOTION = "(prefers-reduced-motion: no-preference)";
/** Room for a section that stays on screen while its content goes by. */
const ROOMY = "(min-width: 64rem) and (min-height: 43rem)";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger);
  // Fonts, the language and the open answers change the height of the page.
  let height = 0;
  new ResizeObserver(() => {
    if (document.body.scrollHeight === height) return;
    ScrollTrigger.refresh();
    height = document.body.scrollHeight;
  }).observe(document.body);
}

/**
 * Runs `animate` with GSAP on the element of the returned ref, and undoes it when the element goes.
 * `animate` may return what else there is to undo.
 * With reduced motion it doesn't run: the page has to be whole without it.
 */
export function useScroll<T extends HTMLElement>(animate: (root: T, roomy: boolean) => void | (() => void)) {
  const ref = useRef<T>(null);
  const latest = useRef(animate);
  useEffect(() => {
    const media = gsap.matchMedia(ref.current!);
    media.add({ motion: MOTION, roomy: ROOMY }, ({ conditions }) => {
      return conditions!.motion ? latest.current(ref.current!, conditions!.roomy) : undefined;
    });
    return () => media.revert();
  }, []);
  return ref;
}

/** A counter that goes up every `ms` while `active`. */
export function useTick(ms: number, active: boolean) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((n) => n + 1), ms);
    return () => clearInterval(timer);
  }, [ms, active]);
  return tick;
}
