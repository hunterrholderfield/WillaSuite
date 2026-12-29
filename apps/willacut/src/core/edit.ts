import { current, isDraft } from "immer";
import { clipsFromMedia, makeTrack, uid } from "./factory";
import { clipEnd, nearestRate, sourceSpan, toFrames, toSeconds } from "./time";
import type {
  Animated,
  Caption,
  Clip,
  Marker,
  MediaRef,
  Project,
  Sequence,
  Track,
  TrackKind,
  Transition,
} from "./types";

/**
 * Edits to a sequence, written against an Immer draft (or any mutable copy). Tracks that are
 * locked are never changed. Distances are in whole frames, and positive is later.
 */

export type Edge = "start" | "end";
/** `insert` splits at the point and pushes later clips along. `overwrite` replaces what is there. */
export type Mode = "insert" | "overwrite";

export interface Place {
  track: Track;
  clip: Clip;
}

export const tracksOf = (seq: Sequence): Track[] => [...seq.video, ...seq.audio];
const openTracks = (seq: Sequence) => tracksOf(seq).filter((t) => !t.locked);

export function locate(seq: Sequence, id: string | null): Place | null {
  if (id)
    for (const track of tracksOf(seq))
      for (const clip of track.clips) if (clip.id === id) return { track, clip };
  return null;
}

/** The places of several clips, in track order. */
export function locateAll(seq: Sequence, ids: Iterable<string>): Place[] {
  const wanted = new Set(ids);
  return tracksOf(seq).flatMap((track) =>
    track.clips.filter((c) => wanted.has(c.id)).map((clip) => ({ track, clip })),
  );
}

const unlocked = (seq: Sequence, ids: Iterable<string>) =>
  locateAll(seq, ids).filter((x) => !x.track.locked);

/** Adds the clips linked to any of these. */
export function withLinks(seq: Sequence, ids: Iterable<string>): string[] {
  const all = new Set(ids);
  const links = new Set(locateAll(seq, all).map((x) => x.clip.linkId));
  links.delete(null);
  if (links.size)
    for (const t of tracksOf(seq)) for (const c of t.clips) if (links.has(c.linkId)) all.add(c.id);
  return [...all];
}

/** Images, titles, solids and adjustment clips look the same at any time, so they have no limit. */
export function hasSourceTime(p: Project, clip: Clip): boolean {
  return clip.kind === "media" && p.media.find((m) => m.id === clip.mediaId)?.kind !== "image";
}
const fileLength = (p: Project, clip: Clip) =>
  p.media.find((m) => m.id === clip.mediaId)?.duration ?? Infinity;

/** Room for rounding in file headers, in frames. Matches `clipsFromMedia`. */
const SLACK = 0.01;

/** How many frames of unused file there are before a clip's first frame and after its last. */
export function handles(p: Project, seq: Sequence, clip: Clip): { head: number; tail: number } {
  if (!hasSourceTime(p, clip)) return { head: Infinity, tail: Infinity };
  const step = toSeconds(seq.rate, 1) * clip.speed;
  const [low, high] = sourceSpan(seq, clip);
  const frames = (seconds: number) => Math.max(0, Math.floor(seconds / step + SLACK));
  const before = frames(low);
  const after = frames(fileLength(p, clip) - high);
  return clip.reverse ? { head: after, tail: before } : { head: before, tail: after };
}

/** Every number of a clip that can have keyframes. */
export const animatedOf = (clip: Clip): Animated[] => [
  ...Object.values(clip.props),
  ...clip.effects.flatMap((e) => Object.values(e.params).filter((v) => typeof v !== "string")),
];

function eachKey(clip: Clip, run: (k: { t: number; id: string }) => void) {
  for (const a of animatedOf(clip)) for (const k of a.keys) run(k);
}

const plain = <T>(v: T): T => structuredClone(isDraft(v) ? (current(v as object) as T) : v);

