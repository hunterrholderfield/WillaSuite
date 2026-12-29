/** Loudness by ITU-R BS.1770-4 and EBU R128, and other facts about levels. */
import { gainToDb } from "../model/types";
import { kaiser, sinc } from "./resample";

/** Silence has a level of -Infinity. */
export interface Loudness {
  /** Loudness of the whole, in LUFS, leaving out the quiet parts. */
  integrated: number;
  /** The loudest 3 seconds, in LUFS. The whole sound if it is shorter. */
  shortTermMax: number;
  /** The loudest 0.4 seconds, in LUFS. */
  momentaryMax: number;
  /** From the quiet to the loud parts, in LU. */
  range: number;
  /** Highest level between the samples too, in dBTP. */
  truePeak: number;
  /** In dBFS. */
  samplePeak: number;
  /** Average level over all channels, in dBFS. A full scale sine is -3. */
  rms: number;
  /** The offset of the channel that is furthest off center, from -1 to 1. */
  dcOffset: number;
  /** Samples at full scale that sit next to another one, over all channels. */
  clipped: number;
}

const toLufs = (power: number) => (power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity);
const fromLufs = (lufs: number) => 10 ** ((lufs + 0.691) / 10);

/** The two filters that weigh frequencies like the ear does, as [b0, b1, b2, a1, a2]. */
const weighting = (rate: number): number[][] => {
  const shelf = Math.tan((Math.PI * 1681.974450955533) / rate),
    high = 10 ** (3.999843853973347 / 20),
    mid = high ** 0.4996667741545416,
    q = shelf / 0.7071752369554196,
    a = 1 + q + shelf * shelf,
    cut = Math.tan((Math.PI * 38.13547087602444) / rate),
    p = cut / 0.5003270373238773,
    b = 1 + p + cut * cut;
  return [
    [
      (high + mid * q + shelf * shelf) / a,
      (2 * (shelf * shelf - high)) / a,
      (high - mid * q + shelf * shelf) / a,
      (2 * (shelf * shelf - 1)) / a,
      (1 - q + shelf * shelf) / a,
    ],
    [1, -2, 1, (2 * (cut * cut - 1)) / b, (1 - p + cut * cut) / b],
  ];
};

/** Weighted power, summed over channels, of each step of `hop` samples. The last one may be shorter. */
export const stepPowers = (channels: Float32Array[], rate: number, hop: number): Float64Array => {
  const n = channels[0].length,
    out = new Float64Array(Math.ceil(n / hop)),
    [[b0, b1, b2, a1, a2], [, , , c1, c2]] = weighting(rate);
  for (const x of channels) {
    let s1 = 0,
      s2 = 0,
      t1 = 0,
      t2 = 0;
    for (let h = 0; h < out.length; h++) {
      const end = Math.min(n, (h + 1) * hop);
      let sum = 0;
      for (let i = h * hop; i < end; i++) {
        const v = x[i],
          y = b0 * v + s1;
        s1 = b1 * v - a1 * y + s2;
        s2 = b2 * v - a2 * y;
        const z = y + t1;
        t1 = -2 * y - c1 * z + t2;
        t2 = y - c2 * z;
        sum += z * z;
      }
      out[h] += sum / (end - h * hop);
      // Values that fade out towards zero without end would be very slow to work with.
      if (Math.abs(t1) + Math.abs(t2) + Math.abs(s1) + Math.abs(s2) < 1e-20) s1 = s2 = t1 = t2 = 0;
    }
  }
  return out;
};

/** Mean power of every run of `count` steps. */
const runs = (steps: Float64Array, count: number): Float64Array => {
  const out = new Float64Array(Math.max(0, steps.length - count + 1));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let k = 0; k < count; k++) sum += steps[i + k];
    out[i] = sum / count;
  }
  return out;
};
const mean = (x: Float64Array) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
const largest = (x: Float64Array) => x.reduce((a, b) => Math.max(a, b), 0);

/** Loudness over time, from 0.1 second steps. A sound too short for a block counts as one block. */
const blocks = (channels: Float32Array[], rate: number) => {
  const hop = Math.round(rate / 10),
    n = channels[0].length,
    steps = stepPowers(channels, rate, hop),
    whole = steps.subarray(0, Math.floor(n / hop));
  const all = (count: number) => {
    if (whole.length >= count) return runs(whole, count);
    let sum = 0;
    for (let h = 0; h < steps.length; h++) sum += steps[h] * Math.min(hop, n - h * hop);
    return Float64Array.of(n ? sum / n : 0);
  };
  return { momentary: all(4), shortTerm: all(30) };
};

