import { boundsOf, invert, mul, poseMatrix, strokeRings } from "../core/geom";
import { type View, viewAt } from "../core/tween";
import type { Camera, Drawing, Layer, Matrix, Paint, Project, Shape, Stroke } from "../core/types";
import type { MediaStore } from "./media";

/* ---- Shapes ---- */

const colors = new WeakMap<object, Map<string, string>>();
/** The color a paint stands for right now. */
export function colorOf(p: Pick<Project, "swatches">, paint: Paint): string {
  if (!paint.startsWith("swatch:")) return paint;
  let known = colors.get(p.swatches);
  if (!known) {
    known = new Map(p.swatches.map((s) => [`swatch:${s.id}`, s.color]));
    colors.set(p.swatches, known);
  }
  return known.get(paint) ?? "#000000";
}

const paths = new WeakMap<Shape, Path2D>();
export function pathOf(s: Shape): Path2D {
  const old = paths.get(s);
  if (old) return old;
  const path = new Path2D();
  if (s.kind === "picture") path.addPath(rect(s.width, s.height), new DOMMatrix([...s.m]));
  else
    for (const r of s.kind === "stroke" ? strokeRings(s) : s.rings) {
      path.moveTo(r[0], r[1]);
      for (let i = 2; i < r.length; i += 2) path.lineTo(r[i], r[i + 1]);
      path.closePath();
    }
  paths.set(s, path);
  return path;
}
const rect = (w: number, h: number) => {
  const path = new Path2D();
  path.rect(0, 0, w, h);
  return path;
};
export const ruleOf = (s: Shape): CanvasFillRule => (s.kind === "area" ? "evenodd" : "nonzero");

type Ctx = CanvasRenderingContext2D;

export function drawShapes(
  ctx: Ctx,
  p: Pick<Project, "swatches">,
  shapes: readonly Shape[],
  media: MediaStore,
  m: Matrix,
) {
  ctx.setTransform(...m);
  for (const s of shapes) {
    if (s.kind === "picture") {
      const image = media.get(s.asset)?.image;
      if (!image) continue;
      ctx.setTransform(...mul(m, s.m));
      ctx.drawImage(image, 0, 0, s.width, s.height);
      ctx.setTransform(...m);
    } else {
      ctx.fillStyle = colorOf(p, s.paint);
      ctx.fill(pathOf(s), ruleOf(s));
    }
  }
}

/* ---- Frames ---- */

/** What the pen is doing right now, before it becomes part of the drawing. */
export interface Live {
  shapes: Shape[];
  mode: "over" | "behind" | "erase";
}

export interface Onion {
  on: boolean;
  before: number;
  after: number;
  /** 0 to 1. */
  strength: number;
  tint: boolean;
}

const BEFORE = "#f0603c";
const AFTER = "#1f9fc4";

export const cameraMatrix = (p: Project, camera: Camera, frame: number): Matrix => {
  const pose = viewAt(p, camera, frame, false).pose;
  return poseMatrix({ ...pose, px: p.width / 2, py: p.height / 2 });
};

/** Stage to screen for a frame, looking through the camera when there is one. */
export const throughCamera = (p: Project, frame: number, m: Matrix): Matrix =>
  p.camera?.on && p.camera.cells.length ? mul(m, invert(cameraMatrix(p, p.camera, frame))) : m;

class Sheet {
  readonly canvas = document.createElement("canvas");
  readonly ctx = this.canvas.getContext("2d") as Ctx;
  clear(w: number, h: number): Ctx {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    } else {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.globalAlpha = 1;
      this.ctx.globalCompositeOperation = "source-over";
      this.ctx.clearRect(0, 0, w, h);
    }
    return this.ctx;
  }
}

export class Painter {
  private layer = new Sheet();
  private mask = new Sheet();
  private ghost = new Sheet();
  private below = new Sheet();
  private above = new Sheet();
  private own = new Sheet();
  private key: unknown[] = [];

  constructor(private media: MediaStore) {}

  /** Everything on a frame, as it is exported. `m` is the stage on the canvas, without a camera. */
  frame(ctx: Ctx, p: Project, frame: number, m: Matrix, background = true) {
    const { width, height } = ctx.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    if (background) {
      ctx.fillStyle = p.background;
      ctx.fillRect(0, 0, width, height);
    }
    this.layers(ctx, p, p.layers.length - 1, 0, frame, throughCamera(p, frame, m));
  }

  /** The stage while drawing: no camera, with onion skin, and with the stroke being drawn. */
  editing(
    ctx: Ctx,
    p: Project,
    frame: number,
    m: Matrix,
    active: string,
    onion: Onion,
    live: Live | null,
  ) {
    const { width: w, height: h } = ctx.canvas;
    const i = p.layers.findIndex((l) => l.id === active);
    if (i < 0) return this.layers(ctx, p, p.layers.length - 1, 0, frame, m);
    const layer = p.layers[i];
    const view = viewAt(p, layer, frame);
    const key = [p, frame, active, onion, w, h, ...m];
    if (key.some((v, k) => v !== this.key[k])) {
      this.key = key;
      const below = this.below.clear(w, h);
      this.layers(below, p, p.layers.length - 1, i + 1, frame, m);
      if (onion.on && layer.visible) this.ghosts(below, p, layer, view.cell, onion, m);
      this.layers(this.above.clear(w, h), p, i - 1, 0, frame, m);
      this.shapes(this.own.clear(w, h), p, view, m);
    }
    const put = (c: Ctx, s: Sheet) => {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.drawImage(s.canvas, 0, 0);
    };
    put(ctx, this.below);
    if (layer.visible) {
      const c = this.layer.clear(w, h);
      const pen = live && mul(m, poseMatrix(view.pose));
      if (live && pen && live.mode === "behind") drawShapes(c, p, live.shapes, this.media, pen);
      put(c, this.own);
      if (live && pen && live.mode !== "behind") {
        if (live.mode === "erase") c.globalCompositeOperation = "destination-out";
        drawShapes(c, p, live.shapes, this.media, pen);
      }
      if (layer.clip) this.clipTo(c, p, i, frame, m);
      ctx.globalAlpha = layer.alpha * view.pose.alpha;
      put(ctx, this.layer);
      ctx.globalAlpha = 1;
    }
    put(ctx, this.above);
  }

