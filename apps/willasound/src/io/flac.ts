/** Lossless FLAC. Each block is predicted from the samples before it, and only the small errors are stored. */
import { Md5 } from "./md5";
import type { Tick } from "./pace";
import { join, quantize, type Tags } from "./pcm";

const BLOCK = 4096;
const MAX_ORDER = 12;
/** Bits per predictor weight. */
const PRECISION = 14;
/** Errors have to stay well inside 32 bits for every player. */
const LIMIT = 2 ** 30;

const table = (width: 8 | 16, poly: number) =>
  Uint16Array.from({ length: 256 }, (_, i) => {
    let c = i << (width - 8);
    for (let b = 0; b < 8; b++) c = c & (1 << (width - 1)) ? (c << 1) ^ poly : c << 1;
    return c & (2 ** width - 1);
  });
const CRC8 = table(8, 0x07);
const CRC16 = table(16, 0x8005);

class Bits {
  at = 0;
  private hold = 0;
  private held = 0;
  constructor(readonly bytes: Uint8Array) {}
  /** Writes the lowest `n` bits of `v`. */
  put(v: number, n: number) {
    if (n > 24) {
      this.put(v >>> 24, n - 24);
      n = 24;
    }
    this.hold = (this.hold << n) | (v & ((1 << n) - 1));
    this.held += n;
    while (this.held >= 8) {
      this.held -= 8;
      this.bytes[this.at++] = this.hold >>> this.held;
    }
  }
  /** A count in unary: that many zeros and a one. */
  unary(n: number) {
    for (; n >= 24; n -= 24) this.put(0, 24);
    this.put(1, n + 1);
  }
  align() {
    if (this.held) this.put(0, 8 - this.held);
  }
}

interface Rice {
  /** The block is split into 2 ** split parts, each with its own parameter. */
  split: number;
  params: number[];
  /** Bits per parameter. */
  wide: 4 | 5;
  bits: number;
}
interface Subframe {
  kind: "constant" | "verbatim" | "fixed" | "lpc";
  order: number;
  weights: number[];
  shift: number;
  errors: Int32Array;
  rice: Rice | null;
  /** The lowest bits, when they are zero in the whole block. */
  unused: number;
  samples: Int32Array;
  depth: number;
}

/** Picks how to split the errors and the Rice parameter for each part. */
const planRice = (errors: Int32Array, order: number, n: number): Rice => {
  let split = 0;
  while (split < 6 && n % (2 << split) === 0 && n >> (split + 1) > Math.max(order, 16)) split++;
  let sums = new Float64Array(1 << split);
  const size = n >> split;
  for (let part = 0; part < sums.length; part++) {
    let sum = 0;
    for (let i = part ? part * size : order; i < (part + 1) * size; i++) {
      const e = errors[i];
      sum += e < 0 ? -2 * e - 1 : 2 * e;
    }
    sums[part] = sum;
  }
  let best: Rice | null = null;
  for (; ; split--) {
    const params: number[] = [];
    let bits = 0,
      wide: 4 | 5 = 4;
    sums.forEach((sum, part) => {
      const count = (n >> split) - (part ? 0 : order),
        mean = sum / count,
        cost = (k: number) => count * (k + 1) + Math.floor(sum / 2 ** k);
      let k = mean > 1 ? Math.min(30, Math.floor(Math.log2(mean))) : 0;
      if (k && cost(k - 1) < cost(k)) k--;
      if (k > 14) wide = 5;
      params.push(k);
      bits += cost(k);
    });
    bits += 6 + params.length * wide;
    if (!best || bits < best.bits) best = { split, params, wide, bits };
    if (!split) return best;
    const half = new Float64Array(sums.length / 2);
    for (let i = 0; i < half.length; i++) half[i] = sums[i * 2] + sums[i * 2 + 1];
    sums = half;
  }
};

