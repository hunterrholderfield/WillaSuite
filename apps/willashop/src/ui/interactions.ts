import { type Canvas, createCanvas, ctxOf, getPixels, maskToCanvas } from "../engine/canvas";
import { toHex } from "../engine/color";
import { flatten, renderInto } from "../engine/compositor";
import { contentBounds } from "../engine/content";
import { floodMask } from "../engine/flood";
import {
  apply,
  around,
  clamp,
  corners,
  inflate,
  intersect,
  invert,
  isEmpty,
  type Matrix,
  multiply,
  type Point,
  type Rect,
  rectFromPoints,
  rotate,
  roundOut,
  scale,
  transformRect,
  translate,
  union,
} from "../engine/geometry";
import * as sel from "../engine/selection";
import { Stroke, type StrokeEffect } from "../engine/stroke";
import { ancestors, isShown, lockedBy, solo } from "../engine/tree";
import {
  type DocState,
  type Layer,
  layerBase,
  type ShapeLayer,
  type TextLayer,
} from "../engine/types";
import {
  addLayer,
  addTextLayer,
  applyCrop,
  blocked,
  deselect,
  docRect,
  editTarget,
  type Frame,
  frameOf,
  insertAbove,
  isContent,
  paintImage,
  replaceLayer,
  setSelection,
  straighten,
  touched,
  transformLayers,
} from "../state/actions";
import {
  activeLayer,
  type BrushTool,
  type Crop,
  commit,
  get,
  invalidate,
  panBy,
  patchSession,
  rasterFrom,
  type Session,
  session,
  set,
  setActiveLayer,
  setLive,
  type Tool,
  toast,
  zoomTo,
} from "../state/store";

/** What the overlay should draw for the drag in progress. Points are in document space. */
export interface Hints {
  outline?: { kind: "rect" | "ellipse"; rect: Rect } | { kind: "path"; points: Point[] };
  line?: [Point, Point];
  snapX?: number;
  snapY?: number;
}
export const hints: { current: Hints } = { current: {} };
export const clone: { source: Point | null; offset: Point | null } = { source: null, offset: null };
export const polygon: { points: Point[] } = { points: [] };

export interface Drag {
  move: (p: Point, e: PointerEvent) => void;
  up: (p: Point, e: PointerEvent) => void;
  cancel?: () => void;
}

const redrawOverlay = () => invalidate({ x: 0, y: 0, w: 0, h: 0 });
const clearHints = () => {
  hints.current = {};
  redrawOverlay();
};

export const toDoc = (s: Session, x: number, y: number): Point => ({
  x: (x - s.view.x) / s.view.zoom,
  y: (y - s.view.y) / s.view.zoom,
});
export const viewMatrix = (s: Session): Matrix => [
  s.view.zoom,
  0,
  0,
  s.view.zoom,
  s.view.x,
  s.view.y,
];

// ---------- Transform box ----------

export interface Box extends Frame {
  id: string;
  quad: Point[];
  knob: Point;
}
/**
 * The frame of the layer being dragged. It turns with the drag, where a group's own frame would
 * stay upright, and it saves measuring every layer again on each move.
 */
let held: Frame | null = null;
/** The active layer's frame, with corners and the rotation knob in screen space. */
export function transformBox(s: Session): Box | null {
  const d = s.live ?? s.state,
    layer = activeLayer(d);
  if (!layer || !isShown(d.layers, layer) || lockedBy(d.layers, layer)) return null;
  const frame = (s.live && held) || frameOf(d, layer);
  if (!frame) return null;
  const quad = corners(frame.local).map((p) => apply(multiply(viewMatrix(s), frame.matrix), p));
  const top = { x: (quad[0].x + quad[1].x) / 2, y: (quad[0].y + quad[1].y) / 2 },
    base = { x: (quad[2].x + quad[3].x) / 2, y: (quad[2].y + quad[3].y) / 2 };
  const len = Math.hypot(top.x - base.x, top.y - base.y) || 1;
  return {
    id: layer.id,
    ...frame,
    quad,
    knob: { x: top.x + ((top.x - base.x) / len) * 26, y: top.y + ((top.y - base.y) / len) * 26 },
  };
}
/** Handle positions as fractions of the box: corners first, then edges. */
export const HANDLES: [number, number][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [0.5, 0],
  [1, 0.5],
  [0.5, 1],
  [0, 0.5],
];
export function handlePoint(quad: Point[], [u, v]: [number, number]): Point {
  return {
    x: (quad[0].x * (1 - u) + quad[1].x * u) * (1 - v) + (quad[3].x * (1 - u) + quad[2].x * u) * v,
    y: (quad[0].y * (1 - u) + quad[1].y * u) * (1 - v) + (quad[3].y * (1 - u) + quad[2].y * u) * v,
  };
}
export type Grip = { type: "rotate" } | { type: "scale"; at: [number, number] };
export function hitGrip(quad: Point[], knob: Point | null, p: Point): Grip | null {
  const near = (q: Point) => Math.hypot(q.x - p.x, q.y - p.y) < 9;
  if (knob && near(knob)) return { type: "rotate" };
  const at = HANDLES.find((h) => near(handlePoint(quad, h)));
  return at ? { type: "scale", at } : null;
}