/** A copy with new ids throughout. It keeps the link id, which the caller decides about. */
export function copyClip(clip: Clip): Clip {
  const c = plain(clip);
  c.id = uid();
  for (const e of c.effects) e.id = uid();
  eachKey(c, (k) => {
    k.id = uid();
  });
  return c;
}

/** Gives copies their own links, so that they are tied to each other and not to the originals. */
export function freshLinks(clips: Clip[]) {
  const map = new Map<string, string>();
  for (const c of clips) {
    if (!c.linkId) continue;
    if (!map.has(c.linkId)) map.set(c.linkId, uid());
    c.linkId = map.get(c.linkId)!;
  }
}

/** Moves the clip's first frame. The picture and its keyframes stay where they are in time. */
function moveHead(p: Project, seq: Sequence, clip: Clip, d: number) {
  if (!d) return;
  clip.start += d;
  clip.length -= d;
  shiftSource(p, seq, clip, clip.reverse ? -d : d);
  eachKey(clip, (k) => {
    k.t -= d;
  });
}

function shiftSource(p: Project, seq: Sequence, clip: Clip, frames: number) {
  if (!hasSourceTime(p, clip)) return;
  const to = clip.srcIn + toSeconds(seq.rate, frames) * clip.speed;
  clip.srcIn = Math.min(fileLength(p, clip), Math.max(0, to));
}

const spans = (c: Clip, at: number) => c.start < at && clipEnd(c) > at;

/** Splits a clip and returns the new right half. Both halves keep the motion they had. */
function splitClip(p: Project, seq: Sequence, track: Track, clip: Clip, at: number): Clip {
  const right = copyClip(clip);
  moveHead(p, seq, right, at - clip.start);
  clip.length = at - clip.start;
  clip.fadeOut = 0;
  right.fadeIn = 0;
  for (const tr of track.transitions) if (tr.left === clip.id) tr.left = right.id;
  track.clips.splice(track.clips.indexOf(clip) + 1, 0, right);
  if (clip.linkId) {
    // Once every linked clip is split here, the right halves become a pair of their own.
    const group = tracksOf(seq).flatMap((t) =>
      t.clips.filter((c) => c.linkId === clip.linkId).map((c) => ({ t, c })),
    );
    const later = group.filter((x) => x.c.start >= at);
    if (!group.some((x) => spans(x.c, at)) && !later.some((x) => x.t.locked)) {
      const link = uid();
      for (const x of later) x.c.linkId = link;
    }
  }
  return track.clips[track.clips.findIndex((c) => c.id === right.id)];
}

/** Empties part of a track: trims, splits or removes what is there. */
function clearSpan(p: Project, seq: Sequence, track: Track, from: number, to: number) {
  for (const clip of [...track.clips]) {
    const end = clipEnd(clip);
    if (end <= from || clip.start >= to) continue;
    if (clip.start < from) {
      if (end > to) splitClip(p, seq, track, clip, to);
      clip.length = from - clip.start;
      clip.fadeOut = 0;
    } else if (end > to) {
      moveHead(p, seq, clip, to - clip.start);
      clip.fadeIn = 0;
    } else track.clips.splice(track.clips.indexOf(clip), 1);
  }
}

/**
 * Moves everything that starts at or after a point, on every unlocked track, so that sync holds.
 * Clips that move back replace what they land on. `own` gives some tracks a different point, and
 * `skip` leaves out clips that the caller has already dealt with.
 */
