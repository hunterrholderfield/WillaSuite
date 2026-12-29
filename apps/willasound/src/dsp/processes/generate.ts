import { dbToGain } from "../../model/types";
import { realFFT } from "../fft";
import { samplePeak } from "../loudness";
import { newSpectrum } from "../stft";
import type { ParamSpec, ProcessDef } from "../types";
import { scaled } from "./levels";

const level: ParamSpec = {
  id: "level",
  label: "Peak level",
  min: -60,
  max: 0,
  default: -12,
  step: 0.5,
  unit: "dB",
};
const hertz = (id: string, label: string, value: number): ParamSpec => ({
  id,
  label,
  min: 20,
  max: 20000,
  default: value,
  step: 1,
  unit: "Hz",
  scale: "log",
});

/** Rises from 0 and falls back over `soft` samples, so that sounds start and end without a click. */
const edge = (i: number, n: number, soft: number) => {
  const t = Math.min(1, (i + 0.5) / soft, (n - i - 0.5) / soft);
  return t >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * t);
};

const TABLE = 65536;
/** One cycle with a peak of 1, holding only harmonics that fit under half the sample rate. */
const cycle = (shape: number, highest: number) => {
  const { re, im } = newSpectrum(TABLE / 2 + 1),
    table = new Float32Array(TABLE + 1);
  for (let k = 1; k <= Math.min(highest, TABLE / 4); k++) {
    const odd = k % 2 === 1;
    if (shape === 1) im[k] = odd ? -1 / k : 0;
    else if (shape === 2) im[k] = (odd ? -1 : 1) / k;
    else im[k] = odd ? ((k % 4 === 1 ? -1 : 1) / k) * (1 / k) : 0;
  }
  realFFT(TABLE).inverse(re, im, table.subarray(0, TABLE));
  table[TABLE] = table[0];
  return scaled([table], 1 / samplePeak([table]))[0];
};

const tone: ProcessDef = {
  id: "tone",
  name: "Tone",
  group: "Generate",
  summary: "A steady tone or a sweep",
  generates: true,
  params: [
    {
      id: "shape",
      label: "Shape",
      min: 0,
      max: 4,
      default: 0,
      options: ["Sine", "Square", "Saw", "Triangle", "Sweep"],
    },
    hertz("frequency", "Frequency", 440),
    hertz("end", "Sweep ends at", 20000),
    level,
  ],
  run(input, rate, { shape, frequency, end, level }) {
    const n = input[0].length,
      gain = dbToGain(level),
      soft = rate * 0.005,
      out = new Float32Array(n),
      top = rate / 2,
      from = Math.min(frequency, top * 0.98),
      octaves = shape === 4 ? Math.log(Math.min(end, top * 0.98) / from) : 0,
      table = shape > 0 && shape < 4 ? cycle(shape, Math.ceil(top / from) - 1) : null;
    for (let i = 0, phase = 0; i < n; i++) {
      let v: number;
      if (table) {
        const at = phase * TABLE,
          k = Math.floor(at);
        v = table[k] + (table[k + 1] - table[k]) * (at - k);
      } else v = Math.sin(2 * Math.PI * phase);
      out[i] = v * gain * edge(i, n, soft);
      phase += (octaves ? from * Math.exp((octaves * i) / n) : from) / rate;
      if (phase >= 1) phase--;
    }
    return input.map((_, c) => (c ? out.slice() : out));
  },
};

/** Tilts white noise down by 3 dB per octave with a chain of gentle filters, one per two octaves. */
const pinken = (x: Float32Array, rate: number) => {
  for (let hz = 8; hz < rate / 3; hz *= 4) {
    const pole = Math.exp((-2 * Math.PI * hz) / rate),
      zero = Math.exp((-2 * Math.PI * hz * 2) / rate);
    let v = 0,
      last = 0;
    for (let i = 0; i < x.length; i++) {
      v = pole * v + x[i] - zero * last;
      last = x[i];
      x[i] = v;
    }
  }
};
const brown = (x: Float32Array, rate: number) => {
  const pole = Math.exp((-2 * Math.PI * 15) / rate);
  let v = 0;
  for (let i = 0; i < x.length; i++) x[i] = v = pole * v + x[i];
};

