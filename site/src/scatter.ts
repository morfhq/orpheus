/** Dots around the picture in which the ones that are pushed still show. A multiple of 4, to keep to the grid of the masks. */
export const PAD = 8;
/** How far from the mouse the dots move, in dots. */
const REACH = 26;

/**
 * Lets the mouse push the dots of a dithered picture, which then go back to their place.
 * `canvas` has the size of the picture plus PAD on every side, and takes its place while dots are out of theirs.
 */
export function scatter(image: HTMLImageElement, canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, PAD, PAD);
  const source = new Uint32Array(context.getImageData(0, 0, width, height).data.buffer);
  const frame = context.createImageData(width, height);
  const pixels = new Uint32Array(frame.data.buffer);

  // The dark parts, which hide what is behind the picture, stay.
  const dark = source.map((color) => ((color & 0xff) > 0x80 ? 0 : color));
  const places = [...source.keys()].filter((i) => source[i] && !dark[i]);
  const light = source[places[0]];
  // Where a dot was may be see-through or dark: like the picture, dark if it has dark next to it.
  for (const i of places) if (dark[i - 1] || dark[i + 1] || dark[i - width] || dark[i + width]) dark[i] = dark[i - 1] || dark[i + 1] || dark[i - width] || dark[i + width];
  const n = places.length;
  const x = Float32Array.from(places, (i) => i % width);
  const y = Float32Array.from(places, (i) => Math.floor(i / width));
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  // They don't all go back at the same pace.
  const pace = Float32Array.from(places, () => 0.03 + Math.random() * 0.09);
  // Nor do they go equally far: it looks like sand, and not like a hole.
  const force = Float32Array.from(places, () => 0.05 + Math.random() ** 1.5 * 0.9);
  let mouse: [x: number, y: number] | null = null;
  let running = 0;

  function draw() {
    let moved = 0;
    let away = 0;
    pixels.set(dark);
    for (let i = 0; i < n; i++) {
      let toX = 0;
      let toY = 0;
      let speed = pace[i];
      if (mouse) {
        const fromX = x[i] - mouse[0];
        const fromY = y[i] - mouse[1];
        const distance = Math.hypot(fromX, fromY) || 1;
        if (distance < REACH) {
          const push = ((REACH - distance) * force[i]) / distance;
          toX = fromX * push;
          toY = fromY * push;
          speed = 0.3;
        }
      }
      const stepX = (toX - dx[i]) * speed;
      const stepY = (toY - dy[i]) * speed;
      dx[i] += stepX;
      dy[i] += stepY;
      moved = Math.max(moved, Math.abs(stepX), Math.abs(stepY));
      away = Math.max(away, Math.abs(dx[i]), Math.abs(dy[i]));
      const column = Math.round(x[i] + dx[i]);
      const row = Math.round(y[i] + dy[i]);
      if (column >= 0 && column < width && row >= 0 && row < height) pixels[row * width + column] = light;
    }
    context.putImageData(frame, 0, 0);
    const home = !mouse && away < 0.5;
    canvas.style.visibility = home ? "hidden" : "visible";
    image.style.visibility = home ? "" : "hidden";
    if (home) {
      dx.fill(0);
      dy.fill(0);
    }
    // With the mouse at rest there is nothing new to draw.
    running = home || (mouse && moved < 0.01) ? 0 : requestAnimationFrame(draw);
  }

  return {
    /** The mouse, in pixels of the window. */
    move(clientX: number, clientY: number) {
      const box = canvas.getBoundingClientRect();
      const at: [number, number] = [((clientX - box.left) / box.width) * width, ((clientY - box.top) / box.height) * height];
      const near = at[0] > -REACH && at[0] < width + REACH && at[1] > -REACH && at[1] < height + REACH;
      if (!near && !mouse) return;
      mouse = near ? at : null;
      if (!running) running = requestAnimationFrame(draw);
    },
    stop: () => cancelAnimationFrame(running),
  };
}
