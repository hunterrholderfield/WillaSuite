import type { Pixels } from "./filters";

/**
 * Removes a blemish. `mask` marks the damaged pixels (0 to 255). The function looks for a nearby
 * patch whose surroundings match, copies its texture in, then spreads the color difference at the
 * border smoothly across the hole so that no seam shows.
 */
export function heal(src: Pixels, mask: Uint8Array): Pixels {
  const { width: w, height: h, data: s } = src,
    out: Pixels = { data: new Uint8ClampedArray(s), width: w, height: h };
  const hole = new Uint8Array(w * h);
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x] > 8) {
        hole[y * w + x] = 1;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return out;

  // The ring of good pixels touching the hole.
  const ring: number[] = [],
    inside: number[] = [];
  for (let y = Math.max(0, y0 - 1); y <= Math.min(h - 1, y1 + 1); y++)
    for (let x = Math.max(0, x0 - 1); x <= Math.min(w - 1, x1 + 1); x++) {
      const p = y * w + x;
      if (hole[p]) {
        inside.push(p);
        continue;
      }
      if (
        (x && hole[p - 1]) ||
        (x < w - 1 && hole[p + 1]) ||
        (y && hole[p - w]) ||
        (y < h - 1 && hole[p + w])
      )
        ring.push(p);
    }
  if (!ring.length) return out;

  // Try patches at several distances and directions. Lower ring difference wins, near beats far.
  const bw = x1 - x0 + 1,
    bh = y1 - y0 + 1,
    step = Math.max(1, Math.floor(ring.length / 300));
  let best = Infinity,
    ox = 0,
    oy = 0;
  for (const far of [1.1, 1.6, 2.2, 3])
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2,
        dx = Math.round(Math.cos(a) * (bw * far + 2)),
        dy = Math.round(Math.sin(a) * (bh * far + 2));
      if (x0 + dx < 1 || y0 + dy < 1 || x1 + dx > w - 2 || y1 + dy > h - 2) continue;
      let cost = 0,
        count = 0,
        blocked = false;
      for (let i = 0; i < ring.length; i += step) {
        const p = ring[i],
          q = p + dy * w + dx;
        if (hole[q] || !s[q * 4 + 3]) {
          blocked = true;
          break;
        }
        for (let c = 0; c < 3; c++) cost += (s[p * 4 + c] - s[q * 4 + c]) ** 2;
        count++;
      }
      if (blocked) continue;
      const score = (cost / count) * (1 + far * 0.08);
      if (score < best) {
        best = score;
        ox = dx;
        oy = dy;
      }
    }
  const copy = best < Infinity;
  const shift = oy * w + ox;

  // Membrane interpolation: border differences spread inward until they balance (over-relaxed Gauss-Seidel).
  const diff = new Float32Array(w * h * 3),
    mean = [0, 0, 0];
  for (const p of ring)
    for (let c = 0; c < 3; c++) {
      diff[p * 3 + c] = s[p * 4 + c] - (copy ? s[(p + shift) * 4 + c] : 0);
      mean[c] += diff[p * 3 + c] / ring.length;
    }
  for (const p of inside) for (let c = 0; c < 3; c++) diff[p * 3 + c] = mean[c];
  const size = Math.max(bw, bh),
    omega = 2 / (1 + Math.sin(Math.PI / (size + 1))),
    rounds = Math.min(400, 20 + size * 2);
  for (let it = 0; it < rounds; it++) {
    let moved = 0;
    for (const p of inside) {
      const x = p % w,
        l = x ? p - 1 : p,
        r = x < w - 1 ? p + 1 : p,
        u = p >= w ? p - w : p,
        d = p + w < w * h ? p + w : p;
      for (let c = 0; c < 3; c++) {
        const i = p * 3 + c,
          t = (diff[l * 3 + c] + diff[r * 3 + c] + diff[u * 3 + c] + diff[d * 3 + c]) / 4 - diff[i];
        diff[i] += t * omega;
        moved = Math.max(moved, Math.abs(t));
      }
    }
    if (moved < 0.05) break;
  }
  for (const p of inside) {
    const k = mask[p] / 255;
    for (let c = 0; c < 3; c++) {
      const v = diff[p * 3 + c] + (copy ? s[(p + shift) * 4 + c] : 0);
      out.data[p * 4 + c] = s[p * 4 + c] * (1 - k) + v * k;
    }
    if (copy) out.data[p * 4 + 3] = Math.max(s[p * 4 + 3], s[(p + shift) * 4 + 3] * k);
  }
  return out;
}