const insideQuad = (box: Box, s: Session, p: Point) => {
  const l = apply(invert(multiply(viewMatrix(s), box.matrix)), p);
  return (
    l.x >= box.local.x &&
    l.y >= box.local.y &&
    l.x <= box.local.x + box.local.w &&
    l.y <= box.local.y + box.local.h
  );
};

function transformDrag(s: Session, box: Box, grip: Grip, start: Point): Drag {
  const M = box.matrix,
    r = box.local,
    inv = invert(M);
  const center = apply(M, { x: r.x + r.w / 2, y: r.y + r.h / 2 });
  let next: DocState | null = null;
  const show = (m: Matrix) => {
    next = { ...s.state, layers: transformLayers(s.state, m, box.id) };
    held = { local: r, matrix: multiply(m, M) };
    setLive(next);
  };
  return {
    move(p, e) {
      if (grip.type === "rotate") {
        let a =
          Math.atan2(p.y - center.y, p.x - center.x) -
          Math.atan2(start.y - center.y, start.x - center.x);
        if (e.shiftKey) {
          const base = Math.atan2(M[1], M[0]),
            q = Math.PI / 12;
          a = Math.round((base + a) / q) * q - base;
        }
        show(around(rotate(a), center));
        return;
      }
      const [u, v] = grip.at,
        from = e.altKey
          ? { x: r.x + r.w / 2, y: r.y + r.h / 2 }
          : { x: r.x + r.w * (1 - u), y: r.y + r.h * (1 - v) };
      const grab = { x: r.x + r.w * u, y: r.y + r.h * v },
        l = apply(inv, p);
      let sx = u === 0.5 ? 1 : (l.x - from.x) / (grab.x - from.x),
        sy = v === 0.5 ? 1 : (l.y - from.y) / (grab.y - from.y);
      if (u !== 0.5 && v !== 0.5 && !e.shiftKey) {
        const gx = grab.x - from.x,
          gy = grab.y - from.y;
        sx = sy = ((l.x - from.x) * gx + (l.y - from.y) * gy) / (gx * gx + gy * gy);
      }
      const safe = (k: number) => (Math.abs(k) < 0.005 ? 0.005 : k);
      show(multiply(multiply(M, around(scale(safe(sx), safe(sy)), from)), inv));
    },
    up() {
      held = null;
      if (next)
        commit(grip.type === "rotate" ? "Rotate layer" : "Scale layer", { layers: next.layers });
    },
    cancel() {
      held = null;
      setLive(null);
    },
  };
}

/** Finds the top layer that has a visible pixel at p. */
function layerAt(d: DocState, p: Point): Layer | null {
  const c = createCanvas(1, 1),
    ctx = ctxOf(c, true);
  for (let i = d.layers.length - 1; i >= 0; i--) {
    const l = d.layers[i];
    if (!isContent(l) || !isShown(d.layers, l) || lockedBy(d.layers, l)) continue;
    renderInto(
      ctx,
      [{ ...l, clipped: false, blend: "normal", opacity: 1 }],
      translate(-Math.floor(p.x), -Math.floor(p.y)),
      { x: 0, y: 0, w: 1, h: 1 },
    );
    if (ctx.getImageData(0, 0, 1, 1).data[3] > 20) return l;
  }
  return null;
}

/** Picks what is visible at p, even inside the group that is active. */
export function pickLayerAt(s: Session, p: Point) {
  const hit = layerAt(s.state, p);
  if (hit && hit.id !== s.state.activeId) setActiveLayer(hit.id);
}