const windows = new Map<number, Float64Array>();
/** Fades the block in and out, which makes the prediction fit better. */
const windowOf = (n: number): Float64Array => {
  let w = windows.get(n);
  if (!w) {
    const edge = n / 4;
    w = Float64Array.from({ length: n }, (_, i) => {
      const d = Math.min(i + 0.5, n - i - 0.5);
      return d < edge ? 0.5 - 0.5 * Math.cos((Math.PI * d) / edge) : 1;
    });
    // Only whole blocks come back often enough to keep.
    if (n === BLOCK) windows.set(n, w);
  }
  return w;
};

/** The weights that predict this block best (Levinson-Durbin), as whole numbers. */
const findWeights = (x: Int32Array, n: number, depth: number) => {
  const w = windowOf(n),
    data = new Float64Array(n),
    ac = new Float64Array(MAX_ORDER + 1);
  for (let i = 0; i < n; i++) data[i] = x[i] * w[i];
  for (let lag = 0; lag <= MAX_ORDER; lag++) {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += data[i] * data[i - lag];
    ac[lag] = sum;
  }
  let error = ac[0],
    weights: number[] = [],
    best: number[] = [],
    bestBits = Infinity;
  for (let order = 1; order <= MAX_ORDER && error > 0; order++) {
    let r = ac[order];
    for (let j = 0; j < order - 1; j++) r -= weights[j] * ac[order - 1 - j];
    r /= error;
    const last = weights;
    weights = last.map((v, j) => v - r * last[order - 2 - j]);
    weights.push(r);
    error *= 1 - r * r;
    const each = Math.max(0, 0.5 * Math.log2(Math.max(error, 1e-9) / (2 * n))),
      bits = each * (n - order) + order * (PRECISION + depth);
    if (bits < bestBits) {
      bestBits = bits;
      best = weights;
    }
  }
  const top = best.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  if (!(top > 0) || !Number.isFinite(top)) return null;
  const shift = Math.min(15, PRECISION - 2 - Math.floor(Math.log2(top)));
  if (shift < 0) return null;
  const max = 2 ** (PRECISION - 1) - 1;
  let carry = 0;
  const rounded = best.map((v) => {
    // Passing the rounding error on keeps the sum of the weights right.
    const exact = v * 2 ** shift + carry,
      q = Math.max(-max - 1, Math.min(max, Math.round(exact)));
    carry = exact - q;
    return q;
  });
  return { weights: rounded, shift };
};

const predict = (x: Int32Array, n: number, weights: number[], shift: number): Int32Array | null => {
  const order = weights.length,
    out = new Int32Array(n),
    // The sums do not fit in 32 bits, but doubles hold them exactly.
    w = Float64Array.from(weights),
    scale = 2 ** -shift;
  for (let i = order; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < order; j++) sum += w[j] * x[i - 1 - j];
    const e = x[i] - Math.floor(sum * scale);
    if (e >= LIMIT || e <= -LIMIT) return null;
    out[i] = e;
  }
  return out;
};

const FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]];

const planSubframe = (input: Int32Array, n: number, fullDepth: number): Subframe => {
  let any = 0,
    same = true;
  for (let i = 0; i < n; i++) {
    any |= input[i];
    if (input[i] !== input[0]) same = false;
  }
  const unused = !same && any ? 31 - Math.clz32(any & -any) : 0,
    samples = unused ? input.map((v) => v >> unused) : input,
    depth = fullDepth - unused,
    plain: Subframe = {
      kind: same ? "constant" : "verbatim",
      order: 0,
      weights: [],
      shift: 0,
      errors: samples,
      rice: null,
      unused,
      samples,
      depth,
    };
  if (same || n < 16) return plain;

  let best = plain,
    bestBits = n * depth;
  const consider = (kind: "fixed" | "lpc", weights: number[], shift: number, extra: number) => {
    const errors = predict(samples, n, weights, shift);
    if (!errors) return;
    const order = weights.length,
      rice = planRice(errors, order, n),
      bits = rice.bits + order * depth + extra;
    if (bits < bestBits) {
      bestBits = bits;
      best = { ...plain, kind, order, weights, shift, errors, rice };
    }
  };

  const sums = [0, 0, 0, 0, 0];
  for (let i = 4; i < n; i++) {
    const a = samples[i],
      b = samples[i - 1],
      c = samples[i - 2],
      d = samples[i - 3];
    sums[0] += Math.abs(a);
    sums[1] += Math.abs(a - b);
    sums[2] += Math.abs(a - 2 * b + c);
    sums[3] += Math.abs(a - 3 * b + 3 * c - d);
    sums[4] += Math.abs(a - 4 * b + 6 * c - 4 * d + samples[i - 4]);
  }
  consider("fixed", FIXED[sums.indexOf(Math.min(...sums))], 0, 0);
  if (n >= 64) {
    const found = findWeights(samples, n, depth);
    if (found) consider("lpc", found.weights, found.shift, 9 + found.weights.length * PRECISION);
  }
  return best;
};

