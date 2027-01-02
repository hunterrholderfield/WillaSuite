import { booleanOp, ClipType, FillRule, type Paths64 } from "clipper2-ts";
import { makeArea } from "./make";
import type { Area, Matrix, Picture, Point, Pose, Shape, Stroke } from "./types";

/* ---- Matrices ---- */

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** First `b`, then `a`. */
export const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export const apply = (m: Matrix, x: number, y: number): Point => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

/** How much a matrix enlarges things, ignoring direction. */
export const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

export function poseMatrix(p: Pose): Matrix {
  const a = (p.rot * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const m: Matrix = [cos * p.sx, sin * p.sx, -sin * p.sy, cos * p.sy, p.x + p.px, p.y + p.py];
  m[4] -= m[0] * p.px + m[2] * p.py;
  m[5] -= m[1] * p.px + m[3] * p.py;
  return m;
}

/** Moves the pivot without moving the drawing. */
export function movePivot(p: Pose, px: number, py: number): Pose {
  const [sx, sy] = apply(poseMatrix(p), px, py);
  return { ...p, px, py, x: sx - px, y: sy - py };
}

/* ---- Lines ---- */

/** Drops points that sit within `tolerance` of a straight line, looking at every one of `dims`. */
export function simplify(pts: number[], dims: number, tolerance: number): number[] {
  const n = pts.length / dims;
  if (n < 3) return pts;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    let worst = tolerance;
    let at = -1;
    const ax = pts[a * dims];
    const ay = pts[a * dims + 1];
    const dx = pts[b * dims] - ax;
    const dy = pts[b * dims + 1] - ay;
    const len = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const x = pts[i * dims] - ax;
      const y = pts[i * dims + 1] - ay;
      const t = len ? Math.min(1, Math.max(0, (x * dx + y * dy) / len)) : 0;
      let d = Math.hypot(x - t * dx, y - t * dy);
      if (dims > 2) {
        const w = pts[a * dims + 2] + t * (pts[b * dims + 2] - pts[a * dims + 2]);
        d = Math.max(d, Math.abs(pts[i * dims + 2] - w) / 2);
      }
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at >= 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++)
    if (keep[i]) for (let k = 0; k < dims; k++) out.push(pts[i * dims + k]);
  return out;
}

const CORNER = Math.cos((65 * Math.PI) / 180);

/** Fills in a smooth curve between the points. Hard corners stay hard. */
export function smoothPoints(pts: number[], spacing = 5): number[] {
  const n = pts.length / 3;
  if (n < 3) return pts;
  const len = (i: number) =>
    Math.hypot(pts[i * 3 + 3] - pts[i * 3], pts[i * 3 + 4] - pts[i * 3 + 1]) || 1e-6;
  /** Direction at a point, per unit of length, leaving toward or arriving from segment `seg`. */
  const tangent = (i: number, seg: number): Point => {
    const one = (s: number): Point => [
      (pts[s * 3 + 3] - pts[s * 3]) / len(s),
      (pts[s * 3 + 4] - pts[s * 3 + 1]) / len(s),
    ];
    if (i === 0 || i === n - 1) return one(seg);
    const a = one(i - 1);
    const b = one(i);
    if (a[0] * b[0] + a[1] * b[1] < CORNER) return one(seg);
    const la = len(i - 1);
    const lb = len(i);
    return [(a[0] * lb + b[0] * la) / (la + lb), (a[1] * lb + b[1] * la) / (la + lb)];
  };
  const out = [pts[0], pts[1], pts[2]];
  for (let i = 0; i < n - 1; i++) {
    const d = len(i);
    const steps = Math.min(40, Math.ceil(d / spacing));
    const [x0, y0, w0, x1, y1, w1] = pts.slice(i * 3, i * 3 + 6);
    const t0 = tangent(i, i);
    const t1 = tangent(i + 1, i);
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const h1 = 2 * t3 - 3 * t2 + 1;
      const h2 = t3 - 2 * t2 + t;
      const h3 = -2 * t3 + 3 * t2;
      const h4 = t3 - t2;
      out.push(
        h1 * x0 + h2 * d * t0[0] + h3 * x1 + h4 * d * t1[0],
        h1 * y0 + h2 * d * t0[1] + h3 * y1 + h4 * d * t1[1],
        w0 + (w1 - w0) * t,
      );
    }
  }
  return out;
}

