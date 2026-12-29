import { storiesOf } from "../model/doc";
import { overlaps } from "../model/geometry";
import { cssPaint } from "../model/style";
import type { Doc, Id, ImageItem, Item, Paint, Rect, Stroke } from "../model/types";
import { PAPER } from "../model/types";
import type { State } from "../state/store";
import { layoutStory } from "../text/layout";
import type { Face, FrameLayout } from "../text/types";
import { imageState, imagesRev, picture } from "./images";
import {
  type Drawn,
  dashOf,
  drawList,
  lineParts,
  outlineOf,
  outset,
  paintedBounds,
  type Seg,
  tableFills,
  tableLines,
  toSvgPath,
} from "./outline";

export { whenImagesReady } from "./images";
export * from "./outline";

export interface PaintOptions {
  /** Pixels per point of the canvas being drawn on. Shadows and picture sizes need it. */
  scale: number;
  /** As printed: nothing for empty picture frames. */
  preview?: boolean;
  /** Draw up to the bleed instead of the page edge. */
  bleed?: boolean;
  /** Kept free of its placeholder, because it is being worked on. */
  editing?: Id | null;
  /** Only this part of the page, in points. */
  area?: Rect;
  /** Leave out the paper. */
  transparent?: boolean;
  /** Everything as it will look in print, on the tint of the real paper. */
  proof?: boolean;
}
type Ctx = CanvasRenderingContext2D;

export const paperColor = (doc: Doc, proof: boolean) =>
  cssPaint(doc, { swatch: PAPER, tint: 100 }, proof);

const outlines = new WeakMap<Item, Path2D>();
export const pathOf = (item: Item): Path2D => {
  let p = outlines.get(item);
  if (!p) {
    p = new Path2D(toSvgPath(outlineOf(item)));
    outlines.set(item, p);
  }
  return p;
};
const segPath = (segs: Seg[]) => new Path2D(toSvgPath(segs));

const glyphs = new Map<string, Map<number, Path2D | null>>();
const glyphPath = (face: Face, id: number): Path2D | null => {
  let of = glyphs.get(face.id);
  if (!of) {
    of = new Map();
    glyphs.set(face.id, of);
  }
  let p = of.get(id);
  if (p === undefined) {
    const d = face.font.getGlyph(id).path.toSVG();
    p = d ? new Path2D(d) : null;
    of.set(id, p);
  }
  return p;
};

