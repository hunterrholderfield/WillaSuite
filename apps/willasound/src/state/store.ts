import type { Theme } from "@willasuite/ui";
import { create } from "zustand";
import { sweepBuffers } from "../model/audio";
import {
  type Clip,
  type Effect,
  type Id,
  newProject,
  type Piece,
  type Project,
  type Sound,
  type Track,
} from "../model/types";

/** "wave" edits one sound; "timeline" and "mixer" show the session. */
export type View = "wave" | "timeline" | "mixer";
export type Dialog =
  | null
  | "new"
  | "export"
  | "settings"
  | "shortcuts"
  | "about"
  | { kind: "process"; id: string }
  | { kind: "effect"; id: string };
/** A stretch of time, in samples. `from` <= `to`; equal means only a cursor. */
export interface Range {
  from: number;
  to: number;
}
/** What part of a time axis is on screen. */
export interface Zoom {
  /** The sample at the left edge. */
  from: number;
  /** Samples per CSS pixel. */
  per: number;
}
export interface Step {
  project: Project;
  /** What the change was, for the history and the Undo menu item. */
  label: string;
}
export type Clipboard =
  | null
  | { kind: "audio"; channels: 1 | 2; pieces: Piece[] }
  /** Clip starts are relative to the earliest one; `row` counts tracks down from the first. */
  | { kind: "clips"; clips: { row: number; clip: Clip }[] };

export interface State {
  project: Project;
  /** Labels name the change made after that state. */
  past: Step[];
  /** Labels name the change that leads to that state. */
  future: Step[];
  /** The session when the current drag began. While set, edits do not add undo steps. */
  gesture: Project | null;
  saved: Project;
  file: { name: string; path: string | null };

  view: View;
  /** The sound open in the wave view. */
  open: Id | null;
  /** Selected time in the open sound. */
  waveSel: Range;
  /** Which channels edits apply to. Ignored for mono. */
  waveChannels: [boolean, boolean];
  /** Selected frequencies in Hz, from the spectrum display. Null means all of them. */
  band: { low: number; high: number } | null;
  waveZoom: Zoom;
  /** Vertical magnification of the waveform. */
  waveGain: number;
  spectrum: boolean;

  /** Selected clips. */
  clips: Id[];
  /** The track whose settings are shown, or "main". */
  track: Id | "main" | null;
  /** Selected time on the timeline. */
  mixSel: Range;
  mixZoom: Zoom;
  trackHeight: number;
  /** The lane shown on each track: "volume", "pan" or "<effect>/<param>". Not listed means none. */
  shownLanes: Record<Id, string>;

  /** Width of the visible time axis in CSS px. Each view sets it, so zoom commands know the size. */
  axisWidth: number;
  /** Where playback starts, per view. While playing, ask the transport for the moving position. */
  waveCursor: number;
  mixCursor: number;
  transport: "stopped" | "playing" | "recording";
  loop: boolean;
  snap: boolean;
  follow: boolean;
  metronome: boolean;
  /** Time as minutes and seconds, or as bars and beats. */
  timeFormat: "time" | "beats" | "samples";
  clipboard: Clipboard;
  /** A noise print learned from a sound, for noise reduction. */
  noise: Float32Array[] | null;
  /** A long task, with progress from 0 to 1. */
  busy: { label: string; progress: number } | null;

  theme: Theme;
  /** Input device id; null is the system default. */
  device: string | null;
  /** Milliseconds that recordings are moved earlier to line up with what was playing. */
  recordOffset: number;
  dialog: Dialog;
}

const KEY = "willasound.settings";
type Settings = Pick<
  State,
  "theme" | "device" | "recordOffset" | "snap" | "follow" | "timeFormat" | "trackHeight"
>;
const stored = (): Partial<Settings> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
};

