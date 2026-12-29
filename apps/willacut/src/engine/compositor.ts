import type { Clip, Lut, Sequence } from "../core/types";

/** A decoded picture, ready to upload to the graphics card. */
export interface Picture {
  source: TexImageSource;
  /** As displayed. */
  width: number;
  height: number;
  /** Changes whenever the pixels do, so that a still picture is uploaded once. */
  key: string;
}

export type PictureLookup = (clip: Clip, mediaTime: number) => Picture | null;

/** Draws a frame of a sequence. The result is on `canvas` until the next call. */
export class Compositor {
  readonly canvas: HTMLCanvasElement = document.createElement("canvas");
  get available(): boolean {
    return false;
  }
  /** `scale` 1 draws at the sequence's full size. */
  render(
    _seq: Sequence,
    _luts: Lut[],
    _frame: number,
    _pictures: PictureLookup,
    _options: { scale: number; captions?: boolean },
  ): void {}
  dispose() {}
}

/** Corners of a clip on the picture, in sequence px from the top left: TL, TR, BR, BL. */
export function clipCorners(
  _seq: Sequence,
  _clip: Clip,
  _frame: number,
  _natural: { width: number; height: number },
): [number, number][] {
  return [];
}

/** Size of a clip before its transform. Titles are measured, solids fill the picture. */
export function naturalSize(
  seq: Sequence,
  _clip: Clip,
  _media: { width: number; height: number } | undefined,
): { width: number; height: number } {
  return { width: seq.width, height: seq.height };
}

/** Web fonts load on first use, so call this before drawing titles that must be right. */
export async function loadFonts(_seq: Sequence): Promise<void> {}