function shiftFrom(
  p: Project,
  seq: Sequence,
  at: number,
  d: number,
  own = new Map<string, number>(),
  skip = new Set<string>(),
) {
  if (!d) return;
  for (const track of openTracks(seq)) {
    const from = own.get(track.id) ?? at;
    const moving = track.clips.filter((c) => c.start >= from && !skip.has(c.id));
    if (!moving.length) continue;
    if (d < 0) clearSpan(p, seq, track, moving[0].start + d, moving[0].start);
    for (const c of moving) c.start += d;
  }
  const move = (f: number) => (f >= at ? f + d : Math.min(f, d < 0 ? at + d : f));
  for (const m of [...seq.markers]) {
    if (d < 0 && m.frame > at + d && m.frame < at) seq.markers.splice(seq.markers.indexOf(m), 1);
    else m.frame = move(m.frame);
  }
  for (const c of [...seq.captions]) {
    if (d < 0 || c.start >= at) {
      c.start = move(c.start);
      c.end = move(c.end);
    }
    if (c.end <= c.start) seq.captions.splice(seq.captions.indexOf(c), 1);
  }
  const { range } = seq;
  if (range.in !== null) range.in = move(range.in);
  if (range.out !== null && range.out !== at) range.out = move(range.out);
  else if (range.out !== null && d < 0) range.out += d;
  if (range.in !== null && range.out !== null && range.in >= range.out) {
    range.in = null;
    range.out = null;
  }
}

/* ---- Keeping a sequence consistent ---- */

/** Puts clips in order and drops or re-homes fades, links and transitions that no longer fit. */
export function tidy(seq: Sequence) {
  const members = new Map<string, number>();
  for (const t of tracksOf(seq))
    for (const c of t.clips) if (c.linkId) members.set(c.linkId, (members.get(c.linkId) ?? 0) + 1);
  for (const track of openTracks(seq)) {
    const { clips } = track;
    if (clips.some((c, i) => i > 0 && c.start < clips[i - 1].start))
      clips.sort((a, b) => a.start - b.start);
    for (const c of clips) {
      if (c.linkId && members.get(c.linkId) === 1) c.linkId = null;
      if (c.fadeIn > c.length) c.fadeIn = c.length;
      if (c.fadeOut > c.length - c.fadeIn) c.fadeOut = c.length - c.fadeIn;
    }
    if (track.transitions.length) tidyTransitions(track);
  }
}

function tidyTransitions(track: Track) {
  const byId = new Map(track.clips.map((c) => [c.id, c]));
  const starts = new Map(track.clips.map((c) => [c.start, c]));
  const ends = new Map(track.clips.map((c) => [clipEnd(c), c]));
  const heads = new Set<string>();
  const tails = new Set<string>();
  const drop = new Set<string>();
  for (const tr of track.transitions) {
    let left = tr.left ? byId.get(tr.left) : undefined;
    let right = tr.right ? byId.get(tr.right) : undefined;
    if (tr.left && tr.right && !(left && right && clipEnd(left) === right.start)) {
      // The cut is gone. Whatever now touches one of the two clips takes over.
      const after = left && starts.get(clipEnd(left));
      const before = right && ends.get(right.start);
      if (after) right = after;
      else if (before) left = before;
      else left = right = undefined;
    }
    if ((!left && !right) || (left && tails.has(left.id)) || (right && heads.has(right.id))) {
      drop.add(tr.id);
      continue;
    }
    if (left) tails.add(left.id);
    if (right) heads.add(right.id);
    if (tr.left !== (left?.id ?? null)) tr.left = left?.id ?? null;
    if (tr.right !== (right?.id ?? null)) tr.right = right?.id ?? null;
  }
  // A clip with a transition at each end gives half of its length to each.
  const space = (c: Clip) =>
    heads.has(c.id) && tails.has(c.id) ? Math.floor(c.length / 2) : c.length;
  for (const tr of track.transitions) {
    if (drop.has(tr.id)) continue;
    const left = tr.left ? space(byId.get(tr.left)!) : null;
    const right = tr.right ? space(byId.get(tr.right)!) : null;
    const most =
      left !== null && right !== null ? Math.min(2 * left + 1, 2 * right) : (left ?? right)!;
    if (tr.length > most) tr.length = most;
    if (tr.length < 2) drop.add(tr.id);
  }
  if (drop.size) track.transitions = track.transitions.filter((t) => !drop.has(t.id));
}

/* ---- Tracks ---- */

