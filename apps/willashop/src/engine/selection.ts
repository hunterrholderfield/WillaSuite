import {
  alphaBounds,
  type Canvas,
  type Ctx,
  canvasToMask,
  cloneCanvas,
  createCanvas,
  ctxOf,
  getPixels,
  maskToCanvas,
} from "./canvas";
import { gaussianBlur } from "./filters";
import { morph } from "./flood";
import type { Point, Rect } from "./geometry";
import type { Selection } from "./types";

export type SelectMode = "replace" | "add" | "subtract" | "intersect";

export function fromCanvas(canvas: Canvas): Selection | null {
  const bounds = alphaBounds(canvas);
  return bounds && { canvas, bounds };
}

export function combine(old: Selection | null, area: Canvas, mode: SelectMode): Selection | null {
  if (mode === "replace" || (!old && mode === "add")) return fromCanvas(area);
  if (!old) return null;
  const c = cloneCanvas(old.canvas),
    ctx = ctxOf(c);
  ctx.globalCompositeOperation =
    mode === "add" ? "source-over" : mode === "subtract" ? "destination-out" : "destination-in";
  ctx.drawImage(area, 0, 0);
  return fromCanvas(c);
}

export function draw(w: number, h: number, paint: (ctx: Ctx) => void): Canvas {
  const c = createCanvas(w, h),
    ctx = ctxOf(c);
  ctx.fillStyle = "#fff";
  paint(ctx);
  return c;
}
export const rectArea = (w: number, h: number, r: Rect): Canvas =>
  draw(w, h, (c) => {
    const x = Math.round(r.x),
      y = Math.round(r.y);
    c.fillRect(x, y, Math.round(r.x + r.w) - x, Math.round(r.y + r.h) - y);
  });
export const ellipseArea = (w: number, h: number, r: Rect): Canvas =>
  draw(w, h, (c) => {
    c.beginPath();
    c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
    c.fill();
  });
export const polygonArea = (w: number, h: number, pts: Point[]): Canvas =>
  draw(w, h, (c) => {
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.closePath();
    c.fill();
  });

export const selectAll = (w: number, h: number): Selection => ({
  canvas: rectArea(w, h, { x: 0, y: 0, w, h }),
  bounds: { x: 0, y: 0, w, h },
});

export function invertSelection(sel: Selection): Selection | null {
  return fromCanvas(
    draw(sel.canvas.width, sel.canvas.height, (c) => {
      c.fillRect(0, 0, sel.canvas.width, sel.canvas.height);
      c.globalCompositeOperation = "destination-out";
      c.drawImage(sel.canvas, 0, 0);
    }),
  );
}

export function feather(sel: Selection, radius: number): Selection | null {
  const { width: w, height: h } = sel.canvas,
    img = getPixels(sel.canvas),
    c = createCanvas(w, h);
  ctxOf(c).putImageData(new ImageData(gaussianBlur(img, radius).data, w, h), 0, 0);
  return fromCanvas(c);
}

export function resizeSelection(sel: Selection, by: number): Selection | null {
  const { width: w, height: h } = sel.canvas;
  return fromCanvas(maskToCanvas(morph(canvasToMask(sel.canvas), w, h, by), w, h));
}

export function offsetSelection(sel: Selection, dx: number, dy: number): Selection | null {
  return fromCanvas(
    draw(sel.canvas.width, sel.canvas.height, (c) => c.drawImage(sel.canvas, dx, dy)),
  );
}
