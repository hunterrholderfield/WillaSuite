import type { Params } from "../engine/adjustments";
import { type FilterType, type Frame, type Pixels, runFilter } from "../engine/filters";

export interface FilterRequest {
  id: number;
  type: FilterType;
  params: Params;
  frame: Frame;
  factor: number;
  pixels: Pixels;
}
export interface FilterReply {
  id: number;
  pixels?: Pixels;
  error?: string;
}

const post = (msg: FilterReply, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(m: FilterReply, t: Transferable[]): void }).postMessage(
    msg,
    transfer,
  );

self.onmessage = ({ data }: MessageEvent<FilterRequest>) => {
  try {
    const pixels = runFilter(data.type, data.pixels, data.params, data.frame, data.factor);
    post({ id: data.id, pixels }, [pixels.data.buffer]);
  } catch (e) {
    post({ id: data.id, error: e instanceof Error ? e.message : String(e) });
  }
};
