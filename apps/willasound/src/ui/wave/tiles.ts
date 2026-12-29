/**
 * The spectrum picture, made of tiles that the worker computes one at a time. Each zoom level has its own
 * tiles; until those are there, tiles of other levels stand in.
 */
import { spectrogramAsync } from "../../dsp/jobs";
import { readSound } from "../../model/audio";
import type { Sound } from "../../model/types";
import type { State } from "../../state/store";

export const LOW_HZ = 30;
const COLUMNS = 256;
const ROWS = 400;
/** Close up, short stretches show when things happen; farther out, long ones show which notes they are. */
const fftFor = (hop: number) => (hop <= 32 ? 1024 : 2048);
/** Levels shown, in dB. Anything below is the first color, anything above the last. */
const QUIET = -105;
const LOUD = -12;
/** About 60 MB of pictures. */
const LIMIT = 140;

/** 0 at the bottom of the picture, 1 at the top. */
export const hzToY = (hz: number, rate: number) =>
  Math.log(hz / LOW_HZ) / Math.log(rate / 2 / LOW_HZ);
export const yToHz = (y: number, rate: number) => LOW_HZ * (rate / 2 / LOW_HZ) ** y;

/** Rug, plum, coral, honey, yarn. */
const STOPS = [
  [0, 0x15, 0x14, 0x17],
  [0.34, 0x4a, 0x2b, 0x5c],
  [0.62, 0xe5, 0x57, 0x3f],
  [0.82, 0xed, 0xb0, 0x4f],
  [1, 0xf4, 0xeb, 0xdc],
];
const RAMP = new Uint32Array(256);
{
  const bytes = new Uint8Array(RAMP.buffer);
  for (let i = 0; i < 256; i++) {
    const t = i / 255,
      k = STOPS.findIndex((s) => s[0] >= t) || 1,
      [a, b] = [STOPS[k - 1], STOPS[k]],
      f = (t - a[0]) / (b[0] - a[0]);
    for (let c = 1; c < 4; c++) bytes[i * 4 + c - 1] = a[c] + (b[c] - a[c]) * f;
    bytes[i * 4 + 3] = 255;
  }
}

interface Tile {
  key: string;
  sound: Sound;
  rate: number;
  /** Which channels are in it, as in "0", "1" or "01". */
  channels: string;
  /** Samples per column. */
  hop: number;
  index: number;
  picture: HTMLCanvasElement;
}
/** Oldest first. */
const tiles = new Map<string, Tile>();
let wanted: Omit<Tile, "picture">[] = [];
/** The key of the tile being made. */
let working = "";
const listeners = new Set<() => void>();
/** Calls back when there is more to show. */
export const onSpectrum = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
// Tiles of an edited sound must not pass for the old one, and pieces have no version of their own.
const versions = new WeakMap<Sound, number>();
let version = 0;
const versionOf = (s: Sound) => {
  const v = versions.get(s) ?? ++version;
  versions.set(s, v);
  return v;
};

/** Only what is looked at, so that a tile covering an hour costs no more than one covering a second. */
const samplesFor = (t: Omit<Tile, "picture">, channel: number): [Float32Array, number] => {
  const from = t.index * t.hop * COLUMNS,
    fft = fftFor(t.hop),
    each = 2 * fft;
  if (t.hop <= each) {
    const pad = fft / 2;
    return [readSound(t.sound, from - pad, from + t.hop * COLUMNS + pad)[channel], pad];
  }
  const out = new Float32Array(each * COLUMNS),
    soft = each / 8;
  for (let c = 0; c < COLUMNS; c++) {
    const start = Math.round(from + (c + 0.5) * t.hop) - fft;
    if (start >= t.sound.length) break;
    const part = readSound(t.sound, start, start + each)[channel];
    // Without this the jumps between the excerpts would show as sound.
    for (let i = 0; i < soft; i++) {
      const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / soft);
      part[i] *= g;
      part[each - 1 - i] *= g;
    }
    out.set(part, c * each);
  }
  return [out, 0];
};

