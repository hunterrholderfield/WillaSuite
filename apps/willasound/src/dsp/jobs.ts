/** Runs slow work off the main thread. The arrays passed in stay usable: the workers get copies. */
import type { Params } from "../model/types";
import type { Loudness } from "./loudness";
import type { SpectrogramOptions } from "./spectral";
import type { EffectList, Reply, Request, TaskArgs, TaskName, Tasks } from "./worker";

export interface JobOptions {
  /** From 0 to 1. */
  onProgress?(done: number): void;
  /** Stops the work and rejects with the signal's reason, normally an AbortError. */
  signal?: AbortSignal;
}

/** Up to this many samples count as quick analysis, which shares one worker that is always ready. */
const QUICK = 2_000_000;
/** More long jobs than this wait their turn, so that a big import does not fill the memory with copies. */
const LONG_JOBS = Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1));
const FAILED = "This took more memory than there is. Select a shorter part and try again.";

const start = () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

interface Job {
  /** Starts the work, and calls `done` when the next job may start. */
  begin(done: () => void): void;
}
const line = (most: number) => {
  const waiting: Job[] = [];
  let active = 0;
  const next = () => {
    while (active < most && waiting.length) {
      active++;
      waiting.shift()!.begin(() => {
        active--;
        next();
      });
    }
  };
  return {
    add(job: Job) {
      waiting.push(job);
      next();
    },
    drop(job: Job) {
      const i = waiting.indexOf(job);
      if (i >= 0) waiting.splice(i, 1);
    },
  };
};
const quickLine = line(1),
  longLine = line(LONG_JOBS);
let warm: Worker | null = null;

const inWorker = <R>(request: Request, quick: boolean, { onProgress, signal }: JobOptions) =>
  new Promise<R>((resolve, reject) => {
    const queue = quick ? quickLine : longLine;
    let stop = () => {};
    const job: Job = {
      begin(done) {
        const worker = quick && warm ? warm : start();
        if (quick) warm = worker;
        const end = (keep: boolean) => {
          signal?.removeEventListener("abort", abort);
          worker.onmessage = worker.onerror = null;
          if (!keep) {
            worker.terminate();
            if (warm === worker) warm = null;
          }
          done();
        };
        stop = () => end(false);
        worker.onmessage = ({ data }: MessageEvent<Reply>) => {
          if ("progress" in data) return onProgress?.(data.progress);
          end(quick);
          if ("error" in data) reject(new Error(data.error));
          else resolve(data.result as R);
        };
        worker.onerror = (e) => {
          e.preventDefault();
          end(false);
          reject(new Error(FAILED));
        };
        try {
          const channels = request.channels.map((x) => x.slice());
          worker.postMessage(
            { ...request, channels },
            channels.map((x) => x.buffer),
          );
        } catch {
          end(false);
          reject(new Error(FAILED));
        }
      },
    };
    const abort = () => {
      signal?.removeEventListener("abort", abort);
      queue.drop(job);
      stop();
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", abort);
    queue.add(job);
  });

const job = async <K extends TaskName>(
  name: K,
  channels: Float32Array[],
  args: TaskArgs<K>,
  options: JobOptions = {},
): Promise<ReturnType<Tasks[K]>> => {
  const { onProgress, signal } = options;
  signal?.throwIfAborted();
  if (typeof Worker !== "undefined") {
    const size = channels.reduce((sum, x) => sum + x.length, 0),
      quick = name !== "process" && name !== "effects" && size <= QUICK;
    return inWorker({ name, channels, args }, quick, options);
  }
  const { tasks } = await import("./worker"),
    run = tasks[name] as (...args: unknown[]) => ReturnType<Tasks[K]>,
    result = run(
      channels,
      (done: number) => {
        signal?.throwIfAborted();
        onProgress?.(done);
      },
      ...args,
    );
  signal?.throwIfAborted();
  return result;
};

/** Runs a process from ./processes. */
export const runProcess = (
  id: string,
  input: Float32Array[],
  rate: number,
  params: Params,
  { noise, ...options }: JobOptions & { noise?: Float32Array[] } = {},
): Promise<Float32Array[]> => job("process", input, [rate, id, params, noise], options);

/** Runs live effects one after the other. The length stays the same unless `tail` keeps what rings on. */
export const runEffect = (
  list: EffectList,
  input: Float32Array[],
  rate: number,
  { tail = false, ...options }: JobOptions & { tail?: boolean } = {},
): Promise<Float32Array[]> => job("effects", input, [rate, list, tail], options);

export const measureAsync = (
  channels: Float32Array[],
  rate: number,
  options?: JobOptions,
): Promise<Loudness> => job("measure", channels, [rate], options);

export const spectrogramAsync = (
  channel: Float32Array,
  rate: number,
  view: SpectrogramOptions,
  options?: JobOptions,
): Promise<Float32Array> => job("spectrogram", [channel], [rate, view], options);

export const learnNoiseAsync = (
  channels: Float32Array[],
  rate: number,
  options?: JobOptions,
): Promise<Float32Array[]> => job("learnNoise", channels, [rate], options);

/** See `gainInBand` for what `pad` does. */
export const gainInBandAsync = (
  channels: Float32Array[],
  rate: number,
  low: number,
  high: number,
  gainDb: number,
  pad = 0,
  options?: JobOptions,
): Promise<Float32Array[]> => job("gainInBand", channels, [rate, low, high, gainDb, pad], options);

/** `pad` is the samples of context on both sides of the part to mend. */
export const healBandAsync = (
  channels: Float32Array[],
  rate: number,
  low: number,
  high: number,
  pad: number,
  options?: JobOptions,
): Promise<Float32Array[]> => job("healBand", channels, [rate, low, high, pad], options);

export const resampleAsync = (
  channels: Float32Array[],
  from: number,
  to: number,
  options?: JobOptions,
): Promise<Float32Array[]> => job("resample", channels, [from, to], options);