/** An arc around a point, always turning the same way so that every ring winds alike. */
function arc(out: number[], x: number, y: number, r: number, from: number, sweep: number) {
  const steps = Math.max(2, Math.ceil((sweep / Math.PI) * Math.min(18, 4 + r)));
  for (let i = 0; i <= steps; i++) {
    const a = from - (sweep * i) / steps;
    out.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
}

/** The rings that cover a stroke. Fill them together with the nonzero rule. */
export function strokeRings(s: Pick<Stroke, "pts" | "sharp">): number[][] {
  const raw = s.sharp ? s.pts : smoothPoints(s.pts);
  const p: number[] = [];
  for (let i = 0; i < raw.length; i += 3) {
    const k = p.length;
    if (k && Math.hypot(raw[i] - p[k - 3], raw[i + 1] - p[k - 2]) < 0.01) continue;
    p.push(raw[i], raw[i + 1], Math.max(0.05, raw[i + 2] / 2));
  }
  const n = p.length / 3;
  if (n === 1) {
    const ring: number[] = [];
    arc(ring, p[0], p[1], p[2], 0, Math.PI * 2);
    return [ring];
  }
  const rings: number[][] = [];
  const left: number[] = [];
  const right: number[] = [];
  const angle = (i: number) => Math.atan2(p[i * 3 + 4] - p[i * 3 + 1], p[i * 3 + 3] - p[i * 3]);
  for (let i = 0; i < n; i++) {
    const [x, y, r] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    const before = angle(Math.max(0, i - 1));
    const after = angle(Math.min(n - 2, i));
    let turn = after - before;
    turn -= Math.round(turn / (Math.PI * 2)) * Math.PI * 2;
    if (Math.abs(turn) > 0.5) {
      // Too sharp for the two edges to meet cleanly, so cover the joint with a disc.
      const disc: number[] = [];
      arc(disc, x, y, r, 0, Math.PI * 2);
      rings.push(disc);
      for (const a of [before, after]) {
        left.push(x - Math.sin(a) * r, y + Math.cos(a) * r);
        right.push(x + Math.sin(a) * r, y - Math.cos(a) * r);
      }
    } else {
      const a = before + turn / 2;
      left.push(x - Math.sin(a) * r, y + Math.cos(a) * r);
      right.push(x + Math.sin(a) * r, y - Math.cos(a) * r);
    }
  }
  const ring = left;
  const end = angle(n - 2);
  arc(ring, p[n * 3 - 3], p[n * 3 - 2], p[n * 3 - 1], end + Math.PI / 2, Math.PI);
  for (let i = right.length - 2; i >= 0; i -= 2) ring.push(right[i], right[i + 1]);
  arc(ring, p[0], p[1], p[2], angle(0) - Math.PI / 2, Math.PI);
  rings.push(ring);
  return rings;
}

/* ---- Areas ---- */

export function ringArea(r: number[]): number {
  let sum = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    sum += r[j] * r[i + 1] - r[i] * r[j + 1];
  return sum / 2;
}

export function inRing(r: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    if (
      r[i + 1] > y !== r[j + 1] > y &&
      x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]
    )
      inside = !inside;
  return inside;
}

const GRID = 64;
const toClipper = (rings: number[][]): Paths64 =>
  rings.map((r) => {
    const path = [];
    for (let i = 0; i < r.length; i += 2)
      path.push({ x: Math.round(r[i] * GRID), y: Math.round(r[i + 1] * GRID) });
    return path;
  });
const fromClipper = (paths: Paths64): number[][] =>
  paths.map((p) => p.flatMap((q) => [Number(q.x) / GRID, Number(q.y) / GRID]));

/** Turns overlapping rings into clean ones, where outer edges and holes wind opposite ways. */
const flatten = (rings: number[][], rule: FillRule) =>
  booleanOp(ClipType.Union, toClipper(rings), null, rule);

/** The clean outline of a shape, or null for pictures. */
function shapePaths(s: Shape): Paths64 | null {
  if (s.kind === "stroke") return flatten(strokeRings(s), FillRule.NonZero);
  return s.kind === "area" ? flatten(s.rings, FillRule.EvenOdd) : null;
}

/** Splits clean rings into separate islands, each with its own holes. */
function islands(rings: number[][]): number[][][] {
  const sign = (r: number[]) => ringArea(r) > 0;
  const outer = rings.filter(sign).map((r) => [r]);
  for (const hole of rings.filter((r) => !sign(r))) {
    const home = outer
      .filter(([o]) => inRing(o, hole[0], hole[1]))
      .sort((a, b) => ringArea(a[0]) - ringArea(b[0]))[0];
    home?.push(hole);
  }
  return outer;
}

/** Cuts an eraser line out of shapes. Shapes that it does not touch are returned as they are. */
export function erase(shapes: Shape[], eraser: Stroke): Shape[] {
  const cut = flatten(strokeRings(eraser), FillRule.NonZero);
  const hit = bounds(eraser);
  return shapes.flatMap((s): Shape[] => {
    if (s.kind === "picture" || !overlaps(bounds(s), hit)) return [s];
    const paths = shapePaths(s) as Paths64;
    if (!booleanOp(ClipType.Intersection, paths, cut, FillRule.NonZero).length) return [s];
    const left = fromClipper(booleanOp(ClipType.Difference, paths, cut, FillRule.NonZero))
      .filter((r) => Math.abs(ringArea(r)) > 0.5)
      .map((r) => simplify(r, 2, 0.1));
    return islands(left).map((rings) => makeArea(rings, s.paint));
  });
}