const gated = (momentary: Float64Array) => {
  const loud = momentary.filter((p) => p >= fromLufs(-70)),
    gate = mean(loud) * 0.1;
  return toLufs(mean(loud.filter((p) => p >= gate)));
};

/** Only the integrated loudness, in LUFS. */
export const integrated = (channels: Float32Array[], rate: number) =>
  gated(blocks(channels, rate).momentary);

const TAPS = 12;
/** Filters for the points at 1/4, 1/2 and 3/4 of the way between two samples. */
const between = [0.25, 0.5, 0.75].map((at) => {
  const row = Float64Array.from({ length: 2 * TAPS }, (_, i) => {
    const t = i - TAPS + 1 - at;
    return sinc(t) * kaiser(t / TAPS, 6);
  });
  const sum = row.reduce((a, b) => a + b, 0);
  return row.map((v) => v / sum);
});
/** A point between samples can never be higher than the samples around it by more than this. */
const OVERSHOOT = Math.max(...between.map((row) => row.reduce((a, b) => a + Math.abs(b), 0)));
const BLOCK = 64;

/**
 * Calls `found` with the peak level at sample `i` or between it and the next, wherever that is above
 * `floor()`. Skips quickly over parts that cannot reach it.
 */
export const eachPeak = (
  x: Float32Array,
  floor: () => number,
  found: (i: number, peak: number) => void,
) => {
  const n = x.length;
  let before = 0,
    now = 0;
  const highest = (from: number) => {
    let max = 0;
    for (let i = from, end = Math.min(n, from + BLOCK); i < end; i++) {
      const v = Math.abs(x[i]);
      if (v > max) max = v;
    }
    return max;
  };
  let next = highest(0);
  for (let b = 0; b < n; b += BLOCK) {
    before = now;
    now = next;
    next = highest(b + BLOCK);
    if (Math.max(before, now, next) * OVERSHOOT <= floor()) continue;
    for (let i = b, end = Math.min(n, b + BLOCK); i < end; i++) {
      let peak = Math.abs(x[i]);
      const lo = Math.max(0, TAPS - 1 - i),
        hi = Math.min(2 * TAPS, n - i + TAPS - 1),
        base = i - TAPS + 1;
      for (const row of between) {
        let v = 0;
        for (let k = lo; k < hi; k++) v += x[base + k] * row[k];
        if (v < 0) v = -v;
        if (v > peak) peak = v;
      }
      if (peak > floor()) found(i, peak);
    }
  }
};

export const samplePeak = (channels: Float32Array[]) => {
  let peak = 0;
  for (const x of channels)
    for (let i = 0; i < x.length; i++) {
      const v = Math.abs(x[i]);
      if (v > peak) peak = v;
    }
  return peak;
};
/** The highest level as gain, at and between samples. */
export const truePeak = (channels: Float32Array[]) => {
  let peak = samplePeak(channels);
  for (const x of channels)
    eachPeak(
      x,
      () => peak,
      (_, v) => {
        peak = v;
      },
    );
  return peak;
};

export const measure = (channels: Float32Array[], rate: number): Loudness => {
  const n = channels[0].length,
    { momentary, shortTerm } = blocks(channels, rate),
    loud = shortTerm.filter((p) => p >= fromLufs(-70)),
    gate = mean(loud) * 0.01,
    spread = loud.filter((p) => p >= gate).sort(),
    at = (part: number) => toLufs(spread[Math.round((spread.length - 1) * part)]);
  let squares = 0,
    dcOffset = 0,
    clipped = 0;
  for (const x of channels) {
    let sum = 0,
      run = 0;
    for (let i = 0; i < n; i++) {
      const v = x[i];
      sum += v;
      squares += v * v;
      // The highest 16-bit sample is a little below 1.
      if (v >= 0.99996 || v <= -0.99996) {
        run++;
        if (run === 2) clipped += 2;
        else if (run > 2) clipped++;
      } else run = 0;
    }
    if (n && Math.abs(sum / n) > Math.abs(dcOffset)) dcOffset = sum / n;
  }
  return {
    integrated: gated(momentary),
    shortTermMax: toLufs(largest(shortTerm)),
    momentaryMax: toLufs(largest(momentary)),
    range: spread.length > 1 ? at(0.95) - at(0.1) : 0,
    truePeak: gainToDb(truePeak(channels)),
    samplePeak: gainToDb(samplePeak(channels)),
    rms: gainToDb(n ? Math.sqrt(squares / (n * channels.length)) : 0),
    dcOffset,
    clipped,
  };
};
