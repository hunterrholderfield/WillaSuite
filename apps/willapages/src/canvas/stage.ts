/** Paints the pages. Each visible page is kept as a bitmap, so that panning and overlays cost nothing. */
import { spreads } from "../model/doc";
import { overlaps } from "../model/geometry";
import type { Doc, Id, Rect } from "../model/types";
import { changedArea } from "../render/changes";
import { imagesRev } from "../render/images";
import { drawList, paintedBounds } from "../render/outline";
import { pageSignature, paintItem, paintPage, paperColor, sameSignature } from "../render/paint";
import { get } from "../state/store";
import type { Colors } from "./colors";

interface Kept {
  doc: Doc;
  canvas: HTMLCanvasElement;
  signature: unknown[];
  /** What it depends on besides the document. */
  rest: unknown[];
  scale: number;
  /** Milliseconds it took to paint. */
  cost: number;
}
const kept = new Map<Id, Kept>();
export const dropPages = () => kept.clear();

let lastZoom = 0,
  zoomedAt = 0;

/** Sets the size of a canvas for the window and the screen, and clears it. */
export const fitCanvas = (el: HTMLCanvasElement): CanvasRenderingContext2D | null => {
  const { viewport: v } = get(),
    dpr = window.devicePixelRatio || 1;
  const w = Math.round(v.w * dpr),
    h = Math.round(v.h * dpr);
  if (el.width !== w || el.height !== h) {
    el.width = w;
    el.height = h;
  }
  const ctx = el.getContext("2d");
  ctx?.setTransform(1, 0, 0, 1, 0, 0);
  ctx?.clearRect(0, 0, w, h);
  return ctx;
};

/** Returns true when a page was shown stretched, and has to be painted sharply a moment later. */
export const paintStage = (el: HTMLCanvasElement, colors: Colors): boolean => {
  const ctx = fitCanvas(el);
  if (!ctx) return false;
  const state = get(),
    { doc, view, viewport, base, guides, fontsRev, colorRev, proof, cropping } = state,
    dpr = window.devicePixelRatio || 1,
    { w, h } = doc.setup,
    s = view.z * dpr;
  const now = performance.now();
  if (view.z !== lastZoom) {
    lastZoom = view.z;
    zoomedAt = now;
  }
  const zooming = now - zoomedAt < 140;
  let rough = false;
  const preview = !guides;
  const seen: Rect = {
    x: -view.x / view.z,
    y: -view.y / view.z,
    w: viewport.w / view.z,
    h: viewport.h / view.z,
  };
  const all = spreads(doc, base);

  // What hangs over the edge of the pages, on the pasteboard.
  if (!preview)
    for (const spread of all) {
      const near = { x: spread.x - w * 2, y: spread.y - h, w: spread.w + w * 4, h: h * 3 };
      if (!overlaps(near, seen)) continue;
      ctx.save();
      ctx.setTransform(s, 0, 0, s, view.x * dpr, view.y * dpr);
      ctx.beginPath();
      ctx.rect(seen.x, seen.y, seen.w, seen.h);
      ctx.rect(spread.x, spread.y, spread.w, spread.h);
      ctx.clip("evenodd");
      for (const p of spread.pages) {
        ctx.setTransform(s, 0, 0, s, (p.x * view.z + view.x) * dpr, (p.y * view.z + view.y) * dpr);
        for (const d of drawList(doc, p.id)) {
          if (d.surface !== p.id) continue;
          const r = paintedBounds(d.item);
          r.x += p.x;
          r.y += p.y;
          const within =
            r.x >= spread.x &&
            r.y >= spread.y &&
            r.x + r.w <= spread.x + spread.w &&
            r.y + r.h <= spread.y + spread.h;
          if (!within && overlaps(r, seen))
            paintItem(ctx, doc, d, { scale: s, editing: cropping, proof });
        }
      }
      ctx.restore();
    }

  for (const spread of all) {
    if (!overlaps(spread, seen)) continue;
    const at = (v: number, off: number) => Math.round((v * view.z + off) * dpr);
    const top = at(spread.y, view.y),
      bottom = at(spread.y + h, view.y);
    const left = at(spread.x, view.x),
      right = at(spread.x + spread.w, view.x);
    ctx.save();
    ctx.shadowColor = colors.pageShadow;
    ctx.shadowBlur = 14 * dpr;
    ctx.shadowOffsetY = 3 * dpr;
    ctx.fillStyle = paperColor(doc, proof);
    ctx.fillRect(left, top, right - left, bottom - top);
    ctx.restore();
    for (const p of spread.pages) {
      if (!overlaps({ x: p.x, y: p.y, w, h }, seen)) continue;
      const x0 = at(p.x, view.x),
        x1 = at(p.x + w, view.x),
        pw = x1 - x0,
        ph = bottom - top;
      const o = { scale: s, preview, editing: cropping, proof };
      if (pw < 1 || ph < 1) continue;
      if (pw * ph > Math.max(el.width * el.height * 2.5, 4e6)) {
        kept.delete(p.id);
        ctx.save();
        ctx.setTransform(s, 0, 0, s, x0, top);
        paintPage(ctx, doc, p.id, o);
        ctx.restore();
        continue;
      }
      const signature = [...pageSignature(doc, p.id, state), preview, cropping];
      let k = kept.get(p.id);
      const same = !!k && sameSignature(k.signature, signature);
      if (k && same && k.scale !== s && zooming && k.cost > 6) {
        ctx.drawImage(k.canvas, x0, top, pw, ph);
        rough = true;
        continue;
      }
      if (!k || !same || k.scale !== s || k.canvas.width !== pw || k.canvas.height !== ph) {
        const fits = k?.scale === s && k.canvas.width === pw && k.canvas.height === ph;
        // Only the document is different, not its fonts, colors, pictures or the way it is shown.
        const rest = [fontsRev, colorRev, proof, imagesRev(), preview, cropping];
        const area =
          k && fits && sameSignature(k.rest, rest) ? changedArea(k.doc, doc, p.id) : null;
        const kept2d = k?.canvas.getContext("2d");
        if (k && kept2d && area) {
          // Whole pixels, or the edge of the new part would show.
          const x = Math.floor(area.x * s) / s,
            y = Math.floor(area.y * s) / s;
          const w1 = Math.ceil((area.x + area.w) * s) / s - x,
            h1 = Math.ceil((area.y + area.h) * s) / s - y;
          if (area.w) paintPage(kept2d, doc, p.id, { ...o, area: { x, y, w: w1, h: h1 } });
          k.doc = doc;
          k.signature = signature;
          ctx.drawImage(k.canvas, x0, top);
          continue;
        }
        const canvas = k?.canvas ?? document.createElement("canvas");
        canvas.width = pw;
        canvas.height = ph;
        const on = canvas.getContext("2d");
        if (!on) continue;
        const t = performance.now();
        on.scale(s, s);
        paintPage(on, doc, p.id, o);
        k = { doc, rest, canvas, signature, scale: s, cost: performance.now() - t };
      }
      // Most recently used last.
      kept.delete(p.id);
      kept.set(p.id, k);
      ctx.drawImage(k.canvas, x0, top);
    }
    if (spread.pages.length > 1) {
      const fold = at(spread.x + w, view.x);
      ctx.fillStyle = "rgb(60 54 70 / 0.22)";
      ctx.fillRect(fold, top, Math.max(1, Math.round(dpr / 2)), bottom - top);
    }
  }
  for (const id of kept.keys()) {
    if (kept.size <= 8) break;
    kept.delete(id);
  }
  return rough;
};
