/**
 * Every edit of the open sound. They work on the selection, or on the whole sound without one, and only
 * on the channels that are switched on. An edit of one channel never changes the length of the sound,
 * because the channels would drift apart.
 */

import { effectById } from "../dsp/effects";
import {
  gainInBandAsync,
  healBandAsync,
  type JobOptions,
  learnNoiseAsync,
  runEffect,
  runProcess,
} from "../dsp/jobs";
import { processById } from "../dsp/processes";
import {
  getBuffer,
  piecesFrom,
  readSound,
  replaceRange,
  silence,
  slicePieces,
} from "../model/audio";
import {
  dbToGain,
  type FadeShape,
  fadeGain,
  type Params,
  type Piece,
  type Sound,
  soundById,
  uid,
} from "../model/types";
import { edit, get, putSound, set, toast } from "./store";

/* ---------- joins ---------- */

/** Long enough to hide a click, short enough not to be heard as a fade. */
const JOIN = 0.002;
const joinLength = () => Math.round(get().project.rate * JOIN);
/** Smaller steps between neighboring samples are not heard as a click. */
const AUDIBLE = 0.002;

const lengthOf = (pieces: Piece[]) => pieces.reduce((n, x) => n + x.length, 0);

/** Like readSound, but goes on with the first or last sample instead of dropping to silence. */
const readHeld = (sound: Sound, from: number, to: number): Float32Array[] => {
  const out = readSound(sound, from, to),
    a = Math.max(0, -from),
    b = Math.min(to - from, sound.length - from);
  if (sound.length && a) {
    const first = readSound(sound, 0, 1);
    out.forEach((x, c) => {
      x.fill(first[c][0], 0, a);
    });
  }
  if (sound.length && b < to - from) {
    const last = readSound(sound, sound.length - 1, sound.length);
    out.forEach((x, c) => {
      x.fill(last[c][0], Math.max(0, b));
    });
  }
  return out;
};
const crossfade = (a: Float32Array[], b: Float32Array[]): Float32Array[] =>
  a.map((x, c) =>
    x.map((v, i) => {
      const t = (i + 1) / (x.length + 1);
      return v * (1 - t) + b[c][i] * t;
    }),
  );
const clicks = (a: Float32Array[], b: Float32Array[]) =>
  a.some((x, c) => Math.abs(x[x.length - 1] - b[c][0]) > AUDIBLE);

/**
 * replaceRange without clicks. The first and last moments of the new part blend with what the sound had
 * there; where a part is only taken out, the two sides blend across the join. Lengths stay exact.
 */
const splice = (sound: Sound, from: number, to: number, pieces: Piece[]): Sound => {
  const length = lengthOf(pieces),
    inside = from > 0,
    before = readSound(sound, from - 1, from),
    after = readSound(sound, to, to + 1);
  if (!length) {
    const half = Math.min(joinLength() >> 1, from, sound.length - to);
    if (half < 1 || to <= from || !clicks(before, after))
      return replaceRange(sound, from, to, pieces);
    const joined = crossfade(
      readSound(sound, from - half, from + half),
      readSound(sound, to - half, to + half),
    );
    return replaceRange(sound, from - half, to + half, piecesFrom(joined));
  }
  const n = Math.min(joinLength(), length >> 1),
    part = (a: number, b: number) => readSound({ pieces, channels: sound.channels }, a, b);
  let head = slicePieces(pieces, 0, n),
    tail = slicePieces(pieces, length - n, length);
  if (n && inside && clicks(before, part(0, 1)))
    head = piecesFrom(crossfade(readHeld(sound, from, from + n), part(0, n)));
  if (n && to < sound.length && clicks(part(length - 1, length), after))
    tail = piecesFrom(crossfade(part(length - n, length), readHeld(sound, to - n, to)));
  return replaceRange(sound, from, to, [...head, ...slicePieces(pieces, n, length - n), ...tail]);
};

/* ---------- what an edit applies to ---------- */