function moveDrag(s: Session, start: Point): Drag | null {
  if (s.state.selection) return movePixels(s, start);
  const box = transformBox(s),
    screen = apply(viewMatrix(s), start);
  const grip = box && hitGrip(box.quad, box.knob, screen);
  if (box && grip) return transformDrag(s, box, grip, start);
  let layer = activeLayer(s.state);
  if (get().options.autoSelect) {
    const hit = layerAt(s.state, start);
    // A picked group moves as a whole, wherever it is grabbed.
    const inGroup = hit && ancestors(s.state.layers, hit).some((g) => g.id === layer?.id);
    if (hit && hit.id !== layer?.id && !inGroup) {
      setActiveLayer(hit.id);
      s = session()!;
      layer = hit;
    } else if (!hit && !(box && insideQuad(box, s, screen))) return null;
  }
  if (!layer) {
    toast("Pick a layer to move.");
    return null;
  }
  if (layer.kind === "adjustment") {
    toast("Adjustment layers cover the whole image, so they cannot be moved.");
    return null;
  }
  if (blocked(s.state, layer)) return null;
  const id = layer.id,
    frame = frameOf(s.state, layer),
    b = frame && transformRect(frame.matrix, frame.local);
  if (layer.kind === "group" && !frame) {
    toast("There is nothing to move in this group.");
    return null;
  }
  let next: DocState | null = null;
  return {
    move(p, e) {
      let dx = Math.round(p.x - start.x),
        dy = Math.round(p.y - start.y);
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      hints.current = {};
      if (b && !e.ctrlKey && !e.metaKey) {
        const reach = 6 / s.view.zoom;
        const snap = (
          at: number,
          len: number,
          size: number,
          d: number,
        ): [number, number | undefined] => {
          let best = reach,
            out: [number, number | undefined] = [d, undefined];
          for (const line of [0, size / 2, size])
            for (const f of [0, 0.5, 1]) {
              const gap = line - (at + d + len * f);
              if (Math.abs(gap) < best) {
                best = Math.abs(gap);
                out = [d + gap, line];
              }
            }
          return out;
        };
        [dx, hints.current.snapX] = snap(b.x, b.w, s.state.width, dx);
        [dy, hints.current.snapY] = snap(b.y, b.h, s.state.height, dy);
      }
      next = { ...s.state, layers: transformLayers(s.state, translate(dx, dy), id) };
      held = frame && { ...frame, matrix: multiply(translate(dx, dy), frame.matrix) };
      setLive(next);
    },
    up() {
      held = null;
      hints.current = {};
      if (next) commit("Move", { layers: next.layers });
    },
    cancel() {
      held = null;
      hints.current = {};
      setLive(null);
    },
  };
}

/** With a selection, moving lifts the selected pixels out of the layer. */
function movePixels(s: Session, start: Point): Drag | null {
  const selection = s.state.selection!,
    t = editTarget();
  if (!t) return null;
  const { bounds: b, canvas: area } = selection,
    { origin: o, canvas: src } = t;
  const lift = createCanvas(b.w, b.h),
    lc = ctxOf(lift);
  lc.drawImage(src, o.x - b.x, o.y - b.y);
  lc.globalCompositeOperation = "destination-in";
  lc.drawImage(area, -b.x, -b.y);
  const base = createCanvas(src.width, src.height),
    bc = ctxOf(base);
  bc.drawImage(src, 0, 0);
  bc.globalCompositeOperation = "destination-out";
  bc.drawImage(area, -o.x, -o.y);
  const out = createCanvas(src.width, src.height),
    oc = ctxOf(out);
  let dx = 0,
    dy = 0;
  const layer = t.isMask
    ? { ...t.layer, mask: { ...t.layer.mask!, canvas: out } }
    : { ...t.layer, canvas: out };
  const live = { ...t.state, layers: replaceLayer(t.state, layer as Layer), selection: null };
  return {
    move(p) {
      dx = Math.round(p.x - start.x);
      dy = Math.round(p.y - start.y);
      oc.clearRect(0, 0, out.width, out.height);
      oc.drawImage(base, 0, 0);
      oc.drawImage(lift, b.x + dx - o.x, b.y + dy - o.y);
      setLive(live);
    },
    up() {
      if (!dx && !dy) {
        setLive(null);
        return;
      }
      const all = union(b, { ...b, x: b.x + dx, y: b.y + dy })!;
      const r = intersect(roundOut({ ...all, x: all.x - o.x, y: all.y - o.y }), {
        x: 0,
        y: 0,
        w: src.width,
        h: src.height,
      });
      if (isEmpty(r)) {
        setLive(null);
        return;
      }
      const before = getPixels(src, r),
        after = getPixels(out, r);
      ctxOf(src).putImageData(after, r.x, r.y);
      commit(
        "Move selected pixels",
        { layers: touched(t), selection: sel.offsetSelection(selection, dx, dy) },
        { patches: [{ canvas: src, x: r.x, y: r.y, before, after }] },
      );
    },
    cancel: () => setLive(null),
  };
}

