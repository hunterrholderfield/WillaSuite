import type { Params } from "../engine/adjustments";
import type { FilterType, Frame, Pixels } from "../engine/filters";
import type { FilterReply, FilterRequest } from "./filterWorker";

let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, { ok: (p: Pixels) => void; fail: (e: Error) => void }>();

function start(): Worker {
  const w = new Worker(new URL("./filterWorker.ts", import.meta.url), { type: "module" });
  w.onmessage = ({ data }: MessageEvent<FilterReply>) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.pixels) job?.ok(data.pixels);
    else job?.fail(new Error(data.error ?? "The filter failed."));
  };
  w.onerror = () => {
    for (const job of waiting.values())
      job.fail(new Error("The filter stopped unexpectedly. The image may be too large for it."));
    waiting.clear();
    w.terminate();
    worker = null;
  };
  return w;
}

/** Runs a filter away from the interface thread. The source buffer is handed over and becomes unusable. */
export function filterAsync(
  type: FilterType,
  pixels: Pixels,
  params: Params,
  frame: Frame,
  factor: number,
): Promise<Pixels> {
  worker ??= start();
  const id = nextId++;
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail });
    const msg: FilterRequest = {
      id,
      type,
      params,
      frame,
      factor,
      pixels: { data: pixels.data, width: pixels.width, height: pixels.height },
    };
    worker!.postMessage(msg, [pixels.data.buffer]);
  });
}