export function addTrackTo(seq: Sequence, kind: TrackKind): Track {
  const list = seq[kind];
  let n = list.length + 1;
  while (list.some((t) => t.name === makeTrack(kind, n).name)) n++;
  list.push(makeTrack(kind, n));
  return list[list.length - 1];
}

/** The track at an index, or the next unlocked one. Makes a track when there is none. */
export function usableTrack(seq: Sequence, kind: TrackKind, index: number): Track {
  return seq[kind].slice(Math.max(0, index)).find((t) => !t.locked) ?? addTrackTo(seq, kind);
}

/** The lowest unlocked video track that is above everything between two frames. */
function freeTrack(seq: Sequence, from: number, to: number): Track {
  let above = 0;
  seq.video.forEach((t, i) => {
    if (t.clips.some((c) => c.start < to && clipEnd(c) > from)) above = i + 1;
  });
  return usableTrack(seq, "video", above);
}

/* ---- Adding clips ---- */

/** Puts clips on tracks at the `start` they already have. */
export function place(p: Project, seq: Sequence, items: Place[], mode: Mode) {
  if (!items.length) return;
  if (mode === "insert") {
    const at = Math.min(...items.map((x) => x.clip.start));
    const end = Math.max(...items.map((x) => clipEnd(x.clip)));
    for (const track of openTracks(seq)) {
      const hit = track.clips.find((c) => spans(c, at));
      if (hit) splitClip(p, seq, track, hit, at);
    }
    shiftFrom(p, seq, at, end - at);
  }
  for (const { track, clip } of items) {
    if (mode === "overwrite") clearSpan(p, seq, track, clip.start, clipEnd(clip));
    const i = track.clips.findIndex((c) => c.start > clip.start);
    track.clips.splice(i < 0 ? track.clips.length : i, 0, clip);
  }
  tidy(seq);
}

export const isEmpty = (seq: Sequence) => tracksOf(seq).every((t) => !t.clips.length);

/** Gives a sequence the size and frame rate of a video. Returns whether that changed anything. */
export function matchSequence(seq: Sequence, m: MediaRef): boolean {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  if (seq.match === "nothing") return false;
  const width = seq.match === "all" ? even(m.width) : seq.width;
  const height = seq.match === "all" ? even(m.height) : seq.height;
  const rate = m.fps > 0 ? nearestRate(m.fps) : seq.rate;
  const same = rate[0] === seq.rate[0] && rate[1] === seq.rate[1];
  if (same && width === seq.width && height === seq.height) return false;
  const move = (f: number) => Math.round(toFrames(rate, toSeconds(seq.rate, f)));
  for (const x of seq.markers) x.frame = move(x.frame);
  for (const c of seq.captions) {
    c.start = move(c.start);
    c.end = Math.max(c.start + 1, move(c.end));
  }
  if (seq.range.in !== null) seq.range.in = move(seq.range.in);
  if (seq.range.out !== null) seq.range.out = move(seq.range.out);
  Object.assign(seq, { width, height, rate });
  return true;
}

export interface Placed {
  ids: string[];
  end: number;
  /** The file the sequence was matched to, when it was empty. */
  matched: MediaRef | null;
}

/** Puts files on the timeline one after another. The first video in an empty sequence sets it up. */
export function placeFiles(
  p: Project,
  seq: Sequence,
  files: MediaRef[],
  at: { frame: number; video: number; audio: number },
  mode: Mode,
): Placed {
  let matched: MediaRef | null = null;
  const video = files.find((m) => m.kind === "video");
  if (video && isEmpty(seq) && matchSequence(seq, video)) matched = video;
  const items: Place[] = [];
  const tracks: Partial<Record<TrackKind, Track>> = {};
  let end = at.frame;
  for (const m of files) {
    const made = clipsFromMedia(seq, plain(m));
    const length = (made.video ?? made.audio)?.length ?? 0;
    for (const kind of ["video", "audio"] as const) {
      const clip = made[kind];
      if (!clip) continue;
      clip.start = end;
      tracks[kind] ??= usableTrack(seq, kind, at[kind]);
      items.push({ clip, track: tracks[kind] });
    }
    end += length;
  }
  place(p, seq, items, mode);
  return { ids: items.map((x) => x.clip.id), end, matched };
}

