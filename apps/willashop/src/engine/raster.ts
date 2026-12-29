import { type Canvas, createCanvas, ctxOf } from "./canvas";
import { contentBounds, drawContent } from "./content";
import {
  IDENTITY,
  inflate,
  isEmpty,
  isPixelAligned,
  type Matrix,
  multiply,
  type Rect,
  roundOut,
  transformRect,
  translate,
  union,
} from "./geometry";
import type { ContentLayer, Mask, RasterLayer } from "./types";

/** Shrinks in halves first. A single big step skips pixels and looks jagged. */
function drawResampled(target: Canvas, src: Canvas, m: Matrix) {
  let img = src,
    mm = m;
  const ctx = ctxOf(target);
  const sx = () => Math.hypot(mm[0], mm[1]),
    sy = () => Math.hypot(mm[2], mm[3]);
  while ((sx() < 0.5 || sy() < 0.5) && img.width > 1 && img.height > 1) {
    const w = sx() < 0.5 ? Math.ceil(img.width / 2) : img.width,
      h = sy() < 0.5 ? Math.ceil(img.height / 2) : img.height;
    const half = createCanvas(w, h),
      hc = ctxOf(half);
    hc.imageSmoothingQuality = "high";
    hc.drawImage(img, 0, 0, w, h);
    mm = multiply(mm, [img.width / w, 0, 0, img.height / h, 0, 0]);
    img = half;
  }
  ctx.save();
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(mm[0], mm[1], mm[2], mm[3], mm[4], mm[5]);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/**
 * Turns any content layer into pixels aligned with the document grid. The result covers `cover`
 * as well as the content, so tools can paint anywhere inside it.
 */
export function bake(layer: ContentLayer, cover?: Rect): RasterLayer {
  const { id, name, parent, visible, opacity, blend, locked, lockAlpha, clipped, mask, style } =
    layer;
  const base = {
    id,
    name,
    parent,
    visible,
    opacity,
    blend,
    locked,
    lockAlpha,
    clipped,
    mask,
    style,
  };
  const local =
    layer.kind === "raster"
      ? { x: 0, y: 0, w: layer.canvas.width, h: layer.canvas.height }
      : // Glyphs can reach past their measured box.
        inflate(
          contentBounds(layer) ?? { x: 0, y: 0, w: 1, h: 1 },
          layer.kind === "text" ? layer.text.size * 0.4 : 2,
        );
  const own = roundOut(transformRect(layer.matrix, local));
  const area = roundOut(union(own, cover ?? null) ?? { x: 0, y: 0, w: 1, h: 1 });
  if (
    layer.kind === "raster" &&
    isPixelAligned(layer.matrix) &&
    area.w === layer.canvas.width &&
    area.h === layer.canvas.height
  )
    return layer;
  const canvas = createCanvas(area.w, area.h),
    m = multiply(translate(-area.x, -area.y), layer.matrix);
  if (layer.kind === "raster") drawResampled(canvas, layer.canvas, m);
  else {
    const ctx = ctxOf(canvas);
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    drawContent(ctx, layer);
  }
  return { ...base, kind: "raster", canvas, matrix: translate(area.x, area.y) };
}

/** Redraws a mask onto a document-sized canvas. */
export function bakeMask(mask: Mask, w: number, h: number): Mask {
  const { canvas: src, matrix: m } = mask;
  if (m.every((v, i) => v === IDENTITY[i]) && src.width === w && src.height === h) return mask;
  const canvas = createCanvas(w, h),
    ctx = ctxOf(canvas);
  if (mask.hideOutside) ctx.fillRect(0, 0, w, h);
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  if (mask.hideOutside) ctx.clearRect(0, 0, src.width, src.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0);
  return { ...mask, canvas, matrix: IDENTITY };
}

export const isBlank = (layer: ContentLayer): boolean => {
  const b = contentBounds(layer);
  return !b || isEmpty(b);
};
