/** Makes a mix faster than real time. Runs in a worker, or in the page when there is none. */
import type { Id } from "../model/types";
import { MAX_TAIL, quietTime, SILENT } from "./deck";
import { Mixer } from "./mixer";
import type { MixSession } from "./session";

export interface RenderJob {
  rate: number;
  session: MixSession;
  buffers: [Id, Float32Array[]][];
  from: number;
  to: number;
  tail: boolean;
}

const BLOCK = 4096;

/** Yields how much is done, from 0 to 1, and returns both channels. */
export function* runJob(job: RenderJob): Generator<number, Float32Array<ArrayBuffer>[]> {
  const { rate, from, to, tail } = job,
    mixer = new Mixer(rate);
  for (const [id, channels] of job.buffers) mixer.addBuffer(id, channels);
  mixer.load(job.session);
  mixer.start(from, { end: tail ? to : null });

  const length = to - from,
    most = length + (tail ? Math.round(MAX_TAIL * rate) : 0),
    quiet = quietTime(mixer),
    late = mixer.latency,
    out = [new Float32Array(most), new Float32Array(most)],
    left = new Float32Array(BLOCK),
    right = new Float32Array(BLOCK);
  let last = length;
  // The first samples only fill the delays of effects, and are left out.
  for (let at = -late; at < most; at += BLOCK) {
    mixer.render(left, right, BLOCK);
    const skip = Math.max(0, -at),
      n = Math.min(BLOCK, most - at);
    if (n > skip) {
      out[0].set(left.subarray(skip, n), at + skip);
      out[1].set(right.subarray(skip, n), at + skip);
    }
    if (tail) {
      for (let i = Math.max(skip, length - at); i < n; i++)
        if (Math.abs(left[i]) + Math.abs(right[i]) > SILENT) last = at + i + 1;
      if (at + n - last > quiet) break;
    }
    yield Math.min(1, Math.max(0, at + n) / (length || 1));
  }
  return tail ? out.map((c) => c.slice(0, last)) : out;
}