/** Puts a title, solid or adjustment clip on a video track, or on the first free one. */
export function placeMade(
  p: Project,
  seq: Sequence,
  clip: Clip,
  video: number | null,
  mode: Mode = "overwrite",
): string[] {
  const track =
    video === null ? freeTrack(seq, clip.start, clipEnd(clip)) : usableTrack(seq, "video", video);
  place(p, seq, [{ clip, track }], mode);
  return [clip.id];
}

/* ---- Removing ---- */

export function removeClips(p: Project, seq: Sequence, ids: string[], ripple: boolean) {
  const gone = unlocked(seq, ids);
  const holes: [number, number][] = [];
  for (const { clip } of [...gone].sort((a, b) => a.clip.start - b.clip.start)) {
    const last = holes[holes.length - 1];
    if (last && clip.start <= last[1]) last[1] = Math.max(last[1], clipEnd(clip));
    else holes.push([clip.start, clipEnd(clip)]);
  }
  const out = new Set(gone.map((x) => x.clip.id));
  for (const track of new Set(gone.map((x) => x.track)))
    track.clips = track.clips.filter((c) => !out.has(c.id));
  if (ripple) for (const [from, to] of holes.reverse()) shiftFrom(p, seq, to, from - to);
  tidy(seq);
}

export function removeSpan(p: Project, seq: Sequence, from: number, to: number, ripple: boolean) {
  if (to <= from) return;
  for (const track of openTracks(seq)) clearSpan(p, seq, track, from, to);
  if (ripple) shiftFrom(p, seq, to, from - to);
  tidy(seq);
}

/** The empty stretch before a clip at a frame. Null when a clip is there or none follows. */
export function gapAt(track: Track, frame: number): [number, number] | null {
  const next = track.clips.findIndex((c) => clipEnd(c) > frame);
  if (next < 0 || track.clips[next].start <= frame) return null;
  return [next > 0 ? clipEnd(track.clips[next - 1]) : 0, track.clips[next].start];
}

export function closeGap(p: Project, seq: Sequence, trackId: string, frame: number) {
  const track = tracksOf(seq).find((t) => t.id === trackId);
  const gap = track && !track.locked && gapAt(track, frame);
  if (!gap) return;
  shiftFrom(p, seq, gap[1], gap[0] - gap[1]);
  tidy(seq);
}

/* ---- Splitting ---- */

/** Splits the given clips where they cross a frame. Returns the new right halves. */
export function splitAt(p: Project, seq: Sequence, ids: string[], frame: number): string[] {
  const made = unlocked(seq, ids)
    .filter((x) => spans(x.clip, frame))
    .map((x) => splitClip(p, seq, x.track, x.clip, frame).id);
  tidy(seq);
  return made;
}

/* ---- Trimming ---- */

const edgeOf = (c: Clip, edge: Edge) => (edge === "start" ? c.start : clipEnd(c));
const neighbor = (track: Track, clip: Clip, by: -1 | 1): Clip | undefined =>
  track.clips[track.clips.findIndex((c) => c.id === clip.id) + by];

/** A clip and the clips linked to it that have the same edge at the same frame. */
function edgeGroup(seq: Sequence, id: string, edge: Edge, linked: boolean): Place[] {
  const main = locate(seq, id);
  if (!main || main.track.locked) return [];
  if (!linked) return [main];
  const at = edgeOf(main.clip, edge);
  return unlocked(seq, withLinks(seq, [id])).filter((x) => edgeOf(x.clip, edge) === at);
}

class Limits {
  low = -Infinity;
  high = Infinity;
  add(low: number, high: number) {
    this.low = Math.max(this.low, low);
    this.high = Math.min(this.high, high);
  }
  clamp(d: number) {
    // `|| 0` turns -0 into 0.
    return Math.max(this.low, Math.min(this.high, Math.round(d))) || 0;
  }
}

