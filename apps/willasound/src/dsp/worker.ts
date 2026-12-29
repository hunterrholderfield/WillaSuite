/** The slow work itself. Runs in a worker, or in place where there are none. */
import type { Params } from "../model/types";
import { effectById } from "./effects";
import { measure } from "./loudness";
import { learnNoise, processById } from "./processes";
import { resample } from "./resample";
import { gainInBand, healBand, type SpectrogramOptions, spectrogram } from "./spectral";
import type { Processor } from "./types";

export type EffectList = { type: string; params: Params }[];
type Progress = (done: number) => void;

const CHUNK = 4096;
/** The longest tail in seconds, for effects that would ring forever. */
const LONGEST_TAIL = 60;

const effects = (
  input: Float32Array[],
  rate: number,
  list: EffectList,
  tail: boolean,
  progress: Progress,
): Float32Array[] => {
  let ring = 0;
  const chain: Processor[] = list.map(({ type, params }) => {
    const def = effectById(type);
    if (!def)
      throw new Error(`The effect "${type}" is not in this version. Remove it and try again.`);
    ring += def.tail?.(params) ?? 0;
    const processor = def.create(rate);
    processor.set(params);
    // Starts at these values instead of gliding to them.
    processor.reset();
    return processor;
  });
  const n = input[0].length,
    delay = chain.reduce((sum, p) => sum + (p.latency ?? 0), 0),
    length = n + (tail ? Math.ceil(Math.min(LONGEST_TAIL, ring) * rate) : 0),
    out = input.map(() => new Float32Array(length)),
    left = new Float32Array(CHUNK),
    right = new Float32Array(CHUNK);
  for (let at = 0; at < length + delay; at += CHUNK) {
    left.fill(0);
    right.fill(0);
    if (at < n) {
      left.set(input[0].subarray(at, at + CHUNK));
      right.set((input[1] ?? input[0]).subarray(at, at + CHUNK));
    }
    const count = Math.min(CHUNK, length + delay - at);
    for (const p of chain) p.process(left, right, count);
    // What comes out now went in `delay` samples ago.
    for (let i = Math.max(0, delay - at); i < count; i++) {
      const to = at + i - delay;
      if (out[1]) {
        out[0][to] = left[i];
        out[1][to] = right[i];
      } else out[0][to] = (left[i] + right[i]) / 2;
    }
    progress(at / (length + delay));
  }
  return out;
};

/** Every kind of work. All take channels first; none change them. */
export const tasks = {
  process: (
    x: Float32Array[],
    progress: Progress,
    rate: number,
    id: string,
    params: Params,
    noise?: Float32Array[],
  ) => {
    const def = processById(id);
    if (!def) throw new Error(`"${id}" is not in this version. Update the app and try again.`);
    // Nothing selected, or a missing value, should not stop anything.
    const all = { ...Object.fromEntries(def.params.map((p) => [p.id, p.default])), ...params };
    return x[0].length ? def.run(x, rate, all, { progress, noise }) : x.map((c) => c.slice());
  },
  effects: (x: Float32Array[], progress: Progress, rate: number, list: EffectList, tail: boolean) =>
    effects(x, rate, list, tail, progress),
  measure: (x: Float32Array[], _: Progress, rate: number) => measure(x, rate),
  spectrogram: (x: Float32Array[], _: Progress, rate: number, options: SpectrogramOptions) =>
    spectrogram(x[0], rate, options),
  learnNoise: (x: Float32Array[], _: Progress, rate: number) => learnNoise(x, rate),
  gainInBand: (
    x: Float32Array[],
    _: Progress,
    rate: number,
    low: number,
    high: number,
    gainDb: number,
    pad: number,
  ) => gainInBand(x, rate, low, high, gainDb, pad),
  healBand: (
    x: Float32Array[],
    _: Progress,
    rate: number,
    low: number,
    high: number,
    pad: number,
  ) => healBand(x, rate, low, high, pad),
  resample: (x: Float32Array[], progress: Progress, from: number, to: number) =>
    resample(x, from, to, progress),
};
export type Tasks = typeof tasks;
export type TaskName = keyof Tasks;
export type TaskArgs<K extends TaskName> =
  Parameters<Tasks[K]> extends [Float32Array[], Progress, ...infer A] ? A : never;

/** At most about 30 updates per second. */
export const throttled = (send: Progress): Progress => {
  let last = 0;
  return (done) => {
    const now = performance.now();
    if (now - last < 33) return;
    last = now;
    send(done);
  };
};

export interface Request {
  name: TaskName;
  channels: Float32Array[];
  args: unknown[];
}
export type Reply = { progress: number } | { result: unknown } | { error: string };

if (typeof document === "undefined" && typeof self !== "undefined") {
  const post = (reply: Reply, transfer: Transferable[] = []) =>
    self.postMessage(reply, { transfer });
  self.onmessage = ({ data }: MessageEvent<Request>) => {
    try {
      const run = tasks[data.name] as (...args: unknown[]) => unknown,
        result = run(
          data.channels,
          throttled((progress) => post({ progress })),
          ...data.args,
        ),
        // Two channels may be the same array, which can only be handed over once.
        arrays = (Array.isArray(result) ? result : [result]).filter((x) => ArrayBuffer.isView(x));
      post({ result }, [...new Set(arrays.map((x) => x.buffer))] as Transferable[]);
    } catch (e) {
      post({ error: e instanceof Error ? e.message : String(e) });
    }
  };
}
