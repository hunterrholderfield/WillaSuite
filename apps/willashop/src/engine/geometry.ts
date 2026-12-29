/** Affine matrix in canvas order: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = readonly [number, number, number, number, number, number];
export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Returns m * n: n is applied first, then m. */
export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return IDENTITY;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y = x): Matrix => [x, 0, 0, y, 0, 0];
export function rotate(rad: number): Matrix {
  const c = Math.cos(rad),
    s = Math.sin(rad);
  return [c, s, -s, c, 0, 0];
}
/** Conjugates m so that it acts around the point p. */
export const around = (m: Matrix, p: Point): Matrix =>
  multiply(translate(p.x, p.y), multiply(m, translate(-p.x, -p.y)));

export const apply = (m: Matrix, p: Point): Point => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});

/** True when the matrix only shifts by whole pixels, so no resampling happens. */
export const isPixelAligned = (m: Matrix): boolean =>
  m[0] === 1 &&
  m[1] === 0 &&
  m[2] === 0 &&
  m[3] === 1 &&
  Number.isInteger(m[4]) &&
  Number.isInteger(m[5]);

export function corners(r: Rect): [Point, Point, Point, Point] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
}

export function boundsOf(points: Point[]): Rect {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const transformRect = (m: Matrix, r: Rect): Rect =>
  boundsOf(corners(r).map((p) => apply(m, p)));

/** Grows the rectangle to whole pixels. The epsilon absorbs float noise from matrix math. */
export function roundOut(r: Rect): Rect {
  const e = 1e-6;
  const x = Math.floor(r.x + e),
    y = Math.floor(r.y + e);
  return { x, y, w: Math.ceil(r.x + r.w - e) - x, h: Math.ceil(r.y + r.h - e) - y };
}

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
}

export function union(a: Rect | null, b: Rect | null): Rect | null {
  if (!a || a.w <= 0 || a.h <= 0) return b;
  if (!b || b.w <= 0 || b.h <= 0) return a;
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export const inflate = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  w: r.w + by * 2,
  h: r.h + by * 2,
});
export const isEmpty = (r: Rect): boolean => r.w <= 0 || r.h <= 0;
export const rectFromPoints = (a: Point, b: Point): Rect => boundsOf([a, b]);
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