/**
 * Moves one edge of a clip and of the clips linked to it. A plain trim stops at the next clip.
 * With `ripple` later clips on all tracks follow. Returns how far the edge really moved.
 */
export function trimEdge(
  p: Project,
  seq: Sequence,
  id: string,
  edge: Edge,
  d: number,
  { ripple = false, linked = true } = {},
): number {
  const group = edgeGroup(seq, id, edge, linked);
  if (!group.length) return 0;
  const limits = new Limits();
  for (const { track, clip } of group) {
    const { head, tail } = handles(p, seq, clip);
    if (edge === "start") {
      limits.add(-head, clip.length - 1);
      const before = neighbor(track, clip, -1);
      if (!ripple) limits.add((before ? clipEnd(before) : 0) - clip.start, Infinity);
    } else {
      limits.add(1 - clip.length, tail);
      const after = neighbor(track, clip, 1);
      if (!ripple && after) limits.add(-Infinity, after.start - clipEnd(clip));
    }
  }
  const by = limits.clamp(d);
  if (!by) return 0;
  const at = edgeOf(group[0].clip, edge);
  for (const { clip } of group) {
    if (edge === "end") clip.length += by;
    else {
      moveHead(p, seq, clip, by);
      if (ripple) clip.start = at;
    }
  }
  if (ripple) {
    const skip = new Set(group.map((x) => x.clip.id));
    if (edge === "end") shiftFrom(p, seq, at, by, undefined, skip);
    else shiftFrom(p, seq, by > 0 ? at + by : at, -by, undefined, skip);
  }
  tidy(seq);
  return by;
}

/** Moves the cut between two touching clips, and linked cuts at the same frame. */
export function roll(
  p: Project,
  seq: Sequence,
  leftId: string,
  rightId: string,
  d: number,
  linked = true,
): number {
  const main = locate(seq, leftId);
  const at = main && clipEnd(main.clip);
  if (!main || at === null || locate(seq, rightId)?.clip.start !== at) return 0;
  const ids = new Set(linked ? withLinks(seq, [leftId, rightId]) : [leftId, rightId]);
  const cuts = openTracks(seq).flatMap((track) => {
    const left = track.clips.find((c) => clipEnd(c) === at);
    const right = track.clips.find((c) => c.start === at);
    const hit = (left && ids.has(left.id)) || (right && ids.has(right.id));
    return hit ? [{ track, left, right }] : [];
  });
  if (!cuts.some((c) => c.left?.id === leftId)) return 0;
  const limits = new Limits();
  for (const { track, left, right } of cuts) {
    if (left) limits.add(1 - left.length, handles(p, seq, left).tail);
    if (right) limits.add(-handles(p, seq, right).head, right.length - 1);
    const after = left && !right && neighbor(track, left, 1);
    if (after) limits.add(-Infinity, after.start - at);
    const before = right && !left && neighbor(track, right, -1);
    if (right && !left) limits.add((before ? clipEnd(before) : 0) - at, Infinity);
  }
  const by = limits.clamp(d);
  if (!by) return 0;
  for (const { left, right } of cuts) {
    if (left) left.length += by;
    if (right) moveHead(p, seq, right, by);
  }
  tidy(seq);
  return by;
}

/** Shows a later (or earlier) part of the file in the same place. */
export function slip(p: Project, seq: Sequence, ids: string[], d: number): number {
  const clips = unlocked(seq, ids).flatMap((x) => (hasSourceTime(p, x.clip) ? [x.clip] : []));
  if (!clips.length) return 0;
  const limits = new Limits();
  for (const c of clips) {
    const { head, tail } = handles(p, seq, c);
    if (c.reverse) limits.add(-tail, head);
    else limits.add(-head, tail);
  }
  const by = limits.clamp(d);
  if (by) for (const c of clips) shiftSource(p, seq, c, by);
  return by;
}

