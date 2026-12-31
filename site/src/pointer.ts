import { useEffect, useRef } from "react";

/** Calls `move` with the place of the mouse. Not with a finger, nor with reduced motion. */
export function usePointer(move: (x: number, y: number) => void) {
  const latest = useRef(move);
  latest.current = move;
  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const listen = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && !still.matches) latest.current(event.clientX, event.clientY);
    };
    window.addEventListener("pointermove", listen, { passive: true });
    return () => window.removeEventListener("pointermove", listen);
  }, []);
}
