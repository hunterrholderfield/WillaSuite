import type { Peaks } from "../../engine/media";

/** Draws the sound between two times as a mirrored shape filling the canvas. */
export function drawWave(
  ctx: CanvasRenderingContext2D,
  peaks: Peaks,
  from: number,
  to: number,
  color: string,
) {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = color;
  const step = ((to - from) * peaks.rate) / width;
  for (let x = 0; x < width; x++) {
    const a = Math.floor(from * peaks.rate + x * step);
    const b = Math.min(peaks.filled, Math.max(a + 1, Math.floor(a + step)));
    let top = 0;
    for (let i = a; i < b; i++) top = Math.max(top, peaks.data[i]);
    const h = Math.max(1, top * height * 0.92);
    ctx.fillRect(x, (height - h) / 2, 1, h);
  }
}

/** Matches a canvas's pixels to its size on screen. True when that cleared it. */
export function fitCanvas(canvas: HTMLCanvasElement): boolean {
  const w = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
  const h = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w;
  canvas.height = h;
  return true;
}