interface Target {
  sound: Sound;
  from: number;
  to: number;
  /** Whether time is selected. If not, the range is the whole sound. */
  chosen: boolean;
  /** The channels to change. */
  channels: number[];
  /** Whether that is all of them. */
  all: boolean;
}
/** The open sound and selection, or null after telling the person why nothing can be done. */
const target = (): Target | null => {
  const s = get(),
    sound = soundById(s.project, s.open);
  if (s.busy) {
    toast(`${s.busy.label} is still running. Wait for it to finish, or cancel it.`);
    return null;
  }
  if (!sound) {
    toast("Open a sound first.");
    return null;
  }
  const from = Math.max(0, Math.min(Math.round(s.waveSel.from), sound.length)),
    to = Math.max(from, Math.min(Math.round(s.waveSel.to), sound.length)),
    chosen = to > from,
    on = sound.channels === 2 ? [0, 1].filter((c) => s.waveChannels[c]) : [0],
    channels = on.length ? on : [0, 1];
  return {
    sound,
    from: chosen ? from : 0,
    to: chosen ? to : sound.length,
    chosen,
    channels,
    all: channels.length === sound.channels,
  };
};
/** The same, for edits that need something to work on. */
const audible = (): Target | null => {
  const t = target();
  if (t && t.to === t.from) {
    toast("This sound is empty.");
    return null;
  }
  return t;
};
/** Where new sound goes when no time is selected. */
const cursor = (t: Target) =>
  t.chosen ? t.from : Math.max(0, Math.min(Math.round(get().waveCursor), t.sound.length));

const commit = (label: string, sound: Sound, from: number, to: number) =>
  edit(label, (p) => putSound(p, sound), { waveSel: { from, to }, waveCursor: from });

/** Whole minutes at a time, so an hour does not need its memory in one piece. */
const CHUNK = 1 << 22;
/** Changes samples in place in the chosen channels. `at` counts from the start of the range. */
const mapRange = (t: Target, change: (data: Float32Array, at: number) => void): Piece[] => {
  const out: Piece[] = [];
  let at = 0;
  for (const x of slicePieces(t.sound.pieces, t.from, t.to)) {
    if (!x.buffer) out.push(x);
    else
      for (let i = 0; i < x.length; i += CHUNK) {
        const length = Math.min(CHUNK, x.length - i),
          data = readSound({ pieces: [x], channels: t.sound.channels }, i, i + length);
        for (const c of t.channels) change(data[c], at + i);
        out.push(...piecesFrom(data));
      }
    at += x.length;
  }
  return out;
};

/** Takes one channel out of stereo pieces. */
const oneChannel = (pieces: Piece[], channel: number): Piece[] =>
  pieces.flatMap((x) =>
    x.buffer ? piecesFrom([readSound({ pieces: [x], channels: 2 }, 0, x.length)[channel]]) : [x],
  );
/** Makes pieces fit a sound with another number of channels: stereo is averaged, mono doubled. */
const convert = (pieces: Piece[], from: 1 | 2, to: 1 | 2): Piece[] =>
  from === to
    ? pieces
    : pieces.flatMap((x) =>
        (getBuffer(x.buffer)?.channels.length ?? 1) === 1
          ? [x]
          : piecesFrom(readSound({ pieces: [x], channels: 1 }, 0, x.length)),
      );

/** Puts new samples for the chosen channels at `from`, keeping the other channel and the length. */
const overlay = (t: Target, from: number, to: number, input: Float32Array[]): Piece[] => {
  const out = readSound(t.sound, from, to);
  t.channels.forEach((c, i) => {
    out[c].fill(0);
    out[c].set(input[i].subarray(0, to - from));
  });
  return piecesFrom(out);
};

/* ---------- clipboard ---------- */

const copy = (t: Target) => {
  const pieces = slicePieces(t.sound.pieces, t.from, t.to);
  set({
    clipboard: t.all
      ? { kind: "audio", channels: t.sound.channels, pieces }
      : { kind: "audio", channels: 1, pieces: oneChannel(pieces, t.channels[0]) },
  });
};
const remove = (label: string, t: Target) => {
  if (!t.all) {
    const quiet = mapRange(t, (data) => data.fill(0));
    commit(label, splice(t.sound, t.from, t.to, quiet), t.from, t.to);
  } else commit(label, splice(t.sound, t.from, t.to, []), t.from, t.from);
};
export const copyAudio = () => {
  const t = audible();
  if (t) copy(t);
};
export const cutAudio = () => {
  const t = audible();
  if (!t) return;
  copy(t);
  remove("Cut", t);
};
export const deleteAudio = () => {
  const t = audible();
  if (t) remove("Delete", t);
};

