/** Second-order filters, with the well-known formulas from Robert Bristow-Johnson's audio EQ cookbook. */

export type FilterType =
  "lowpass" | "highpass" | "bandpass" | "notch" | "allpass" | "peak" | "lowshelf" | "highshelf";
export interface Coeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}
export const newCoeffs = (): Coeffs => ({ b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 });

/**
 * Filter coefficients, scaled so that a0 is 1. `gainDb` only matters for peak and shelf filters.
 * The band-pass has a gain of 1 at its center. Pass `out` to reuse an object in the audio thread.
 */
export const biquad = (
  type: FilterType,
  freq: number,
  q: number,
  gainDb: number,
  rate: number,
  out: Coeffs = newCoeffs(),
): Coeffs => {
  const w = (2 * Math.PI * Math.min(Math.max(freq, 1), rate * 0.49)) / rate,
    cos = Math.cos(w),
    alpha = Math.sin(w) / (2 * Math.max(q, 0.01));
  let b0: number,
    b1: number,
    b2: number,
    a0 = 1 + alpha,
    a1 = -2 * cos,
    a2 = 1 - alpha;
  switch (type) {
    case "lowpass":
      b1 = 1 - cos;
      b0 = b2 = b1 / 2;
      break;
    case "highpass":
      b1 = -1 - cos;
      b0 = b2 = -b1 / 2;
      break;
    case "bandpass":
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      break;
    case "notch":
      b0 = b2 = 1;
      b1 = a1;
      break;
    case "allpass":
      b0 = a2;
      b1 = a1;
      b2 = a0;
      break;
    case "peak": {
      const a = 10 ** (gainDb / 40);
      b0 = 1 + alpha * a;
      b1 = a1;
      b2 = 1 - alpha * a;
      a0 = 1 + alpha / a;
      a2 = 1 - alpha / a;
      break;
    }
    default: {
      // The high shelf is the low shelf mirrored in frequency, which flips the sign of every cosine.
      const a = 10 ** (gainDb / 40),
        s = type === "lowshelf" ? 1 : -1,
        c = s * cos,
        t = 2 * Math.sqrt(a) * alpha;
      b0 = a * (a + 1 - (a - 1) * c + t);
      b1 = s * 2 * a * (a - 1 - (a + 1) * c);
      b2 = a * (a + 1 - (a - 1) * c - t);
      a0 = a + 1 + (a - 1) * c + t;
      a1 = s * -2 * (a - 1 + (a + 1) * c);
      a2 = a + 1 + (a - 1) * c - t;
    }
  }
  out.b0 = b0 / a0;
  out.b1 = b1 / a0;
  out.b2 = b2 / a0;
  out.a1 = a1 / a0;
  out.a2 = a2 / a0;
  return out;
};

/** The gain of a filter at one frequency, in dB. Never below -200. */
export const biquadDb = (c: Coeffs, freq: number, rate: number): number => {
  // Written in terms of sin² because the usual form loses all precision at low frequencies.
  const p = Math.sin((Math.PI * Math.min(freq, rate / 2)) / rate) ** 2,
    top =
      (c.b0 + c.b1 + c.b2) ** 2 -
      4 * (c.b0 * c.b1 + 4 * c.b0 * c.b2 + c.b1 * c.b2) * p +
      16 * c.b0 * c.b2 * p * p,
    bottom = (1 + c.a1 + c.a2) ** 2 - 4 * (c.a1 + 4 * c.a2 + c.a1 * c.a2) * p + 16 * c.a2 * p * p;
  return 10 * Math.log10(Math.max(top / bottom, 1e-20));
};

/** States smaller than this are dropped, because the processor is very slow with extremely small numbers. */
const TINY = 1e-20;
const flush = (x: number) => (x < TINY && x > -TINY ? 0 : x);

/**
 * Runs one biquad on two channels. Inside it is a state variable filter with the same response,
 * because that one stays calm when its frequency moves quickly.
 */
export class StereoFilter {
  private g1 = 0;
  private g2 = 0;
  private g3 = 0;
  private dry = 1;
  private band = 0;
  private low = 0;
  /** Where the six values above are going, and how far they move per sample. */
  private readonly goal = Float64Array.of(0, 0, 0, 1, 0, 0);
  private readonly slope = new Float64Array(6);
  private steps = 0;
  private l1 = 0;
  private l2 = 0;
  private r1 = 0;
  private r2 = 0;

  /** Changes the filter, at once or in a straight line `over` a number of samples. */
  set({ b0, b1, b2, a1, a2 }: Coeffs, over = 0) {
    this.arrive();
    const { goal, slope } = this,
      dc = 1 + a1 + a2,
      top = 1 - a1 + a2,
      g = Math.sqrt(dc / top),
      k = (2 * (1 - a2)) / (top * g),
      high = (b0 - b1 + b2) / top;
    goal[0] = 1 / (1 + g * (g + k));
    goal[1] = g * goal[0];
    goal[2] = g * goal[1];
    goal[3] = high;
    goal[4] = ((b0 - b2) / (1 - a2)) * k - k * high;
    goal[5] = (b0 + b1 + b2) / dc - high;
    if (over) {
      slope[0] = (goal[0] - this.g1) / over;
      slope[1] = (goal[1] - this.g2) / over;
      slope[2] = (goal[2] - this.g3) / over;
      slope[3] = (goal[3] - this.dry) / over;
      slope[4] = (goal[4] - this.band) / over;
      slope[5] = (goal[5] - this.low) / over;
      this.steps = over;
    } else this.arrive();
  }

  private arrive() {
    const { goal } = this;
    this.g1 = goal[0];
    this.g2 = goal[1];
    this.g3 = goal[2];
    this.dry = goal[3];
    this.band = goal[4];
    this.low = goal[5];
    this.steps = 0;
  }

  reset() {
    this.l1 = this.l2 = this.r1 = this.r2 = 0;
  }

  /** Filters samples `from` up to `to` in place. */
  process(left: Float32Array, right: Float32Array, from: number, to: number) {
    const { slope } = this;
    let i = from;
    for (; this.steps > 0 && i < to; i++) {
      this.g1 += slope[0];
      this.g2 += slope[1];
      this.g3 += slope[2];
      this.dry += slope[3];
      this.band += slope[4];
      this.low += slope[5];
      if (--this.steps === 0) this.arrive();
      this.run(left, right, i, i + 1);
    }
    if (i < to) this.run(left, right, i, to);
  }

  private run(left: Float32Array, right: Float32Array, from: number, to: number) {
    const { g1, g2, g3, dry, band, low } = this;
    let { l1, l2, r1, r2 } = this;
    for (let i = from; i < to; i++) {
      const x = left[i],
        d = x - l2,
        b = g1 * l1 + g2 * d,
        p = l2 + g2 * l1 + g3 * d;
      l1 = 2 * b - l1;
      l2 = 2 * p - l2;
      left[i] = dry * x + band * b + low * p;
      const y = right[i],
        e = y - r2,
        c = g1 * r1 + g2 * e,
        q = r2 + g2 * r1 + g3 * e;
      r1 = 2 * c - r1;
      r2 = 2 * q - r2;
      right[i] = dry * y + band * c + low * q;
    }
    this.l1 = flush(l1);
    this.l2 = flush(l2);
    this.r1 = flush(r1);
    this.r2 = flush(r2);
  }
}
