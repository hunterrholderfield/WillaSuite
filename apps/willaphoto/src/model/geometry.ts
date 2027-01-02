/**
 * Where each pixel comes from. Three places matter here:
 *
 * - `uv`: the photo as stored, 0 to 1 both ways.
 * - `spot`: the same, but measured in long edges, so that circles stay round. Masks and
 *   repairs use it, so they stay put when the crop changes.
 * - `stage`: pixels from the middle of the turned and straightened photo. Crops use it.
 */
import { invert, type Mat3, mul } from "./color";
import type { Crop, Edits, Point } from "./types";

export interface Size {
  w: number;
  h: number;
}

type Shape = Pick<
  Edits,
  | "turns"
  | "flipX"
  | "flipY"
  | "angle"
  | "vertical"
  | "horizontal"
  | "distortion"
  | "crop"
  | "ratio"
>;

/** The size after quarter turns. */
export const upright = (src: Size, e: Shape): Size =>
  e.turns % 2 ? { w: src.h, h: src.w } : { w: src.w, h: src.h };

/** Stage pixels to the photo plane, in half diagonals from the middle. */
const plane = (src: Size, e: Shape): Mat3 => {
  const { w, h } = upright(src, e),
    half = Math.hypot(w, h) / 2,
    a = (-e.angle * Math.PI) / 180,
    c = Math.cos(a) / half,
    s = Math.sin(a) / half,
    lean: Mat3 = [1, 0, 0, 0, 1, 0, (e.horizontal / 100) * 0.5, (e.vertical / 100) * 0.5, 1];
  return mul(lean, [c, -s, 0, s, c, 0, 0, 0, 1]);
};

/** The photo plane to uv, undoing flips and quarter turns. */
const toUv = (src: Size, e: Shape): Mat3 => {
  const { w, h } = upright(src, e),
    half = Math.hypot(w, h) / 2,
    fx = (e.flipX ? -1 : 1) * (half / w),
    fy = (e.flipY ? -1 : 1) * (half / h);
  switch (e.turns % 4) {
    case 1:
      return [0, fy, 0.5, -fx, 0, 0.5, 0, 0, 1];
    case 2:
      return [-fx, 0, 0.5, 0, -fy, 0.5, 0, 0, 1];
    case 3:
      return [0, -fy, 0.5, fx, 0, 0.5, 0, 0, 1];
    default:
      return [fx, 0, 0.5, 0, fy, 0.5, 0, 0, 1];
  }
};

const at = (m: Mat3, x: number, y: number): Point => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};

/** How strongly the lens correction bends, per squared half diagonal. */
export const bend = (e: Pick<Edits, "distortion">) => (e.distortion / 100) * 0.25;

export interface Mapping {
  /** Stage to plane. */
  plane: Mat3;
  /** Plane to uv, after bending. */
  uv: Mat3;
  bend: number;
}

export const mapping = (src: Size, e: Shape): Mapping => ({
  plane: plane(src, e),
  uv: toUv(src, e),
  bend: bend(e),
});

export const stageToUv = (m: Mapping, x: number, y: number): Point => {
  const [px, py] = at(m.plane, x, y),
    k = 1 + m.bend * (px * px + py * py);
  return at(m.uv, px * k, py * k);
};

export const uvToStage = (m: Mapping, u: number, v: number): Point => {
  const [qx, qy] = at(invert(m.uv), u, v);
  let px = qx,
    py = qy;
  for (let i = 0; i < 12 && m.bend; i++) {
    const k = 1 + m.bend * (px * px + py * py);
    px = qx / k;
    py = qy / k;
  }
  return at(invert(m.plane), px, py);
};

/** Width and height of the photo in long edges. */
export const span = (src: Size): Point => {
  const long = Math.max(src.w, src.h);
  return [src.w / long, src.h / long];
};

const inside = (src: Size, e: Shape, m: Mapping, c: Crop): boolean => {
  const { w, h } = upright(src, e),
    steps = e.distortion || e.vertical || e.horizontal ? 8 : 1,
    slack = 1e-4;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    for (const [x, y] of [
      [c.x + c.w * t, c.y],
      [c.x + c.w * t, c.y + c.h],
      [c.x, c.y + c.h * t],
      [c.x + c.w, c.y + c.h * t],
    ]) {
      const [u, v] = stageToUv(m, (x - 0.5) * w, (y - 0.5) * h);
      if (!(u >= -slack && u <= 1 + slack && v >= -slack && v <= 1 + slack)) return false;
    }
  }
  return true;
};

