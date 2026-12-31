import { useEffect, useRef, useState } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && matchMedia(QUERY).matches);
  useEffect(() => {
    const media = matchMedia(QUERY);
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return reduced;
}

/** True from the first time the element is on screen. */
export function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || seen) return;
    const observer = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && setSeen(true),
      { rootMargin: "0px 0px -10% 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

/** How far the element has been scrolled into view, from 0 to `steps`. */
export function useScrollStep<T extends Element>(steps: number) {
  const ref = useRef<T>(null);
  const reduced = useReducedMotion();
  // Whole until the script runs, for the prerendered page.
  const [step, setStep] = useState(steps);
  useEffect(() => {
    if (reduced) return setStep(steps);
    const update = () => {
      if (!ref.current) return;
      const { top, height } = ref.current.getBoundingClientRect();
      // Whole a little before all of it is on screen, so the last ones also get there.
      const seen = (innerHeight - top) / (Math.min(height, innerHeight) * 0.9);
      setStep(Math.round(Math.min(1, Math.max(0, seen)) * steps));
    };
    update();
    addEventListener("scroll", update, { passive: true });
    addEventListener("resize", update);
    return () => {
      removeEventListener("scroll", update);
      removeEventListener("resize", update);
    };
  }, [steps, reduced]);
  return [ref, step] as const;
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
