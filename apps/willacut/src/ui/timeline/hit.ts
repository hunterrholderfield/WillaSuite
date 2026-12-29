import { animatedOf } from "../../core/edit";
import { clipEnd, sample, transitionSpan } from "../../core/time";
import type { Animated, Clip, Keyframe, Sequence, Track } from "../../core/types";
import { get } from "../../state/store";
import type { Layout, Row } from "./view";

/** What is under the pointer. Positions are in px from the left of the view and top of the rows. */
export type Hit =
  | {
      on: "clip";
      id: string;
      trackId: string;
      part: "body" | "start" | "end" | "fadeIn" | "fadeOut" | "line" | "key";
      keys?: string[];
    }
  | { on: "transition"; id: string; trackId: string; part: "body" | "start" | "end" }
  | { on: "empty"; trackId: string | null };

/** Height of the strip with a clip's name. */
export const STRIP = 16;
const EDGE = 7;

/** The clip's box in a row, and the part of it below the name. */
export const clipBox = (row: Row) => ({ y: row.top + 1, h: row.height - 2 });
export const hasBody = (row: Row) => row.height >= 36;

/* ---- The level line: volume on sound, opacity on picture ---- */

export const lineOf = (track: Track, clip: Clip): Animated =>
  track.kind === "audio" ? clip.props.volume : clip.props.opacity;
export const showsLine = (row: Row, width: number) =>
  row.height >= (row.kind === "audio" ? 48 : 72) && width >= 24;

const TOP_GAIN = 10 ** (12 / 40);
/** 0 at the bottom of the clip to 1 at the top. Sound uses a curve that puts 0 dB in the middle. */
const levelOf = (audio: boolean, v: number) =>
  audio ? (v <= -60 ? 0 : Math.min(1, 10 ** (v / 40) / TOP_GAIN)) : Math.min(1, v / 100);
const valueAt = (audio: boolean, level: number) => {
  const k = Math.max(0, Math.min(1, level));
  if (!audio) return Math.round(k * 100);
  return k < 0.024 ? -60 : Math.round(40 * Math.log10(k * TOP_GAIN) * 10) / 10;
};
const lineArea = (row: Row) => {
  const top = row.top + STRIP + 5;
  return { top, height: row.top + row.height - 6 - top };
};
export function lineY(row: Row, v: number) {
  const { top, height } = lineArea(row);
  return top + height * (1 - levelOf(row.kind === "audio", v));
}
export function lineValue(row: Row, y: number) {
  const { top, height } = lineArea(row);
  return valueAt(row.kind === "audio", 1 - (y - top) / height);
}

/** Keyframes that are not on the level line sit in a row at the bottom of the clip. */
export function otherKeys(track: Track, clip: Clip, withLine: boolean): Map<number, Keyframe[]> {
  const line = lineOf(track, clip);
  const at = new Map<number, Keyframe[]>();
  for (const a of animatedOf(clip))
    if (!withLine || a !== line) for (const k of a.keys) at.set(k.t, [...(at.get(k.t) ?? []), k]);
  return at;
}
export const keyRowY = (row: Row) => row.top + row.height - 7;

/** Where the round fade handles sit. Null when the clip is too small for them. */
export function fadeHandles(row: Row, clip: Clip, x: number, width: number, zoom: number) {
  if (!hasBody(row) || width < 48) return null;
  const inset = 12;
  return {
    y: row.top + STRIP + 4,
    in: x + Math.min(width - inset, Math.max(inset, clip.fadeIn * zoom)),
    out: x + width - Math.min(width - inset, Math.max(inset, clip.fadeOut * zoom)),
  };
}

export const rowAt = (layout: Layout, y: number) =>
  layout.rows.find((r) => y >= r.top && y < r.top + r.height) ?? null;

export const trackIn = (seq: Sequence, row: Row): Track | undefined => seq[row.kind][row.index];

/** First clip whose end is past a frame. Clips are sorted, so this can skip ahead. */
export function firstFrom(clips: Clip[], frame: number): number {
  let low = 0;
  let high = clips.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (clipEnd(clips[mid]) <= frame) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function hitTest(seq: Sequence, layout: Layout, x: number, y: number): Hit {
  const row = rowAt(layout, y);
  const track = row && trackIn(seq, row);
  if (!row || !track) return { on: "empty", trackId: null };
  const { zoom, scrollX, selection } = get();
  const px = (f: number) => f * zoom - scrollX;
  const strip = hasBody(row) ? row.top + STRIP : row.top + row.height / 2;

  if (y >= strip)
    for (const tr of track.transitions) {
      const span = transitionSpan(track, tr);
      if (!span) continue;
      const [from, to] = [px(span[0]), px(span[1])];
      if (x < from - 3 || x > to + 3) continue;
      const grip = Math.min(6, (to - from) / 4);
      const part = x < from + grip ? "start" : x > to - grip ? "end" : "body";
      return { on: "transition", id: tr.id, trackId: track.id, part };
    }

  const i = firstFrom(track.clips, (x + scrollX) / zoom);
  // Just outside a clip next to a gap still counts as its edge.
  const near = [track.clips[i], track.clips[i - 1]].filter(Boolean);
  const inside = near.find((c) => x >= px(c.start) && x < px(clipEnd(c)));
  const clip = inside ?? near.find((c) => x >= px(c.start) - 4 && x <= px(clipEnd(c)) + 4);
  if (!clip) return { on: "empty", trackId: track.id };
  const left = px(clip.start);
  const width = clip.length * zoom;
  const right = left + width;
  const hit = (part: Extract<Hit, { on: "clip" }>["part"], keys?: string[]): Hit => ({
    on: "clip",
    id: clip.id,
    trackId: track.id,
    part,
    keys,
  });
  const withLine = showsLine(row, width);
  if (selection.includes(clip.id)) {
    const close = (t: number, ky: number) =>
      t >= 0 && t <= clip.length && Math.hypot(px(clip.start + t) - x, ky - y) < 7;
    if (withLine)
      for (const k of lineOf(track, clip).keys)
        if (close(k.t, lineY(row, k.v))) return hit("key", [k.id]);
    if (hasBody(row))
      for (const [t, keys] of otherKeys(track, clip, withLine))
        if (close(t, keyRowY(row)))
          return hit(
            "key",
            keys.map((k) => k.id),
          );
  }
  const fades = fadeHandles(row, clip, left, width, zoom);
  if (fades) {
    if (Math.hypot(fades.in - x, fades.y - y) < 7) return hit("fadeIn");
    if (Math.hypot(fades.out - x, fades.y - y) < 7) return hit("fadeOut");
  }
  const edge = Math.min(EDGE, width / 4);
  if (x < left + edge) return hit("start");
  if (x > right - edge) return hit("end");
  if (withLine) {
    const v = sample(lineOf(track, clip), (x + scrollX) / zoom - clip.start);
    if (Math.abs(lineY(row, v) - y) < 4) return hit("line");
  }
  return hit("body");
}
