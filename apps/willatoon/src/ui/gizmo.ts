import { apply, type Box, invert, movePivot, mul, poseMatrix } from "../core/geom";
import type { Matrix, Point, Pose } from "../core/types";

/* The frame with handles around whatever is being moved. Its box lives in the drawing's own
   coordinates, so it turns and leans with the drawing. */

export type Handle = "move" | "turn" | "pivot" | { hx: -1 | 0 | 1; hy: -1 | 0 | 1 };

const SIDES: [-1 | 0 | 1, -1 | 0 | 1][] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
];
const spot = (b: Box, hx: number, hy: number): Point => [
  hx < 0 ? b[0] : hx > 0 ? b[2] : (b[0] + b[2]) / 2,
  hy < 0 ? b[1] : hy > 0 ? b[3] : (b[1] + b[3]) / 2,
];

export interface Gizmo {
  box: Box;
  /** Box coordinates to screen. */
  m: Matrix;
  pivot: Point | null;
}

const knob = (g: Gizmo): Point => {
  const [x, y] = apply(g.m, ...spot(g.box, 0, -1));
  const [cx, cy] = apply(g.m, ...spot(g.box, 0, 0));
  const d = Math.hypot(x - cx, y - cy);
  return d < 1 ? [x, y - 26] : [x + ((x - cx) / d) * 26, y + ((y - cy) / d) * 26];
};

/** The pivot sits in the middle, where people grab a drawing to move it, so it asks for Alt. */
export function hitGizmo(g: Gizmo, x: number, y: number, alt = false): Handle | null {
  const near = ([px, py]: Point, r = 9) => Math.hypot(px - x, py - y) <= r;
  if (alt && g.pivot && near(apply(g.m, ...g.pivot), 12)) return "pivot";
  if (near(knob(g))) return "turn";
  for (const [hx, hy] of SIDES) if (near(apply(g.m, ...spot(g.box, hx, hy)))) return { hx, hy };
  const [lx, ly] = apply(invert(g.m), x, y);
  const [x0, y0, x1, y1] = g.box;
  return lx >= x0 && lx <= x1 && ly >= y0 && ly <= y1 ? "move" : null;
}

export const cursorOf = (h: Handle | null, g: Gizmo): string => {
  if (!h) return "default";
  if (h === "move") return "move";
  if (h === "turn") return "grab";
  if (h === "pivot") return "crosshair";
  const [ax, ay] = apply(g.m, ...spot(g.box, 0, 0));
  const [bx, by] = apply(g.m, ...spot(g.box, h.hx, h.hy));
  const a = ((Math.atan2(by - ay, bx - ax) * 180) / Math.PI + 360) % 180;
  return a < 22 || a > 158
    ? "ew-resize"
    : a < 68
      ? "nwse-resize"
      : a < 112
        ? "ns-resize"
        : "nesw-resize";
};

export function paintGizmo(ctx: CanvasRenderingContext2D, g: Gizmo, color: string) {
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = color;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  for (const [hx, hy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    ctx.lineTo(...apply(g.m, ...spot(g.box, hx, hy)));
  ctx.closePath();
  ctx.moveTo(...apply(g.m, ...spot(g.box, 0, -1)));
  ctx.lineTo(...knob(g));
  ctx.stroke();
  const dot = ([x, y]: Point, r: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };
  for (const [hx, hy] of SIDES) dot(apply(g.m, ...spot(g.box, hx, hy)), 4);
  dot(knob(g), 5);
  if (g.pivot) {
    const at = apply(g.m, ...g.pivot);
    dot(at, 6);
    ctx.beginPath();
    ctx.moveTo(at[0] - 10, at[1]);
    ctx.lineTo(at[0] + 10, at[1]);
    ctx.moveTo(at[0], at[1] - 10);
    ctx.lineTo(at[0], at[1] + 10);
    ctx.stroke();
  }
}

const ratio = (now: number, start: number) => {
  if (Math.abs(start) < 1e-6) return 1;
  const r = now / start;
  return Math.abs(r) < 0.01 ? (r < 0 ? -0.01 : 0.01) : r;
};
const snapTurn = (deg: number, snap: boolean) => (snap ? Math.round(deg / 15) * 15 : deg);

/** Scale factors for dragging a handle, measured from a fixed point. Corners keep proportions. */
function factors(h: { hx: number; hy: number }, box: Box, fixed: Point, at: Point, free: boolean) {
  const [sx, sy] = spot(box, h.hx, h.hy);
  let fx = h.hx ? ratio(at[0] - fixed[0], sx - fixed[0]) : 1;
  let fy = h.hy ? ratio(at[1] - fixed[1], sy - fixed[1]) : 1;
  if (h.hx && h.hy && !free) {
    const k = Math.max(Math.abs(fx), Math.abs(fy));
    fx = Math.sign(fx) * k;
    fy = Math.sign(fy) * k;
  }
  return [fx, fy];
}

/** The change a drag makes to shapes, in the drawing's coordinates. Shift frees or snaps. */
export function dragShapes(h: Handle, box: Box, from: Point, to: Point, shift: boolean): Matrix {
  if (h === "turn") {
    const [cx, cy] = spot(box, 0, 0);
    const deg =
      ((Math.atan2(to[1] - cy, to[0] - cx) - Math.atan2(from[1] - cy, from[0] - cx)) * 180) /
      Math.PI;
    return poseMatrix({
      x: 0,
      y: 0,
      rot: snapTurn(deg, shift),
      sx: 1,
      sy: 1,
      alpha: 1,
      px: cx,
      py: cy,
    });
  }
  if (h === "move" || h === "pivot") {
    let [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    if (shift) [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
    return [1, 0, 0, 1, dx, dy];
  }
  const fixed = spot(box, -h.hx, -h.hy);
  const [fx, fy] = factors(h, box, fixed, to, shift);
  return mul([fx, 0, 0, fy, fixed[0], fixed[1]], [1, 0, 0, 1, -fixed[0], -fixed[1]]);
}

/** The pose after a drag. `from` and `to` are on the stage. */
export function dragPose(
  h: Handle,
  box: Box,
  start: Pose,
  from: Point,
  to: Point,
  shift: boolean,
  uniform: boolean,
): Pose {
  const center: Point = [start.px + start.x, start.py + start.y];
  if (h === "turn") {
    const deg =
      ((Math.atan2(to[1] - center[1], to[0] - center[0]) -
        Math.atan2(from[1] - center[1], from[0] - center[0])) *
        180) /
      Math.PI;
    const near = deg - Math.round(deg / 360) * 360;
    return { ...start, rot: snapTurn(start.rot + near, shift) };
  }
  if (h === "move") {
    const m = dragShapes("move", box, from, to, shift);
    return { ...start, x: start.x + m[4], y: start.y + m[5] };
  }
  const at = apply(invert(poseMatrix(start)), ...to);
  if (h === "pivot") return movePivot(start, ...at);
  const pivot: Point = [start.px, start.py];
  let [fx, fy] = factors(h, box, pivot, at, shift && !uniform);
  if (uniform) fx = fy = Math.abs(h.hx ? fx : fy);
  return { ...start, sx: start.sx * fx, sy: start.sy * fy };
}
