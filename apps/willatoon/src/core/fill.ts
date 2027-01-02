import { ringArea, simplify } from "./geom";

/* The fill tool looks at the picture the way a person does: it floods the pixels around the
   click and turns the flooded patch back into an outline. */

export interface Patch {
  /** Outer edges wind one way and holes the other. In pixels. */
  rings: number[][];
  /** Flooded pixels, before the patch was tucked under the lines around it. */
  size: number;
}

const TOLERANCE = 72;

/**
 * Floods from a pixel. `gap` is the widest opening in the lines, in pixels, that the color may
 * not leak through.
 */
export function flood(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  sx: number,
  sy: number,
  gap: number,
): Patch | null {
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return null;
  const seed = (y0 * w + x0) * 4;
  const [r, g, b] = [data[seed], data[seed + 1], data[seed + 2]];
  const wall = new Uint8Array(w * h);
  for (let i = 0, k = 0; i < wall.length; i++, k += 4)
    wall[i] =
      Math.max(Math.abs(data[k] - r), Math.abs(data[k + 1] - g), Math.abs(data[k + 2] - b)) >
      TOLERANCE
        ? 1
        : 0;

  const reach = Math.ceil(gap / 2);
  let mask: Uint8Array | null = null;
  if (reach > 0) {
    const thick = spread(wall, w, h, reach);
    const start = nearestFree(thick, wall, w, h, x0, y0, reach * 3);
    if (start >= 0) {
      mask = fillFrom(thick, w, h, start);
      // Take back the strip along the lines that thickening them had covered.
      for (let i = 0; i < reach + 1; i++) mask = step(mask, w, h, i % 2 === 0, wall);
    }
  }
  mask ??= fillFrom(wall, w, h, y0 * w + x0);
  let size = 0;
  for (const v of mask) size += v;
  // Tuck the patch under the soft edge of the lines, so that no pale rim shows.
  mask = step(step(mask, w, h, true), w, h, false);
  return { rings: trace(mask, w, h), size };
}

function fillFrom(wall: Uint8Array, w: number, h: number, start: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const stack = [start];
  while (stack.length) {
    const i = stack.pop() as number;
    if (mask[i] || wall[i]) continue;
    const row = i - (i % w);
    let a = i;
    while (a > row && !wall[a - 1] && !mask[a - 1]) a--;
    let b = i;
    while (b < row + w - 1 && !wall[b + 1] && !mask[b + 1]) b++;
    for (let k = a; k <= b; k++) mask[k] = 1;
    for (const d of [-w, w]) {
      if (row + d < 0 || row + d >= w * h) continue;
      for (let k = a; k <= b; k++) {
        const n = k + d;
        if (!wall[n] && !mask[n] && (k === b || wall[n + 1] || mask[n + 1])) stack.push(n);
      }
    }
  }
  return mask;
}

/** Grows a mask by one pixel, in eight directions or four, staying out of `wall`. */
function step(mask: Uint8Array, w: number, h: number, eight: boolean, wall?: Uint8Array) {
  const out = mask.slice();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mask[i] || wall?.[i]) continue;
      const l = x > 0;
      const r = x < w - 1;
      const u = y > 0;
      const d = y < h - 1;
      if (
        (l && mask[i - 1]) ||
        (r && mask[i + 1]) ||
        (u && mask[i - w]) ||
        (d && mask[i + w]) ||
        (eight &&
          ((l && u && mask[i - w - 1]) ||
            (r && u && mask[i - w + 1]) ||
            (l && d && mask[i + w - 1]) ||
            (r && d && mask[i + w + 1])))
      )
        out[i] = 1;
    }
  return out;
}

const spread = (wall: Uint8Array, w: number, h: number, by: number) => {
  let out = wall;
  for (let i = 0; i < by; i++) out = step(out, w, h, i % 2 === 0);
  return out;
};

/** The closest open pixel that can be reached without crossing a real line. */
function nearestFree(
  thick: Uint8Array,
  wall: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  limit: number,
): number {
  const seen = new Set<number>([y * w + x]);
  let edge = [y * w + x];
  for (let d = 0; d <= limit && edge.length; d++) {
    const next: number[] = [];
    for (const i of edge) {
      if (!thick[i]) return i;
      const cx = i % w;
      for (const n of [cx > 0 ? i - 1 : -1, cx < w - 1 ? i + 1 : -1, i - w, i + w])
        if (n >= 0 && n < w * h && !wall[n] && !seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
    }
    edge = next;
  }
  return -1;
}

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/** Follows the edges of a mask and smooths the pixel steps away. */
export function trace(mask: Uint8Array, w: number, h: number): number[][] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  // For each grid corner, the directions in which an edge leaves it, with paint on the right.
  const W = w + 1;
  const out = new Uint8Array(W * (h + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (!at(x, y - 1)) out[y * W + x] |= 1;
      if (!at(x + 1, y)) out[y * W + x + 1] |= 2;
      if (!at(x, y + 1)) out[(y + 1) * W + x + 1] |= 4;
      if (!at(x - 1, y)) out[(y + 1) * W + x] |= 8;
    }
  const rings: number[][] = [];
  for (let s = 0; s < out.length; s++)
    while (out[s]) {
      let i = s;
      let dir = [0, 1, 2, 3].find((d) => out[s] & (1 << d)) as number;
      const ring: number[] = [];
      do {
        out[i] &= ~(1 << dir);
        const x = i % W;
        const y = (i - x) / W;
        ring.push(x + DX[dir] / 2, y + DY[dir] / 2);
        i += DX[dir] + DY[dir] * W;
        const turn = [dir + 1, dir, dir + 3].map((d) => d % 4).find((d) => out[i] & (1 << d));
        if (turn === undefined) break;
        dir = turn;
      } while (i !== s || out[s]);
      if (ring.length < 24) continue;
      const smooth = soften(ring, w, h);
      // Specks where a line touches itself are not worth keeping.
      if (Math.abs(ringArea(smooth)) > 20) rings.push(smooth);
    }
  return rings;
}

/** Averages neighbors twice, then drops points on straight runs. The picture's border stays put. */
function soften(ring: number[], w: number, h: number): number[] {
  let r = ring;
  const n = ring.length / 2;
  const border = (x: number, y: number) => x <= 0 || y <= 0 || x >= w || y >= h;
  for (let pass = 0; pass < 2; pass++) {
    const next = new Array<number>(r.length);
    for (let i = 0; i < n; i++) {
      const a = ((i + n - 1) % n) * 2;
      const b = i * 2;
      const c = ((i + 1) % n) * 2;
      const fixed = border(r[b], r[b + 1]);
      next[b] = fixed ? r[b] : (r[a] + 2 * r[b] + r[c]) / 4;
      next[b + 1] = fixed ? r[b + 1] : (r[a + 1] + 2 * r[b + 1] + r[c + 1]) / 4;
    }
    r = next;
  }
  return simplify([...r, r[0], r[1]], 2, 0.3).slice(0, -2);
}