const writeSubframe = (out: Bits, s: Subframe, n: number) => {
  const { kind, order, depth, samples, errors, rice } = s;
  out.put(
    kind === "constant" ? 0 : kind === "verbatim" ? 1 : kind === "fixed" ? 8 + order : 31 + order,
    7,
  );
  out.put(s.unused ? 1 : 0, 1);
  if (s.unused) out.unary(s.unused - 1);
  if (kind === "constant") return out.put(samples[0], depth);
  if (!rice) {
    for (let i = 0; i < n; i++) out.put(samples[i], depth);
    return;
  }
  for (let i = 0; i < order; i++) out.put(samples[i], depth);
  if (kind === "lpc") {
    out.put(PRECISION - 1, 4);
    out.put(s.shift, 5);
    for (const w of s.weights) out.put(w, PRECISION);
  }
  out.put(rice.wide - 4, 2);
  out.put(rice.split, 4);
  const size = n >> rice.split;
  rice.params.forEach((k, part) => {
    out.put(k, rice.wide);
    for (let i = part ? part * size : order; i < (part + 1) * size; i++) {
      const e = errors[i],
        u = e < 0 ? -2 * e - 1 : 2 * e;
      out.unary(u >>> k);
      if (k) out.put(u, k);
    }
  });
};

/** Roughly how many bits a sample will take, for comparing left and right with their middle and difference. */
const estimate = (x: Int32Array, n: number, depth: number) => {
  let s0 = 0,
    s1 = 0,
    s2 = 0;
  for (let i = 2; i < n; i++) {
    const a = x[i],
      b = x[i - 1];
    s0 += Math.abs(a);
    s1 += Math.abs(a - b);
    s2 += Math.abs(a - 2 * b + x[i - 2]);
  }
  // Rice codes take about 1.4 bits more than the average size of what they hold.
  return Math.min(depth, Math.log2(1 + (5.3 * Math.min(s0, s1, s2)) / n));
};

const RATE_CODES: Record<number, number> = {
  88200: 1,
  176400: 2,
  192000: 3,
  8000: 4,
  16000: 5,
  22050: 6,
  24000: 7,
  32000: 8,
  44100: 9,
  48000: 10,
  96000: 11,
};

const putFrameNumber = (out: Bits, n: number) => {
  if (n < 0x80) return out.put(n, 8);
  let extra = 1;
  while (n >= 2 ** (5 * extra + 6)) extra++;
  out.put(((0xff80 >> extra) & 0xff) | (n >>> (6 * extra)), 8);
  while (extra--) out.put(0x80 | ((n >>> (6 * extra)) & 63), 8);
};

