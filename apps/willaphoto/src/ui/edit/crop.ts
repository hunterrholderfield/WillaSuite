import { fitInside, type Size, upright } from "../../model/geometry";
import type { Crop, Edits } from "../../model/types";

/** Which sides move: -1 left or top, 1 right or bottom, 0 neither. */
export type Grip = [x: -1 | 0 | 1, y: -1 | 0 | 1];

const LEAST = 0.03;
const fits = (src: Size, e: Edits, c: Crop) => fitInside(src, e, c) === c;

/** As far from one crop to another as the photo reaches. */
const reach = (src: Size, e: Edits, from: Crop, to: Crop): Crop => {
  if (fits(src, e, to)) return to;
  const between = (t: number): Crop => ({
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    w: from.w + (to.w - from.w) * t,
    h: from.h + (to.h - from.h) * t,
  });
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (fits(src, e, between(mid))) lo = mid;
    else hi = mid;
  }
  return between(lo);
};

/** Slides along an edge instead of stopping at it. */
export const moveCrop = (src: Size, e: Edits, c: Crop, dx: number, dy: number): Crop => {
  const across = reach(src, e, c, { ...c, x: c.x + dx, y: c.y + dy }),
    x = reach(src, e, across, { ...across, x: c.x + dx });
  return reach(src, e, x, { ...x, y: c.y + dy });
};

export const sizeCrop = (
  src: Size,
  e: Edits,
  c: Crop,
  [gx, gy]: Grip,
  dx: number,
  dy: number,
): Crop => {
  const up = upright(src, e),
    // As width by height in shares of the photo.
    ratio = e.ratio ? (e.ratio * up.h) / up.w : 0;
  let w = Math.max(LEAST, c.w + gx * dx),
    h = Math.max(LEAST, c.h + gy * dy);
  if (ratio) {
    if (gx && gy) {
      if (w / ratio > h) h = w / ratio;
      else w = h * ratio;
    } else if (gx) h = w / ratio;
    else w = h * ratio;
  }
  return reach(src, e, c, {
    // The side across stays where it is. Without one, both sides move.
    x: gx < 0 ? c.x + c.w - w : gx > 0 ? c.x : c.x + (c.w - w) / 2,
    y: gy < 0 ? c.y + c.h - h : gy > 0 ? c.y : c.y + (c.h - h) / 2,
    w,
    h,
  });
};