const held = (channels: 1 | 2): Piece[] | null => {
  const c = get().clipboard;
  if (c?.kind !== "audio" || !c.pieces.length) {
    toast("Nothing to paste yet. Copy part of a sound first.");
    return null;
  }
  return convert(c.pieces, c.channels, channels);
};
const noRoom = () =>
  toast("There is no room after the cursor on one channel. Switch on both channels to paste here.");

/** Inserts the copied sound, or puts it in place of the selection. */
export const pasteAudio = () => {
  const t = target(),
    pieces = t && held(t.all ? t.sound.channels : 1);
  if (!t || !pieces) return;
  const from = cursor(t),
    length = lengthOf(pieces);
  if (t.all) {
    const to = t.chosen ? t.to : from;
    return commit("Paste", splice(t.sound, from, to, pieces), from, from + length);
  }
  const to = t.chosen ? t.to : Math.min(t.sound.length, from + length);
  if (to <= from) return noRoom();
  const input = readSound({ pieces, channels: 1 }, 0, Math.min(length, to - from));
  commit("Paste", splice(t.sound, from, to, overlay(t, from, to, input)), from, to);
};

/** Fades the first and last moments, for sound that starts or stops in the middle of something. */
const soften = (data: Float32Array, start: boolean, end: boolean) => {
  const n = Math.min(joinLength(), data.length >> 1);
  for (let i = 0; i < n; i++) {
    const g = i / n;
    if (start) data[i] *= g;
    if (end) data[data.length - 1 - i] *= g;
  }
};

/** Adds the copied sound to what is there, making the sound longer if needed. */
export const pasteMix = () => {
  const t = target(),
    pieces = t && held(t.all ? t.sound.channels : 1);
  if (!t || !pieces) return;
  const from = cursor(t),
    room = t.sound.length - from,
    length = t.all ? lengthOf(pieces) : Math.min(lengthOf(pieces), room);
  if (length <= 0) return noRoom();
  const input = readSound({ pieces, channels: t.all ? t.sound.channels : 1 }, 0, length),
    out = readSound(t.sound, from, from + length);
  if (length > room) for (const x of out) soften(x.subarray(0, room), false, true);
  t.channels.forEach((c, i) => {
    soften(input[i], true, true);
    for (let k = 0; k < length; k++) out[c][k] += input[i][k];
  });
  const to = Math.min(t.sound.length, from + length);
  commit("Paste and mix", splice(t.sound, from, to, piecesFrom(out)), from, from + length);
};

export const copyToNewSound = () => {
  const t = audible();
  if (!t) return;
  const part = slicePieces(t.sound.pieces, t.from, t.to),
    sound: Sound = {
      id: uid(),
      name: `${t.sound.name} copy`,
      channels: t.all ? t.sound.channels : 1,
      length: t.to - t.from,
      pieces: t.all ? part : oneChannel(part, t.channels[0]),
    };
  edit("Copy to new sound", (p) => ({ ...p, sounds: [...p.sounds, sound] }), {
    open: sound.id,
    waveSel: { from: 0, to: 0 },
    waveCursor: 0,
    waveChannels: [true, true],
    band: null,
  });
};

/* ---------- simple edits ---------- */

export const selectAll = () => {
  const { project, open } = get(),
    sound = soundById(project, open);
  if (sound)
    set({ waveSel: { from: 0, to: sound.length }, waveChannels: [true, true], band: null });
};

/** Keeps only the selection. */
export const cropAudio = () => {
  const t = audible();
  if (!t?.chosen) return t ? toast("Select the part to keep first.") : undefined;
  if (!t.all) {
    // The other channel stays, so cropping one channel silences the rest of it.
    const rest = (from: number, to: number) => mapRange({ ...t, from, to }, (d) => d.fill(0));
    let sound = t.sound;
    if (t.from > 0) sound = splice(sound, 0, t.from, rest(0, t.from));
    if (t.to < sound.length) sound = splice(sound, t.to, sound.length, rest(t.to, t.sound.length));
    return commit("Crop", sound, t.from, t.to);
  }
  const pieces = slicePieces(t.sound.pieces, t.from, t.to),
    length = t.to - t.from;
  commit("Crop", { ...t.sound, pieces, length }, 0, length);
};

export const silenceAudio = () => {
  const t = audible();
  if (!t) return;
  const quiet = t.all ? silence(t.to - t.from) : mapRange(t, (data) => data.fill(0));
  commit("Silence", splice(t.sound, t.from, t.to, quiet), t.from, t.to);
};

