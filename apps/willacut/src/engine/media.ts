import type { MediaRef } from "../core/types";
import type { MediaFile } from "./files";

export const MEDIA_EXTENSIONS: string[] = [];

/** Sound level over time, for drawing waveforms. */
export interface Peaks {
  /** Buckets per second. */
  rate: number;
  /** Loudest sample in each bucket, 0 to 1. Grows while the file is being read. */
  data: Float32Array;
  /** Buckets filled in so far. */
  filled: number;
}

/** Holds the open files behind a project's media, and small derived pictures of them. */
export class MediaPool {
  /** Opens a new file and describes it. Throws an Error with a message for the person. */
  probe(_file: MediaFile): Promise<MediaRef> {
    throw new Error("not built");
  }
  /** Connects a known file, when a project opens or a missing file is found again. */
  attach(_ref: MediaRef, _file: MediaFile): Promise<void> {
    throw new Error("not built");
  }
  has(_id: string): boolean {
    return false;
  }
  detach(_id: string) {}
  clear() {}
  /** A picture about 160px wide near a time. Null until it is ready, then `subscribe` fires. */
  thumbnail(_id: string, _seconds: number): CanvasImageSource | null {
    return null;
  }
  /** Null until reading starts or when the file has no sound. `subscribe` fires as it grows. */
  peaks(_id: string): Peaks | null {
    return null;
  }
  /** Runs after thumbnails or peaks change, at most a few times a second. Returns unsubscribe. */
  subscribe(_run: () => void): () => void {
    return () => {};
  }
}

export const media = new MediaPool();