/* ---- Bounds ---- */

export type Box = [x0: number, y0: number, x1: number, y1: number];
const EMPTY: Box = [Infinity, Infinity, -Infinity, -Infinity];

const grow = (b: Box, x: number, y: number, r = 0) => {
  if (x - r < b[0]) b[0] = x - r;
  if (y - r < b[1]) b[1] = y - r;
  if (x + r > b[2]) b[2] = x + r;
  if (y + r > b[3]) b[3] = y + r;
};

const known = new WeakMap<object, Box>();
export function bounds(s: Shape): Box {
  const old = known.get(s);
  if (old) return old;
  const b: Box = [...EMPTY];
  if (s.kind === "stroke")
    for (let i = 0; i < s.pts.length; i += 3) grow(b, s.pts[i], s.pts[i + 1], s.pts[i + 2] / 2);
  else if (s.kind === "area")
    for (const r of s.rings) for (let i = 0; i < r.length; i += 2) grow(b, r[i], r[i + 1]);
  else for (const [x, y] of pictureCorners(s)) grow(b, x, y);
  known.set(s, b);
  return b;
}

export const pictureCorners = (s: Picture): Point[] => [
  apply(s.m, 0, 0),
  apply(s.m, s.width, 0),
  apply(s.m, s.width, s.height),
  apply(s.m, 0, s.height),
];

export function boundsOf(shapes: readonly Shape[]): Box | null {
  const b: Box = [...EMPTY];
  for (const s of shapes) {
    const o = bounds(s);
    grow(b, o[0], o[1]);
    grow(b, o[2], o[3]);
  }
  return b[0] <= b[2] ? b : null;
}

export const overlaps = (a: Box, b: Box) =>
  a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/* ---- Changing shapes ---- */

export function transformShape<T extends Shape>(s: T, m: Matrix): T {
  if (s.kind === "picture") return { ...s, m: mul(m, s.m) };
  if (s.kind === "area")
    return {
      ...s,
      rings: s.rings.map((r) => {
        const out = new Array<number>(r.length);
        for (let i = 0; i < r.length; i += 2) [out[i], out[i + 1]] = apply(m, r[i], r[i + 1]);
        return out;
      }),
    };
  const k = scaleOf(m);
  const pts = new Array<number>(s.pts.length);
  for (let i = 0; i < pts.length; i += 3) {
    [pts[i], pts[i + 1]] = apply(m, s.pts[i], s.pts[i + 1]);
    pts[i + 2] = s.pts[i + 2] * k;
  }
  return { ...s, pts };
}

/** Pushes the parts of a shape near (x, y) by (dx, dy), fading out toward `radius`. */
export function bend(s: Shape, x: number, y: number, dx: number, dy: number, radius: number) {
  const b = bounds(s);
  if (s.kind === "picture" || !overlaps(b, [x - radius, y - radius, x + radius, y + radius]))
    return s;
  const push = (px: number, py: number): Point => {
    const d = Math.hypot(px - x, py - y) / radius;
    if (d >= 1) return [px, py];
    const k = (1 - d * d) ** 2;
    return [px + dx * k, py + dy * k];
  };
  if (s.kind === "stroke") {
    // Sharp lines only have points at their corners, so they get more before they can bend.
    const pts = simplify(smoothPoints(s.sharp ? divide(s.pts) : s.pts, radius / 8), 3, 0);
    for (let i = 0; i < pts.length; i += 3) [pts[i], pts[i + 1]] = push(pts[i], pts[i + 1]);
    return { ...s, pts: simplify(pts, 3, 0.25), sharp: false } as Stroke;
  }
  return {
    ...s,
    rings: s.rings.map((r) => {
      const closed = [...r, r[0], r[1]];
      const out: number[] = [];
      for (let i = 0; i < closed.length - 2; i += 2) {
        const [ax, ay, bx, by] = closed.slice(i, i + 4);
        const near =
          Math.min(Math.hypot(ax - x, ay - y), Math.hypot(bx - x, by - y)) <
          radius + Math.hypot(bx - ax, by - ay);
        const n = near ? Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (radius / 8))) : 1;
        for (let k = 0; k < n; k++)
          out.push(...push(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n));
      }
      return simplify(out, 2, 0.15);
    }),
  } as Area;
}

const divide = (pts: number[]) => {
  const out = pts.slice(0, 3);
  for (let i = 3; i < pts.length; i += 3)
    for (let k = 1; k <= 8; k++)
      for (let j = 0; j < 3; j++)
        out.push(pts[i - 3 + j] + ((pts[i + j] - pts[i - 3 + j]) * k) / 8);
  return out;
};