/** Inserts silence at the cursor, or before the selection. */
export const insertSilence = (seconds: number) => {
  const t = target(),
    length = Math.round(seconds * get().project.rate);
  if (!t || !(length > 0)) return;
  if (!t.all) return toast("Silence moves everything after it, so switch on both channels first.");
  const from = cursor(t);
  commit("Insert silence", splice(t.sound, from, from, silence(length)), from, from + length);
};

export const gainAudio = (db: number) => {
  const t = audible();
  if (!t || !db) return;
  const gain = dbToGain(db),
    pieces = mapRange(t, (data) => {
      for (let i = 0; i < data.length; i++) data[i] *= gain;
    });
  commit("Change volume", splice(t.sound, t.from, t.to, pieces), t.from, t.to);
};

export const fadeAudio = (direction: "in" | "out", shape: FadeShape) => {
  const t = audible();
  if (!t) return;
  const last = Math.max(1, t.to - t.from - 1),
    pieces = mapRange(t, (data, at) => {
      for (let i = 0; i < data.length; i++) {
        const x = (at + i) / last;
        data[i] *= fadeGain(shape, direction === "in" ? x : 1 - x);
      }
    });
  commit(
    direction === "in" ? "Fade in" : "Fade out",
    splice(t.sound, t.from, t.to, pieces),
    t.from,
    t.to,
  );
};

/** Averages both channels, or keeps the one that is switched on. Always the whole sound. */
export const toMono = () => {
  const t = target();
  if (!t || t.sound.channels === 1) return;
  const pieces = t.all ? convert(t.sound.pieces, 2, 1) : oneChannel(t.sound.pieces, t.channels[0]),
    { waveSel, waveCursor } = get();
  edit("Convert to mono", (p) => putSound(p, { ...t.sound, channels: 1, pieces }), {
    waveSel,
    waveCursor,
    waveChannels: [true, true],
  });
};
export const toStereo = () => {
  const t = target();
  if (!t || t.sound.channels === 2) return;
  const pieces = convert(t.sound.pieces, 1, 2);
  edit("Convert to stereo", (p) => putSound(p, { ...t.sound, channels: 2, pieces }), {
    waveChannels: [true, true],
  });
};

/* ---------- long tasks ---------- */

let running: AbortController | null = null;
/** Stops the current long task. Nothing is changed. */
export const cancelBusy = () => {
  if (!running) return;
  running.abort();
  running = null;
  set({ busy: null });
};
/**
 * Runs a long task and shows its progress in `state.busy`. Gives undefined when it was cancelled or
 * failed; the person has then been told. Other files can use it for their own tasks.
 */
export const runBusy = async <T>(
  label: string,
  task: (o: { signal: AbortSignal; onProgress: (done: number) => void }) => Promise<T>,
): Promise<T | undefined> => {
  if (get().busy) {
    toast(`${get().busy?.label} is still running. Wait for it to finish, or cancel it.`);
    return;
  }
  const mine = new AbortController();
  running = mine;
  set({ busy: { label, progress: 0 } });
  const onProgress = (progress: number) => {
    const { busy } = get();
    if (running === mine && busy && Math.abs(progress - busy.progress) >= 0.01)
      set({ busy: { label, progress } });
  };
  try {
    const result = await task({ signal: mine.signal, onProgress });
    return mine.signal.aborted ? undefined : result;
  } catch (e) {
    if (!mine.signal.aborted)
      toast(`${label} did not work: ${e instanceof Error ? e.message : e}`, true);
  } finally {
    if (running === mine) {
      running = null;
      set({ busy: null });
    }
  }
};
/** Whether a sound is still what a task started from. Undo and other views can change it meanwhile. */
const unchanged = (sound: Sound) => {
  if (soundById(get().project, sound.id) === sound) return true;
  toast("The sound was changed in the meantime, so the result was not used. Try again.");
  return false;
};

/** Puts the result of a task in place of its range. */
const place = (label: string, t: Target, output: Float32Array[]) => {
  const length = output[0].length;
  if (t.all)
    commit(label, splice(t.sound, t.from, t.to, piecesFrom(output)), t.from, t.from + length);
  else commit(label, splice(t.sound, t.from, t.to, overlay(t, t.from, t.to, output)), t.from, t.to);
};
const inputOf = (t: Target): Float32Array[] => {
  const all = readSound(t.sound, t.from, t.to);
  return t.channels.map((c) => all[c]);
};

