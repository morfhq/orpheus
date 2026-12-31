import type { ReactNode } from "react";
import filo from "../../../design/sprites/filo.svg";
import { Rich } from "./ui";

/** The mascot, perched on `children`, with something to say. */
export function Filo({ name, text, children }: { name: string; text: string; children: ReactNode }) {
  return (
    // No gap: the shadow under its feet has to touch the edge of the box.
    <div className="flex flex-col">
      <div className="flex items-end gap-4 pl-4">
        <img src={filo} alt={name} className="hop h-[63px] w-[69px] flex-none [image-rendering:pixelated]" />
        <p aria-live="polite" className="mb-3 max-w-[30em] rounded-md border border-line2 bg-s1 px-4 py-3 text-[15px] text-code">
          <Rich>{text}</Rich>
        </p>
      </div>
      {children}
    </div>
  );
}
