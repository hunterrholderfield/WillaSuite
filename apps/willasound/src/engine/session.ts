/** The session as the audio thread sees it: small, easy to copy, and split so that only changes are sent. */
import {
  type Clip,
  dbToGain,
  type Effect,
  type Fade,
  type Id,
  type Lane,
  type Project,
  type Send,
  type Sound,
  type Track,
} from "../model/types";

/** A piece of a clip's sound, `at` samples from the start of the clip. */
export interface MixPiece {
  at: number;
  buffer: Id;
  start: number;
  length: number;
}
export interface MixClip {
  id: Id;
  start: number;
  length: number;
  /** As a factor, not dB. */
  gain: number;
  fadeIn: Fade;
  fadeOut: Fade;
  channels: 1 | 2;
  /** Only what the clip shows, without silence. */
  pieces: MixPiece[];
}
/** Everything about a track but its clips. */
export interface MixHead {
  id: Id;
  kind: Track["kind"];
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  effects: Effect[];
  lanes: Lane[];
  sends: Send[];
  /** A bus, "main", or null for nowhere. */
  output: Id | null;
  /** All its sounds are mono, which decides how pan works. */
  mono: boolean;
}
export interface MixTrack extends MixHead {
  clips: MixClip[];
}
export interface MixSession {
  tempo: Project["tempo"];
  tracks: MixTrack[];
  master: Project["master"];
}

interface ClipList {
  sounds: Sound[];
  clips: MixClip[];
  mono: boolean;
}
// Edits keep the objects they do not touch, so results can be kept per object.
const clipCache = new WeakMap<Clip, { sound: Sound; clip: MixClip }>();
const listCache = new WeakMap<Clip[], ClipList>();
const trackCache = new WeakMap<Track, MixTrack>();

const mixClip = (c: Clip, sound: Sound): MixClip => {
  const known = clipCache.get(c);
  if (known?.sound === sound) return known.clip;
  const pieces: MixPiece[] = [];
  let at = -c.offset;
  for (const x of sound.pieces) {
    if (at >= c.length) break;
    const a = Math.max(0, at),
      b = Math.min(c.length, at + x.length);
    if (b > a && x.buffer)
      pieces.push({ at: a, buffer: x.buffer, start: x.start + a - at, length: b - a });
    at += x.length;
  }
  const clip: MixClip = {
    id: c.id,
    start: c.start,
    length: c.length,
    gain: dbToGain(c.gain),
    fadeIn: c.fadeIn,
    fadeOut: c.fadeOut,
    channels: sound.channels,
    pieces,
  };
  clipCache.set(c, { sound, clip });
  return clip;
};

const mixClips = (list: Clip[], p: Project): ClipList => {
  const known = listCache.get(list);
  if (known?.sounds === p.sounds) return known;
  const sounds = new Map(p.sounds.map((s) => [s.id, s])),
    clips: MixClip[] = [];
  let mono = true;
  for (const c of list) {
    const sound = sounds.get(c.sound);
    if (!sound) continue;
    // Muted clips count too, so that muting one never changes how loud a panned track is.
    if (sound.channels === 2) mono = false;
    if (!c.muted && c.length > 0) clips.push(mixClip(c, sound));
  }
  const same =
    known && known.clips.length === clips.length && clips.every((c, i) => c === known.clips[i]);
  const out = { sounds: p.sounds, clips: same ? known.clips : clips, mono };
  listCache.set(list, out);
  return out;
};

/** What the mixer needs from a session. Parts that did not change since last time are the same objects. */
export const toMix = (p: Project): MixSession => {
  const buses = new Set(p.tracks.filter((t) => t.kind === "bus").map((t) => t.id));
  return {
    tempo: p.tempo,
    master: p.master,
    tracks: p.tracks.map((t) => {
      const list = mixClips(t.clips, p),
        clips = list.clips,
        mono = list.mono && t.kind === "audio",
        output = t.kind === "audio" && t.output && buses.has(t.output) ? t.output : "main",
        known = trackCache.get(t);
      if (known && known.clips === clips && known.mono === mono && known.output === output)
        return known;
      const { id, kind, volume, pan, mute, solo, effects, lanes, sends } = t,
        head = { id, kind, volume, pan, mute, solo, effects, lanes, sends, output },
        track: MixTrack = { ...head, mono, clips };
      trackCache.set(t, track);
      return track;
    }),
  };
};