const writeFrame = (
  out: Bits,
  index: number,
  ints: Int32Array[],
  n: number,
  rate: number,
  depth: number,
) => {
  let assignment = ints.length - 1,
    planned: Subframe[];
  if (ints.length === 2) {
    const [l, r] = ints,
      mid = l.map((v, i) => (v + r[i]) >> 1),
      side = l.map((v, i) => v - r[i]),
      // The difference of two samples needs one more bit.
      depthOf = (x: Int32Array) => (x === side ? depth + 1 : depth),
      [a, b, m, s] = [l, r, mid, side].map((x) => estimate(x, n, depthOf(x))),
      costs = [a + b, a + s, s + b, m + s],
      pick = costs.indexOf(Math.min(...costs));
    if (pick) assignment = 7 + pick;
    const pairs: [Int32Array, Int32Array][] = [
      [l, r],
      [l, side],
      [side, r],
      [mid, side],
    ];
    planned = pairs[pick].map((x) => planSubframe(x, n, depthOf(x)));
  } else planned = ints.map((x) => planSubframe(x, n, depth));

  out.put(0xfff8, 16);
  out.put(n === BLOCK ? 12 : 7, 4);
  out.put(RATE_CODES[rate] ?? 0, 4);
  out.put(assignment, 4);
  out.put(depth === 16 ? 4 : 6, 3);
  out.put(0, 1);
  putFrameNumber(out, index);
  if (n !== BLOCK) out.put(n - 1, 16);
  let crc = 0;
  for (let i = 0; i < out.at; i++) crc = CRC8[crc ^ out.bytes[i]];
  out.put(crc, 8);
  for (const s of planned) writeSubframe(out, s, n);
  out.align();
  crc = 0;
  for (let i = 0; i < out.at; i++) crc = ((crc << 8) & 0xffff) ^ CRC16[(crc >> 8) ^ out.bytes[i]];
  out.put(crc, 16);
};

const comments = (tags: Tags): Uint8Array => {
  const text = (s: string) => {
      const body = new TextEncoder().encode(s),
        size = new Uint8Array(4);
      new DataView(size.buffer).setUint32(0, body.length, true);
      return [size, body];
    },
    fields = Object.entries(tags).filter(([, v]) => v),
    count = new Uint8Array(4);
  count[0] = fields.length;
  return join([
    ...text("WillaSound"),
    count,
    ...fields.flatMap(([k, v]) => text(`${k.toUpperCase()}=${v}`)),
  ]);
};
const block = (type: number, last: boolean, body: Uint8Array) =>
  join([
    Uint8Array.of(
      type | (last ? 128 : 0),
      body.length >> 16,
      (body.length >> 8) & 255,
      body.length & 255,
    ),
    body,
  ]);

export const encodeFlac = async (
  channels: Float32Array[],
  rate: number,
  { depth, dither = false, tags = {} }: { depth: 16 | 24; dither?: boolean; tags?: Tags },
  tick: Tick,
): Promise<Uint8Array> => {
  const frames = channels[0].length,
    count = channels.length,
    size = depth / 8,
    md5 = new Md5(),
    raw = new Uint8Array(BLOCK * count * size),
    scratch = new Uint8Array(BLOCK * count * 4 + 1024),
    parts: Uint8Array[] = [];
  let smallest = 0,
    largest = 0;
  for (let from = 0, index = 0; from < frames; from += BLOCK, index++) {
    const n = Math.min(BLOCK, frames - from),
      ints = channels.map((data) => {
        const x = new Int32Array(n);
        quantize(data, from, from + n, depth, dither, x);
        return x;
      });
    ints.forEach((x, c) => {
      for (let i = 0, p = c * size; i < n; i++, p += count * size) {
        raw[p] = x[i];
        raw[p + 1] = x[i] >> 8;
        if (size === 3) raw[p + 2] = x[i] >> 16;
      }
    });
    md5.update(raw.subarray(0, n * count * size));
    const out = new Bits(scratch);
    writeFrame(out, index, ints, n, rate, depth);
    parts.push(scratch.slice(0, out.at));
    smallest = smallest ? Math.min(smallest, out.at) : out.at;
    largest = Math.max(largest, out.at);
    await tick((from + n) / frames);
  }
  const info = new Bits(new Uint8Array(34));
  info.put(BLOCK, 16);
  info.put(BLOCK, 16);
  info.put(smallest, 24);
  info.put(largest, 24);
  info.put(rate, 20);
  info.put(count - 1, 3);
  info.put(depth - 1, 5);
  info.put(Math.floor(frames / 2 ** 32), 4);
  info.put(frames >>> 0, 32);
  info.bytes.set(md5.digest(), 18);
  return join([
    new TextEncoder().encode("fLaC"),
    block(0, false, info.bytes),
    block(4, true, comments(tags)),
    ...parts,
  ]);
};