  /** Layers `from` down to `to`. The first in the list is on top, so this counts backward. */
  private layers(ctx: Ctx, p: Project, from: number, to: number, frame: number, m: Matrix) {
    const { width: w, height: h } = ctx.canvas;
    for (let i = from; i >= to; i--) {
      const layer = p.layers[i];
      if (!layer.visible) continue;
      const view = viewAt(p, layer, frame);
      const alpha = layer.alpha * view.pose.alpha;
      if (!view.drawing?.shapes.length || alpha <= 0) continue;
      if (alpha >= 1 && !layer.clip) {
        this.shapes(ctx, p, view, m);
        continue;
      }
      const c = this.layer.clear(w, h);
      this.shapes(c, p, view, m);
      if (layer.clip) this.clipTo(c, p, i, frame, m);
      ctx.globalAlpha = alpha;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.layer.canvas, 0, 0);
      ctx.globalAlpha = 1;
    }
  }

  private shapes(ctx: Ctx, p: Project, view: View, m: Matrix) {
    if (view.drawing)
      drawShapes(ctx, p, view.drawing.shapes, this.media, mul(m, poseMatrix(view.pose)));
  }

  /** Keeps only what lies over the nearest layer below that is not itself clipped. */
  private clipTo(c: Ctx, p: Project, i: number, frame: number, m: Matrix) {
    const base = clipBase(p.layers, i);
    if (!base) return;
    const mask = this.mask.clear(c.canvas.width, c.canvas.height);
    if (base.visible) this.shapes(mask, p, viewAt(p, base, frame), m);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = "destination-in";
    c.drawImage(this.mask.canvas, 0, 0);
    c.globalCompositeOperation = "source-over";
  }

  private ghosts(ctx: Ctx, p: Project, layer: Layer, cell: number, o: Onion, m: Matrix) {
    const { width: w, height: h } = ctx.canvas;
    for (const [dir, count, tint] of [
      [1, o.after, AFTER],
      [-1, o.before, BEFORE],
    ] as const)
      for (let k = count; k >= 1; k--) {
        const c = layer.cells[Math.max(0, cell) + dir * k];
        const drawing = c?.drawing ? p.drawings[c.drawing] : null;
        if (!c || !drawing?.shapes.length) continue;
        const g = this.ghost.clear(w, h);
        drawShapes(g, p, drawing.shapes, this.media, mul(m, poseMatrix(c.pose)));
        if (o.tint) {
          g.setTransform(1, 0, 0, 1, 0, 0);
          g.globalCompositeOperation = "source-atop";
          g.globalAlpha = 0.7;
          g.fillStyle = tint;
          g.fillRect(0, 0, w, h);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = o.strength * (1 - (k - 1) / (count + 0.5));
        ctx.drawImage(this.ghost.canvas, 0, 0);
        ctx.globalAlpha = 1;
      }
  }
}

export const clipBase = (layers: Layer[], i: number): Layer | undefined =>
  layers.slice(i + 1).find((l) => !l.clip);

/** A small picture of a drawing for the timeline, close enough to tell its neighbors apart. */
export function drawThumb(
  ctx: Ctx,
  p: Pick<Project, "swatches" | "width" | "height">,
  drawing: Drawing,
  media: MediaStore,
) {
  const { width, height } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const box = boundsOf(drawing.shapes);
  if (!box) return;
  const x0 = Math.max(0, box[0]);
  const y0 = Math.max(0, box[1]);
  const x1 = Math.min(p.width, box[2]);
  const y1 = Math.min(p.height, box[3]);
  if (x1 <= x0 || y1 <= y0) return;
  const k = Math.min(
    (width * 0.92) / (x1 - x0),
    (height * 0.92) / (y1 - y0),
    (8 * height) / p.height,
  );
  const m: Matrix = [k, 0, 0, k, width / 2 - ((x0 + x1) / 2) * k, height / 2 - ((y0 + y1) / 2) * k];
  // Thin lines would vanish at this size, so they are drawn a little thicker.
  const thick = drawing.shapes.map((s) => (s.kind === "stroke" ? fatten(s, 1.3 / k) : s));
  drawShapes(ctx, p, thick, media, m);
}
function fatten(s: Stroke, least: number): Stroke {
  if (!s.pts.some((w, i) => i % 3 === 2 && w < least)) return s;
  return { ...s, pts: s.pts.map((v, i) => (i % 3 === 2 ? Math.max(v, least) : v)) };
}

/** What makes two frames look alike. Equal keys mean equal pictures. */
export function frameKey(p: Project, frame: number): string {
  const tracks = [...p.layers.filter((l) => l.visible), ...(p.camera?.on ? [p.camera] : [])];
  return tracks
    .map((t) => {
      const v = viewAt(p, t, frame, false);
      const c = t.cells[v.cell];
      return c && (c.drawing || t === p.camera) ? `${c.id}:${v.t}` : "-";
    })
    .join(" ");
}

export const stageMatrix = (scale: number): Matrix => [scale, 0, 0, scale, 0, 0];