const work = async () => {
  const next = working ? undefined : wanted.shift();
  if (!next) return;
  working = next.key;
  try {
    const { rate } = next,
      pixels = new Uint32Array(COLUMNS * ROWS),
      levels = new Float32Array(COLUMNS * ROWS).fill(-Infinity);
    for (const c of next.channels) {
      const [data, pad] = samplesFor(next, Number(c)),
        part = await spectrogramAsync(data, rate, {
          columns: COLUMNS,
          rows: ROWS,
          fftSize: fftFor(next.hop),
          minHz: LOW_HZ,
          maxHz: rate / 2,
          scale: "log",
          pad,
        });
      // The louder channel wins, so nothing hides because the channels cancel out.
      for (let i = 0; i < levels.length; i++) if (part[i] > levels[i]) levels[i] = part[i];
    }
    for (let x = 0; x < COLUMNS; x++)
      for (let y = 0; y < ROWS; y++) {
        const t = (levels[x * ROWS + ROWS - 1 - y] - QUIET) / (LOUD - QUIET);
        pixels[y * COLUMNS + x] = RAMP[Math.round(Math.min(1, Math.max(0, t)) * 255)];
      }
    const picture = document.createElement("canvas");
    picture.width = COLUMNS;
    picture.height = ROWS;
    picture
      .getContext("2d")
      ?.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), COLUMNS, ROWS), 0, 0);
    tiles.set(next.key, { ...next, picture });
    for (const key of tiles.keys()) {
      if (tiles.size <= LIMIT) break;
      tiles.delete(key);
    }
    for (const fn of listeners) fn();
  } catch {
    // A tile that fails stays empty; asking again at once would only fail again.
    wanted = [];
  } finally {
    working = "";
  }
  void work();
};

/** Draws what is there and asks for what is not. */
export const drawSpectrum = (
  ctx: CanvasRenderingContext2D,
  s: State,
  sound: Sound,
  width: number,
  height: number,
  dpr: number,
) => {
  const { from, per } = s.waveZoom,
    { rate } = s.project,
    on = sound.channels === 2 ? [0, 1].filter((c) => s.waveChannels[c]) : [0],
    channels = (on.length ? on : [0, 1]).join(""),
    hop = 2 ** Math.max(4, Math.round(Math.log2(per))),
    span = hop * COLUMNS,
    to = Math.min(sound.length, from + width * per),
    v = versionOf(sound),
    place = (t: Pick<Tile, "hop" | "index" | "picture">) => {
      const edge = (index: number) =>
          Math.round(((index * t.hop * COLUMNS - from) / per) * dpr) / dpr,
        x = edge(t.index);
      ctx.drawImage(t.picture, x, 0, edge(t.index + 1) - x, height);
    };
  ctx.fillStyle = `rgb(${STOPS[0].slice(1).join(" ")})`;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, Math.max(0, (sound.length - from) / per), height);
  ctx.clip();
  ctx.imageSmoothingQuality = "high";
  let complete = true;
  const exact: Tile[] = [],
    missing: typeof wanted = [];
  for (let index = Math.floor(from / span); index * span < to; index++) {
    const key = `${v}/${channels}/${hop}/${index}`,
      tile = tiles.get(key);
    if (tile) {
      exact.push(tile);
      // Moves it to the end of the line for being dropped.
      tiles.delete(key);
      tiles.set(key, tile);
    } else if (key !== working) missing.push({ key, sound, rate, channels, hop, index });
    if (!tile) complete = false;
  }
  if (!complete)
    // From before an edit that kept the length, then coarse ones, then finer ones over them.
    for (const t of [...tiles.values()]
      .filter(
        (t) =>
          t.sound.id === sound.id &&
          t.sound.length === sound.length &&
          t.channels === channels &&
          (t.sound !== sound || t.hop !== hop),
      )
      .sort((a, b) => Number(a.sound === sound) - Number(b.sound === sound) || b.hop - a.hop))
      place(t);
  for (const t of exact) place(t);
  ctx.restore();
  wanted = missing;
  void work();
};
