import { ringArea } from "./geom";
import { restPose } from "./make";
import type { Drawing, Ease, Pose, Project, Shape, Stroke, Track } from "./types";

const EASES: Record<Ease, (t: number) => number> = {
  linear: (t) => t,
  in: (t) => t * t,
  out: (t) => 1 - (1 - t) ** 2,
  inout: (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2),
  // Falls, then bounces three times, each time lower.
  bounce: (t) => {
    const k = 7.5625;
    if (t < 1 / 2.75) return k * t * t;
    if (t < 2 / 2.75) return k * (t - 1.5 / 2.75) ** 2 + 0.75;
    if (t < 2.5 / 2.75) return k * (t - 2.25 / 2.75) ** 2 + 0.9375;
    return k * (t - 2.625 / 2.75) ** 2 + 0.984375;
  },
};
export const ease = (kind: Ease, t: number) => EASES[kind](t);

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const mixPose = (a: Pose, b: Pose, t: number): Pose => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  rot: lerp(a.rot, b.rot, t),
  sx: lerp(a.sx, b.sx, t),
  sy: lerp(a.sy, b.sy, t),
  alpha: lerp(a.alpha, b.alpha, t),
  px: lerp(a.px, b.px, t),
  py: lerp(a.py, b.py, t),
});

/** What a layer shows on one frame. */
export interface View {
  cell: number;
  drawing: Drawing | null;
  pose: Pose;
  /** How far along an in-between is, from 0 on a cell's own frame. */
  t: number;
}

const find = (t: Track, frame: number) => {
  let i = t.cells.length - 1;
  while (i >= 0 && t.cells[i].at > frame) i--;
  return i;
};

export function viewAt(
  p: Pick<Project, "drawings">,
  track: Track,
  frame: number,
  morphs = true,
): View {
  const i = find(track, frame);
  const cell = track.cells[i];
  if (!cell) return { cell: -1, drawing: null, pose: restPose(), t: 0 };
  const drawing = cell.drawing ? (p.drawings[cell.drawing] ?? null) : null;
  const next = track.cells[i + 1];
  const still = { cell: i, drawing, pose: cell.pose, t: 0 };
  if (!cell.tween || !next || frame === cell.at) return still;
  const passed = frame - cell.at;
  const held = passed - (passed % cell.tween.step);
  if (!held) return still;
  const t = held / (next.at - cell.at);
  const eased = ease(cell.tween.ease, t);
  const target = next.drawing ? p.drawings[next.drawing] : null;
  return {
    cell: i,
    drawing:
      morphs && cell.tween.kind === "morph" && drawing && target
        ? morph(drawing, target, eased)
        : drawing,
    pose: mixPose(cell.pose, next.pose, eased),
    t: eased,
  };
}

export const poseAt = (p: Project, t: Track, frame: number) => viewAt(p, t, frame, false).pose;

/* ---- Morphing ---- */

const cache = new WeakMap<Drawing, { to: Drawing; made: Map<number, Drawing> }>();

/**
 * Bends one drawing into another. Shapes are paired in the order they were drawn, lines with
 * lines and areas with areas. Shapes without a partner swap over halfway.
 */
export function morph(a: Drawing, b: Drawing, t: number): Drawing {
  if (a === b) return a;
  let known = cache.get(a);
  if (known?.to !== b) {
    known = { to: b, made: new Map() };
    cache.set(a, known);
  }
  const old = known.made.get(t);
  if (old) return old;
  const pool = { stroke: [] as Shape[], area: [] as Shape[], picture: [] as Shape[] };
  for (const s of b.shapes) pool[s.kind].push(s);
  const shapes: Shape[] = [];
  for (const s of a.shapes) {
    const to = pool[s.kind].shift();
    if (to) shapes.push(mixShape(s, to, t));
    else if (t < 0.5) shapes.push(s);
  }
  if (t >= 0.5) {
    const rest = new Set([...pool.stroke, ...pool.area, ...pool.picture]);
    shapes.push(...b.shapes.filter((s) => rest.has(s)));
  }
  const made = { id: `${a.id}~${t}`, shapes };
  known.made.set(t, made);
  return made;
}

