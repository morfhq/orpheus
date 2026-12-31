import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { CSSProperties } from "react";
import { statues } from "../assets/statues";
import { useScroll } from "../motion";
import { Dots } from "./Dots";

// The order in which design/dither.py lights the dots of each 4x4 block.
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const STEPS = 8;

// One mask per step: each one shows two more dots of every block. The last step needs none.
const MASKS = Array.from({ length: STEPS }, (_, step) => {
  const dots = ORDER.map((order, i) => (order < step * 2 ? `<path d="M${i % 4} ${Math.floor(i / 4)}h1v1h-1z"/>` : "")).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" shape-rendering="crispEdges">${dots}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
});

export type StatueName = keyof typeof statues;

/** Lights up a part of the dots, from 0 to 1, of the statue inside `root`. */
export function light(root: HTMLElement, part: number) {
  const mask = MASKS[Math.round(part * STEPS)] ?? "";
  for (const picture of root.querySelectorAll<HTMLElement>(".statue > *")) if (picture.style.maskImage !== mask) picture.style.maskImage = mask;
}

/**
 * A dithered statue whose dots light up as it is scrolled into view.
 * `peek` cuts it to that many rows, except on phones, and it rises from behind what follows.
 * With `manual`, the section lights it.
 */
export function Statue({ name, peek, manual, className = "" }: { name: StatueName; peek?: number; manual?: boolean; className?: string }) {
  const { src, width, height } = statues[name];
  const ref = useScroll<HTMLDivElement>((root) => {
    if (manual) return;
    // Whole a little before all of it is on screen, so the last one also gets there.
    const scrollTrigger = { trigger: root, start: "top bottom", end: () => `top+=${Math.min(root.offsetHeight, innerHeight) * 0.9} bottom` };
    ScrollTrigger.create({ ...scrollTrigger, onUpdate: ({ progress }) => light(root.parentElement!, progress), onRefresh: ({ progress }) => light(root.parentElement!, progress) });
    if (peek) gsap.fromTo(root.children, { "--dy": peek * 0.5 }, { "--dy": 0, ease: "none", scrollTrigger: { ...scrollTrigger, scrub: true } });
    return () => light(root.parentElement!, 1);
  });
  return (
    <div ref={ref} className={`statue max-md:self-center ${className}`} style={{ "--w": width, "--h": height, "--peek": peek ?? height } as CSSProperties}>
      <Dots src={src} width={width} height={height} lazy />
    </div>
  );
}
