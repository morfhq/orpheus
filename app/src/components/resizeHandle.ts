import { type KeyboardEvent, type RefObject, useEffect, useState } from "react";

/** Measure available space so keyboard limits match the visible CSS limits. */
export function usePaneRoom(box: RefObject<HTMLElement | null>, axis: "height" | "width") {
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const parent = box.current?.parentElement;
    if (!parent) return;
    const measure = () => setRoom(axis === "height" ? parent.clientHeight : parent.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [axis, box]);
  return room;
}

/** Negative steps resize a pane anchored at the bottom or right. */
export function resizeHandle(orientation: "vertical" | "horizontal", value: number, min: number, max: number,
  step: number, resize: (next: number) => void, unit = "px") {
  const vertical = orientation === "vertical";
  return {
    role: "separator", tabIndex: 0,
    "aria-orientation": orientation, "aria-valuemin": min, "aria-valuemax": max,
    "aria-valuenow": value, "aria-valuetext": value + unit,
    onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      let next: number;
      switch (e.key) {
        case "Home": next = min; break;
        case "End": next = max; break;
        case vertical ? "ArrowRight" : "ArrowDown": next = value + step; break;
        case vertical ? "ArrowLeft" : "ArrowUp": next = value - step; break;
        default: return;
      }
      e.preventDefault();
      e.stopPropagation();
      resize(Math.max(min, Math.min(max, next)));
    },
  };
}
