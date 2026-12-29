import type { AudioSample } from "mediabunny";
import type { OpenFile } from "./open-file";

export type Stereo = [Float32Array, Float32Array];

export const silence = (n: number): Stereo => [new Float32Array(n), new Float32Array(n)];

function stereoOf(sample: AudioSample): Stereo {
  const n = sample.numberOfFrames;
  const plane = (planeIndex: number) => {
    const data = new Float32Array(n);
    sample.copyTo(data, { planeIndex, format: "f32-planar" });
    return data;
  };
  const left = plane(0);
  const channels = sample.numberOfChannels;
  if (channels === 1) return [left, left];
  const right = plane(1);
  if (channels >= 5) {
    // Surround order: left, right, center, low effects, then the back pair.
    const center = plane(2);
    const backs = [plane(channels - 2), plane(channels - 1)];
    for (let i = 0; i < n; i++) {
      left[i] = (left[i] + Math.SQRT1_2 * (center[i] + backs[0][i])) * 0.6;
      right[i] = (right[i] + Math.SQRT1_2 * (center[i] + backs[1][i])) * 0.6;
    }
  }
  return [left, right];
}

/** Decoded sound of one file as one long row of samples, read a stretch at a time. */
export class PcmReader {
  #samples: AsyncGenerator<AudioSample, void, unknown> | null = null;
  #chunks: { at: number; data: Stereo }[] = [];
  /** The stretch that `#chunks` covers. */
  #from = 0;
  #to = 0;
  #ended = false;
  #closed = false;

  /** `keep` is how many seconds stay in memory behind the last read. */
  constructor(
    readonly file: OpenFile,
    readonly rate: number,
    readonly keep = 0.5,
  ) {}

  /** Samples `from` up to `to`. Silent outside the file. Calls must not overlap. */
  async read(from: number, to: number): Promise<Stereo> {
    const out = silence(to - from);
    const start = Math.max(0, from);
    if (this.#closed || to <= 0 || start >= this.file.duration * this.rate) return out;
    if (!this.#samples || start < this.#from || start > this.#to + 2 * this.rate) {
      this.#stop();
      this.#samples = this.file.audio!.samples(this.file.origin + start / this.rate);
      this.#from = this.#to = start;
      this.#ended = false;
    }
    while (this.#to < to && !this.#ended && this.#samples) {
      const { value } = await this.#samples.next();
      if (!value) {
        this.#ended = true;
        break;
      }
      const stamped = Math.round((value.timestamp - this.file.origin) * this.rate);
      // Time stamps are rounded in some files, so sound that follows closely is joined without a seam.
      const joins = this.#chunks.length && Math.abs(stamped - this.#to) < 0.01 * this.rate;
      const at = joins ? this.#to : stamped;
      if (!this.#closed) this.#chunks.push({ at, data: stereoOf(value) });
      this.#to = Math.max(this.#to, at + value.numberOfFrames);
      value.close();
    }
    for (const { at, data } of this.#chunks) {
      const a = Math.max(from, at);
      const b = Math.min(to, at + data[0].length);
      if (a < b) for (const c of [0, 1]) out[c].set(data[c].subarray(a - at, b - at), a - from);
    }
    const old = start - this.keep * this.rate;
    while (this.#chunks.length && this.#chunks[0].at + this.#chunks[0].data[0].length <= old) {
      const gone = this.#chunks.shift()!;
      this.#from = gone.at + gone.data[0].length;
    }
    return out;
  }

  #stop() {
    this.#samples?.return().catch(() => {});
    this.#samples = null;
    this.#chunks = [];
  }

  close() {
    this.#closed = true;
    this.#stop();
  }
}

/* A sinc low-pass kernel with a Kaiser window, tabulated on one side. */
const REACH = 16;
const STEPS = 512;
const kernel = (() => {
  const bessel = (x: number) => {
    let sum = 1;
    let term = 1;
    for (let k = 1; k < 30; k++) sum += term *= (x / (2 * k)) ** 2;
    return sum;
  };
  const table = new Float32Array(REACH * STEPS + 2);
  for (let i = 0; i < REACH * STEPS; i++) {
    const x = i / STEPS;
    const sinc = i ? Math.sin(Math.PI * x) / (Math.PI * x) : 1;
    table[i] = (sinc * bessel(9 * Math.sqrt(1 - (x / REACH) ** 2))) / bessel(9);
  }
  return table;
})();

/**
 * `count` output samples, where output sample i is the file at `base + (first + i) * step`, counted
 * in its samples. A negative step plays backwards. Neighbouring calls join without a seam.
 */
export async function resample(
  reader: PcmReader,
  base: number,
  step: number,
  first: number,
  count: number,
): Promise<Stereo> {
  if (Math.abs(step - 1) < 1e-9) {
    const from = Math.round(base) + first;
    return reader.read(from, from + count);
  }
  if (Math.abs(step + 1) < 1e-9) {
    const last = Math.round(base) - first;
    const data = await reader.read(last - count, last);
    for (const channel of data) channel.reverse();
    return data;
  }
  const out = silence(count);
  const scale = Math.min(1, 0.98 / Math.abs(step));
  const half = REACH / scale;
  const a = base + first * step;
  const b = base + (first + count - 1) * step;
  const from = Math.floor(Math.min(a, b) - half);
  const to = Math.ceil(Math.max(a, b) + half) + 1;
  const [left, right] = await reader.read(from, to);
  for (let i = 0; i < count; i++) {
    const x = base + (first + i) * step - from;
    let l = 0;
    let r = 0;
    const end = Math.min(left.length - 1, Math.floor(x + half));
    for (let j = Math.max(0, Math.ceil(x - half)); j <= end; j++) {
      const d = Math.abs(x - j) * scale * STEPS;
      const k = d | 0;
      const w = kernel[k] + (kernel[k + 1] - kernel[k]) * (d - k);
      l += left[j] * w;
      r += right[j] * w;
    }
    out[0][i] = l * scale;
    out[1][i] = r * scale;
  }
  return out;
}