function mixShape(a: Shape, b: Shape, t: number): Shape {
  const paint = (x: string, y: string) => (x === y || t < 0.5 ? x : y);
  if (a.kind === "stroke" && b.kind === "stroke") {
    const [x, y] = match(a.pts, towards(a, b), 3);
    return {
      id: a.id,
      kind: "stroke",
      pts: x.map((v, i) => lerp(v, y[i], t)),
      paint: paint(a.paint, b.paint),
      ...(a.sharp && b.sharp ? { sharp: true } : {}),
    };
  }
  if (a.kind === "area" && b.kind === "area") {
    const n = Math.min(a.rings.length, b.rings.length);
    const rings = a.rings.slice(0, n).map((r, i) => mixRing(r, b.rings[i], t));
    rings.push(...(t < 0.5 ? a : b).rings.slice(n));
    return { id: a.id, kind: "area", rings, paint: paint(a.paint, b.paint) };
  }
  if (a.kind === "picture" && b.kind === "picture") {
    const near = t < 0.5 ? a : b;
    const m = a.m.map((v, i) => lerp(v, b.m[i], t)) as typeof a.m;
    return { ...near, id: a.id, m: near === a || a.asset === b.asset ? m : b.m };
  }
  return t < 0.5 ? a : b;
}

/** The points of `b`, turned around when that brings its ends closer to those of `a`. */
function towards(a: Stroke, b: Stroke): number[] {
  const n = a.pts.length;
  const m = b.pts.length;
  const d = (i: number, j: number) => Math.hypot(a.pts[i] - b.pts[j], a.pts[i + 1] - b.pts[j + 1]);
  if (d(0, 0) + d(n - 3, m - 3) <= d(0, m - 3) + d(n - 3, 0)) return b.pts;
  const out: number[] = [];
  for (let i = m - 3; i >= 0; i -= 3) out.push(...b.pts.slice(i, i + 3));
  return out;
}

/** How far along a line each point is, from 0 to 1. */
function along(pts: number[], dims: number): number[] {
  const out = [0];
  for (let i = dims; i < pts.length; i += dims)
    out.push(
      out[out.length - 1] + Math.hypot(pts[i] - pts[i - dims], pts[i + 1] - pts[i - dims + 1]),
    );
  const total = out[out.length - 1] || 1;
  return out.map((v) => v / total);
}

/** Gives two lines the same number of points, adding to each the places where the other has one. */
function match(a: number[], b: number[], dims: number): [number[], number[]] {
  const ta = along(a, dims);
  const tb = along(b, dims);
  const all = [...ta, ...tb].sort((x, y) => x - y).filter((v, i, l) => !i || v - l[i - 1] > 1e-4);
  const sample = (pts: number[], ts: number[]) => {
    const out: number[] = [];
    let i = 0;
    for (const t of all) {
      while (i < ts.length - 2 && ts[i + 1] < t) i++;
      const j = Math.min(i + 1, ts.length - 1);
      const k = ts[j] > ts[i] ? Math.min(1, Math.max(0, (t - ts[i]) / (ts[j] - ts[i]))) : 0;
      for (let d = 0; d < dims; d++) out.push(lerp(pts[i * dims + d], pts[j * dims + d], k));
    }
    return out;
  };
  return [sample(a, ta), sample(b, tb)];
}

function mixRing(a: number[], b: number[], t: number): number[] {
  let to = b;
  if (ringArea(a) > 0 !== ringArea(b) > 0) {
    to = [];
    for (let i = b.length - 2; i >= 0; i -= 2) to.push(b[i], b[i + 1]);
  }
  // Start both outlines at the same side of their middle, so that the shape does not spin.
  const middle = (r: number[]) => {
    let x = 0;
    let y = 0;
    for (let i = 0; i < r.length; i += 2) {
      x += r[i];
      y += r[i + 1];
    }
    return [(x * 2) / r.length, (y * 2) / r.length];
  };
  const [ax, ay] = middle(a);
  const [bx, by] = middle(to);
  let best = 0;
  let least = Infinity;
  for (let i = 0; i < to.length; i += 2) {
    const d = Math.hypot(to[i] - bx - (a[0] - ax), to[i + 1] - by - (a[1] - ay));
    if (d < least) {
      least = d;
      best = i;
    }
  }
  const from = [...a, a[0], a[1]];
  const turned = [...to.slice(best), ...to.slice(0, best), to[best], to[best + 1]];
  const [x, y] = match(from, turned, 2);
  return x.slice(0, -2).map((v, i) => lerp(v, y[i], t));
}
