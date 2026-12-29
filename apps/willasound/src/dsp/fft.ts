/** The fast Fourier transform for real signals. */
export type Samples = Float32Array | Float64Array;

/** A plan for one power-of-two size, 4 or more. Calls allocate nothing. Spectra have size / 2 + 1 bins. */
export class RealFFT {
  readonly bins: number;
  /** The size of the complex transform, which holds even samples in `re` and odd ones in `im`. */
  private readonly half: number;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly swap: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(readonly size: number) {
    if (size < 4 || !Number.isInteger(Math.log2(size)))
      throw new Error(`An FFT size must be a power of two, not ${size}`);
    const half = size / 2;
    this.half = half;
    this.bins = half + 1;
    this.re = new Float64Array(half);
    this.im = new Float64Array(half);
    this.swap = new Uint32Array(half);
    this.cos = new Float64Array(half);
    this.sin = new Float64Array(half);
    const bits = Math.log2(half);
    for (let i = 0; i < half; i++) {
      this.swap[i] = (this.swap[i >> 1] >> 1) | ((i & 1) << (bits - 1));
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / size);
    }
  }

  forward(input: Samples, re: Float64Array, im: Float64Array) {
    const { half, swap, cos, sin } = this,
      zr = this.re,
      zi = this.im;
    for (let i = 0; i < half; i++) {
      const j = swap[i];
      zr[j] = input[2 * i];
      zi[j] = input[2 * i + 1];
    }
    this.run(zr, zi);
    re[0] = zr[0] + zi[0];
    re[half] = zr[0] - zi[0];
    im[0] = im[half] = 0;
    for (let k = 1, m = half - 1; k <= m; k++, m--) {
      const ar = (zr[k] + zr[m]) / 2,
        ai = (zi[k] - zi[m]) / 2,
        br = (zi[k] + zi[m]) / 2,
        bi = (zr[m] - zr[k]) / 2,
        tr = br * cos[k] - bi * sin[k],
        ti = br * sin[k] + bi * cos[k];
      re[k] = ar + tr;
      im[k] = ai + ti;
      re[m] = ar - tr;
      im[m] = ti - ai;
    }
  }

  /** The exact opposite of `forward`, scaling included. Leaves the spectrum as it was. */
  inverse(re: Float64Array, im: Float64Array, output: Samples) {
    const { half, swap, cos, sin } = this,
      zr = this.re,
      zi = this.im;
    // Real and imaginary parts trade places, which turns the forward transform into the inverse one.
    zi[0] = (re[0] + re[half]) / 2;
    zr[0] = (re[0] - re[half]) / 2;
    for (let k = 1, m = half - 1; k <= m; k++, m--) {
      const ar = (re[k] + re[m]) / 2,
        ai = (im[k] - im[m]) / 2,
        tr = (re[k] - re[m]) / 2,
        ti = (im[k] + im[m]) / 2,
        br = tr * cos[k] + ti * sin[k],
        bi = ti * cos[k] - tr * sin[k],
        i = swap[k],
        j = swap[m];
      zi[i] = ar - bi;
      zr[i] = ai + br;
      zi[j] = ar + bi;
      zr[j] = br - ai;
    }
    this.run(zr, zi);
    for (let i = 0; i < half; i++) {
      output[2 * i] = zi[i] / half;
      output[2 * i + 1] = zr[i] / half;
    }
  }

  /** A complex transform in place, of values already in bit-reversed order. */
  private run(re: Float64Array, im: Float64Array) {
    const { half, cos, sin } = this;
    let m = 1;
    if (Math.log2(half) % 2) {
      for (let i = 0; i < half; i += 2) {
        const r = re[i + 1],
          s = im[i + 1];
        re[i + 1] = re[i] - r;
        im[i + 1] = im[i] - s;
        re[i] += r;
        im[i] += s;
      }
      m = 2;
    }
    // Two radix-2 steps at a time, to visit memory half as often.
    for (; m < half; m *= 4) {
      const step = half / (2 * m);
      for (let k = 0; k < m; k++) {
        const c1 = cos[k * step],
          s1 = sin[k * step],
          c2 = c1 * c1 - s1 * s1,
          s2 = 2 * c1 * s1;
        for (let a = k; a < half; a += 4 * m) {
          const b = a + m,
            c = b + m,
            d = c + m,
            br = re[b] * c2 - im[b] * s2,
            bi = re[b] * s2 + im[b] * c2,
            dr = re[d] * c2 - im[d] * s2,
            di = re[d] * s2 + im[d] * c2,
            er = re[a] + br,
            ei = im[a] + bi,
            fr = re[a] - br,
            fi = im[a] - bi,
            gr = re[c] + dr,
            gi = im[c] + di,
            hr = re[c] - dr,
            hi = im[c] - di,
            ur = gr * c1 - gi * s1,
            ui = gr * s1 + gi * c1,
            vr = hr * s1 + hi * c1,
            vi = hi * s1 - hr * c1;
          re[a] = er + ur;
          im[a] = ei + ui;
          re[c] = er - ur;
          im[c] = ei - ui;
          re[b] = fr + vr;
          im[b] = fi + vi;
          re[d] = fr - vr;
          im[d] = fi - vi;
        }
      }
    }
  }
}

const plans = new Map<number, RealFFT>();
/** The shared plan for a size. */
export const realFFT = (size: number): RealFFT => {
  let plan = plans.get(size);
  if (!plan) {
    plan = new RealFFT(size);
    plans.set(size, plan);
  }
  return plan;
};