/** Moves clips between their neighbors, which give and take the time. */
export function slide(p: Project, seq: Sequence, ids: string[], d: number): number {
  const items = unlocked(seq, ids);
  if (!items.length) return 0;
  const inside = new Set(items.map((x) => x.clip.id));
  const limits = new Limits();
  const before: Clip[] = [];
  const after: Clip[] = [];
  for (const { track, clip } of items) {
    const prev = neighbor(track, clip, -1);
    const next = neighbor(track, clip, 1);
    if (!prev) limits.add(-clip.start, Infinity);
    else if (!inside.has(prev.id)) {
      if (clipEnd(prev) === clip.start) {
        before.push(prev);
        limits.add(1 - prev.length, handles(p, seq, prev).tail);
      } else limits.add(clipEnd(prev) - clip.start, Infinity);
    }
    if (next && !inside.has(next.id)) {
      if (next.start === clipEnd(clip)) {
        after.push(next);
        limits.add(-handles(p, seq, next).head, next.length - 1);
      } else limits.add(-Infinity, next.start - clipEnd(clip));
    }
  }
  const by = limits.clamp(d);
  if (!by) return 0;
  for (const c of before) c.length += by;
  for (const { clip } of items) clip.start += by;
  for (const c of after) moveHead(p, seq, c, by);
  tidy(seq);
  return by;
}

/* ---- Moving ---- */

export interface Move {
  /** Frames later. */
  by: number;
  /** Tracks further from the middle, for each kind. Past the last track makes new ones. */
  video?: number;
  audio?: number;
  mode?: Mode;
  /** Leaves the originals and moves copies. */
  copy?: boolean;
}

/**
 * Moves clips together. In `insert` mode the hole they leave closes when nothing else is in it.
 * Returns the ids of the clips where they landed, or none when a locked track is in the way.
 */
export function moveClips(p: Project, seq: Sequence, ids: string[], move: Move): string[] {
  const { mode = "overwrite", copy = false } = move;
  const from = unlocked(seq, ids).map((x) => ({
    ...x,
    index: seq[x.track.kind].findIndex((t) => t.id === x.track.id),
  }));
  if (!from.length) return [];
  const start = Math.min(...from.map((x) => x.clip.start));
  const end = Math.max(...from.map((x) => clipEnd(x.clip)));
  let by = Math.max(-start, Math.round(move.by));
  const lanes = { video: 0, audio: 0 };
  for (const kind of ["video", "audio"] as const) {
    const lowest = Math.min(...from.filter((x) => x.track.kind === kind).map((x) => x.index));
    if (lowest < Infinity) lanes[kind] = Math.max(-lowest, move[kind] ?? 0);
  }
  if (!by && !lanes.video && !lanes.audio && !copy) return from.map((x) => x.clip.id);
  const to = from.map((x) => ({ kind: x.track.kind, index: x.index + lanes[x.track.kind] }));
  if (to.some((t) => seq[t.kind][t.index]?.locked)) return [];

  const moved = new Map(from.map((x) => [x.clip.id, copy ? copyClip(x.clip) : plain(x.clip)]));
  if (copy) freshLinks([...moved.values()]);
  const carried: { kind: TrackKind; index: number; tr: Transition }[] = [];
  const target = (id: string | null) => (id ? moved.get(id)?.id : null);
  for (const track of new Set(from.map((x) => x.track))) {
    const index = seq[track.kind].findIndex((t) => t.id === track.id) + lanes[track.kind];
    for (const tr of [...track.transitions]) {
      const left = target(tr.left);
      const right = target(tr.right);
      if (left === undefined || right === undefined) continue;
      carried.push({
        kind: track.kind,
        index,
        tr: { ...plain(tr), id: copy ? uid() : tr.id, left, right },
      });
      if (!copy) track.transitions.splice(track.transitions.indexOf(tr), 1);
    }
    if (!copy) track.clips = track.clips.filter((c) => !moved.has(c.id));
  }
  // Markers and captions over the clips go along when the hole closes.
  const riders: { markers: Marker[]; captions: Caption[] } = { markers: [], captions: [] };
  if (mode === "insert" && !copy) {
    const busy = openTracks(seq).some((t) =>
      t.clips.some((c) => c.start < end && clipEnd(c) > start),
    );
    if (!busy) {
      const over = (f: number) => f >= start && f < end;
      riders.markers = seq.markers.filter((m) => over(m.frame)).map(plain);
      riders.captions = seq.captions.filter((c) => over(c.start)).map(plain);
      seq.markers = seq.markers.filter((m) => !over(m.frame));
      seq.captions = seq.captions.filter((c) => !over(c.start));
      shiftFrom(p, seq, end, start - end);
      if (by >= end - start) by -= end - start;
      else if (by > 0) by = 0;
    }
  }
  const last = { video: 0, audio: 0 };
  for (const t of to) last[t.kind] = Math.max(last[t.kind], t.index + 1);
  for (const kind of ["video", "audio"] as const)
    while (seq[kind].length < last[kind]) addTrackTo(seq, kind);
  const items = from.map((x, i) => {
    const clip = moved.get(x.clip.id)!;
    clip.start += by;
    return { clip, track: seq[to[i].kind][to[i].index] };
  });
  for (const c of carried) seq[c.kind][c.index].transitions.push(c.tr);
  place(p, seq, items, mode);
  for (const m of riders.markers) seq.markers.push({ ...m, frame: m.frame + by });
  for (const c of riders.captions)
    seq.captions.push({ ...c, start: c.start + by, end: c.end + by });
  if (riders.captions.length) seq.captions.sort((a, b) => a.start - b.start);
  return items.map((x) => x.clip.id);
}

