import type { CSSProperties } from "react";

/** A place in the hero, in dots: x from the middle of the scene, y from its top. */
export const at = (x: number, y: number, w: number, h: number) => ({ "--x": x, "--y": y, "--w": w, "--h": h }) as CSSProperties;
