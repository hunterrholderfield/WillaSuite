import {
  type Canvas,
  type Ctx,
  canvasToMask,
  createCanvas,
  ctxOf,
  getPixels,
  withScratch,
} from "./canvas";
import { luma, parseHex } from "./color";
import { gaussianBlur, unsharp } from "./filters";
import { inflate, intersect, isEmpty, type Point, type Rect, roundOut, union } from "./geometry";
import { heal } from "./heal";

export type StrokeEffect =
  | { type: "paint"; color: string }
  | { type: "erase" }
  /** Paints a mask: white reveals and black hides. */
  | { type: "mask"; color: string }
  | { type: "clone"; source: Canvas; dx: number; dy: number }
  | { type: "heal" }
  | { type: "lighten" | "darken" | "blur" | "sharpen" | "saturate" | "desaturate" };

export interface BrushOptions {
  size: number;
  /** All from 0 to 1. */
  hardness: number;
  opacity: number;
  flow: number;
  smoothing: number;
  pressureSize: boolean;
  pressureOpacity: boolean;
}

/** A round brush tip. Alpha is coverage. */
function makeTip(size: number, hardness: number): Canvas {
  const r = size / 2,
    side = Math.ceil(size) + 2,
    c = createCanvas(side, side),
    ctx = ctxOf(c),
    mid = side / 2;
  const core = Math.min(hardness, Math.max(0, 1 - 1 / Math.max(1, r)));
  const g = ctx.createRadialGradient(mid, mid, 0, mid, mid, r + 0.5);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    g.addColorStop(core + (1 - core) * t, `rgba(255,255,255,${(Math.cos(Math.PI * t) + 1) / 2})`);
  }
  g.addColorStop(0, "#fff");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, side, side);
  return c;
}

/**
 * One drag of a brush. Dabs build up coverage in a buffer, and `preview` shows the target with the
 * effect applied. The target itself is only changed by `finish`.
 */
export class Stroke {
  readonly preview: Canvas;
  dirty: Rect | null = null;
  private buffer: Canvas;
  private bctx: Ctx;
  private pctx: Ctx;
  private tip: Canvas;
  private last: (Point & { p: number }) | null = null;
  private carry = 0;

  /**
   * `origin` is where the target's top-left corner sits in the document. The selection, the clone
   * source and the points use document space.
   */
  constructor(
    private target: Canvas,
    private origin: Point,
    private brush: BrushOptions,
    private effect: StrokeEffect,
    private selection: Canvas | null,
    private lockAlpha: boolean,
  ) {
    const { width: w, height: h } = target;
    this.preview = createCanvas(w, h);
    this.pctx = ctxOf(this.preview);
    this.pctx.drawImage(target, 0, 0);
    this.buffer = createCanvas(w, h);
    this.bctx = ctxOf(this.buffer);
    this.tip = makeTip(brush.size, brush.hardness);
  }

  /** Extends the stroke. Returns the changed area in document space, or null. */
  add(x: number, y: number, pressure = 1): Rect | null {
    const at = { x: x - this.origin.x, y: y - this.origin.y, p: pressure };
    let area: Rect | null = null;
    if (!this.last) {
      area = this.dab(at);
      this.last = at;
    } else {
      const k = 1 - this.brush.smoothing * 0.9,
        from = this.last;
      const to = {
        x: from.x + (at.x - from.x) * k,
        y: from.y + (at.y - from.y) * k,
        p: from.p + (at.p - from.p) * 0.6,
      };
      const dist = Math.hypot(to.x - from.x, to.y - from.y);
      const gap = Math.max(
        0.5,
        this.brush.size *
          (this.brush.pressureSize ? Math.max(0.1, to.p) : 1) *
          (this.brush.hardness > 0.8 ? 0.08 : 0.12),
      );
      let d = gap - this.carry;
      for (; d <= dist; d += gap) {
        const t = d / dist;
        area = union(
          area,
          this.dab({
            x: from.x + (to.x - from.x) * t,
            y: from.y + (to.y - from.y) * t,
            p: from.p + (to.p - from.p) * t,
          }),
        );
      }
      this.carry = dist - (d - gap);
      this.last = to;
    }
    if (!area) return null;
    const r = intersect(roundOut(area), {
      x: 0,
      y: 0,
      w: this.target.width,
      h: this.target.height,
    });
    if (isEmpty(r)) return null;
    this.dirty = union(this.dirty, r);
    this.refresh(r);
    return { ...r, x: r.x + this.origin.x, y: r.y + this.origin.y };
  }

  private dab({ x, y, p }: Point & { p: number }): Rect {
    const k = this.brush.pressureSize ? Math.max(0.05, p) : 1,
      s = this.tip.width * k;
    this.bctx.globalAlpha = this.brush.flow * (this.brush.pressureOpacity ? p : 1);
    this.bctx.drawImage(this.tip, x - s / 2, y - s / 2, s, s);
    return { x: x - s / 2 - 1, y: y - s / 2 - 1, w: s + 2, h: s + 2 };
  }