const initial = newProject();
const NONE: Range = { from: 0, to: 0 };
const fresh = {
  past: [],
  future: [],
  gesture: null,
  view: "timeline" as View,
  open: null,
  waveSel: NONE,
  waveChannels: [true, true] as [boolean, boolean],
  band: null,
  waveZoom: { from: 0, per: 500 },
  waveGain: 1,
  clips: [],
  mixSel: NONE,
  mixZoom: { from: 0, per: 1500 },
  shownLanes: {},
  waveCursor: 0,
  mixCursor: 0,
};
export const useStore = create<State>()(() => ({
  ...fresh,
  project: initial,
  saved: initial,
  file: { name: "Untitled", path: null },
  spectrum: false,
  track: initial.tracks[0].id,
  trackHeight: 88,
  axisWidth: 1000,
  transport: "stopped",
  loop: false,
  snap: true,
  follow: true,
  metronome: false,
  timeFormat: "time",
  clipboard: null,
  noise: null,
  busy: null,
  theme: "system",
  device: null,
  recordOffset: 0,
  dialog: null,
  ...stored(),
}));
export const get = useStore.getState;
export const set = useStore.setState;

useStore.subscribe((s, old) => {
  const pick = (x: State): Settings => ({
    theme: x.theme,
    device: x.device,
    recordOffset: x.recordOffset,
    snap: x.snap,
    follow: x.follow,
    timeFormat: x.timeFormat,
    trackHeight: x.trackHeight,
  });
  const a = pick(s),
    b = pick(old);
  if ((Object.keys(a) as (keyof Settings)[]).every((k) => a[k] === b[k])) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(a));
  } catch {
    /* storage is off */
  }
});

const LIMIT = 100;

