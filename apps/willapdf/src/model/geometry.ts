import type { Box, Matrix, Point, Rect } from "./types";

/** `mul(a, b)` applies `a` first, then `b`, as in the PDF specification. */
export const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
export const invert = (m: Matrix): Matrix => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [
    m[3] / d,
    -m[1] / d,
    -m[2] / d,
    m[0] / d,
    (m[2] * m[5] - m[3] * m[4]) / d,
    (m[1] * m[4] - m[0] * m[5]) / d,
  ];
};
export const apply = (m: Matrix, [x, y]: Point): Point => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
export const bounds = (points: Point[]): Rect => {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
export const corners = (r: Rect): Point[] => [
  [r.x, r.y],
  [r.x + r.w, r.y],
  [r.x + r.w, r.y + r.h],
  [r.x, r.y + r.h],
];
export const mapRect = (m: Matrix, r: Rect) => bounds(corners(r).map((p) => apply(m, p)));
export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const contains = (a: Rect, b: Rect, slack = 0) =>
  b.x >= a.x - slack &&
  b.y >= a.y - slack &&
  b.x + b.w <= a.x + a.w + slack &&
  b.y + b.h <= a.y + a.h + slack;
export const grow = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  w: r.w + 2 * by,
  h: r.h + 2 * by,
});
export const rectOf = (a: Point, b: Point) => bounds([a, b]);

const SIN = [0, 1, 0, -1];
const quarter = (turn: number) => (((Math.round(turn / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
export const normalTurn = (turn: number) => quarter(turn) * 90;

/** From inside the box, origin at its bottom left corner and y up, to the page. */
export const boxMatrix = (b: Box): Matrix => {
  const q = quarter(b.turn),
    s = SIN[q],
    c = SIN[(q + 1) % 4];
  return mul([1, 0, 0, 1, -b.w / 2, -b.h / 2], [c, s, -s, c, b.cx, b.cy]);
};
export const boxRect = (b: Box): Rect => mapRect(boxMatrix(b), { x: 0, y: 0, w: b.w, h: b.h });
/** The upright box that covers a rectangle on a page turned by `turn`. */
export const boxFrom = (r: Rect, turn: number): Box => {
  const side = quarter(turn) % 2 === 1;
  return {
    cx: r.x + r.w / 2,
    cy: r.y + r.h / 2,
    w: side ? r.h : r.w,
    h: side ? r.w : r.h,
    turn: normalTurn(turn),
  };
};

/** From the page to what the reader sees: origin at the top left, y down, `scale` pixels per point. */
export const pageToView = (view: Rect, turn: number, scale = 1): Matrix => {
  const q = quarter(turn),
    { x, y, w, h } = view;
  const m: Matrix =
    q === 0
      ? [1, 0, 0, -1, -x, y + h]
      : q === 1
        ? [0, 1, 1, 0, -y, -x]
        : q === 2
          ? [-1, 0, 0, 1, x + w, -y]
          : [0, -1, -1, 0, y + h, x + w];
  return mul(m, [scale, 0, 0, scale, 0, 0]);
};
/** Width and height as the reader sees them. */
export const shownSize = (view: Rect, turn: number) =>
  quarter(turn) % 2 ? { w: view.h, h: view.w } : { w: view.w, h: view.h };
