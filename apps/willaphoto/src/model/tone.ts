import type { Curves, Edits, Point } from "./types";

/** A smooth curve through points that never swings past them. */
export const through = (points: Point[]): ((x: number) => number) => {
  const p = [...points].sort((a, b) => a[0] - b[0]),
    n = p.length;
  if (!n) return (x) => x;
  if (n === 1) return () => p[0][1];
  const slope = p.slice(1).map((b, i) => (b[1] - p[i][1]) / Math.max(1e-6, b[0] - p[i][0])),
    m = p.map((_, i) => {
      if (i === 0) return slope[0];
      if (i === n - 1) return slope[n - 2];
      const a = slope[i - 1],
        b = slope[i];
      // Flat at peaks and dips, otherwise the harmonic mean.
      return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
    });
  return (x) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (x > p[i + 1][0]) i++;
    const h = Math.max(1e-6, p[i + 1][0] - p[i][0]),
      t = (x - p[i][0]) / h,
      t2 = t * t,
      t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * p[i][1] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (3 * t2 - 2 * t3) * p[i + 1][1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
};

const STEEP = 5;
const sig = (x: number) => 1 / (1 + Math.exp(-x));
const low = sig(-STEEP / 2);
const s = (x: number) => (sig(STEEP * (x - 0.5)) - low) / (1 - 2 * low);
const unS = (y: number) => {
  const v = y * (1 - 2 * low) + low;
  return Math.log(v / (1 - v)) / STEEP + 0.5;
};

/** -1 to 1. Keeps black, the middle and white where they are. */
const contrast = (x: number, c: number) => {
  if (!c || x <= 0 || x >= 1) return x;
  return c > 0 ? x + (s(x) - x) * c : x + (unS(x) - x) * -c * 0.8;
};

/** RAW files need some contrast to look like a photo. */
const RAW_CONTRAST = 0.3;

const clamp = (v: number) => Math.min(1, Math.max(0, v));

export const master = (e: Edits, raw: boolean) => {
  const points = through(e.curves.all),
    w = e.whites / 100,
    b = e.blacks / 100;
  return (v: number) => {
    let x = raw ? contrast(v, RAW_CONTRAST) : v;
    x = contrast(x, e.contrast / 100);
    x += w * 0.28 * x * x + b * 0.22 * (1 - clamp(x)) ** 4;
    return clamp(points(clamp(x)));
  };
};

export const LUT_SIZE = 1024;

/** Red, green and blue hold the curve of that color, alpha the one for all three. */
export const bake = (e: Edits, raw: boolean): Float32Array<ArrayBuffer> => {
  const all = master(e, raw),
    each = (["red", "green", "blue"] as const).map((k: keyof Curves) => through(e.curves[k])),
    out = new Float32Array(LUT_SIZE * 4);
  for (let i = 0; i < LUT_SIZE; i++) {
    const x = i / (LUT_SIZE - 1);
    for (let c = 0; c < 3; c++) out[i * 4 + c] = clamp(each[c](x));
    out[i * 4 + 3] = all(x);
  }
  return out;
};
