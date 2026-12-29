/** Fills short gaps by predicting the wave from the sound on both sides. */

/** Burg's method: weights that predict each sample from those before it. The first weight is 1. */
export const predictor = (x: Float64Array, order: number): Float64Array => {
  const n = x.length,
    a = new Float64Array(order + 1),
    old = new Float64Array(order + 1),
    f = x.slice(),
    b = x.slice();
  a[0] = 1;
  for (let m = 1; m <= order && m < n; m++) {
    let top = 0,
      bottom = 1e-18;
    for (let i = m; i < n; i++) {
      top += f[i] * b[i - 1];
      bottom += f[i] * f[i] + b[i - 1] * b[i - 1];
    }
    const k = (-2 * top) / bottom;
    old.set(a);
    for (let i = 1; i <= m; i++) a[i] = old[i] + k * old[m - i];
    for (let i = n - 1; i >= m; i--) {
      const v = f[i];
      f[i] = v + k * b[i - 1];
      b[i] = b[i - 1] + k * v;
    }
  }
  return a;
};

/** Replaces `length` samples at `at` with the values that fit the predictor best, given the rest of `x`. */
const solve = (x: Float64Array, at: number, length: number, a: Float64Array) => {
  const p = a.length - 1,
    r = new Float64Array(p + 1),
    // A band Cholesky factor, one row of p + 1 values per unknown, the diagonal last.
    w = p + 1,
    L = new Float64Array(length * w),
    y = new Float64Array(length);
  for (let d = 0; d <= p; d++) for (let k = 0; k + d <= p; k++) r[d] += a[k] * a[k + d];
  r[0] *= 1 + 1e-10;
  for (let i = 0; i < length; i++) {
    for (let d = -p; d <= p; d++) {
      const j = i + d;
      if (j < 0 || j >= length) y[i] -= r[Math.abs(d)] * (x[at + j] ?? 0);
    }
    for (let j = Math.max(0, i - p); j <= i; j++) {
      let sum = r[i - j];
      for (let k = Math.max(0, i - p); k < j; k++)
        sum -= L[i * w + k - i + p] * L[j * w + k - j + p];
      if (j < i) {
        const v = sum / L[j * w + p];
        L[i * w + j - i + p] = v;
        y[i] -= v * y[j];
      } else {
        L[i * w + p] = Math.sqrt(Math.max(sum, 1e-12));
        y[i] /= L[i * w + p];
      }
    }
  }
  for (let i = length - 1; i >= 0; i--) {
    y[i] /= L[i * w + p];
    for (let j = Math.max(0, i - p); j < i; j++) y[j] -= L[i * w + j - i + p] * y[i];
    x[at + i] = y[i];
  }
};

export interface Gap {
  at: number;
  length: number;
}
const CONTEXT = 512;
const SPAN = 2048;
const ORDER = 32;

/**
 * Fills gaps in place. They must be in order and apart. With `least`, the wave was cut off at that level:
 * the new values keep their side and go no lower than it.
 */
export const fillGaps = (
  x: Float32Array,
  gaps: Gap[],
  {
    least = 0,
    passes = 2,
    progress,
  }: { least?: number; passes?: number; progress?(d: number): void },
) => {
  if (!least)
    for (const { at, length } of gaps) {
      const a = at > 0 ? x[at - 1] : 0,
        b = at + length < x.length ? x[at + length] : 0;
      for (let i = 0; i < length; i++) x[at + i] = a + ((b - a) * (i + 1)) / (length + 1);
    }
  for (let first = 0, next = 0; first < gaps.length; first = next) {
    // Gaps close together share one predictor, which saves a lot of time in badly clipped sound.
    while (next < gaps.length && gaps[next].at - gaps[first].at < SPAN) next++;
    const last = gaps[next - 1],
      from = Math.max(0, gaps[first].at - CONTEXT),
      to = Math.min(x.length, last.at + last.length + CONTEXT),
      part = Float64Array.from(x.subarray(from, to));
    for (let pass = 0; pass < passes; pass++) {
      const a = predictor(part, Math.min(ORDER, (part.length / 3) | 0));
      for (let g = first; g < next; g++) {
        const at = gaps[g].at - from,
          { length } = gaps[g],
          side = Math.sign(part[at]);
        solve(part, at, length, a);
        for (let i = at; i < at + length; i++)
          if (least) part[i] = side * Math.min(4 * least, Math.max(least, side * part[i]));
          else if (!Number.isFinite(part[i])) part[i] = 0;
      }
    }
    for (let g = first; g < next; g++)
      for (let i = gaps[g].at; i < gaps[g].at + gaps[g].length; i++) x[i] = part[i - from];
    progress?.(next / gaps.length);
  }
};
