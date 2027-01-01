import { type PointerEvent, type RefObject, useRef } from "react";
import { useT } from "../i18n/useT";
import { resizeHandle, usePaneRoom } from "./resizeHandle";
import { MIN_PANEL, MIN_TERMINAL, resized } from "../store/panel";

/** The edge between a panel on the right and what is beside it. Dragging it resizes the panel. */
export function Divider({ box, width, onResize, onSave, onReset }: {
  /** The panel. */
  box: RefObject<HTMLElement | null>;
  width: number;
  onResize: (width: number) => void;
  /** The drag ended with the panel at this width. */
  onSave: (width: number) => void;
  onReset: () => void;
}) {
  const t = useT();
  const room = usePaneRoom(box, "width");
  const max = room ? Math.max(MIN_PANEL, room - MIN_TERMINAL) : Math.max(width, MIN_PANEL);
  const drag = useRef<{ x: number; width: number; room: number; moved: boolean } | null>(null);
  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !box.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width: box.current.offsetWidth, room: box.current.parentElement!.clientWidth, moved: false };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || (!d.moved && e.clientX === d.x)) return;
    d.moved = true;
    onResize(resized(d.width, d.x, e.clientX, d.room));
  };
  const end = () => {
    // A click alone must not replace the width with what a small window allows.
    const moved = drag.current?.moved;
    drag.current = null;
    if (moved && box.current) onSave(box.current.offsetWidth);
  };
  return (
    <div
      className="divider"
      {...resizeHandle("vertical", Math.min(width, max), MIN_PANEL, max, -20, (next) => {
        onResize(next);
        onSave(next);
      })}
      aria-label={t.panel.resize}
      title={t.panel.resizeHint}
      onPointerDown={start}
      onPointerMove={move}
      onLostPointerCapture={end}
      onDoubleClick={onReset}
    />
  );
}