  /** Gives fn the stroke coverage for r, limited to the selection. */
  private coverage<T>(r: Rect, fn: (ctx: Ctx, c: Canvas) => T): T {
    return withScratch(r.w, r.h, (s, sc) => {
      s.drawImage(this.buffer, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      if (this.selection) {
        s.globalCompositeOperation = "destination-in";
        s.drawImage(this.selection, -r.x - this.origin.x, -r.y - this.origin.y);
      }
      return fn(s, sc);
    });
  }

  private refresh(r: Rect) {
    const p = this.pctx,
      e = this.effect,
      { opacity } = this.brush;
    p.clearRect(r.x, r.y, r.w, r.h);
    p.drawImage(this.target, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    const put = (c: Canvas, op: GlobalCompositeOperation, alpha = opacity) => {
      p.save();
      p.globalAlpha = alpha;
      p.globalCompositeOperation = op;
      p.drawImage(c, 0, 0, r.w, r.h, r.x, r.y, r.w, r.h);
      p.restore();
    };
    const over = this.lockAlpha ? "source-atop" : "source-over";
    this.coverage(r, (s, sc) => {
      const flood = (color: string) => {
        s.globalCompositeOperation = "source-in";
        s.fillStyle = color;
        s.fillRect(0, 0, r.w, r.h);
      };
      switch (e.type) {
        case "paint":
          flood(e.color);
          put(sc, over);
          break;
        case "erase":
          if (!this.lockAlpha) put(sc, "destination-out");
          break;
        case "mask": {
          const c = parseHex(e.color) ?? { r: 0, g: 0, b: 0 },
            hide = 1 - luma(c.r, c.g, c.b) / 255;
          put(sc, "destination-out");
          flood("#000");
          if (hide > 0.001) put(sc, "lighter", opacity * hide);
          break;
        }
        case "clone":
          s.globalCompositeOperation = "source-in";
          s.drawImage(e.source, -(r.x + this.origin.x + e.dx), -(r.y + this.origin.y + e.dy));
          put(sc, over);
          break;
        case "heal":
          flood("#e9a23b");
          put(sc, "source-atop", 0.55);
          break;
        default:
          this.retouch(r, e.type, s.getImageData(0, 0, r.w, r.h).data);
      }
    });
  }

  /** Effects that need the pixels under the brush. */
  private retouch(
    r: Rect,
    type: "lighten" | "darken" | "blur" | "sharpen" | "saturate" | "desaturate",
    cover: Uint8ClampedArray,
  ) {
    const { opacity } = this.brush,
      base = getPixels(this.target, r),
      d = base.data;
    let from: Uint8ClampedArray | null = null;
    if (type === "blur" || type === "sharpen") {
      const sigma = type === "blur" ? 4 : 1.2,
        pad = Math.ceil(sigma * 3);
      const big = intersect(inflate(r, pad), {
        x: 0,
        y: 0,
        w: this.target.width,
        h: this.target.height,
      });
      const src = getPixels(this.target, big),
        res = type === "blur" ? gaussianBlur(src, sigma) : unsharp(src, sigma, 1.5, 0);
      from = new Uint8ClampedArray(d.length);
      for (let y = 0; y < r.h; y++) {
        const at = ((y + r.y - big.y) * big.w + r.x - big.x) * 4;
        from.set(res.data.subarray(at, at + r.w * 4), y * r.w * 4);
      }
    }
    for (let i = 0; i < d.length; i += 4) {
      const k = (cover[i + 3] / 255) * opacity;
      if (!k) continue;
      const l = luma(d[i], d[i + 1], d[i + 2]);
      for (let c = 0; c < 3; c++) {
        const v = d[i + c];
        const to = from
          ? from[i + c]
          : type === "lighten"
            ? 255 * (v / 255) ** 0.6
            : type === "darken"
              ? 255 * (v / 255) ** 1.6
              : type === "saturate"
                ? l + (v - l) * 1.8
                : l;
        d[i + c] = v + (to - v) * k;
      }
      if (from && type === "blur" && !this.lockAlpha) d[i + 3] += (from[i + 3] - d[i + 3]) * k;
    }
    this.pctx.putImageData(base, r.x, r.y);
  }

  /** Writes the result into the target. Returns what changed so it can be undone. */
  finish(): { x: number; y: number; before: ImageData; after: ImageData } | null {
    if (!this.dirty) return null;
    const all = { x: 0, y: 0, w: this.target.width, h: this.target.height },
      r = roundOut(this.dirty);
    if (this.effect.type === "heal") {
      // The search for a matching patch needs plenty of surroundings.
      const big = intersect(inflate(r, Math.ceil(Math.max(r.w, r.h) * 3.2) + 8), all);
      const mask = this.coverage(big, (_, c) =>
        canvasToMask(c, { x: 0, y: 0, w: big.w, h: big.h }),
      );
      const fixed = heal(getPixels(this.target, big), mask);
      this.pctx.putImageData(new ImageData(fixed.data, big.w, big.h), big.x, big.y);
    }
    const before = getPixels(this.target, r),
      after = getPixels(this.preview, r);
    ctxOf(this.target).putImageData(after, r.x, r.y);
    return { x: r.x, y: r.y, before, after };
  }
}