// ---------- Brushes ----------

let lastStroke: { session: string; at: Point } | null = null;
const STROKE_LABEL: Record<BrushTool, string> = {
  brush: "Brush",
  eraser: "Eraser",
  clone: "Clone",
  heal: "Heal",
  retouch: "Retouch",
};

function brushDrag(tool: BrushTool, s: Session, p: Point, e: PointerEvent): Drag | null {
  const { brushes, options, fg, bg } = get();
  if (tool === "clone" && e.altKey) {
    clone.source = p;
    clone.offset = null;
    redrawOverlay();
    return null;
  }
  if (tool === "clone" && !clone.source) {
    toast("Alt-click the place you want to copy from first.");
    return null;
  }
  const t = editTarget();
  if (!t) return null;
  if (t.isMask && tool !== "brush" && tool !== "eraser") {
    toast("Use the brush or eraser on a mask, or click the layer picture to edit its pixels.");
    return null;
  }
  let effect: StrokeEffect;
  if (t.isMask) effect = { type: "mask", color: tool === "eraser" ? bg : fg };
  else if (tool === "brush") effect = { type: "paint", color: fg };
  else if (tool === "eraser") effect = { type: "erase" };
  else if (tool === "heal") effect = { type: "heal" };
  else if (tool === "retouch") effect = { type: options.retouch };
  else {
    clone.offset ??= { x: Math.round(clone.source!.x - p.x), y: Math.round(clone.source!.y - p.y) };
    const source = flatten(
      options.sampleAll
        ? s.state
        : { ...s.state, layers: solo(s.state.layers, t.layer, { mask: null, style: {} }) },
    );
    effect = { type: "clone", source, dx: clone.offset.x, dy: clone.offset.y };
  }
  const opts = brushes[tool],
    stroke = new Stroke(
      t.canvas,
      t.origin,
      opts,
      effect,
      s.state.selection?.canvas ?? null,
      !t.isMask && t.layer.lockAlpha,
    );
  const layer = t.isMask
    ? { ...t.layer, mask: { ...t.layer.mask!, canvas: stroke.preview } }
    : { ...t.layer, canvas: stroke.preview };
  setLive({ ...t.state, layers: replaceLayer(t.state, layer as Layer) });
  const press = (ev: PointerEvent) => (ev.pointerType === "pen" ? ev.pressure : 1);
  const add = (q: Point, k: number) => {
    const r = stroke.add(q.x, q.y, k);
    if (r) invalidate(r);
  };
  if (e.shiftKey && lastStroke?.session === s.id) add(lastStroke.at, press(e));
  add(p, press(e));
  let end = p;
  return {
    move(q, ev) {
      end = q;
      add(q, press(ev));
    },
    up() {
      lastStroke = { session: s.id, at: end };
      const patch = stroke.finish();
      if (patch)
        commit(
          t.isMask ? "Paint mask" : STROKE_LABEL[tool],
          { layers: touched(t) },
          { patches: [{ canvas: t.canvas, ...patch }] },
        );
      else setLive(null);
    },
    cancel: () => setLive(null),
  };
}

// ---------- Selecting ----------

function modeFor(s: Session, e: PointerEvent): sel.SelectMode {
  if (s.state.selection) {
    if (e.shiftKey && e.altKey) return "intersect";
    if (e.shiftKey) return "add";
    if (e.altKey) return "subtract";
  }
  return get().options.selectMode;
}

