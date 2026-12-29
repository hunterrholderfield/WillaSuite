/** Converts the pixels of pictures with a print profile, in a worker where there is one. */
import type { Profile } from "./icc";
import { type Job, runJob } from "./jobs";
import type { Answer, Ask } from "./worker";

interface Link {
  worker: Worker;
  /** The profiles it has already. */
  has: Set<number>;
  waiting: Map<number, { done: (out: Uint8Array<ArrayBuffer>) => void; fail: (e: Error) => void }>;
}
let link: Promise<Link | null> | null = null;

/** Null when workers are missing or blocked. The work then happens right here. */
const connect = () =>
  new Promise<Link | null>((ready) => {
    if (typeof Worker === "undefined") return ready(null);
    let worker: Worker;
    try {
      worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    } catch {
      return ready(null);
    }
    const waiting: Link["waiting"] = new Map();
    worker.onmessage = ({ data }: MessageEvent<Answer | "ready">) => {
      if (data === "ready") return ready({ worker, has: new Set(), waiting });
      const job = waiting.get(data.id);
      waiting.delete(data.id);
      if ("out" in data) job?.done(data.out);
      else job?.fail(new Error(data.error));
    };
    worker.onerror = () => {
      ready(null);
      if (!waiting.size) return;
      // It broke in the middle of its work. The next picture gets a new one.
      for (const { fail } of waiting.values())
        fail(new Error("There is not enough memory for the pictures in this document."));
      waiting.clear();
      worker.terminate();
      link = null;
    };
  });

let jobs = 0;
const numbers = new WeakMap<Profile, number>();
const run = async (profile: Profile, job: Job, keep: boolean): Promise<Uint8Array<ArrayBuffer>> => {
  link ??= connect();
  const to = await link;
  if (!to) return runJob(profile, job);
  let number = numbers.get(profile);
  if (number === undefined) {
    number = jobs++;
    numbers.set(profile, number);
  }
  const ask: Ask = {
    id: jobs++,
    profile: number,
    bytes: to.has.has(number) ? null : profile.bytes,
    job,
  };
  return new Promise((done, fail) => {
    to.waiting.set(ask.id, { done, fail });
    to.worker.postMessage(ask, keep ? [] : [job.rgba.buffer]);
    to.has.add(ask.profile);
  });
};

type Pixels = Uint8ClampedArray<ArrayBuffer>;
/**
 * A photo as a CMYK JPEG, stored upside down like those from Photoshop (see cmykJpeg.ts).
 * `rgba` is handed over and is empty afterwards, so look at its transparency before.
 */
export const convertPhoto = async (
  profile: Profile,
  rgba: Pixels,
  w: number,
  h: number,
  quality: number,
): Promise<{ jpeg: Uint8Array<ArrayBuffer> }> => ({
  jpeg: await run(profile, { kind: "jpeg", rgba, w, h, quality }, false),
});
/** Pixels as they will look in print, on the real paper. `rgba` is handed over here too. */
export const proofPhoto = async (profile: Profile, rgba: Pixels): Promise<Pixels> =>
  new Uint8ClampedArray((await run(profile, { kind: "proof", rgba }, false)).buffer);

/** Used by drawing.ts. `rgba` stays as it is. */
export const convertDrawing = (
  profile: Profile,
  job: Extract<Job, { kind: "drawing" }>,
): Promise<Uint8Array<ArrayBuffer>> => run(profile, job, true);