const paintFrame = (
  ctx: Ctx,
  doc: Doc,
  frame: FrameLayout,
  top: number,
  bottom: number,
  proof?: boolean,
) => {
  for (const r of frame.rules) {
    ctx.fillStyle = cssPaint(doc, r.paint, proof);
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  const m = ctx.getTransform();
  for (const line of frame.lines) {
    // Letters may reach into the next line, but not further.
    const h = line.bottom - line.top;
    if (line.bottom + h < top || line.top - h > bottom) continue;
    for (const run of line.runs) {
      ctx.fillStyle = cssPaint(doc, run.paint, proof);
      const k = run.size / run.face.unitsPerEm;
      for (const g of run.glyphs) {
        const p = glyphPath(run.face, g.id);
        if (!p) continue;
        // Outlines are in font units with y going up.
        ctx.setTransform(
          m.a * k,
          m.b * k,
          -m.c * k,
          -m.d * k,
          m.a * g.x + m.c * g.y + m.e,
          m.b * g.x + m.d * g.y + m.f,
        );
        ctx.fill(p);
      }
    }
  }
  ctx.setTransform(m);
};
const paintText = (ctx: Ctx, doc: Doc, d: Drawn, { area, proof }: PaintOptions) => {
  const { item } = d;
  const seen = area && !item.rot;
  const top = seen ? area.y - d.y - item.y : Number.NEGATIVE_INFINITY,
    bottom = seen ? top + area.h : Number.POSITIVE_INFINITY;
  for (const story of storiesOf(item))
    for (const f of layoutStory(doc, story, d.base ? d.surface : undefined).frames)
      if (f.key === item.id || f.key.startsWith(`${item.id}/`))
        paintFrame(ctx, doc, f, top, bottom, proof);
};

const setStroke = (ctx: Ctx, doc: Doc, s: Stroke, proof?: boolean) => {
  const { dash, round } = dashOf(s);
  ctx.strokeStyle = cssPaint(doc, s.paint, proof);
  ctx.lineWidth = s.width;
  ctx.lineCap = round ? "round" : "butt";
  ctx.lineJoin = "miter";
  ctx.setLineDash(dash);
};
const fill = (ctx: Ctx, doc: Doc, path: Path2D, paint: Paint | null, proof?: boolean) => {
  if (!paint) return;
  ctx.fillStyle = cssPaint(doc, paint, proof);
  ctx.fill(path);
};

/** A small landscape in the middle of a frame that waits for a picture. */
const placeholder = (ctx: Ctx, item: ImageItem, scale: number) => {
  ctx.save();
  ctx.clip(pathOf(item));
  if (!item.fill) {
    ctx.fillStyle = "rgb(112 104 124 / 0.13)";
    ctx.fillRect(0, 0, item.w, item.h);
  }
  const s = Math.min(item.w * 0.5, item.h * 0.5, 44 / Math.min(scale, 1.5));
  if (s * scale > 7) {
    ctx.translate(item.w / 2 - s / 2, item.h / 2 - s / 2);
    ctx.scale(s / 24, s / 24);
    ctx.strokeStyle = "rgb(94 86 106 / 0.55)";
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.stroke(new Path2D("M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 5"));
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fill(new Path2D("M16.5 7.3a1.4 1.4 0 1 0 .01 0z"));
  }
  ctx.restore();
};

/** Draws an item at 0, 0, unturned. */
const paintBody = (ctx: Ctx, doc: Doc, d: Drawn, o: PaintOptions) => {
  const { item } = d,
    path = pathOf(item);
  if (item.type === "line") {
    if (!item.stroke) return;
    const { from, to, ends } = lineParts(item);
    setStroke(ctx, doc, item.stroke, o.proof);
    ctx.beginPath();
    ctx.moveTo(from, 0);
    ctx.lineTo(to, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const e of ends) fill(ctx, doc, segPath(e), item.stroke.paint, o.proof);
    return;
  }
  fill(ctx, doc, path, item.fill, o.proof);
  if (item.type === "image") {
    const asset = item.asset ? doc.assets[item.asset] : null;
    const { x, y, scale } = item.content;
    const img = asset && picture(doc, asset, asset.w * scale * o.scale, o.proof);
    if (asset && img) {
      ctx.save();
      ctx.clip(path);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, x, y, asset.w * scale, asset.h * scale);
      ctx.restore();
    } else if (!o.preview && o.editing !== item.id && (!asset || imageState(asset) === "failed"))
      placeholder(ctx, item, o.scale);
  }
  if (item.type === "table") {
    for (const c of tableFills(item)) {
      ctx.fillStyle = cssPaint(doc, c.paint, o.proof);
      ctx.fillRect(c.box.x, c.box.y, c.box.w, c.box.h);
    }
    if (item.border?.width) {
      setStroke(ctx, doc, item.border, o.proof);
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of tableLines(item)) {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  if (item.stroke?.width) {
    setStroke(ctx, doc, item.stroke, o.proof);
    ctx.stroke(path);
    ctx.setLineDash([]);
  }
  if (item.type === "text" || item.type === "table") paintText(ctx, doc, d, o);
};

/** Draws one entry of `drawList`. */
export const paintItem = (ctx: Ctx, doc: Doc, d: Drawn, o: PaintOptions) => {
  const { item } = d;
  if (item.opacity <= 0) return;
  ctx.save();
  const page = ctx.getTransform();
  ctx.translate(d.x + item.x + item.w / 2, d.y + item.y + item.h / 2);
  ctx.rotate((item.rot * Math.PI) / 180);
  ctx.translate(-item.w / 2, -item.h / 2);
  if (item.opacity >= 100 && !item.shadow) paintBody(ctx, doc, d, o);
  else {
    // See-through items and shadows are drawn as a whole first, so that fill, stroke and text do
    // not show through each other. Only the part that can be seen is made.
    const s = item.shadow,
      reach = outset(item) * o.scale + 2,
      b = paintedBounds(item);
    const x0 = Math.max(-reach, Math.floor((b.x + d.x) * page.a + page.e)),
      y0 = Math.max(-reach, Math.floor((b.y + d.y) * page.d + page.f));
    const x1 = Math.min(ctx.canvas.width + reach, Math.ceil((b.x + b.w + d.x) * page.a + page.e)),
      y1 = Math.min(ctx.canvas.height + reach, Math.ceil((b.y + b.h + d.y) * page.d + page.f));
    if (x1 > x0 && y1 > y0) {
      const layer = document.createElement("canvas");
      layer.width = Math.ceil(x1 - x0);
      layer.height = Math.ceil(y1 - y0);
      const on = layer.getContext("2d");
      if (on) {
        const m = ctx.getTransform();
        on.setTransform(m.a, m.b, m.c, m.d, m.e - x0, m.f - y0);
        paintBody(on, doc, d, o);
        if (s) {
          // Under the item, before it is made see-through, or the shadow would show in it.
          // The light comes from the same side for turned items too.
          on.setTransform(1, 0, 0, 1, 0, 0);
          on.globalCompositeOperation = "destination-over";
          on.shadowColor = cssPaint(doc, s.paint, o.proof).replace(")", ` / ${s.opacity / 100})`);
          on.shadowOffsetX = s.x * o.scale;
          on.shadowOffsetY = s.y * o.scale;
          on.shadowBlur = s.blur * o.scale;
          on.drawImage(layer, 0, 0);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = item.opacity / 100;
        ctx.drawImage(layer, x0, y0);
      }
    }
  }
  ctx.restore();
};

/**
 * Paints a page with its top left at 0, 0. The context must already be scaled to points, and must
 * not be turned. Paint stops at the page edge, or at the bleed.
 */
export const paintPage = (ctx: Ctx, doc: Doc, surface: Id, o: PaintOptions) => {
  const { w, h } = doc.setup,
    b = o.bleed ? doc.setup.bleed : 0;
  const t = ctx.getTransform();
  // Zoomed in, most of a page is outside the window.
  const x0 = Math.max(-b, -t.e / t.a, o.area?.x ?? -b),
    y0 = Math.max(-b, -t.f / t.d, o.area?.y ?? -b);
  const x1 = Math.min(w + b, (ctx.canvas.width - t.e) / t.a, o.area ? o.area.x + o.area.w : w + b),
    y1 = Math.min(h + b, (ctx.canvas.height - t.f) / t.d, o.area ? o.area.y + o.area.h : h + b);
  if (x1 <= x0 || y1 <= y0) return;
  const area = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  ctx.save();
  ctx.beginPath();
  ctx.rect(area.x, area.y, area.w, area.h);
  ctx.clip();
  if (!o.transparent) {
    ctx.fillStyle = paperColor(doc, !!o.proof);
    ctx.fillRect(area.x, area.y, area.w, area.h);
  }
  for (const d of drawList(doc, surface)) {
    const r = paintedBounds(d.item);
    if (overlaps({ x: r.x + d.x - 6, y: r.y + d.y - 6, w: r.w + 12, h: r.h + 12 }, area))
      paintItem(ctx, doc, d, { ...o, area });
  }
  ctx.restore();
};

/** What pages depend on besides the document, except for pictures. */
export type Look = Pick<State, "fontsRev" | "colorRev" | "proof">;
/** What the look of a page depends on. Two equal lists mean that nothing has to be painted again. */
export const pageSignature = (doc: Doc, surface: Id, look: Look): unknown[] => {
  const { w, h, bleed, profile } = doc.setup;
  const out: unknown[] = [w, h, bleed, profile, doc.customProfile, doc.swatches];
  out.push(look.fontsRev, look.colorRev, look.proof);
  let pictures = false;
  for (const d of drawList(doc, surface)) {
    out.push(d.item, d.x, d.y);
    for (const s of storiesOf(d.item))
      out.push(layoutStory(doc, s, d.base ? d.surface : undefined));
    if (d.item.type === "image" && d.item.asset) {
      pictures = true;
      out.push(doc.assets[d.item.asset]);
    }
  }
  if (pictures) out.push(imagesRev());
  return out;
};
export const sameSignature = (a: unknown[] | null, b: unknown[]) =>
  !!a && a.length === b.length && a.every((v, i) => v === b[i]);
