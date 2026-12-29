import type { Animated, Clip, Rate, Sequence, Track, Transition } from "./types";

export const RATES: { label: string; rate: Rate }[] = [
  { label: "23.976", rate: [24000, 1001] },
  { label: "24", rate: [24, 1] },
  { label: "25", rate: [25, 1] },
  { label: "29.97", rate: [30000, 1001] },
  { label: "30", rate: [30, 1] },
  { label: "50", rate: [50, 1] },
  { label: "59.94", rate: [60000, 1001] },
  { label: "60", rate: [60, 1] },
];

export const toSeconds = (rate: Rate, frames: number) => (frames * rate[1]) / rate[0];
/** Not rounded. */
export const toFrames = (rate: Rate, seconds: number) => (seconds * rate[0]) / rate[1];

/** The standard rate closest to a file's average rate. */
export function nearestRate(fps: number): Rate {
  let best = RATES[4];
  for (const r of RATES)
    if (Math.abs(toFrames(r.rate, 1) - fps) < Math.abs(toFrames(best.rate, 1) - fps)) best = r;
  return [...best.rate];
}

const two = (n: number) => String(n).padStart(2, "0");

/** Non-drop-frame timecode, HH:MM:SS:FF. */
export function timecode(rate: Rate, frame: number): string {
  const base = Math.round(rate[0] / rate[1]);
  const f = Math.abs(Math.round(frame));
  const s = Math.floor(f / base);
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, f % base];
  return (frame < 0 ? "-" : "") + parts.map(two).join(":");
}

/**
 * Reads timecode as typed. "1:10" is one second and ten frames, "110" means the same, and a
 * leading + or - is relative to `from`. Returns null when it makes no sense.
 */
export function parseTimecode(rate: Rate, text: string, from = 0): number | null {
  const m = /^\s*([+-]?)\s*([\d:;. ]+)\s*$/.exec(text);
  if (!m) return null;
  let parts = m[2].trim().split(/[:;. ]+/);
  if (parts.length === 1) {
    const digits = parts[0].padStart(8, "0");
    if (digits.length > 8) return null;
    parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 6), digits.slice(6)];
  }
  if (parts.length > 4 || parts.some((p) => !/^\d+$/.test(p))) return null;
  while (parts.length < 4) parts.unshift("0");
  const [h, mi, s, f] = parts.map(Number);
  const n = ((h * 60 + mi) * 60 + s) * Math.round(rate[0] / rate[1]) + f;
  return m[1] === "+" ? from + n : m[1] === "-" ? from - n : n;
}

/** The value of a number `t` frames after its clip starts. */
export function sample(a: Animated, t: number): number {
  const { keys } = a;
  if (!keys.length) return a.value;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (keys[i + 1].t <= t) i++;
  const from = keys[i];
  const to = keys[i + 1];
  let k = (t - from.t) / (to.t - from.t);
  if (from.ease === "hold") return from.v;
  if (from.ease === "smooth") k = k * k * (3 - 2 * k);
  else if (from.ease === "in") k = k * k;
  else if (from.ease === "out") k = 1 - (1 - k) * (1 - k);
  return from.v + (to.v - from.v) * k;
}

export const clipEnd = (c: Clip) => c.start + c.length;

/** Seconds into the file shown at a sequence frame. Can fall outside the file during a transition. */
export function sourceTime(seq: Sequence, clip: Clip, frame: number): number {
  const t = toSeconds(seq.rate, frame - clip.start) * clip.speed;
  return clip.reverse ? clip.srcIn - t : clip.srcIn + t;
}

/** How many seconds of the file a clip uses, as [low, high]. */
export function sourceSpan(seq: Sequence, clip: Clip): [number, number] {
  const len = toSeconds(seq.rate, clip.length) * clip.speed;
  return clip.reverse ? [clip.srcIn - len, clip.srcIn] : [clip.srcIn, clip.srcIn + len];
}

export function sequenceLength(seq: Sequence): number {
  let end = 0;
  for (const t of [...seq.video, ...seq.audio])
    for (const c of t.clips) end = Math.max(end, clipEnd(c));
  for (const c of seq.captions) end = Math.max(end, c.end);
  return end;
}

/** The frames a transition covers, as [first, one past the last]. Null when its clips are gone. */
export function transitionSpan(track: Track, tr: Transition): [number, number] | null {
  const left = track.clips.find((c) => c.id === tr.left);
  const right = track.clips.find((c) => c.id === tr.right);
  if (left && right) {
    const from = right.start - Math.floor(tr.length / 2);
    return [from, from + tr.length];
  }
  if (right) return [right.start, right.start + Math.min(tr.length, right.length)];
  if (left) return [clipEnd(left) - Math.min(tr.length, left.length), clipEnd(left)];
  return null;
}

/** What one track shows at a frame. */
export interface TrackSample {
  track: Track;
  /** The clip, or the outgoing clip of a transition. Null opens from nothing. */
  a: Clip | null;
  /** The incoming clip of a transition. Null closes to nothing. */
  b: Clip | null;
  transition: Transition | null;
  /** 0 to 1 through the transition. 0 when there is none. */
  progress: number;
}

/** Works for video and audio tracks. Skips disabled clips. Null when the track is empty there. */
export function sampleTrack(track: Track, frame: number): TrackSample | null {
  for (const tr of track.transitions) {
    const span = transitionSpan(track, tr);
    if (!span || frame < span[0] || frame >= span[1]) continue;
    const pick = (id: string | null) => track.clips.find((c) => c.id === id && c.enabled) ?? null;
    const a = pick(tr.left);
    const b = pick(tr.right);
    if (!a && !b) return null;
    // Half a frame in, so that the first and last frames are already part of the change.
    const progress = (frame - span[0] + 0.5) / (span[1] - span[0]);
    return { track, a, b, transition: tr, progress };
  }
  const a = track.clips.find((c) => c.enabled && frame >= c.start && frame < clipEnd(c));
  return a ? { track, a, b: null, transition: null, progress: 0 } : null;
}

/** 0 to 1: how far a clip's fades let it through at a frame. */
export function fadeAt(clip: Clip, frame: number): number {
  const t = frame - clip.start;
  let k = 1;
  if (clip.fadeIn > 0) k = Math.min(k, (t + 0.5) / clip.fadeIn);
  if (clip.fadeOut > 0) k = Math.min(k, (clip.length - t - 0.5) / clip.fadeOut);
  return Math.max(0, Math.min(1, k));
}

/** The visible tracks at a frame, bottom to top. */
export const videoAt = (seq: Sequence, frame: number): TrackSample[] =>
  seq.video.flatMap((t) => (t.muted ? [] : (sampleTrack(t, frame) ?? [])));

export interface FrameNeed {
  clip: Clip;
  mediaId: string;
  /** Seconds into the file, before clamping to its length. */
  time: number;
}

/** Every file picture needed to draw a frame. Images are included, with time 0. */
export const framesNeeded = (seq: Sequence, frame: number): FrameNeed[] =>
  videoAt(seq, frame)
    .flatMap((s) => [s.a, s.b])
    .flatMap((clip) =>
      clip?.kind === "media" && clip.mediaId
        ? [{ clip, mediaId: clip.mediaId, time: sourceTime(seq, clip, frame) }]
        : [],
    );