/**
 * One track by itself, after its own effects, fader and pan. For a bus, that is everything that feeds it.
 * Mute and solo of the chosen track do not matter. The main fader still counts, but main effects do not, so
 * the stems of everything that goes to the main output add up to the mix when there are no main effects.
 */
export const stemOf = (s: MixSession, id: Id): MixSession => ({
  ...s,
  master: { ...s.master, effects: [] },
  tracks: s.tracks.flatMap((t): MixTrack[] => {
    if (t.id === id) return [{ ...t, output: "main", sends: [], mute: false, solo: false }];
    const sends = t.sends.filter((x) => x.bus === id);
    if (t.kind === "bus" || (t.output !== id && !sends.length)) return [];
    return [{ ...t, solo: false, sends, output: t.output === id ? id : null }];
  }),
});

export const buffersOf = (s: MixSession): Set<Id> => {
  const ids = new Set<Id>();
  for (const t of s.tracks) for (const c of t.clips) for (const x of c.pieces) ids.add(x.buffer);
  return ids;
};

/** What changed from one session to the next. */
export interface Patch {
  tempo?: Project["tempo"];
  master?: Project["master"];
  /** All tracks in order; those not listed are gone. */
  order: Id[];
  heads: MixHead[];
  clips: { track: Id; gone: Id[]; put: MixClip[] }[];
}

const headOf = ({ clips: _, ...head }: MixTrack): MixHead => head;

/** Compares by object, which is why `toMix` keeps what it can. Null when nothing changed. */
export const diff = (old: MixSession | null, now: MixSession): Patch | null => {
  const patch: Patch = { order: now.tracks.map((t) => t.id), heads: [], clips: [] },
    before = new Map(old?.tracks.map((t) => [t.id, t]));
  let changed = !old || old.tracks.length !== now.tracks.length;
  if (old?.tempo !== now.tempo) patch.tempo = now.tempo;
  if (old?.master !== now.master) patch.master = now.master;
  now.tracks.forEach((t, i) => {
    const was = before.get(t.id);
    if (old?.tracks[i]?.id !== t.id) changed = true;
    if (was === t) return;
    const head = headOf(t);
    if (!was || (Object.keys(head) as (keyof MixHead)[]).some((k) => was[k] !== head[k]))
      patch.heads.push(head);
    if (was?.clips === t.clips) return;
    const had = new Map(was?.clips.map((c) => [c.id, c])),
      put = t.clips.filter((c) => had.get(c.id) !== c);
    for (const c of t.clips) had.delete(c.id);
    if (put.length || had.size) patch.clips.push({ track: t.id, gone: [...had.keys()], put });
  });
  return changed || patch.tempo || patch.master || patch.heads.length || patch.clips.length
    ? patch
    : null;
};

export const applyPatch = (old: MixSession | null, patch: Patch): MixSession => {
  const heads = new Map(patch.heads.map((h) => [h.id, h])),
    clips = new Map(patch.clips.map((c) => [c.track, c])),
    before = new Map(old?.tracks.map((t) => [t.id, t]));
  return {
    tempo: patch.tempo ?? old?.tempo ?? { bpm: 120, beats: 4 },
    master: patch.master ?? old?.master ?? { volume: 0, effects: [] },
    tracks: patch.order.flatMap((id): MixTrack[] => {
      const was = before.get(id),
        head = heads.get(id) ?? (was && headOf(was)),
        change = clips.get(id);
      if (!head) return [];
      if (was && !change) return [heads.has(id) ? { ...head, clips: was.clips } : was];
      const out = new Set([...(change?.gone ?? []), ...(change?.put.map((c) => c.id) ?? [])]);
      return [
        {
          ...head,
          clips: [...(was?.clips.filter((c) => !out.has(c.id)) ?? []), ...(change?.put ?? [])],
        },
      ];
    }),
  };
};