/** Drops selections of things that no longer exist. */
const reconcile = (p: Project, s: State): Partial<State> => {
  const open = p.sounds.find((x) => x.id === s.open) ?? null,
    max = open?.length ?? 0,
    clips = new Set(p.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  return {
    open: open?.id ?? null,
    view: s.view === "wave" && !open ? "timeline" : s.view,
    waveSel: { from: Math.min(s.waveSel.from, max), to: Math.min(s.waveSel.to, max) },
    waveCursor: Math.min(s.waveCursor, max),
    clips: s.clips.every((c) => clips.has(c)) ? s.clips : s.clips.filter((c) => clips.has(c)),
    track:
      s.track === "main" || p.tracks.some((t) => t.id === s.track)
        ? s.track
        : (p.tracks[0]?.id ?? "main"),
  };
};
const sweep = () => {
  const s = get(),
    held = [...s.past, ...s.future].map((x) => x.project);
  sweepBuffers(
    [s.project, s.saved, ...(s.gesture ? [s.gesture] : []), ...held],
    s.clipboard?.kind === "audio" ? s.clipboard.pieces : [],
  );
};

/**
 * The one way to change the session. Outside a gesture each call is an undo step, named by `label`
 * ("Cut", "Move clips"). Returning the same object changes nothing.
 */
export const edit = (label: string, fn: (p: Project) => Project, also: Partial<State> = {}) => {
  const s = get(),
    project = fn(s.project);
  if (project === s.project) {
    if (Object.keys(also).length) set(also);
    return;
  }
  const over = !s.gesture && s.past.length >= LIMIT;
  set({
    ...also,
    project,
    ...reconcile(project, { ...s, ...also }),
    ...(s.gesture
      ? {}
      : { past: [...s.past, { project: s.project, label }].slice(-LIMIT), future: [] }),
  });
  if (over || s.future.length) sweep();
};
/** Everything between begin and end is one undo step: use it for drags and sliders. */
export const beginGesture = () => {
  if (!get().gesture) set({ gesture: get().project });
};
export const endGesture = (label: string) => {
  const { gesture, project, past } = get();
  if (!gesture) return;
  set(
    gesture === project
      ? { gesture: null }
      : { gesture: null, past: [...past, { project: gesture, label }].slice(-LIMIT), future: [] },
  );
};
export const cancelGesture = () => {
  const s = get();
  if (s.gesture) set({ project: s.gesture, gesture: null, ...reconcile(s.gesture, s) });
};
export const undo = () => {
  const s = get();
  if (s.gesture) return cancelGesture();
  const step = s.past.at(-1);
  if (!step) return;
  set({
    project: step.project,
    past: s.past.slice(0, -1),
    future: [{ project: s.project, label: step.label }, ...s.future],
    ...reconcile(step.project, s),
  });
};
export const redo = () => {
  const s = get(),
    step = s.future[0];
  if (!step || s.gesture) return;
  set({
    project: step.project,
    past: [...s.past, { project: s.project, label: step.label }],
    future: s.future.slice(1),
    ...reconcile(step.project, s),
  });
};

export const loadProject = (project: Project, name: string, path: string | null, dirty = false) => {
  set({
    ...fresh,
    project,
    saved: dirty ? newProject() : project,
    file: { name, path },
    track: project.tracks[0]?.id ?? "main",
    noise: null,
    clipboard: null,
  });
  sweep();
};
export const isDirty = (s: State = get()) => s.project !== s.saved;

/* ---------- small immutable updates, for use inside `edit` ---------- */

export const mapTrack = (p: Project, id: Id, fn: (t: Track) => Track): Project => ({
  ...p,
  tracks: p.tracks.map((t) => (t.id === id ? fn(t) : t)),
});
/** Changes the listed clips wherever they are. */
export const mapClips = (p: Project, ids: Id[], fn: (c: Clip) => Clip): Project => ({
  ...p,
  tracks: p.tracks.map((t) =>
    t.clips.some((c) => ids.includes(c.id))
      ? { ...t, clips: t.clips.map((c) => (ids.includes(c.id) ? fn(c) : c)) }
      : t,
  ),
});
/** Changes the effect list of a track or of "main". Lanes of removed effects go too. */
export const mapEffects = (
  p: Project,
  owner: Id | "main",
  fn: (list: Effect[]) => Effect[],
): Project =>
  owner === "main"
    ? { ...p, master: { ...p.master, effects: fn(p.master.effects) } }
    : mapTrack(p, owner, (t) => {
        const effects = fn(t.effects),
          keep = new Set(["volume", "pan", ...effects.map((e) => e.id)]);
        return {
          ...t,
          effects,
          lanes: t.lanes.filter((l) => keep.has(l.target.split("/")[0])),
        };
      });
/** Swaps in an edited sound and keeps its clips inside it. A clip that showed all of it still does. */
export const putSound = (p: Project, sound: Sound): Project => {
  const old = p.sounds.find((s) => s.id === sound.id);
  if (!old) return { ...p, sounds: [...p.sounds, sound] };
  const fit = (c: Clip): Clip => {
    if (c.sound !== sound.id) return c;
    const whole = c.offset === 0 && c.length === old.length,
      offset = Math.min(c.offset, sound.length),
      length = whole ? sound.length : Math.min(c.length, sound.length - offset),
      fadeIn = { ...c.fadeIn, length: Math.min(c.fadeIn.length, length) };
    return {
      ...c,
      offset,
      length,
      fadeIn,
      fadeOut: { ...c.fadeOut, length: Math.min(c.fadeOut.length, length - fadeIn.length) },
    };
  };
  return {
    ...p,
    sounds: p.sounds.map((s) => (s.id === sound.id ? sound : s)),
    tracks: p.tracks.map((t) =>
      t.clips.some((c) => c.sound === sound.id)
        ? { ...t, clips: t.clips.map(fit).filter((c) => c.length > 0) }
        : t,
    ),
  };
};

/* ---------- messages ---------- */

let show: (text: string, bad: boolean) => void = () => {};
export const connectToast = (fn: typeof show) => {
  show = fn;
  return () => {
    show = () => {};
  };
};
/** A short message in the corner. Bad ones stay until dismissed. */
export const toast = (text: string, bad = false) => show(text, bad);
