import type { Params } from "../../model/types";
import { resample } from "../resample";
import type { ParamSpec, ProcessDef } from "../types";
import { stretch } from "./stretch";

/** Long frames keep chords clean, short ones keep speech clear. */
const FRAMES = [0.085, 0.043];
const kind: ParamSpec = {
  id: "kind",
  label: "Best for",
  min: 0,
  max: 1,
  default: 0,
  options: ["Music and mixed sound", "Speech and drums"],
};

/** Plays at another speed, with an exact length in the end. */
const atSpeed = (
  input: Float32Array[],
  speed: number,
  length: number,
  progress: (done: number) => void,
) =>
  resample(input, speed, 1, progress).map((x) => {
    if (x.length === length) return x;
    const out = new Float32Array(length);
    out.set(x.subarray(0, length));
    return out;
  });

const stretching: ProcessDef = {
  id: "stretch",
  name: "Change length",
  group: "Time and pitch",
  summary: "Make it longer or shorter without changing the pitch",
  params: [
    {
      id: "length",
      label: "New length",
      min: 25,
      max: 400,
      default: 100,
      step: 0.1,
      unit: "%",
      scale: "log",
    },
    kind,
  ],
  run: (input, rate, params, { progress }) =>
    stretch(
      input,
      rate,
      Math.round((input[0].length * params.length) / 100),
      FRAMES[params.kind] ?? FRAMES[0],
      progress,
    ),
};

const pitch: ProcessDef = {
  id: "pitch",
  name: "Change pitch",
  group: "Time and pitch",
  summary: "Make it higher or lower and keep the length",
  params: [
    { id: "semitones", label: "Semitones", min: -24, max: 24, default: 0, step: 1, unit: "st" },
    { id: "cents", label: "Fine", min: -100, max: 100, default: 0, step: 1, unit: "ct" },
    kind,
  ],
  presets: [
    { name: "Octave up", params: { semitones: 12, cents: 0 } },
    { name: "Octave down", params: { semitones: -12, cents: 0 } },
    { name: "432 Hz tuning", params: { semitones: 0, cents: -32 } },
  ],
  run(input, rate, params: Params, { progress }) {
    const n = input[0].length,
      ratio = 2 ** ((params.semitones + params.cents / 100) / 12);
    if (ratio === 1) return input.map((x) => x.slice());
    const long = stretch(
      input,
      rate,
      Math.round(n * ratio),
      FRAMES[params.kind] ?? FRAMES[0],
      (d) => progress(d * 0.8),
    );
    return atSpeed(long, ratio, n, (d) => progress(0.8 + d * 0.2));
  },
};

const speed: ProcessDef = {
  id: "speed",
  name: "Change speed",
  group: "Time and pitch",
  summary: "Play faster or slower, pitch included, like a tape",
  params: [
    {
      id: "speed",
      label: "Speed",
      min: 25,
      max: 400,
      default: 100,
      step: 0.1,
      unit: "%",
      scale: "log",
    },
  ],
  run: (input, _rate, params, { progress }) =>
    atSpeed(
      input,
      params.speed / 100,
      Math.round((input[0].length * 100) / params.speed),
      progress,
    ),
};

const reverse: ProcessDef = {
  id: "reverse",
  name: "Reverse",
  group: "Time and pitch",
  summary: "Play it backwards",
  params: [],
  run: (input) => input.map((x) => x.slice().reverse()),
};

export const time = [stretching, pitch, speed, reverse];
