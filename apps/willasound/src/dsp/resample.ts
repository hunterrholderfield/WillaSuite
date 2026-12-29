/** Changes the sample rate with a windowed sinc filter that keeps everything up to about 0.91 of the new limit. */

/** Zero crossings on each side of the filter. */
const SIDE = 64;
/** How far below the lower of both limits the filter is centered, so that it is closed at the limit. */
const CUTOFF = 0.955;
/** For a stop band 90 dB down. */
const BETA = 8.96;
/** Filter positions between two samples when the ratio has no exact short cycle. */
const STEPS = 512;

const bessel = (x: number) => {
  let sum = 1,
    term = 1;
  for (let k = 1; term > sum * 1e-12; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
};
export const kaiser = (t: number, beta: number) =>
  Math.abs(t) >= 1 ? 0 : bessel(beta * Math.sqrt(1 - t * t)) / bessel(beta);
export const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

const dot = (x: Float32Array, i: number, y: Float64Array, j: number, n: number) => {
  let sum = 0;
  for (const end = i + n; i < end; i++, j++) sum += x[i] * y[j];
  return sum;
};

class Filter {
  /** Samples needed on each side of a position. */
  readonly side: number;
  /** One row of 2 * side weights per position between two samples, and one row more for the end. */
  private readonly rows: Float64Array;
  private readonly steps: number;
  /** Input samples per output sample is `from / to`, whole numbers if the cycle is exact. */
  private readonly from: number;
  private readonly to: number;
  private readonly exact: boolean;

  constructor(from: number, to: number) {
    const whole = Number.isInteger(from) && Number.isInteger(to),
      divisor = whole ? gcd(from, to) : 1;
    this.from = from / divisor;
    this.to = to / divisor;
    this.exact = whole && this.to <= 1024;
    this.steps = this.exact ? this.to : STEPS;
    const cut = CUTOFF * Math.min(1, to / from),
      side = Math.ceil(SIDE / Math.min(1, to / from)),
      taps = 2 * side,
      row = new Float64Array(taps);
    this.side = side;
    this.rows = new Float64Array((this.steps + 1) * taps);
    for (let s = 0; s <= this.steps; s++) {
      let sum = 0;
      for (let i = 0; i < taps; i++) {
        const t = i - side + 1 - s / this.steps;
        row[i] = sinc(t * cut) * kaiser(t / side, BETA);
        sum += row[i];
      }
      for (let i = 0; i < taps; i++) this.rows[s * taps + i] = row[i] / sum;
    }
  }

  /** The input sample just before output sample `i`. */
  before(i: number) {
    return Math.floor((i * this.from) / this.to);
  }

  /** Output samples `first` to `first + out.length`, from input whose first sample has position `start`. */
  run(x: Float32Array, start: number, first: number, out: Float32Array, progress?: Progress) {
    const { rows, side, from, to, exact, steps } = this,
      taps = 2 * side;
    for (let k = 0; k < out.length; k++) {
      const at = (first + k) * from,
        whole = Math.floor(at / to),
        place = exact ? at - whole * to : (at / to - whole) * steps,
        row = Math.floor(place),
        mix = place - row,
        base = whole - side + 1 - start,
        lo = Math.max(0, -base),
        hi = Math.min(taps, x.length - base),
        r = row * taps;
      const sum = dot(x, base + lo, rows, r + lo, hi - lo);
      out[k] = mix ? sum + (dot(x, base + lo, rows, r + taps + lo, hi - lo) - sum) * mix : sum;
      if (progress && k % 65536 === 0) progress(k / out.length);
    }
  }
}
type Progress = (done: number) => void;

/** Any two rates, whole or not. */
export const resample = (
  channels: Float32Array[],
  from: number,
  to: number,
  progress?: Progress,
): Float32Array[] => {
  if (from === to) return channels.map((x) => x.slice());
  const filter = new Filter(from, to);
  return channels.map((x, c) => {
    const out = new Float32Array(Math.round((x.length * to) / from));
    filter.run(x, 0, 0, out, progress && ((p) => progress((c + p) / channels.length)));
    return out;
  });
};

/** Resamples one channel as it arrives, with the same result as `resample` on the whole. */
export class StreamResampler {
  private readonly filter: Filter | null;
  /** Input still needed, with the position of its first sample. */
  private kept = new Float32Array(0);
  private start = 0;
  private received = 0;
  private sent = 0;

  constructor(
    private readonly from: number,
    private readonly to: number,
  ) {
    this.filter = from === to ? null : new Filter(from, to);
  }

  push(chunk: Float32Array): Float32Array {
    if (!this.filter) return chunk.slice();
    this.received += chunk.length;
    const joined = new Float32Array(this.kept.length + chunk.length);
    joined.set(this.kept);
    joined.set(chunk, this.kept.length);
    this.kept = joined;
    let end = Math.max(
      this.sent,
      Math.floor(((this.received - this.filter.side) * this.to) / this.from),
    );
    while (end > this.sent && this.filter.before(end - 1) + this.filter.side >= this.received)
      end--;
    return this.take(end);
  }

  /** The rest, after the last `push`. */
  flush(): Float32Array {
    if (!this.filter) return new Float32Array(0);
    return this.take(Math.round((this.received * this.to) / this.from));
  }

  private take(end: number): Float32Array {
    const filter = this.filter!,
      out = new Float32Array(Math.max(0, end - this.sent));
    filter.run(this.kept, this.start, this.sent, out);
    this.sent += out.length;
    const next = Math.min(this.received, filter.before(this.sent) - filter.side + 1);
    if (next > this.start) {
      this.kept = this.kept.slice(next - this.start);
      this.start = next;
    }
    return out;
  }
}
