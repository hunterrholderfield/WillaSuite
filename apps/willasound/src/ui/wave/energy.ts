/**
 * The average power of a sound over any stretch, for the body of the waveform. Running sums per buffer
 * make each question cheap however long the stretch is. They are made in small portions between frames.
 */
import { type AudioBuffer32, getBuffer } from "../../model/audio";
import type { Sound } from "../../model/types";

const BLOCK = 256;
/** About two milliseconds of work. */
const PORTION = 1 << 21;
const sums = new WeakMap<AudioBuffer32, { sums: Float64Array[]; ready: boolean }>();
let waiting: { buffer: AudioBuffer32; channel: number; at: number }[] = [];
let scheduled = false;
const listeners = new Set<() => void>();
/** Calls back when more sums are ready. */
export const onEnergy = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

const schedule = () => {
  if (!scheduled) setTimeout(work);
  scheduled = true;
};
const work = () => {
  scheduled = false;
  const job = waiting[0];
  if (!job) return;
  const data = job.buffer.channels[job.channel],
    entry = sums.get(job.buffer),
    end = Math.min(data.length, job.at + PORTION);
  if (entry) {
    const out = entry.sums[job.channel];
    for (let i = job.at; i < end; ) {
      const stop = Math.min(end, i + BLOCK),
        block = i / BLOCK;
      let sum = 0;
      for (; i < stop; i++) sum += data[i] * data[i];
      out[block + 1] = out[block] + sum;
    }
  }
  job.at = end;
  if (end === data.length) {
    waiting = waiting.slice(1);
    if (entry && job.channel === job.buffer.channels.length - 1) {
      entry.ready = true;
      for (const fn of listeners) fn();
    }
  }
  if (waiting.length) schedule();
};
const sumsOf = (buffer: AudioBuffer32, channel: number): Float64Array | null => {
  const known = sums.get(buffer);
  if (known) return known.ready ? (known.sums[channel] ?? known.sums[0]) : null;
  sums.set(buffer, {
    sums: buffer.channels.map((x) => new Float64Array(Math.ceil(x.length / BLOCK) + 1)),
    ready: false,
  });
  buffer.channels.forEach((_, channel) => {
    waiting.push({ buffer, channel, at: 0 });
  });
  schedule();
  return null;
};

/** The RMS level of each column, laid out like readPeaks. A column that is not known yet is 0. */
export const readLevels = (
  sound: Pick<Sound, "pieces">,
  channel: number,
  from: number,
  perColumn: number,
  columns: number,
): Float32Array => {
  const out = new Float32Array(columns);
  let p = 0,
    at = 0;
  for (let c = 0; c < columns; c++) {
    const a = Math.floor(from + c * perColumn),
      b = Math.max(a + 1, Math.floor(from + (c + 1) * perColumn));
    if (b <= 0) continue;
    while (p < sound.pieces.length && at + sound.pieces[p].length <= a)
      at += sound.pieces[p++].length;
    if (p >= sound.pieces.length) break;
    let sum = 0;
    for (let q = p, start = at; q < sound.pieces.length && start < b; q++) {
      const x = sound.pieces[q],
        buffer = getBuffer(x.buffer),
        s = x.start + Math.max(a, start) - start,
        e = x.start + Math.min(b, start + x.length) - start;
      if (buffer && e > s) {
        if (e - s < BLOCK * 4) {
          const data = buffer.channels[channel] ?? buffer.channels[0];
          for (let i = s; i < e; i++) sum += data[i] * data[i];
        } else {
          const list = sumsOf(buffer, channel),
            first = Math.round(s / BLOCK),
            last = Math.round(e / BLOCK);
          if (list) sum += ((list[last] - list[first]) / (last - first) / BLOCK) * (e - s);
        }
      }
      start += x.length;
    }
    out[c] = Math.sqrt(sum / (b - a));
  }
  return out;
};