/** Shrinks a crop around its middle until no empty corners show. */
export const fitInside = (src: Size, e: Shape, crop: Crop): Crop => {
  const m = mapping(src, e);
  if (inside(src, e, m, crop)) return crop;
  let cx = crop.x + crop.w / 2,
    cy = crop.y + crop.h / 2;
  const sized = (k: number): Crop => ({
    x: cx - (crop.w * k) / 2,
    y: cy - (crop.h * k) / 2,
    w: crop.w * k,
    h: crop.h * k,
  });
  // A middle that is outside itself has to come in first.
  for (let i = 0; i < 40 && !inside(src, e, m, sized(0.02)); i++) {
    cx += (0.5 - cx) * 0.15;
    cy += (0.5 - cy) * 0.15;
  }
  let lo = 0.02,
    hi = 1;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (inside(src, e, m, sized(mid))) lo = mid;
    else hi = mid;
  }
  return sized(lo);
};

/** The largest middle crop of a shape. A ratio of 0 keeps the shape of the photo. */
export const largest = (src: Size, e: Shape, ratio = e.ratio): Crop => {
  const { w, h } = upright(src, e),
    want = ratio || w / h,
    cw = Math.min(w, h * want),
    ch = cw / want;
  // Leaning the photo can also make room, so start from a bit more than all of it.
  const grow = e.vertical || e.horizontal || e.distortion ? 1.5 : 1,
    rw = (cw / w) * grow,
    rh = (ch / h) * grow;
  return fitInside(src, e, { x: 0.5 - rw / 2, y: 0.5 - rh / 2, w: rw, h: rh });
};

export const cropOf = (src: Size, e: Shape): Crop =>
  e.crop ? fitInside(src, e, e.crop) : largest(src, e);

/** The smallest box around the whole turned photo, in the same measure as a crop. */
export const around = (src: Size, e: Shape): Crop => {
  const { w, h } = upright(src, e),
    m = mapping(src, e);
  let [x0, y0, x1, y1] = [1, 1, 0, 0];
  for (let i = 0; i < 32; i++) {
    const t = (i % 8) / 8,
      [u, v] = [
        [t, 0],
        [1, t],
        [1 - t, 1],
        [0, 1 - t],
      ][i >> 3],
      [x, y] = uvToStage(m, u, v);
    x0 = Math.min(x0, x / w + 0.5);
    x1 = Math.max(x1, x / w + 0.5);
    y0 = Math.min(y0, y / h + 0.5);
    y1 = Math.max(y1, y / h + 0.5);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

/** The size of the finished photo in pixels. */
export const finalSize = (src: Size, e: Shape): Size => {
  const { w, h } = upright(src, e),
    c = cropOf(src, e);
  return { w: Math.max(1, Math.round(c.w * w)), h: Math.max(1, Math.round(c.h * h)) };
};

/** Turns the crop together with the photo. `by` counts quarter turns clockwise. */
export const turned = <T extends Shape>(e: T, by: number): T => {
  const n = ((by % 4) + 4) % 4;
  let { crop, ratio } = e;
  for (let i = 0; i < n; i++) {
    if (crop) crop = { x: 1 - crop.y - crop.h, y: crop.x, w: crop.h, h: crop.w };
    if (ratio) ratio = 1 / ratio;
  }
  // A turn swaps what the flips do, and which way the photo leans.
  const swap = n % 2 === 1,
    lean: [number, number] = [e.horizontal, e.vertical],
    [horizontal, vertical] =
      n === 1
        ? [-lean[1], lean[0]]
        : n === 2
          ? [-lean[0], -lean[1]]
          : n === 3
            ? [lean[1], -lean[0]]
            : lean;
  return {
    ...e,
    turns: (e.turns + (e.flipX !== e.flipY && swap ? 4 - n : n)) % 4,
    flipX: e.flipX,
    flipY: e.flipY,
    horizontal: horizontal + 0,
    vertical: vertical + 0,
    crop,
    ratio,
  };
};

/** Mirrors what is on screen. */
export const flipped = <T extends Shape>(e: T, way: "x" | "y"): T => ({
  ...e,
  flipX: way === "x" ? !e.flipX : e.flipX,
  flipY: way === "y" ? !e.flipY : e.flipY,
  angle: e.angle ? -e.angle : 0,
  horizontal: way === "x" && e.horizontal ? -e.horizontal : e.horizontal,
  vertical: way === "y" && e.vertical ? -e.vertical : e.vertical,
  crop:
    e.crop &&
    (way === "x"
      ? { ...e.crop, x: 1 - e.crop.x - e.crop.w }
      : { ...e.crop, y: 1 - e.crop.y - e.crop.h }),
});
