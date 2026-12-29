import type { Item, Pt, Rect } from "./types";

const RAD = Math.PI / 180;
export const turn = (p: Pt, around: Pt, degrees: number): Pt => {
  if (!degrees) return p;
  const c = Math.cos(degrees * RAD),
    s = Math.sin(degrees * RAD),
    dx = p.x - around.x,
    dy = p.y - around.y;
  return { x: around.x + dx * c - dy * s, y: around.y + dx * s + dy * c };
};
export const centerOf = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
/** From a place on the page to the item's own coordinates, where its unturned box starts at 0, 0. */
export const toLocal = (item: Item, p: Pt): Pt => {
  const q = turn(p, centerOf(item), -item.rot);
  return { x: q.x - item.x, y: q.y - item.y };
};
export const toPage = (item: Item, p: Pt): Pt =>
  turn({ x: p.x + item.x, y: p.y + item.y }, centerOf(item), item.rot);
/** Top left, top right, bottom right, bottom left, on the page. */
export const corners = (item: Item): Pt[] =>
  [
    { x: 0, y: 0 },
    { x: item.w, y: 0 },
    { x: item.w, y: item.h },
    { x: 0, y: item.h },
  ].map((p) => toPage(item, p));
export const boundsOf = (points: Pt[]): Rect => {
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
export const itemBounds = (item: Item): Rect => boundsOf(corners(item));
export const union = (rects: Rect[]): Rect | null =>
  rects.length ? boundsOf(rects.flatMap((r) => [r, { x: r.x + r.w, y: r.y + r.h }])) : null;
export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const contains = (r: Rect, p: Pt) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

/** Corner points of a polygon item, in its own coordinates. */
export const polygonPoints = (w: number, h: number, sides: number): Pt[] =>
  Array.from({ length: Math.max(3, sides) }, (_, i) => {
    const a = (i / Math.max(3, sides)) * Math.PI * 2 - Math.PI / 2;
    return { x: w / 2 + (Math.cos(a) * w) / 2, y: h / 2 + (Math.sin(a) * h) / 2 };
  });