const noise: ProcessDef = {
  id: "noise",
  name: "Noise",
  group: "Generate",
  summary: "Even, soft or deep noise",
  generates: true,
  params: [
    {
      id: "color",
      label: "Color",
      min: 0,
      max: 2,
      default: 1,
      options: ["White", "Pink", "Brown"],
    },
    {
      id: "channels",
      label: "Left and right",
      min: 0,
      max: 1,
      default: 0,
      options: ["Different", "The same"],
    },
    level,
  ],
  run(input, rate, { color, channels, level }) {
    const n = input[0].length,
      soft = rate * 0.005,
      // The filters need a moment to settle.
      early = color ? Math.round(rate * 0.2) : 0;
    const make = () => {
      const x = new Float32Array(n + early);
      for (let i = 0; i < x.length; i++) x[i] = Math.random() * 2 - 1;
      if (color === 1) pinken(x, rate);
      else if (color === 2) brown(x, rate);
      const out = x.slice(early);
      for (let i = 0; i < n; i++) out[i] *= edge(i, n, soft);
      return out;
    };
    const first = make(),
      out = input.map((_, c) => (c && !channels ? make() : first)),
      peak = samplePeak(out);
    return scaled(out, peak ? dbToGain(level) / peak : 1);
  },
};

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const beep: ProcessDef = {
  id: "beep",
  name: "Beeps and phone keys",
  group: "Generate",
  summary: "Cover a word, or play the tone of a phone key",
  generates: true,
  params: [
    {
      id: "sound",
      label: "Sound",
      min: 0,
      max: KEYS.length,
      default: 0,
      options: ["Beep", ...KEYS.map((k) => `Key ${k}`)],
    },
    {
      id: "length",
      label: "Length",
      min: 0.05,
      max: 5,
      default: 0.2,
      step: 0.01,
      unit: "s",
      scale: "log",
    },
    { id: "gap", label: "Pause between", min: 0, max: 5, default: 0.2, step: 0.01, unit: "s" },
    level,
  ],
  presets: [
    { name: "Cover the selection", params: { sound: 0, length: 5, gap: 0 } },
    { name: "Phone key", params: { sound: 1, length: 0.1, gap: 0.1 } },
  ],
  run(input, rate, { sound, length, gap, level }) {
    const n = input[0].length,
      out = new Float32Array(n),
      key = sound - 1,
      pair =
        sound > 0
          ? [[697, 770, 852, 941][Math.floor(key / 3)], [1209, 1336, 1477][key % 3]]
          : [1000],
      gain = dbToGain(level) / pair.length,
      on = Math.max(1, Math.round(length * rate)),
      // Without a pause the sound goes on to the end.
      every = gap > 0 ? on + Math.round(gap * rate) : n;
    for (let start = 0; start < n; start += every) {
      const count = Math.min(n - start, gap > 0 ? on : n);
      for (let i = 0; i < count; i++) {
        let v = 0;
        for (const hz of pair) v += Math.sin((2 * Math.PI * hz * i) / rate);
        out[start + i] = v * gain * edge(i, count, rate * 0.003);
      }
    }
    return input.map((_, c) => (c ? out.slice() : out));
  },
};

const clicks: ProcessDef = {
  id: "clicks",
  name: "Click track",
  group: "Generate",
  summary: "A steady beat to play along with",
  generates: true,
  params: [
    { id: "bpm", label: "Beats per minute", min: 20, max: 300, default: 120, step: 0.1, unit: "" },
    { id: "beats", label: "Beats per bar", min: 1, max: 16, default: 4, step: 1, unit: "" },
    level,
  ],
  run(input, rate, { bpm, beats, level }) {
    const n = input[0].length,
      out = new Float32Array(n),
      gain = dbToGain(level),
      count = Math.round(rate * 0.04);
    for (let beat = 0; ; beat++) {
      const start = Math.round((beat * 60 * rate) / bpm);
      if (start >= n) break;
      const first = beat % Math.round(beats) === 0,
        hz = first ? 1760 : 1175;
      for (let i = 0; i < count && start + i < n; i++)
        out[start + i] =
          Math.sin((2 * Math.PI * hz * i) / rate) *
          Math.exp((-i / rate) * 110) *
          edge(i, count, rate * 0.0005) *
          gain *
          (first ? 1 : 0.6);
    }
    return input.map((_, c) => (c ? out.slice() : out));
  },
};

export const generate = [tone, noise, beep, clicks];
