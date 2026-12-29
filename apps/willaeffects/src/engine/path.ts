/**
 * Paths are flat number arrays so that they can be keyframed like any other value:
 * [closed, x, y, inX, inY, outX, outY, x, y, ...]. Handles are offsets from their point.
 */
export interface PathPoint {
  x: number;
  y: number;
  ix: number;
  iy: number;
  ox: number;
  oy: number;
}

export function toPoints(path: number[]): { closed: boolean; points: PathPoint[] } {
  const points: PathPoint[] = [];
  for (let i = 1; i + 5 < path.length; i += 6)
    points.push({
      x: path[i],
      y: path[i + 1],
      ix: path[i + 2],
      iy: path[i + 3],
      ox: path[i + 4],
      oy: path[i + 5],
    });
  return { closed: path[0] > 0.5, points };
}

export function fromPoints(points: PathPoint[], closed: boolean): number[] {
  return [closed ? 1 : 0, ...points.flatMap((p) => [p.x, p.y, p.ix, p.iy, p.ox, p.oy])];
}

interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number): void;
  closePath(): void;
}

export function tracePath(ctx: PathSink, path: number[]) {
  const { closed, points } = toPoints(path);
  if (!points.length) return;
  ctx.moveTo(points[0].x, points[0].y);
  const n = closed ? points.length : points.length - 1;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a.ox && !a.oy && !b.ix && !b.iy) ctx.lineTo(b.x, b.y);
    else ctx.bezierCurveTo(a.x + a.ox, a.y + a.oy, b.x + b.ix, b.y + b.iy, b.x, b.y);
  }
  if (closed) ctx.closePath();
}

export function pathLength(path: number[]): number {
  const { closed, points } = toPoints(path);
  const n = closed ? points.length : points.length - 1;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    let px = a.x;
    let py = a.y;
    for (let s = 1; s <= 32; s++) {
      const u = s / 32;
      const v = 1 - u;
      const x =
        v * v * v * a.x +
        3 * v * v * u * (a.x + a.ox) +
        3 * v * u * u * (b.x + b.ix) +
        u * u * u * b.x;
      const y =
        v * v * v * a.y +
        3 * v * v * u * (a.y + a.oy) +
        3 * v * u * u * (b.y + b.iy) +
        u * u * u * b.y;
      total += Math.hypot(x - px, y - py);
      px = x;
      py = y;
    }
  }
  return total;
}

/** Bounds of the points and handles: [x, y, width, height]. */
export function pathBounds(path: number[]): [number, number, number, number] {
  const { points } = toPoints(path);
  if (!points.length) return [0, 0, 0, 0];
  const xs = points.flatMap((p) => [p.x, p.x + p.ix, p.x + p.ox]);
  const ys = points.flatMap((p) => [p.y, p.y + p.iy, p.y + p.oy]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}

const K = 0.5522847498;

export function rectPath(w: number, h: number, radius = 0, cx = 0, cy = 0): number[] {
  const x = Math.abs(w) / 2;
  const y = Math.abs(h) / 2;
  const r = Math.min(Math.max(0, radius), x, y);
  const p = (px: number, py: number, ix = 0, iy = 0, ox = 0, oy = 0) => ({
    x: cx + px,
    y: cy + py,
    ix,
    iy,
    ox,
    oy,
  });
  if (!r) return fromPoints([p(-x, -y), p(x, -y), p(x, y), p(-x, y)], true);
  const k = r * K;
  return fromPoints(
    [
      p(-x + r, -y, -k, 0),
      p(x - r, -y, 0, 0, k, 0),
      p(x, -y + r, 0, -k),
      p(x, y - r, 0, 0, 0, k),
      p(x - r, y, k, 0),
      p(-x + r, y, 0, 0, -k, 0),
      p(-x, y - r, 0, k),
      p(-x, -y + r, 0, 0, 0, -k),
    ],
    true,
  );
}

export function ellipsePath(w: number, h: number, cx = 0, cy = 0): number[] {
  const x = w / 2;
  const y = h / 2;
  const a = x * K;
  const b = y * K;
  return fromPoints(
    [
      { x: cx, y: cy - y, ix: -a, iy: 0, ox: a, oy: 0 },
      { x: cx + x, y: cy, ix: 0, iy: -b, ox: 0, oy: b },
      { x: cx, y: cy + y, ix: a, iy: 0, ox: -a, oy: 0 },
      { x: cx - x, y: cy, ix: 0, iy: b, ox: 0, oy: -b },
    ],
    true,
  );
}

export function polygonPath(w: number, h: number, sides: number, inner?: number): number[] {
  const n = Math.min(64, Math.max(3, Math.round(sides))) * (inner === undefined ? 1 : 2);
  return fromPoints(
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const r = inner !== undefined && i % 2 ? inner / 100 : 1;
      return {
        x: (Math.cos(a) * r * w) / 2,
        y: (Math.sin(a) * r * h) / 2,
        ix: 0,
        iy: 0,
        ox: 0,
        oy: 0,
      };
    }),
    true,
  );
}
