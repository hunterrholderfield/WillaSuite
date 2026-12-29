/** The session. Everything here is immutable: edits make new objects, and undo keeps the old ones. */
export type Id = string;
export const uid = (): Id => Math.random().toString(36).slice(2, 10);

/** A run of samples inside a buffer (see audio.ts). An empty buffer id means silence. */
export interface Piece {
  buffer: Id;
  start: number;
  length: number;
}

/**
 * One recording or imported file. It is a list of pieces, so cutting and pasting never copies samples.
 * Every sound has the session's sample rate; files are converted when they are imported.
 */
export interface Sound {
  id: Id;
  name: string;
  channels: 1 | 2;
  /** In samples, the sum of the pieces. */
  length: number;
  pieces: Piece[];
}

export type FadeShape = "linear" | "equal" | "smooth" | "fast" | "slow";
export interface Fade {
  /** In samples. */
  length: number;
  shape: FadeShape;
}

/** Part of a sound placed on a track. All positions are in samples. */
export interface Clip {
  id: Id;
  sound: Id;
  name: string;
  /** Position on the timeline. */
  start: number;
  /** Where in the sound the clip begins. */
  offset: number;
  length: number;
  /** In dB. */
  gain: number;
  fadeIn: Fade;
  fadeOut: Fade;
  muted: boolean;
}

export type Params = Record<string, number>;
export interface Effect {
  id: Id;
  /** An effect from src/dsp/effects. */
  type: string;
  on: boolean;
  params: Params;
}

export interface Point {
  /** In samples. */
  at: number;
  value: number;
}
/** Automation. While a lane has points they replace the fixed value; between points the value is linear. */
export interface Lane {
  /** "volume" (dB), "pan" (-1 to 1), or "<effect id>/<param id>". */
  target: string;
  points: Point[];
}

export interface Send {
  bus: Id;
  /** In dB, taken after the track's fader. */
  level: number;
}

export interface Track {
  id: Id;
  kind: "audio" | "bus";
  name: string;
  /** Index into TRACK_COLORS. */
  color: number;
  /** In dB. MIN_DB and below is silent. */
  volume: number;
  /** -1 is left, 1 is right. */
  pan: number;
  mute: boolean;
  solo: boolean;
  /** Records when recording starts. */
  armed: boolean;
  /** Which channels of the input device to record: one for mono, two for stereo. */
  input: number[];
  effects: Effect[];
  lanes: Lane[];
  /** A bus id, or null for the main output. A bus always goes to the main output. */
  output: Id | null;
  sends: Send[];
  /** Always empty on a bus. */
  clips: Clip[];
}

export interface Marker {
  id: Id;
  at: number;
  name: string;
}

export interface Project {
  version: 1;
  rate: number;
  tempo: { bpm: number; beats: number };
  sounds: Sound[];
  /** Audio tracks first, then buses. */
  tracks: Track[];
  master: { volume: number; effects: Effect[] };
  /** On the timeline. */
  markers: Marker[];
}

export const MIN_DB = -72;
export const MAX_DB = 12;
export const RATES = [44100, 48000, 88200, 96000];
/** Names of the CSS variables --track-0 and so on, defined in app.css. */
export const TRACK_COLORS = 8;

export const dbToGain = (db: number) => (db <= MIN_DB ? 0 : 10 ** (db / 20));
export const gainToDb = (gain: number) => (gain <= 0 ? -Infinity : 20 * Math.log10(gain));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The gain of a fade at `t`, from 0 (silent) to 1 (full). */
export const fadeGain = (shape: FadeShape, t: number): number => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  switch (shape) {
    case "equal":
      return Math.sin((t * Math.PI) / 2);
    case "smooth":
      return t * t * (3 - 2 * t);
    case "fast":
      return 1 - (1 - t) ** 3;
    case "slow":
      return t ** 3;
    default:
      return t;
  }
};

/** The value of an automation lane at a position. `points` must be sorted and not empty. */
export const laneValue = (points: Point[], at: number): number => {
  let lo = 0,
    hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].at <= at) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return points[0].value;
  if (lo === points.length) return points[lo - 1].value;
  const a = points[lo - 1],
    b = points[lo];
  return a.value + ((b.value - a.value) * (at - a.at)) / (b.at - a.at);
};

export const newTrack = (kind: Track["kind"], name: string, color: number): Track => ({
  id: uid(),
  kind,
  name,
  color: color % TRACK_COLORS,
  volume: 0,
  pan: 0,
  mute: false,
  solo: false,
  armed: false,
  input: [0],
  effects: [],
  lanes: [],
  output: null,
  sends: [],
  clips: [],
});

export const newProject = (rate = 48000): Project => ({
  version: 1,
  rate,
  tempo: { bpm: 120, beats: 4 },
  sounds: [],
  tracks: [1, 2, 3].map((n) => newTrack("audio", `Track ${n}`, n - 1)),
  master: { volume: 0, effects: [] },
  markers: [],
});

export const newClip = (sound: Sound, start: number): Clip => ({
  id: uid(),
  sound: sound.id,
  name: sound.name,
  start: Math.max(0, Math.round(start)),
  offset: 0,
  length: sound.length,
  gain: 0,
  fadeIn: { length: 0, shape: "equal" },
  fadeOut: { length: 0, shape: "equal" },
  muted: false,
});

export const soundById = (p: Project, id: Id | null) => p.sounds.find((s) => s.id === id);
export const trackById = (p: Project, id: Id | null) => p.tracks.find((t) => t.id === id);
/** The end of the last clip. */
export const projectLength = (p: Project) =>
  p.tracks.reduce((n, t) => t.clips.reduce((m, c) => Math.max(m, c.start + c.length), n), 0);
