import type { Rect } from "./geometry";

export type Canvas = HTMLCanvasElement;
export type Ctx = CanvasRenderingContext2D;

export const MAX_SIDE = 16384;
export const MAX_PIXELS = 120_000_000;

/** Returns a message when a canvas of this size would not be safe on every platform. */
export function sizeProblem(w: number, h: number): string | null {
  if (!(w >= 1 && h >= 1)) return "Width and height must be at least 1 pixel.";
  if (w > MAX_SIDE || h > MAX_SIDE)
    return `Images can be up to ${MAX_SIDE.toLocaleString()} pixels on each side.`;
  if (w * h > MAX_PIXELS) return `Images can be up to ${MAX_PIXELS / 1e6} megapixels.`;
  return null;
}

export function createCanvas(w: number, h: number): Canvas {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function ctxOf(c: Canvas, readback = false): Ctx {
  const ctx = c.getContext("2d", readback ? { willReadFrequently: true } : undefined);
  if (!ctx)
    throw new Error(
      "This computer ran out of graphics memory. Close some documents and try again.",
    );
  return ctx;
}

export function cloneCanvas(src: Canvas): Canvas {
  const c = createCanvas(src.width, src.height);
  ctxOf(c).drawImage(src, 0, 0);
  return c;
}

export const getPixels = (
  c: Canvas,
  r: Rect = { x: 0, y: 0, w: c.width, h: c.height },
): ImageData => ctxOf(c).getImageData(r.x, r.y, r.w, r.h);

/** Turns coverage bytes into a white canvas whose alpha is the coverage. */
export function maskToCanvas(mask: Uint8Array, w: number, h: number): Canvas {
  const c = createCanvas(w, h),
    img = new ImageData(w, h),
    d = img.data;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
      d[i * 4 + 3] = mask[i];
    }
  ctxOf(c).putImageData(img, 0, 0);
  return c;
}

export function canvasToMask(c: Canvas, r?: Rect): Uint8Array {
  const d = getPixels(c, r).data,
    out = new Uint8Array(d.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3];
  return out;
}

/** The smallest rectangle that holds every pixel with any alpha, or null if the canvas is clear. */
export function alphaBounds(c: Canvas): Rect | null {
  const { data, width: w, height: h } = getPixels(c);
  const px = new Uint32Array(data.buffer),
    A = 0xff000000;
  const rowHas = (y: number) => {
    for (let i = y * w, e = i + w; i < e; i++) if (px[i] & A) return true;
    return false;
  };
  let y0 = 0,
    y1 = h - 1;
  while (y0 < h && !rowHas(y0)) y0++;
  if (y0 === h) return null;
  while (!rowHas(y1)) y1--;
  const colHas = (x: number) => {
    for (let i = y0 * w + x, e = y1 * w + x; i <= e; i += w) if (px[i] & A) return true;
    return false;
  };
  let x0 = 0,
    x1 = w - 1;
  while (!colHas(x0)) x0++;
  while (!colHas(x1)) x1--;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

const pool: Canvas[] = [];

/**
 * Runs `fn` with a cleared scratch canvas that is at least w by h. The canvas goes back to the pool
 * afterwards, so never keep a reference to it.
 */
export function withScratch<T>(w: number, h: number, fn: (ctx: Ctx, canvas: Canvas) => T): T {
  let i = pool.findIndex((c) => c.width >= w && c.height >= h);
  if (i < 0 && pool.length) i = pool.length - 1;
  const c = i >= 0 ? pool.splice(i, 1)[0] : createCanvas(w, h);
  if (c.width < w) c.width = w;
  if (c.height < h) c.height = h;
  const ctx = ctxOf(c, true);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  try {
    return fn(ctx, c);
  } finally {
    ctx.restore();
    if (pool.length < 6) pool.push(c);
  }
}

export function toBlob(c: Canvas, type = "image/png", quality?: number): Promise<Blob> {
  return new Promise((ok, fail) =>
    c.toBlob(
      (b) => (b ? ok(b) : fail(new Error("The image could not be encoded."))),
      type,
      quality,
    ),
  );
}
