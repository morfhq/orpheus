import type { CSSProperties } from "react";
import { statues } from "../assets/statues";
import { useScrollStep } from "../motion";

// The order in which design/statues/generate.py lights the dots of each 4x4 block.
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const STEPS = 8;

// One mask per step: each one shows two more dots of every block. The last step needs none.
const MASKS = Array.from({ length: STEPS }, (_, step) => {
  const dots = ORDER.map((order, i) => (order < step * 2 ? `<path d="M${i % 4} ${Math.floor(i / 4)}h1v1h-1z"/>` : "")).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" shape-rendering="crispEdges">${dots}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
});

export type StatueName = keyof typeof statues;

/** A dithered statue whose dots light up as it is scrolled into view. `peek` cuts it to that many rows, except on phones. */
export function Statue({ name, peek, className = "" }: { name: StatueName; peek?: number; className?: string }) {
  const { src, width, height } = statues[name];
  const [ref, step] = useScrollStep<HTMLImageElement>(STEPS);
  return (
    <div className={`statue ${className}`} style={{ "--w": width, "--h": height, "--peek": peek ?? height } as CSSProperties}>
      <img ref={ref} src={src} alt="" width={width} height={height} loading="lazy" style={{ maskImage: MASKS[step] }} />
    </div>
  );
}
