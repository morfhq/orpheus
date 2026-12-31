import gsap from "gsap";
import { useEffect, useRef } from "react";
import { usePointer } from "../pointer";

const SIZE = 176;
const DOT = 2;
/** The dots repeat every 4: in steps of that, they stay where they are and only light up. */
const STEP = DOT * 4;
// The order of design/dither.py.
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** A soft light behind the page that follows the mouse, made of dots like everything else. */
export function Lantern() {
  const ref = useRef<HTMLCanvasElement>(null);
  const place = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const context = ref.current!.getContext("2d")!;
    context.fillStyle = "#2b2b2b";
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const light = Math.max(0, 1 - Math.hypot(x - SIZE / 2, y - SIZE / 2) / (SIZE / 2)) ** 2 * 0.7;
        if (light * 16 > ORDER[(y % 4) * 4 + (x % 4)] + 0.5) context.fillRect(x, y, 1, 1);
      }
    const hide = () => (ref.current!.style.opacity = "0");
    document.documentElement.addEventListener("pointerleave", hide);
    return () => {
      document.documentElement.removeEventListener("pointerleave", hide);
      gsap.killTweensOf(place.current);
    };
  }, []);

  usePointer((x, y) => {
    place.current ??= { x, y };
    const at = place.current;
    ref.current!.style.opacity = "1";
    gsap.to(at, {
      x,
      y,
      duration: 0.6,
      ease: "power3.out",
      overwrite: true,
      onUpdate: () => {
        const snap = (value: number) => Math.round((value - (SIZE * DOT) / 2) / STEP) * STEP;
        ref.current!.style.translate = `${snap(at.x)}px ${snap(at.y)}px`;
      },
    });
  });

  return <canvas ref={ref} width={SIZE} height={SIZE} aria-hidden="true" className="pointer-events-none fixed top-0 left-0 -z-10 opacity-0 transition-opacity duration-500 [image-rendering:pixelated]" style={{ width: SIZE * DOT, height: SIZE * DOT }} />;
}
