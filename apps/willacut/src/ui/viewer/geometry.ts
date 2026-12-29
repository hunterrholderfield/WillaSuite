import { videoAt } from "../../core/time";
import type { Clip, MediaRef, Sequence } from "../../core/types";
import { clipCorners, naturalSize } from "../../engine/compositor";

export type Point = [number, number];

/** Corners of a clip on the picture, clockwise from the top left, in sequence px. */
export function corners(seq: Sequence, clip: Clip, frame: number, media: MediaRef[]): Point[] {
  const m = media.find((x) => x.id === clip.mediaId);
  return clipCorners(seq, clip, frame, naturalSize(seq, clip, m));
}

const NO_CROP = { value: 0, keys: [] };
/** The same without its crop. */
export const fullCorners = (seq: Sequence, clip: Clip, frame: number, media: MediaRef[]) =>
  corners(
    seq,
    {
      ...clip,
      props: { ...clip.props, cropL: NO_CROP, cropT: NO_CROP, cropR: NO_CROP, cropB: NO_CROP },
    },
    frame,
    media,
  );

/** Works for any convex shape, in either direction. */
export function inside([x, y]: Point, shape: Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < shape.length; i++) {
    const [ax, ay] = shape[i];
    const [bx, by] = shape[(i + 1) % shape.length];
    const side = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (side && sign && side !== sign) return false;
    sign ||= side;
  }
  return shape.length > 2;
}

/** The front clip under a point. Clips on locked tracks are passed over. */
export function clipAt(
  seq: Sequence,
  frame: number,
  media: MediaRef[],
  at: Point,
  slack = 0,
): Clip | null {
  for (const s of videoAt(seq, frame).reverse()) {
    if (s.track.locked) continue;
    for (const clip of [s.b, s.a]) {
      if (!clip || clip.kind === "adjust") continue;
      const shape = corners(seq, clip, frame, media);
      if (inside(at, slack ? grow(shape, slack) : shape)) return clip;
    }
  }
  return null;
}

/** Moves each corner away from the middle, so that thin titles are easy to hit. */
function grow(shape: Point[], by: number): Point[] {
  const c = middle(shape);
  return shape.map(([x, y]) => [x + Math.sign(x - c[0]) * by, y + Math.sign(y - c[1]) * by]);
}

export const middle = (shape: Point[]): Point => [
  shape.reduce((n, p) => n + p[0], 0) / shape.length,
  shape.reduce((n, p) => n + p[1], 0) / shape.length,
];

/**
 * How far to nudge a shape so that one of its edges or its middle meets one of the lines. Returns
 * the nudge and the line, or null when none is within reach.
 */
export function snapAxis(
  values: number[],
  lines: number[],
  reach: number,
): { by: number; line: number } | null {
  const low = Math.min(...values);
  const high = Math.max(...values);
  let best: { by: number; line: number } | null = null;
  for (const v of [(low + high) / 2, low, high])
    for (const line of lines)
      if (Math.abs(line - v) <= reach && (!best || Math.abs(line - v) < Math.abs(best.by)))
        best = { by: line - v, line };
  return best;
}