function insideSelection(s: Session, p: Point): boolean {
  const c = s.state.selection;
  if (!c || p.x < 0 || p.y < 0 || p.x >= s.state.width || p.y >= s.state.height) return false;
  return getPixels(c.canvas, { x: Math.floor(p.x), y: Math.floor(p.y), w: 1, h: 1 }).data[3] > 127;
}

/** Dragging inside a selection moves its outline, not the pixels. */
function moveSelection(s: Session, start: Point): Drag {
  const from = s.state.selection!;
  let moved: ReturnType<typeof sel.offsetSelection> | undefined;
  return {
    move(p) {
      moved = sel.offsetSelection(from, Math.round(p.x - start.x), Math.round(p.y - start.y));
      setLive({ ...s.state, selection: moved }, { x: 0, y: 0, w: 0, h: 0 });
    },
    up() {
      if (moved !== undefined) setSelection(moved, "Move selection");
      else deselect();
    },
    cancel: () => setLive(null),
  };
}

const squared = (a: Point, p: Point): Point => {
  const d = Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y));
  return { x: a.x + Math.sign(p.x - a.x || 1) * d, y: a.y + Math.sign(p.y - a.y || 1) * d };
};

function marqueeDrag(s: Session, a: Point, e: PointerEvent): Drag {
  const mode = modeFor(s, e),
    kind = get().options.marquee,
    held = e.shiftKey;
  if (mode === "replace" && insideSelection(s, a)) return moveSelection(s, a);
  let r: Rect | null = null;
  return {
    move(p, ev) {
      r = rectFromPoints(a, ev.shiftKey && !held ? squared(a, p) : p);
      hints.current = { outline: { kind, rect: r } };
      redrawOverlay();
    },
    up() {
      clearHints();
      if (!r || r.w < 1 || r.h < 1) {
        if (mode === "replace") deselect();
        return;
      }
      const { width: w, height: h } = s.state;
      setSelection(
        sel.combine(
          s.state.selection,
          kind === "rect" ? sel.rectArea(w, h, r) : sel.ellipseArea(w, h, r),
          mode,
        ),
        "Box select",
      );
    },
    cancel: clearHints,
  };
}

function finishLasso(s: Session, points: Point[], mode: sel.SelectMode) {
  if (points.length > 2)
    setSelection(
      sel.combine(s.state.selection, sel.polygonArea(s.state.width, s.state.height, points), mode),
      "Lasso",
    );
  else if (mode === "replace") deselect();
}
export function closePolygon() {
  const s = session(),
    points = polygon.points;
  polygon.points = [];
  clearHints();
  if (s && points.length > 2) finishLasso(s, points, get().options.selectMode);
}
export function cancelPolygon() {
  polygon.points = [];
  clearHints();
}

function lassoDrag(s: Session, a: Point, e: PointerEvent): Drag | null {
  if (get().options.lasso === "polygon") {
    const first = polygon.points[0];
    if (
      first &&
      polygon.points.length > 2 &&
      Math.hypot(first.x - a.x, first.y - a.y) * s.view.zoom < 9
    ) {
      closePolygon();
      return null;
    }
    polygon.points.push(a);
    hints.current = { outline: { kind: "path", points: [...polygon.points] } };
    redrawOverlay();
    return null;
  }
  const mode = modeFor(s, e),
    points = [a];
  if (mode === "replace" && insideSelection(s, a)) return moveSelection(s, a);
  return {
    move(p) {
      points.push(p);
      hints.current = { outline: { kind: "path", points } };
      redrawOverlay();
    },
    up() {
      clearHints();
      finishLasso(s, points, mode);
    },
    cancel: clearHints,
  };
}

/** Coverage of the pixels that look like the one at p. */
function similar(s: Session, p: Point): Uint8Array {
  const { options: o } = get(),
    layer = activeLayer(s.state);
  const from =
    o.sampleAll || !layer || layer.kind === "adjustment"
      ? s.state
      : { ...s.state, layers: solo(s.state.layers, layer) };
  return floodMask(getPixels(flatten(from)), p.x, p.y, o.tolerance, o.contiguous);
}
const inDoc = (d: DocState, p: Point) => p.x >= 0 && p.y >= 0 && p.x < d.width && p.y < d.height;