/* ---- Speed ---- */

/**
 * Changes speed and direction so that a clip still shows the same part of its file. Without
 * `ripple` a clip that gets longer stops at the next one.
 */
export function changeSpeed(
  p: Project,
  seq: Sequence,
  ids: string[],
  speed: number,
  reverse: boolean,
  ripple: boolean,
) {
  const groups = new Map<string, string[]>();
  for (const { clip } of unlocked(seq, ids).sort((a, b) => a.clip.start - b.clip.start)) {
    if (!hasSourceTime(p, clip)) continue;
    const key = clip.linkId ?? clip.id;
    groups.set(key, [...(groups.get(key) ?? []), clip.id]);
  }
  const frame = toSeconds(seq.rate, 1);
  for (const group of groups.values()) {
    const items = locateAll(seq, group);
    const ends = new Map<string, number>();
    let grow = -Infinity;
    for (const { track, clip } of items) {
      const [low, high] = sourceSpan(seq, clip);
      const old = clip.length;
      const oldSpeed = clip.speed;
      ends.set(track.id, Math.max(ends.get(track.id) ?? 0, clipEnd(clip)));
      const file = reverse ? high : fileLength(p, clip) - low;
      clip.speed = Math.min(speed, file > 0 ? file / frame : speed);
      clip.srcIn = reverse ? high : low;
      clip.reverse = reverse;
      const fit = Math.floor(file / (frame * clip.speed) + SLACK);
      let length = Math.min(fit, Math.round((high - low) / (frame * clip.speed)));
      const next = neighbor(track, clip, 1);
      if (next && !ripple) length = Math.min(length, next.start - clip.start);
      clip.length = Math.max(1, length);
      for (const a of animatedOf(clip)) {
        for (const k of a.keys) k.t = Math.round((k.t * oldSpeed) / clip.speed);
        const spread = a.keys.filter((k, i) => k.t !== a.keys[i + 1]?.t);
        if (spread.length < a.keys.length) a.keys = spread;
      }
      grow = Math.max(grow, clip.length - old);
    }
    if (ripple)
      shiftFrom(
        p,
        seq,
        Math.max(...ends.values()),
        grow,
        ends,
        new Set(items.map((x) => x.clip.id)),
      );
  }
  tidy(seq);
}
