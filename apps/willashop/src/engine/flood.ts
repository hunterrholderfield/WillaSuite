import type { Pixels } from "./filters";

/**
 * Finds pixels close in color to the one at (x, y). Returns coverage bytes, 255 inside.
 * `contiguous` limits the result to the connected area.
 */
export function floodMask(
  src: Pixels,
  x: number,
  y: number,
  tolerance: number,
  contiguous: boolean,
): Uint8Array {
  const { width: w, height: h, data: d } = src,
    out = new Uint8Array(w * h);
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return out;
  const s = (y * w + x) * 4,
    r = d[s],
    g = d[s + 1],
    b = d[s + 2],
    a = d[s + 3];
  const like = (p: number) => {
    const i = p * 4;
    if (Math.abs(d[i + 3] - a) > tolerance) return false;
    // Color under fully transparent pixels has no meaning.
    if (a === 0 && d[i + 3] === 0) return true;
    return (
      Math.abs(d[i] - r) <= tolerance &&
      Math.abs(d[i + 1] - g) <= tolerance &&
      Math.abs(d[i + 2] - b) <= tolerance
    );
  };
  if (!contiguous) {
    for (let p = 0; p < out.length; p++) if (like(p)) out[p] = 255;
    return out;
  }
  const stack: number[] = [y * w + x];
  while (stack.length) {
    const p = stack.pop()!;
    if (out[p]) continue;
    const row = p - (p % w);
    let l = p,
      e = p;
    while (l > row && !out[l - 1] && like(l - 1)) l--;
    while (e < row + w - 1 && !out[e + 1] && like(e + 1)) e++;
    for (let q = l; q <= e; q++) out[q] = 255;
    for (const next of [row - w, row + w]) {
      if (next < 0 || next >= out.length) continue;
      let open = false;
      for (let q = l; q <= e; q++) {
        const at = next + (q - row),
          ok = !out[at] && like(at);
        if (ok && !open) stack.push(at);
        open = ok;
      }
    }
  }
  return out;
}

/** Grows (positive) or shrinks (negative) coverage by a round distance in pixels. */
export function morph(mask: Uint8Array, w: number, h: number, by: number): Uint8Array {
  const r = Math.abs(by),
    grow = by > 0,
    W = w + 2,
    H = h + 2;
  // Two-pass chamfer distance to the nearest seed. A border of non-selected pixels makes edges shrink too.
  const dist = new Float32Array(W * H).fill(1e9),
    D = Math.SQRT2;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const inside = x > 0 && y > 0 && x <= w && y <= h && mask[(y - 1) * w + x - 1] >= 128;
      if (inside === grow) dist[y * W + x] = 0;
    }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let v = dist[i];
      if (x) v = Math.min(v, dist[i - 1] + 1);
      if (y) {
        v = Math.min(v, dist[i - W] + 1);
        if (x) v = Math.min(v, dist[i - W - 1] + D);
        if (x < W - 1) v = Math.min(v, dist[i - W + 1] + D);
      }
      dist[i] = v;
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      let v = dist[i];
      if (x < W - 1) v = Math.min(v, dist[i + 1] + 1);
      if (y < H - 1) {
        v = Math.min(v, dist[i + W] + 1);
        if (x) v = Math.min(v, dist[i + W - 1] + D);
        if (x < W - 1) v = Math.min(v, dist[i + W + 1] + D);
      }
      dist[i] = v;
    }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const near = dist[(y + 1) * W + x + 1] <= r;
      out[y * w + x] = near === grow ? 255 : 0;
    }
  return out;
}
