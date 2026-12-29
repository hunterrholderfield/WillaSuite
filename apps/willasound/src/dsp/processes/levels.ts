import { clamp, dbToGain } from "../../model/types";
import { integrated, samplePeak, stepPowers, truePeak } from "../loudness";
import type { ProcessDef } from "../types";
import { limit } from "./limit";

export const scaled = (input: Float32Array[], gain: number) =>
  input.map((x) => {
    const out = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) out[i] = x[i] * gain;
    return out;
  });

const normalize: ProcessDef = {
  id: "normalize",
  name: "Normalize",
  group: "Levels",
  summary: "Bring the loudest peak to a set level",
  params: [
    { id: "level", label: "Peak level", min: -30, max: 0, default: -1, step: 0.1, unit: "dB" },
    {
      id: "channels",
      label: "Left and right",
      min: 0,
      max: 1,
      default: 0,
      options: ["Together", "Each on its own"],
    },
  ],
  run(input, _rate, { level, channels }) {
    const raise = (x: Float32Array[]) => {
      const peak = samplePeak(x);
      return scaled(x, peak > 0 ? dbToGain(level) / peak : 1);
    };
    return channels ? input.flatMap((x) => raise([x])) : raise(input);
  },
};

const loudness: ProcessDef = {
  id: "loudness",
  name: "Match loudness",
  group: "Levels",
  summary: "Make it as loud as a podcast, song or broadcast should be",
  params: [
    { id: "target", label: "Loudness", min: -36, max: -6, default: -16, step: 0.1, unit: "LUFS" },
    { id: "ceiling", label: "Highest peak", min: -9, max: 0, default: -1, step: 0.1, unit: "dB" },
  ],
  presets: [
    { name: "Podcast", params: { target: -16, ceiling: -1 } },
    { name: "Music streaming", params: { target: -14, ceiling: -1 } },
    { name: "Broadcast, Europe", params: { target: -23, ceiling: -1 } },
    { name: "Broadcast, America", params: { target: -24, ceiling: -2 } },
    { name: "Audiobook", params: { target: -19, ceiling: -3 } },
  ],
  run(input, rate, params, { progress }) {
    const now = integrated(input, rate),
      peak = truePeak(input),
      ceiling = dbToGain(params.ceiling);
    progress(0.3);
    if (now === -Infinity) return scaled(input, 1);
    let db = params.target - now,
      out = scaled(input, dbToGain(db)),
      lastDb = db,
      last = params.target;
    // Limiting takes away some loudness, so try again with as much more as it turns out to need.
    for (let i = 1; peak * dbToGain(db) > ceiling; i++) {
      limit(out, rate, ceiling);
      const level = integrated(out, rate),
        missing = params.target - level,
        yields = i > 1 ? clamp((level - last) / (db - lastDb), 0.25, 1) : 1;
      progress(0.3 + i * 0.11);
      if (i === 6 || Math.abs(missing) < 0.05) break;
      lastDb = db;
      last = level;
      db += missing / yields;
      out = scaled(input, dbToGain(db));
    }
    return out;
  },
};

const amplify: ProcessDef = {
  id: "amplify",
  name: "Amplify",
  group: "Levels",
  summary: "Turn it up or down",
  params: [{ id: "gain", label: "Change", min: -48, max: 48, default: 3, step: 0.1, unit: "dB" }],
  run: (input, _rate, { gain }) => scaled(input, dbToGain(gain)),
};

const STEP = 0.05;
const leveler: ProcessDef = {
  id: "leveler",
  name: "Voice leveler",
  group: "Levels",
  summary: "Even out loud and quiet speakers",
  params: [
    { id: "target", label: "Loudness", min: -30, max: -10, default: -18, step: 0.5, unit: "LUFS" },
    { id: "amount", label: "Amount", min: 0, max: 100, default: 80, step: 1, unit: "%" },
    { id: "boost", label: "Most boost", min: 0, max: 30, default: 15, step: 0.5, unit: "dB" },
    { id: "floor", label: "Leave quieter than", min: -70, max: -20, default: -48, unit: "LUFS" },
    {
      id: "speed",
      label: "Reaction time",
      min: 0.1,
      max: 3,
      default: 0.5,
      step: 0.05,
      unit: "s",
      scale: "log",
    },
  ],
  presets: [
    { name: "Podcast", params: { target: -18, amount: 80, boost: 15, floor: -48, speed: 0.5 } },
    { name: "Gentle", params: { target: -20, amount: 50, boost: 9, floor: -45, speed: 1 } },
    { name: "Meeting", params: { target: -18, amount: 100, boost: 24, floor: -55, speed: 0.35 } },
  ],
  run(input, rate, { target, amount, boost, floor, speed }, { progress }) {
    const hop = Math.max(1, Math.round(rate * STEP)),
      power = stepPowers(input, rate, hop),
      steps = power.length,
      gains = new Float64Array(steps).fill(Number.NaN);
    progress(0.4);
    for (let h = 0; h < steps; h++) {
      let sum = 0,
        count = 0;
      for (let k = Math.max(0, h - 4); k <= Math.min(steps - 1, h + 4); k++, count++)
        sum += power[k];
      const level = -0.691 + 10 * Math.log10(sum / count + 1e-20);
      if (level > floor) gains[h] = (Math.max(-30, Math.min(boost, target - level)) * amount) / 100;
    }
    // Pauses move from the gain before them to the one after, so that they are never pumped up.
    let last = -1;
    for (let h = 0; h <= steps; h++) {
      if (h < steps && Number.isNaN(gains[h])) continue;
      const a = last >= 0 ? gains[last] : (gains[h] ?? 0),
        b = h < steps ? gains[h] : a;
      for (let k = last + 1; k < h; k++) gains[k] = a + ((b - a) * (k - last)) / (h - last);
      last = h;
    }
    const reach = Math.max(1, Math.round(speed / STEP)),
      even = gains.map((_, h) => {
        let sum = 0,
          weight = 0;
        for (let k = -reach; k <= reach; k++) {
          const w = reach + 1 - Math.abs(k);
          sum += w * gains[Math.max(0, Math.min(steps - 1, h + k))];
          weight += w;
        }
        return 10 ** (sum / weight / 20);
      }),
      out = input.map((x) => {
        const y = new Float32Array(x.length);
        for (let i = 0; i < x.length; i++) {
          const at = Math.max(0, i / hop - 0.5),
            h = Math.min(steps - 1, Math.floor(at)),
            g = even[h];
          y[i] = x[i] * (g + (even[Math.min(steps - 1, h + 1)] - g) * (at - h));
        }
        return y;
      });
    progress(0.7);
    limit(out, rate, dbToGain(-1));
    return out;
  },
};

const invert: ProcessDef = {
  id: "invert",
  name: "Invert",
  group: "Levels",
  summary: "Flip the wave upside down to fix sounds that cancel out",
  params: [],
  run: (input) => scaled(input, -1),
};

export const levels = [normalize, loudness, amplify, leveler, invert];