export function samplePixel(d: DocState, p: Point): string | null {
  if (!inDoc(d, p)) return null;
  const c = createCanvas(1, 1),
    ctx = ctxOf(c, true);
  renderInto(ctx, d.layers, translate(-Math.floor(p.x), -Math.floor(p.y)), {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  });
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return a ? toHex({ r, g, b }) : null;
}
function pickerDrag(s: Session, p: Point, back: boolean): Drag {
  const pick = (q: Point) => {
    const c = samplePixel(s.state, q);
    if (c) set(back ? { bg: c } : { fg: c });
  };
  pick(p);
  return { move: pick, up: () => {} };
}

// ---------- Gradient, shape and text ----------

function gradientCanvas(d: DocState, a: Point, b: Point): Canvas {
  const { fg, bg, options: o } = get(),
    c = createCanvas(d.width, d.height),
    ctx = ctxOf(c);
  const g =
    o.gradient === "linear"
      ? ctx.createLinearGradient(a.x, a.y, b.x, b.y)
      : ctx.createRadialGradient(
          a.x,
          a.y,
          0,
          a.x,
          a.y,
          Math.max(0.5, Math.hypot(b.x - a.x, b.y - a.y)),
        );
  const stops = [fg, o.gradientTo === "background" ? bg : `${fg}00`];
  if (o.gradientReverse) stops.reverse();
  g.addColorStop(0, stops[0]);
  g.addColorStop(1, stops[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, d.width, d.height);
  if (d.selection) {
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(d.selection.canvas, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  }
  return c;
}

function gradientDrag(s: Session, a: Point): Drag | null {
  const t = editTarget();
  if (!t) return null;
  let b = a;
  const i = t.state.layers.findIndex((l) => l.id === t.layer.id);
  return {
    move(p, e) {
      b = p;
      if (e.shiftKey) {
        const q = Math.PI / 4,
          k = Math.round(Math.atan2(p.y - a.y, p.x - a.x) / q) * q,
          len = Math.hypot(p.x - a.x, p.y - a.y);
        b = { x: a.x + Math.cos(k) * len, y: a.y + Math.sin(k) * len };
      }
      hints.current = { line: [a, b] };
      if (t.isMask) {
        redrawOverlay();
        return;
      }
      const over = {
        ...rasterFrom(gradientCanvas(s.state, a, b), ""),
        parent: t.layer.parent,
        opacity: t.layer.opacity,
        blend: t.layer.blend,
        clipped: t.layer.clipped,
        mask: t.layer.mask,
      };
      setLive({
        ...t.state,
        layers: [...t.state.layers.slice(0, i + 1), over, ...t.state.layers.slice(i + 1)],
      });
    },
    up() {
      hints.current = {};
      setLive(null);
      if (Math.hypot(b.x - a.x, b.y - a.y) >= 1)
        paintImage("Gradient", gradientCanvas(s.state, a, b));
    },
    cancel() {
      hints.current = {};
      setLive(null);
    },
  };
}

function shapeDrag(s: Session, a: Point): Drag {
  const { options: o, fg, bg } = get(),
    start = { x: Math.round(a.x), y: Math.round(a.y) };
  const name = {
    rect: "Rectangle",
    ellipse: "Ellipse",
    polygon: "Polygon",
    star: "Star",
    line: "Line",
  }[o.shape];
  const line = o.shape === "line",
    stroke = line ? Math.max(1, o.shapeStroke || 4) : o.shapeStroke;
  const base = layerBase(name);
  let layer: ShapeLayer | null = null;
  return {
    move(p, e) {
      let q = { x: Math.round(p.x), y: Math.round(p.y) };
      if (e.shiftKey) {
        if (line) {
          const k =
              Math.round(Math.atan2(q.y - start.y, q.x - start.x) / (Math.PI / 4)) * (Math.PI / 4),
            len = Math.hypot(q.x - start.x, q.y - start.y);
          q = { x: start.x + Math.cos(k) * len, y: start.y + Math.sin(k) * len };
        } else q = squared(start, q);
      }
      const r = line ? { ...start, w: q.x - start.x, h: q.y - start.y } : rectFromPoints(start, q);
      if (line ? Math.hypot(r.w, r.h) < 2 : r.w < 1 || r.h < 1) return;
      layer = {
        ...base,
        kind: "shape",
        matrix: translate(r.x, r.y),
        shape: {
          shape: o.shape,
          w: r.w,
          h: r.h,
          fill: line || !(o.shapeFill || !stroke) ? null : fg,
          stroke: line ? fg : stroke ? (o.shapeFill ? bg : fg) : null,
          strokeWidth: stroke,
          radius: o.shapeRadius,
          sides: o.shapeSides,
        },
      };
      setLive({ ...s.state, ...insertAbove(s.state, layer) });
    },
    up() {
      if (layer) addLayer(`Draw ${name.toLowerCase()}`, layer);
    },
    cancel: () => setLive(null),
  };
}

function textClick(s: Session, p: Point) {
  const hit = [...s.state.layers].reverse().find((l): l is TextLayer => {
    if (l.kind !== "text" || !isShown(s.state.layers, l) || lockedBy(s.state.layers, l))
      return false;
    const b = contentBounds(l),
      q = apply(invert(l.matrix), p);
    return (
      !!b &&
      intersect(inflate(b, 4), { ...q, w: 0.1, h: 0.1 }).w > 0 &&
      intersect(inflate(b, 4), { ...q, w: 0.1, h: 0.1 }).h > 0
    );
  });
  if (hit) {
    setActiveLayer(hit.id);
    set({ editingText: hit.id });
    return;
  }
  const { fg, options: o } = get();
  const layer: TextLayer = {
    ...layerBase("Text"),
    kind: "text",
    matrix: translate(Math.round(p.x), Math.round(p.y - o.fontSize * 0.7)),
    text: {
      text: "",
      font: o.font,
      size: o.fontSize,
      color: fg,
      bold: false,
      italic: false,
      align: "left",
      lineHeight: 1.2,
      spacing: 0,
    },
  };
  addTextLayer(layer);
}

// ---------- Crop ----------

const MIN_CROP = 1;
export const cropQuad = (s: Session, c: Crop): Point[] =>
  corners(c.rect).map((p) => apply(viewMatrix(s), p));

export function startCrop() {
  const s = session();
  if (s && !s.crop)
    patchSession({
      crop: { rect: s.state.selection?.bounds ?? docRect(s.state), angle: 0, ratio: null },
    });
  redrawOverlay();
}
export function setCrop(patch: Partial<Crop>) {
  const s = session();
  if (!s?.crop) return;
  const c = { ...s.crop, ...patch },
    { width: w, height: h } = s.state;
  if (patch.ratio) {
    // Keep the center and fit the new shape inside the old frame.
    const r = c.rect,
      k = Math.min(r.w, r.h * patch.ratio),
      cw = Math.max(MIN_CROP, k),
      ch = Math.max(MIN_CROP, k / patch.ratio);
    c.rect = {
      x: clamp(r.x + (r.w - cw) / 2, 0, w - cw),
      y: clamp(r.y + (r.h - ch) / 2, 0, h - ch),
      w: cw,
      h: ch,
    };
  }
  patchSession({ crop: c });
  if (patch.angle !== undefined)
    setLive(
      c.angle
        ? { ...s.state, layers: transformLayers(s.state, straighten(s.state, c.angle)) }
        : null,
    );
  else redrawOverlay();
}
export function finishCrop(ok: boolean) {
  const s = session();
  if (!s?.crop) return;
  const { rect, angle } = s.crop;
  patchSession({ crop: null });
  setLive(null);
  if (ok && (angle || rect.w !== s.state.width || rect.h !== s.state.height))
    applyCrop(rect, angle);
  set({ tool: "move" });
}

function cropDrag(s: Session, a: Point): Drag | null {
  if (!s.crop) startCrop();
  const c = session()!.crop!,
    r = c.rect,
    { width: W, height: H } = s.state;
  const grip = hitGrip(cropQuad(s, c), null, apply(viewMatrix(s), a));
  const put = (rect: Rect) => {
    if (rect.w >= MIN_CROP && rect.h >= MIN_CROP) setCrop({ rect });
  };
  const inside = a.x >= r.x && a.y >= r.y && a.x <= r.x + r.w && a.y <= r.y + r.h,
    whole = r.w === W && r.h === H;
  if (!grip && inside && !whole)
    return {
      move: (p) =>
        put({
          ...r,
          x: clamp(Math.round(r.x + p.x - a.x), 0, W - r.w),
          y: clamp(Math.round(r.y + p.y - a.y), 0, H - r.h),
        }),
      up: () => {},
    };
  const [u, v] = grip?.type === "scale" ? grip.at : [1, 1];
  const pin = grip
    ? { x: r.x + r.w * (1 - u), y: r.y + r.h * (1 - v) }
    : { x: clamp(a.x, 0, W), y: clamp(a.y, 0, H) };
  return {
    move(p) {
      const q = { x: clamp(p.x, 0, W), y: clamp(p.y, 0, H) };
      const x = rectFromPoints(pin, q),
        n = { ...x };
      if (u === 0.5) {
        n.x = r.x;
        n.w = r.w;
      }
      if (v === 0.5) {
        n.y = r.y;
        n.h = r.h;
      }
      if (c.ratio) {
        // The dragged side leads, and the frame stays inside the image.
        const left = u === 0.5 ? false : q.x < pin.x,
          up = v === 0.5 ? false : q.y < pin.y;
        const roomW = u === 0.5 ? W : left ? pin.x : W - pin.x,
          roomH = v === 0.5 ? H : up ? pin.y : H - pin.y;
        const w = Math.min(
            v === 0.5 ? n.w : u === 0.5 ? n.h * c.ratio : Math.max(n.w, n.h * c.ratio),
            roomW,
            roomH * c.ratio,
          ),
          h = w / c.ratio;
        n.w = w;
        n.h = h;
        n.x = u === 0.5 ? clamp(r.x + (r.w - w) / 2, 0, W - w) : left ? pin.x - w : pin.x;
        n.y = v === 0.5 ? clamp(r.y + (r.h - h) / 2, 0, H - h) : up ? pin.y - h : pin.y;
        put(n);
        return;
      }
      const x0 = Math.round(n.x),
        y0 = Math.round(n.y);
      put({ x: x0, y: y0, w: Math.round(n.x + n.w) - x0, h: Math.round(n.y + n.h) - y0 });
    },
    up: () => {},
  };
}

// ---------- Entry point ----------

/** Starts whatever the tool does at p. Returns null when a click was enough. */
export function beginDrag(tool: Tool, p: Point, e: PointerEvent): Drag | null {
  const s = session();
  if (!s) return null;
  switch (tool) {
    case "move":
      return moveDrag(s, p);
    case "marquee":
      return marqueeDrag(s, p, e);
    case "lasso":
      return lassoDrag(s, p, e);
    case "wand": {
      if (!inDoc(s.state, p)) {
        deselect();
        return null;
      }
      setSelection(
        sel.combine(
          s.state.selection,
          maskToCanvas(similar(s, p), s.state.width, s.state.height),
          modeFor(s, e),
        ),
        "Color select",
      );
      return null;
    }
    case "crop":
      return cropDrag(s, p);
    case "picker":
      return pickerDrag(s, p, e.altKey);
    case "brush":
      if (e.altKey) return pickerDrag(s, p, false);
      return brushDrag("brush", s, p, e);
    case "eraser":
    case "clone":
    case "heal":
    case "retouch":
      return brushDrag(tool, s, p, e);
    case "bucket": {
      if (!inDoc(s.state, p) || !editTarget()) return null;
      const img = maskToCanvas(similar(s, p), s.state.width, s.state.height),
        c = ctxOf(img);
      c.globalCompositeOperation = "source-in";
      c.fillStyle = get().fg;
      c.fillRect(0, 0, img.width, img.height);
      paintImage("Fill", img, docRect(s.state));
      return null;
    }
    case "gradient":
      return gradientDrag(s, p);
    case "text":
      textClick(s, p);
      return null;
    case "shape":
      return shapeDrag(s, p);
    case "hand": {
      let x = e.clientX,
        y = e.clientY;
      return {
        move(_, ev) {
          panBy(ev.clientX - x, ev.clientY - y);
          x = ev.clientX;
          y = ev.clientY;
        },
        up: () => {},
      };
    }
    case "zoom": {
      const at = apply(viewMatrix(s), p),
        z = s.view.zoom,
        x0 = e.clientX;
      let dragged = false;
      return {
        move(_, ev) {
          const d = ev.clientX - x0;
          if (Math.abs(d) > 3) dragged = true;
          if (dragged) zoomTo(z * 2 ** (d / 120), at);
        },
        up(_, ev) {
          if (!dragged) zoomTo(ev.altKey ? z / 1.5 : z * 1.5, at);
        },
      };
    }
  }
}
