/** Where things are in the timeline's canvas, in CSS px, and what is under the pointer. */

import { type Clip, clamp, laneValue, type Point, type Track } from "../../model/types";
import { type LaneTarget, lanePoints, laneTargets } from "../../state/mix";
import type { State } from "../../state/store";
import { type Scale, scaleOf } from "./levels";

/** What the canvas shows. Rows start at `-top`. */
export type Scene = Pick<
  State,
  "project" | "mixZoom" | "trackHeight" | "shownLanes" | "clips" | "track" | "mixSel" | "timeFormat"
> & { top: number; width: number; height: number };

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const TITLE = 17;
export const xOf = (s: Scene, at: number) => (at - s.mixZoom.from) / s.mixZoom.per;
export const atOf = (s: Scene, x: number) => s.mixZoom.from + x * s.mixZoom.per;
export const rowAt = (s: Scene, y: number) => Math.floor((y + s.top) / s.trackHeight);

export const clipBox = (s: Scene, row: number, c: Clip): Box => ({
  x: xOf(s, c.start),
  y: row * s.trackHeight - s.top + 2,
  w: c.length / s.mixZoom.per,
  h: s.trackHeight - 5,
});
/** The part of a clip below its title. */
export const waveBox = (b: Box): Box => ({ ...b, y: b.y + TITLE, h: b.h - TITLE });

/** Clip gain is drawn as a line from -24 dB at the bottom to 12 dB at the top. */
const GAIN_LOW = -24,
  GAIN_HIGH = 12;
export const gainY = (b: Box, gain: number) =>
  b.y + b.h * (1 - (clamp(gain, GAIN_LOW, GAIN_HIGH) - GAIN_LOW) / (GAIN_HIGH - GAIN_LOW));

/** Round handles at the end of each fade. They stay inside the clip, so there is always one to grab. */
export const fadeHandles = (s: Scene, b: Box, c: Clip): { in: number; out: number; y: number } => ({
  in: Math.min(b.x + b.w / 2, Math.max(b.x + 9, b.x + c.fadeIn.length / s.mixZoom.per)),
  out: Math.max(
    b.x + b.w / 2,
    Math.min(b.x + b.w - 9, b.x + b.w - c.fadeOut.length / s.mixZoom.per),
  ),
  y: b.y + TITLE + 6,
});

/** The automation lane on a row. */
export interface LaneView extends LaneTarget {
  scale: Scale;
  points: Point[];
  yOf(value: number): number;
  valueAt(y: number): number;
}
export const laneView = (s: Scene, row: number): LaneView | null => {
  const track = s.project.tracks[row],
    shown = track && s.shownLanes[track.id],
    found = shown && laneTargets(track).find((l) => l.target === shown);
  if (!found) return null;
  const scale = scaleOf(found.spec),
    // Below the clips' titles, unless the rows are too low for that.
    pad = s.trackHeight >= 60 ? TITLE + 8 : 9,
    top = row * s.trackHeight - s.top + pad,
    h = s.trackHeight - pad - 10;
  return {
    ...found,
    scale,
    points: lanePoints(track, found.target),
    yOf: (v) => top + (1 - scale.toPos(v)) * h,
    valueAt: (y) => scale.fromPos(1 - (y - top) / h),
  };
};

export type ClipZone = "body" | "start" | "end" | "fadeIn" | "fadeOut" | "gain";
export type Hit =
  | { kind: "clip"; zone: ClipZone; row: number; track: Track; clip: Clip }
  | { kind: "point"; row: number; track: Track; lane: LaneView; point: Point }
  | { kind: "lane"; row: number; track: Track; lane: LaneView }
  | { kind: "empty"; row: number; track: Track | null };

export const hitTest = (s: Scene, x: number, y: number): Hit => {
  const row = rowAt(s, y),
    track = s.project.tracks[row];
  if (!track) return { kind: "empty", row, track: null };
  const lane = laneView(s, row);
  if (lane) {
    const near = lane.points.filter(
      (p) => Math.abs(xOf(s, p.at) - x) <= 7 && Math.abs(lane.yOf(p.value) - y) <= 7,
    );
    if (near.length) {
      const point = near.reduce((a, b) =>
        Math.abs(xOf(s, a.at) - x) <= Math.abs(xOf(s, b.at) - x) ? a : b,
      );
      return { kind: "point", row, track, lane, point };
    }
    const value = lane.points.length ? laneValue(lane.points, atOf(s, x)) : lane.value;
    if (Math.abs(lane.yOf(value) - y) <= 5) return { kind: "lane", row, track, lane };
  }
  // Later clips are drawn on top.
  const under = track.clips.filter((c) => {
    const b = clipBox(s, row, c);
    // Very short clips keep a few px to grab.
    return x >= b.x - 1 && x <= b.x + Math.max(b.w, 6) + 1 && y >= b.y && y <= b.y + b.h;
  });
  const clip = under.findLast((c) => s.clips.includes(c.id)) ?? under.at(-1);
  if (!clip) return { kind: "empty", row, track };
  const b = clipBox(s, row, clip),
    hit = (zone: ClipZone): Hit => ({ kind: "clip", zone, row, track, clip });
  if (b.w >= 40 && b.h > 40) {
    const f = fadeHandles(s, b, clip);
    if (Math.hypot(x - f.in, y - f.y) <= 7) return hit("fadeIn");
    if (Math.hypot(x - f.out, y - f.y) <= 7) return hit("fadeOut");
  }
  const edge = Math.min(6, b.w / 4);
  if (x <= b.x + edge) return hit("start");
  if (x >= b.x + b.w - edge) return hit("end");
  if (
    !lane &&
    b.w >= 40 &&
    s.clips.includes(clip.id) &&
    Math.abs(gainY(waveBox(b), clip.gain) - y) <= 4
  )
    return hit("gain");
  return hit("body");
};

/** Clips that touch a box given in rows and samples. */
export const clipsWithin = (
  s: Pick<Scene, "project">,
  rows: [number, number],
  from: number,
  to: number,
): Clip[] =>
  s.project.tracks
    .slice(Math.max(0, rows[0]), Math.max(0, rows[1] + 1))
    .flatMap((t) => t.clips.filter((c) => c.start < to && c.start + c.length > from));
