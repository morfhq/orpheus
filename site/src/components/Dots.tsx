import { type CSSProperties, useEffect, useRef } from "react";
import { usePointer } from "../pointer";
import { PAD, scatter } from "../scatter";

interface Props {
  src: string;
  width: number;
  height: number;
  lazy?: boolean;
  /** The layer of the hero that both belong to. */
  layer?: string;
  className?: string;
  style?: CSSProperties;
  /** The style of the canvas, which has PAD more dots on every side. */
  padded?: CSSProperties;
}

/** A dithered picture whose dots make way for the mouse. */
export function Dots({ src, width, height, lazy, layer, className, style, padded }: Props) {
  const image = useRef<HTMLImageElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dots = useRef<ReturnType<typeof scatter> | null>(null);
  usePointer((x, y) => {
    if (!dots.current) {
      // Only read once the mouse gets close.
      const box = image.current!.getBoundingClientRect();
      if (!image.current!.naturalWidth || x < box.left - 60 || x > box.right + 60 || y < box.top - 60 || y > box.bottom + 60) return;
      dots.current = scatter(image.current!, canvas.current!);
    }
    dots.current.move(x, y);
  });
  useEffect(() => () => dots.current?.stop(), []);
  return (
    <>
      <img ref={image} src={src} alt="" width={width} height={height} loading={lazy ? "lazy" : undefined} data-layer={layer} className={className} style={style} />
      <canvas ref={canvas} width={width + 2 * PAD} height={height + 2 * PAD} aria-hidden="true" data-layer={layer} className="invisible" style={padded} />
    </>
  );
}
