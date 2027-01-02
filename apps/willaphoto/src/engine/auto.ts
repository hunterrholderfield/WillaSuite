import { startOf } from "../model/edits";
import type { Edits } from "../model/types";
import type { Engine } from "./engine";

export interface Histogram {
  /** 128 counts each, scaled so that 1 fills the height. */
  red: number[];
  green: number[];
  blue: number[];
  /** Shares of the photo that are pure black or white. */
  black: number;
  white: number;
}

export const BINS = 128;

export const histogram = (data: Float32Array): Histogram => {
  const count = [0, 1, 2].map(() => new Array<number>(BINS).fill(0));
  let black = 0,
    white = 0,
    n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 0.5) continue;
    n++;
    let lo = 1,
      hi = 0;
    for (let c = 0; c < 3; c++) {
      const v = data[i + c];
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      count[c][Math.min(BINS - 1, Math.floor(v * BINS))]++;
    }
    if (hi <= 0.004) black++;
    if (lo >= 0.997) white++;
  }
  // One tall spike, like a white wall, should not flatten the rest.
  const inner = count.flatMap((c) => c.slice(1, -1)).sort((a, b) => b - a),
    top = Math.max(1, inner[Math.floor(inner.length * 0.02)] ?? 1) * 1.15,
    [red, green, blue] = count.map((c) => c.map((v) => Math.min(1, v / top)));
  return { red, green, blue, black: black / Math.max(1, n), white: white / Math.max(1, n) };
};

/** Brightness values of a small version, sorted. */
const lights = (engine: Engine, e: Edits) => {
  const { data } = engine.small(e, 200),
    out: number[] = [];
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] > 0.5) out.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
  out.sort((a, b) => a - b);
  return (part: number) => out[Math.floor((out.length - 1) * part)] ?? 0;
};

const clamp = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)));

/** Settings that give a photo a full range of light without overdoing it. */
export const autoLight = (engine: Engine, edits: Edits): Partial<Edits> => {
  const start = startOf(engine.source?.raw ?? false),
    e: Edits = {
      ...edits,
      exposure: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      whites: 0,
      blacks: 0,
      curves: start.curves,
      vignette: 0,
      masks: [],
    };
  // Night scenes should stay dark, so the middle only moves part of the way.
  const at = lights(engine, e),
    mid = at(0.5),
    bright = at(0.97),
    goal = 0.46,
    want = Math.log2((goal + 0.05) / (mid + 0.05)) * 1.5,
    room = bright > 0.98 ? 0.15 : Math.log2(1 / Math.max(0.05, bright)) * 2.2 + 0.25;
  e.exposure = Math.round(Math.min(1.8, Math.max(-1.2, Math.min(want * 0.7, room))) * 20) / 20;
  const lit = lights(engine, e);
  e.highlights = clamp(-(lit(0.95) - 0.78) * 260, -70, 0);
  e.shadows = clamp((0.24 - lit(0.18)) * 230, 0, 55);
  const even = lights(engine, e);
  e.whites = clamp((0.97 - even(0.996)) * 260, -25, 45);
  e.blacks = clamp((0.02 - even(0.004)) * 400, -40, 10);
  const { exposure, highlights, shadows, whites, blacks } = e;
  return { exposure, contrast: 6, highlights, shadows, whites, blacks, vibrance: 14 };
};
