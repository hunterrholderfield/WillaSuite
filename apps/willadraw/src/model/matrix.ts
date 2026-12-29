import type { Box, Matrix, Pt } from "./types";

export const ID: Matrix = [1, 0, 0, 1, 0, 0];
/** mul(a, b) applies b first, then a. */
export const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
export const apply = (m: Matrix, p: Pt): Pt => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});
export const det = (m: Matrix) => m[0] * m[3] - m[1] * m[2];
export const invert = (m: Matrix): Matrix => {
  const d = det(m) || 1e-12;
  return [
    m[3] / d,
    -m[1] / d,
    -m[2] / d,
    m[0] / d,
    (m[2] * m[5] - m[3] * m[4]) / d,
    (m[1] * m[4] - m[0] * m[5]) / d,
  ];
};
export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y = x): Matrix => [x, 0, 0, y, 0, 0];
export const rotate = (deg: number): Matrix => {
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
};
/** Apply m around a fixed point. */
export const about = (m: Matrix, c: Pt): Matrix =>
  mul(translate(c.x, c.y), mul(m, translate(-c.x, -c.y)));
export const angleOf = (m: Matrix) => (Math.atan2(m[1], m[0]) * 180) / Math.PI;
/** True when the axes stay at right angles, so the matrix is a rotation and a scale without skew. */
export const isOrthogonal = (m: Matrix) => {
  const dot = m[0] * m[2] + m[1] * m[3];
  return Math.abs(dot) <= 1e-6 * (Math.hypot(m[0], m[1]) * Math.hypot(m[2], m[3]) + 1e-9);
};
export const css = (m: Matrix) => `matrix(${m.map((v) => +v.toFixed(6)).join(",")})`;

export const boxOf = (pts: Pt[]): Box | null => {
  if (!pts.length) return null;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
export const corners = (b: Box): Pt[] => [
  { x: b.x, y: b.y },
  { x: b.x + b.w, y: b.y },
  { x: b.x + b.w, y: b.y + b.h },
  { x: b.x, y: b.y + b.h },
];
export const union = (boxes: (Box | null)[]): Box | null =>
  boxOf(boxes.flatMap((b) => (b ? corners(b) : [])));
export const center = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const intersects = (a: Box, b: Box) =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
