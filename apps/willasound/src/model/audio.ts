/** Samples, and the editing of sounds made of pieces of them. */
import { type Id, type Piece, type Project, type Sound, uid } from "./types";

/** Samples in memory. Never written to after `addBuffer`. */
export interface AudioBuffer32 {
  id: Id;
  /** One or two channels of equal length. */
  channels: Float32Array[];
  length: number;
  /** Per channel and level: the lowest and highest sample of each block, interleaved. */
  peaks: Float32Array[][];
}

const LEVELS = [256, 4096, 65536];
const buffers = new Map<Id, AudioBuffer32>();

const peaksOf = (data: Float32Array): Float32Array[] => {
  const out: Float32Array[] = [];
  for (let level = 0; level < LEVELS.length; level++) {
    const size = LEVELS[level],
      blocks = Math.ceil(data.length / size),
      peaks = new Float32Array(blocks * 2),
      from = out[level - 1],
      ratio = level ? size / LEVELS[level - 1] : 0;
    for (let b = 0; b < blocks; b++) {
      let lo = Infinity,
        hi = -Infinity;
      if (from) {
        const end = Math.min(from.length / 2, (b + 1) * ratio);
        for (let i = b * ratio; i < end; i++) {
          if (from[i * 2] < lo) lo = from[i * 2];
          if (from[i * 2 + 1] > hi) hi = from[i * 2 + 1];
        }
      } else {
        const end = Math.min(data.length, (b + 1) * size);
        for (let i = b * size; i < end; i++) {
          const v = data[i];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      peaks[b * 2] = lo;
      peaks[b * 2 + 1] = hi;
    }
    out.push(peaks);
  }
  return out;
};

/** Keeps samples for use in sounds. The arrays belong to the buffer from now on. */
export const addBuffer = (channels: Float32Array[], id: Id = uid()): Id => {
  buffers.set(id, { id, channels, length: channels[0].length, peaks: channels.map(peaksOf) });
  return id;
};
export const getBuffer = (id: Id): AudioBuffer32 | undefined => buffers.get(id);
export const bufferIds = (p: Project): Set<Id> =>
  new Set(p.sounds.flatMap((s) => s.pieces.map((x) => x.buffer)).filter(Boolean));
/** Frees the buffers that none of these sessions or loose pieces use. */
export const sweepBuffers = (projects: Iterable<Project>, extra: Piece[] = []) => {
  const live = new Set(extra.map((x) => x.buffer));
  for (const p of projects) for (const id of bufferIds(p)) live.add(id);
  for (const id of buffers.keys()) if (!live.has(id)) buffers.delete(id);
};

const lengthOf = (pieces: Piece[]) => pieces.reduce((n, x) => n + x.length, 0);

export const soundFrom = (name: string, channels: Float32Array[]): Sound => {
  const length = channels[0].length;
  return {
    id: uid(),
    name,
    channels: channels.length > 1 ? 2 : 1,
    length,
    pieces: length ? [{ buffer: addBuffer(channels.slice(0, 2)), start: 0, length }] : [],
  };
};
export const piecesFrom = (channels: Float32Array[]): Piece[] => soundFrom("", channels).pieces;
export const silence = (length: number): Piece[] =>
  length > 0 ? [{ buffer: "", start: 0, length }] : [];

/** The pieces between two positions, which are clamped to the sound. */
export const slicePieces = (pieces: Piece[], from: number, to: number): Piece[] => {
  const out: Piece[] = [];
  let at = 0;
  for (const x of pieces) {
    const a = Math.max(from, at),
      b = Math.min(to, at + x.length);
    if (b > a) out.push({ buffer: x.buffer, start: x.start + a - at, length: b - a });
    at += x.length;
    if (at >= to) break;
  }
  return out;
};

/** Puts `pieces` in place of everything between two positions. Equal positions insert. */
export const replaceRange = (sound: Sound, from: number, to: number, pieces: Piece[]): Sound => {
  const joined: Piece[] = [];
  for (const x of [
    ...slicePieces(sound.pieces, 0, from),
    ...pieces,
    ...slicePieces(sound.pieces, to, sound.length),
  ]) {
    const last = joined.at(-1);
    if (
      last &&
      last.buffer === x.buffer &&
      (x.buffer === "" || last.start + last.length === x.start)
    )
      joined[joined.length - 1] = { ...last, length: last.length + x.length };
    else joined.push(x);
  }
  return { ...sound, pieces: joined, length: lengthOf(joined) };
};

/**
 * Copies samples out, one array per channel of the sound. Positions outside the sound read as silence.
 * A mono buffer inside a stereo sound fills both channels; a stereo one inside a mono sound is averaged.
 */
export const readSound = (
  sound: Pick<Sound, "pieces" | "channels">,
  from: number,
  to: number,
): Float32Array[] => {
  const out = Array.from(
    { length: sound.channels },
    () => new Float32Array(Math.max(0, to - from)),
  );
  let at = 0;
  for (const x of sound.pieces) {
    const a = Math.max(from, at),
      b = Math.min(to, at + x.length),
      buffer = x.buffer ? buffers.get(x.buffer) : undefined;
    if (b > a && buffer) {
      const s = x.start + a - at,
        n = b - a,
        [l, r] = buffer.channels;
      if (sound.channels === 1 && r) {
        const o = out[0];
        for (let i = 0; i < n; i++) o[a - from + i] = (l[s + i] + r[s + i]) / 2;
      } else
        for (let c = 0; c < out.length; c++)
          out[c].set((buffer.channels[c] ?? l).subarray(s, s + n), a - from);
    }
    at += x.length;
    if (at >= to) break;
  }
  return out;
};

/** The lowest and highest sample in a range of one buffer, read from the coarsest blocks that fit. */
const range = (b: AudioBuffer32, ch: number, from: number, to: number, out: [number, number]) => {
  const data = b.channels[ch] ?? b.channels[0],
    peaks = b.peaks[ch] ?? b.peaks[0];
  let i = from;
  const take = (lo: number, hi: number) => {
    if (lo < out[0]) out[0] = lo;
    if (hi > out[1]) out[1] = hi;
  };
  while (i < to) {
    let level = LEVELS.length - 1;
    while (level >= 0 && (i % LEVELS[level] !== 0 || i + LEVELS[level] > to)) level--;
    if (level >= 0) {
      const k = i / LEVELS[level];
      take(peaks[level][k * 2], peaks[level][k * 2 + 1]);
      i += LEVELS[level];
    } else {
      const end = Math.min(to, (Math.floor(i / LEVELS[0]) + 1) * LEVELS[0]);
      for (; i < end; i++) take(data[i], data[i]);
    }
  }
};

/**
 * What a waveform needs: for each of `columns` columns of `perColumn` samples (a fraction is fine) that
 * start at `from`, the lowest and highest sample, interleaved. Columns past either end are 0, 0.
 * Quick at any zoom, so it can run on every frame.
 */
export const readPeaks = (
  sound: Pick<Sound, "pieces" | "channels">,
  channel: number,
  from: number,
  perColumn: number,
  columns: number,
): Float32Array => {
  const out = new Float32Array(columns * 2),
    span: [number, number] = [0, 0];
  let p = 0,
    at = 0;
  for (let c = 0; c < columns; c++) {
    const a = Math.floor(from + c * perColumn),
      b = Math.max(a + 1, Math.floor(from + (c + 1) * perColumn));
    if (b <= 0) continue;
    while (p < sound.pieces.length && at + sound.pieces[p].length <= a)
      at += sound.pieces[p++].length;
    if (p >= sound.pieces.length) break;
    span[0] = Infinity;
    span[1] = -Infinity;
    for (let q = p, start = at; q < sound.pieces.length && start < b; q++) {
      const x = sound.pieces[q],
        buffer = x.buffer ? buffers.get(x.buffer) : undefined,
        s = Math.max(a, start),
        e = Math.min(b, start + x.length);
      if (e > s) {
        if (buffer) range(buffer, channel, x.start + s - start, x.start + e - start, span);
        else {
          span[0] = Math.min(span[0], 0);
          span[1] = Math.max(span[1], 0);
        }
      }
      start += x.length;
    }
    if (span[1] >= span[0]) {
      out[c * 2] = span[0];
      out[c * 2 + 1] = span[1];
    }
  }
  return out;
};
