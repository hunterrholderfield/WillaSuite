/** The selection frame: where its handles are, and what dragging them does. No state in here. */
import { withBox } from "../model/doc";
import { boundsOf, centerOf, corners, turn } from "../model/geometry";
import type { Item, Pt, Rect } from "../model/types";

export interface Frame extends Rect {
  rot: number;
}
export type Handle = readonly [0 | 0.5 | 1, 0 | 0.5 | 1];
export const HANDLES: Handle[] = [
  [0, 0],
  [0.5, 0],
  [1, 0],
  [1, 0.5],
  [1, 1],
  [0.5, 1],
  [0, 1],
  [0, 0.5],
];

/** One item keeps its own turned frame. More than one get an upright box around them. */
export const frameAround = (items: Item[]): Frame | null => {
  if (!items.length) return null;
  if (items.length === 1) {
    const { x, y, w, h, rot } = items[0];
    return { x, y, w, h, rot };
  }
  return { ...boundsOf(items.flatMap(corners)), rot: 0 };
};
export const framePoint = (f: Frame, [hx, hy]: readonly [number, number]): Pt =>
  turn({ x: f.x + hx * f.w, y: f.y + hy * f.h }, centerOf(f), f.rot);

/**
 * The frame after dragging a handle to a place. The opposite handle stays put, or the center with
 * `center`. `keep` holds the proportions.
 */
export const resizeFrame = (
  f: Frame,
  [hx, hy]: Handle,
  to: Pt,
  { keep = false, center = false } = {},
): Frame => {
  const mid = centerOf(f);
  const fixed: readonly [number, number] = center ? [0.5, 0.5] : [1 - hx, 1 - hy];
  // Everything is worked out in the turned frame's own directions, from the point that stays put.
  const a = framePoint(f, fixed);
  const q = turn(to, a, -f.rot);
  const old = { x: (hx - fixed[0]) * f.w, y: (hy - fixed[1]) * f.h };
  let x = hx === 0.5 ? 0 : q.x - a.x,
    y = hy === 0.5 ? 0 : q.y - a.y;
  let w = hx === 0.5 ? f.w : Math.abs(x) * (center ? 2 : 1),
    h = hy === 0.5 ? f.h : Math.abs(y) * (center ? 2 : 1);
  if (keep && f.w && f.h) {
    const k = hx === 0.5 ? h / f.h : hy === 0.5 ? w / f.w : Math.max(w / f.w, h / f.h);
    w = f.w * k;
    h = f.h * k;
    x = (Math.sign(x) || Math.sign(old.x)) * Math.abs(old.x) * k;
    y = (Math.sign(y) || Math.sign(old.y)) * Math.abs(old.y) * k;
  }
  const c = center ? mid : turn({ x: a.x + x / 2, y: a.y + y / 2 }, a, f.rot);
  return { x: c.x - w / 2, y: c.y - h / 2, w, h, rot: f.rot };
};

/** Fits an item into a changed frame, as it was in the old one. */
export const refit = (item: Item, from: Frame, to: Frame, only: boolean): Item => {
  if (only) return withBox(item, { x: to.x, y: to.y, w: to.w, h: to.h });
  const sx = from.w ? to.w / from.w : 1,
    sy = from.h ? to.h / from.h : 1;
  const c = centerOf(item),
    r = (item.rot * Math.PI) / 180,
    cos = Math.cos(r),
    sin = Math.sin(r);
  // Turned items cannot be slanted, so their sides are only made longer or shorter.
  const w = item.w * Math.hypot(sx * cos, sy * sin),
    h = item.h * Math.hypot(sx * sin, sy * cos);
  const x = to.x + (c.x - from.x) * sx - w / 2,
    y = to.y + (c.y - from.y) * sy - h / 2;
  return withBox(item, { x, y, w, h });
};

/** A line between two points. */
export const lineBetween = (a: Pt, b: Pt): Frame => {
  const w = Math.hypot(b.x - a.x, b.y - a.y);
  const rot = ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 360) % 360;
  return { x: (a.x + b.x) / 2 - w / 2, y: (a.y + b.y) / 2, w, h: 0, rot };
};
/** Moves a point so that the line from `a` is at a multiple of 45 degrees. */
export const steps45 = (a: Pt, b: Pt): Pt => {
  const at = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * (Math.PI / 4);
  const d = (b.x - a.x) * Math.cos(at) + (b.y - a.y) * Math.sin(at);
  return { x: a.x + Math.cos(at) * d, y: a.y + Math.sin(at) * d };
};

const RESIZE = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];
export const handleCursor = (f: Frame, [hx, hy]: Handle): string => {
  const at = Math.atan2(hy - 0.5, hx - 0.5) + (f.rot * Math.PI) / 180;
  return RESIZE[((Math.round(at / (Math.PI / 4)) % 4) + 4) % 4];
};
