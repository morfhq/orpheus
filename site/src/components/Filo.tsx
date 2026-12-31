import { type ReactNode, useRef, useState } from "react";
import filo from "../../../design/sprites/filo.svg";
import { usePointer } from "../pointer";
import { Rich } from "./ui";

/** The mascot, perched on `children`, with something to say. Its eyes follow the mouse. */
export function Filo({ name, text, children }: { name: string; text: string; children: ReactNode }) {
  const bird = useRef<HTMLSpanElement>(null);
  const [look, setLook] = useState("0 0");
  usePointer((x, y) => {
    const { left, top, width, height } = bird.current!.getBoundingClientRect();
    const [fromX, fromY] = [x - left - width / 2, y - top - height / 3];
    const far = Math.max(Math.hypot(fromX, fromY), 30);
    // One pixel of the drawing at most, each way.
    setLook(`${Math.round((fromX / far) * 1.2)} ${Math.round((fromY / far) * 1.2)}`);
  });
  return (
    // No gap: the shadow under its feet has to touch the edge of the box.
    <div className="flex flex-col">
      <div className="flex items-end gap-4 pl-4">
        <span ref={bird} className="hop relative h-[63px] w-[69px] flex-none">
          <img src={filo} alt={name} width={69} height={63} className="size-full [image-rendering:pixelated]" />
          {look !== "0 0" && (
            <svg viewBox="0 0 23 21" shapeRendering="crispEdges" aria-hidden="true" className="absolute inset-0 size-full">
              <path fill="#b8784a" d="M7 6h2v2H7zM14 6h2v2h-2z" />
              <g transform={`translate(${look})`}>
                <path fill="#14151d" d="M7 6h2v2H7zM14 6h2v2h-2z" />
                <path fill="#f6f4ee" d="M7 6h1v1H7zM14 6h1v1h-1z" />
              </g>
            </svg>
          )}
        </span>
        <p aria-live="polite" className="mb-3 max-w-[30em] rounded-md border border-line2 bg-s1 px-4 py-3 text-[15px] text-code">
          <Rich>{text}</Rich>
        </p>
      </div>
      {children}
    </div>
  );
}