/**
 * Runs a process from src/dsp/processes. One that makes sound from nothing fills the selection, or adds
 * `seconds` at the cursor.
 */
export const applyProcess = async (id: string, params: Params, seconds = 5) => {
  const def = processById(id),
    making = !!def?.generates,
    t = making ? target() : audible(),
    { noise, project } = get();
  if (!def || !t) return;
  if (def.needsNoise && !noise)
    return toast("Select a moment with only noise and choose Learn noise first.");
  if (making && !t.chosen) {
    if (!t.all) return toast("Switch on both channels to add sound at the cursor.");
    t.from = t.to = cursor(t);
  }
  const input = making
    ? t.channels.map(
        () => new Float32Array(t.chosen ? t.to - t.from : Math.round(seconds * project.rate)),
      )
    : inputOf(t);
  const output = await runBusy(def.name, (o) =>
    runProcess(id, input, project.rate, params, {
      ...o,
      noise: noise ? t.channels.map((c) => noise[c] ?? noise[0]) : undefined,
    }),
  );
  if (output && unchanged(t.sound)) place(def.name, t, output);
};

/** Applies a chain of effects for good. With `tail` the ringing after the end is mixed into what follows. */
export const applyEffects = async (list: { type: string; params: Params }[], tail: boolean) => {
  const t = audible();
  if (!t || !list.length) return;
  const label = list.length === 1 ? (effectById(list[0].type)?.name ?? "Effect") : "Effects",
    output = await runBusy(label, (o) =>
      runEffect(list, inputOf(t), get().project.rate, { ...o, tail }),
    );
  if (!output || !unchanged(t.sound)) return;
  const range = t.to - t.from,
    length = t.all ? output[0].length : Math.min(output[0].length, t.sound.length - t.from);
  if (length <= range) return place(label, t, output);
  const out = readSound(t.sound, t.from, t.from + length);
  t.channels.forEach((c, i) => {
    out[c].fill(0, 0, range);
    for (let k = 0; k < length; k++) out[c][k] += output[i][k];
  });
  const to = Math.min(t.sound.length, t.from + length);
  commit(label, splice(t.sound, t.from, to, piecesFrom(out)), t.from, t.from + length);
};

/** Remembers how the selected noise sounds, for noise reduction. */
export const learnNoise = async () => {
  const t = audible();
  if (!t) return;
  const noise = await runBusy("Learn noise", (o) =>
    learnNoiseAsync(readSound(t.sound, t.from, t.to), get().project.rate, o),
  );
  if (!noise) return;
  set({ noise });
  toast("Noise learned. Now select what to clean and use Reduce noise.");
};

/** Runs a change that needs to hear `pad` samples on both sides, and may blend a little into them. */
const inContext = async (
  label: string,
  t: Target,
  pad: number,
  run: (input: Float32Array[], o: JobOptions) => Promise<Float32Array[]>,
) => {
  const around = readSound(t.sound, t.from - pad, t.to + pad),
    input = t.channels.map((c) => around[c]),
    output = await runBusy(label, (o) => run(input, o));
  if (!output || !unchanged(t.sound)) return;
  const from = Math.max(0, t.from - pad),
    to = Math.min(t.sound.length, t.to + pad),
    skip = from - (t.from - pad),
    fresh = overlay(
      t,
      from,
      to,
      output.map((x) => x.subarray(skip, skip + to - from)),
    );
  commit(label, replaceRange(t.sound, from, to, fresh), t.from, t.to);
};

/** Changes the level of the selected frequencies, or of everything when none are selected. */
export const bandGain = async (db: number) => {
  const { band, project } = get(),
    { rate } = project;
  if (!band) return gainAudio(db);
  const t = db ? audible() : null,
    pad = Math.round(rate * 0.1);
  if (t)
    await inContext("Change frequencies", t, pad, (input, o) =>
      gainInBandAsync(input, rate, band.low, band.high, db, pad, o),
    );
};

/** Replaces the selection, or only its selected frequencies, with what surrounds it. */
export const healBand = async () => {
  const { band, project } = get(),
    { rate } = project,
    t = audible();
  if (!t) return;
  if (!t.chosen) return toast("Select the short part to heal first.");
  const pad = Math.round(Math.min(0.5 * rate, Math.max(0.1 * rate, t.to - t.from)));
  await inContext("Heal", t, pad, (input, o) =>
    healBandAsync(input, rate, band?.low ?? 0, band?.high ?? rate / 2, pad, o),
  );
};
