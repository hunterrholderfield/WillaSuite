/** Mixing down for export. */
import { getBuffer } from "../model/audio";
import type { Id, Project } from "../model/types";
import { type RenderJob, runJob } from "./render-job";
import type { FromRender } from "./render-worker";
import { buffersOf, stemOf, toMix } from "./session";

export interface RenderOptions {
  /** In samples. */
  from: number;
  to: number;
  /** Goes on after `to` until effects have rung out, at most 10 seconds. */
  tail?: boolean;
  /** Only this track or bus, see `stemOf`. */
  only?: Id;
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

const inWorker = (job: RenderJob, { onProgress, signal }: RenderOptions) =>
  new Promise<Float32Array[]>((resolve, reject) => {
    const worker = new Worker(new URL("./render-worker.ts", import.meta.url), { type: "module" });
    const done = () => {
      worker.terminate();
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      done();
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", abort);
    worker.onmessage = ({ data }: MessageEvent<FromRender>) => {
      if ("progress" in data) return onProgress?.(data.progress);
      done();
      if ("channels" in data) resolve(data.channels);
      else reject(new Error(data.error));
    };
    worker.onerror = (e) => {
      done();
      reject(new Error(e.message || "The mix could not be made. Try again."));
    };
    worker.postMessage(
      job,
      job.buffers.flatMap(([, channels]) => channels.map((c) => c.buffer)),
    );
  });

const inPage = async (job: RenderJob, { onProgress, signal }: RenderOptions) => {
  const run = runJob(job);
  for (let paused = performance.now(); ; ) {
    signal?.throwIfAborted();
    const step = run.next();
    if (step.done) return step.value;
    if (performance.now() - paused < 30) continue;
    onProgress?.(step.value);
    await new Promise((r) => setTimeout(r));
    paused = performance.now();
  }
};

/** The mix between two positions, left and right. Delays of effects are taken out, so it lines up exactly. */
export const renderMix = async (project: Project, o: RenderOptions): Promise<Float32Array[]> => {
  o.signal?.throwIfAborted();
  const whole = toMix(project),
    session = o.only ? stemOf(whole, o.only) : whole,
    from = Math.max(0, Math.round(o.from)),
    workers = typeof Worker !== "undefined",
    // Samples move to the worker, so it gets copies.
    buffers = [...buffersOf(session)].flatMap((id): [Id, Float32Array<ArrayBuffer>[]][] => {
      const b = getBuffer(id);
      return b
        ? [[id, b.channels.map((c) => (workers ? c.slice() : c) as Float32Array<ArrayBuffer>)]]
        : [];
    }),
    job = {
      rate: project.rate,
      session,
      buffers,
      from,
      to: Math.max(from, Math.round(o.to)),
      tail: !!o.tail,
    };
  const out = await (workers ? inWorker(job, o) : inPage(job, o));
  o.onProgress?.(1);
  return out;
};
