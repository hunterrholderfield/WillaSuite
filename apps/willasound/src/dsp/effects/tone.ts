import type { Params } from "../../model/types";
import { biquad, biquadDb, type Coeffs, type FilterType, newCoeffs, StereoFilter } from "../biquad";
import type { EffectDef, ParamSpec } from "../types";
import { choice, Live, linear, log, percent, Ramp, toggle, valuesOf } from "./core";

const { SQRT1_2 } = Math;
const coeffs = newCoeffs();

/** Q of each filter in a chain of one, two or four that together have a flat (Butterworth) cut. */
const CHAINS = [1, 2, 4].map((n) =>
  Array.from({ length: n }, (_, i) => 0.5 / Math.cos(((2 * i + 1) * Math.PI) / (4 * n))),
);
const SLOPES = ["12 dB per octave", "24 dB per octave", "48 dB per octave"];

/** A low or high cut that can be switched on and off, and out of the way, without a click. */
class Cut {
  private readonly filters = Array.from({ length: 4 }, () => new StereoFilter());
  private readonly wet = new Ramp();
  private count = 0;
  private readonly dryL = new Float32Array(16);
  private readonly dryR = new Float32Array(16);
  constructor(
    private readonly type: FilterType,
    private readonly rate: number,
  ) {}
  set(on: number, freq: number, slope: number, glide: number) {
    this.wet.aim(on, glide === 0);
    const chain = CHAINS[slope];
    this.count = chain.length;
    if (on > 0)
      for (let i = 0; i < chain.length; i++)
        this.filters[i].set(biquad(this.type, freq, chain[i], 0, this.rate, coeffs), glide);
  }
  clear() {
    for (const f of this.filters) f.reset();
  }
  process(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { wet, dryL, dryR } = this;
    if (wet.goal === 0 && wet.value === 0) {
      this.clear();
      return;
    }
    for (let i = from; i < to; i++) {
      dryL[i - from] = l[i];
      dryR[i - from] = r[i];
    }
    for (let i = 0; i < this.count; i++) this.filters[i].process(l, r, from, to);
    if (wet.goal === 1 && wet.value === 1) return;
    for (let i = from; i < to; i++) {
      const mix = wet.next();
      l[i] = dryL[i - from] + (l[i] - dryL[i - from]) * mix;
      r[i] = dryR[i - from] + (r[i] - dryR[i - from]) * mix;
    }
  }
}

const bell = (n: number, freq: number): ParamSpec[] => [
  log(`b${n}-freq`, `Band ${n} frequency`, 20, 20000, freq, "Hz"),
  linear(`b${n}-gain`, `Band ${n} gain`, -24, 24, 0, "dB"),
  log(`b${n}-q`, `Band ${n} narrowness`, 0.1, 18, 1, "", 0.01),
];
const eqParams = [
  toggle("lowcut-on", "Low cut"),
  log("lowcut-freq", "Low cut frequency", 20, 2000, 80, "Hz"),
  choice("lowcut-slope", "Low cut steepness", SLOPES, 1),
  toggle("highcut-on", "High cut"),
  log("highcut-freq", "High cut frequency", 1000, 20000, 16000, "Hz"),
  choice("highcut-slope", "High cut steepness", SLOPES, 1),
  log("lowshelf-freq", "Low shelf frequency", 20, 2000, 120, "Hz"),
  linear("lowshelf-gain", "Low shelf gain", -24, 24, 0, "dB"),
  log("highshelf-freq", "High shelf frequency", 1000, 20000, 8000, "Hz"),
  linear("highshelf-gain", "High shelf gain", -24, 24, 0, "dB"),
  ...bell(1, 250),
  ...bell(2, 800),
  ...bell(3, 2500),
  ...bell(4, 6000),
  linear("output", "Output", -24, 24, 0, "dB"),
];
const [
  LOW_ON,
  LOW_FREQ,
  LOW_SLOPE,
  HIGH_ON,
  HIGH_FREQ,
  HIGH_SLOPE,
  LOW_SHELF,
  LOW_GAIN,
  HIGH_SHELF,
  HIGH_GAIN,
  BELLS,
] = eqParams.keys();
const EQ_OUT = eqParams.length - 1;

/** The filter for shelf 0 or 1, or for bell 2 to 5. */
const eqBand = (v: ArrayLike<number>, band: number, rate: number, out: Coeffs) => {
  if (band === 0) return biquad("lowshelf", v[LOW_SHELF], SQRT1_2, v[LOW_GAIN], rate, out);
  if (band === 1) return biquad("highshelf", v[HIGH_SHELF], SQRT1_2, v[HIGH_GAIN], rate, out);
  const at = BELLS + (band - 2) * 3;
  return biquad("peak", v[at], v[at + 2], v[at + 1], rate, out);
};
const eqGain = (v: ArrayLike<number>, band: number) =>
  v[band === 0 ? LOW_GAIN : band === 1 ? HIGH_GAIN : BELLS + (band - 2) * 3 + 1];

class Eq extends Live {
  private readonly low = new Cut("highpass", this.rate);
  private readonly high = new Cut("lowpass", this.rate);
  private readonly bands = Array.from({ length: 6 }, () => new StereoFilter());
  private readonly out = new Ramp();
  protected update() {
    const { v, bands, glide } = this;
    this.low.set(v[LOW_ON], v[LOW_FREQ], v[LOW_SLOPE], glide);
    this.high.set(v[HIGH_ON], v[HIGH_FREQ], v[HIGH_SLOPE], glide);
    for (let i = 0; i < bands.length; i++) bands[i].set(eqBand(v, i, this.rate, coeffs), glide);
    this.aim(this.out, 10 ** (v[EQ_OUT] / 20));
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    this.low.process(l, r, from, to);
    for (let b = 0; b < this.bands.length; b++) {
      // A band at 0 dB does nothing, so its work is saved.
      if (eqGain(this.v, b) === 0) this.bands[b].reset();
      else this.bands[b].process(l, r, from, to);
    }
    this.high.process(l, r, from, to);
    for (let i = from; i < to; i++) {
      const gain = this.out.next();
      l[i] *= gain;
      r[i] *= gain;
    }
  }
  protected clear() {
    this.low.clear();
    this.high.clear();
    for (const b of this.bands) b.reset();
  }
}

const eqResponse = (params: Params, rate: number, freqs: Float32Array) => {
  const v = valuesOf(eqParams, params),
    chain: Coeffs[] = [];
  if (v[LOW_ON])
    for (const q of CHAINS[v[LOW_SLOPE]]) chain.push(biquad("highpass", v[LOW_FREQ], q, 0, rate));
  if (v[HIGH_ON])
    for (const q of CHAINS[v[HIGH_SLOPE]]) chain.push(biquad("lowpass", v[HIGH_FREQ], q, 0, rate));
  for (let i = 0; i < 6; i++) if (eqGain(v, i)) chain.push(eqBand(v, i, rate, newCoeffs()));
  return freqs.map((f) => chain.reduce((sum, c) => sum + biquadDb(c, f, rate), v[EQ_OUT]));
};

const eq: EffectDef = {
  id: "eq",
  name: "Equalizer",
  group: "Tone",
  summary: "Shape the tone with cuts, shelves and four bands",
  params: eqParams,
  presets: [
    {
      name: "Clear voice",
      params: {
        "lowcut-on": 1,
        "lowcut-freq": 85,
        "b1-freq": 280,
        "b1-gain": -3,
        "b1-q": 1.2,
        "b3-freq": 3500,
        "b3-gain": 2.5,
        "b3-q": 0.8,
        "highshelf-freq": 10000,
        "highshelf-gain": 2,
      },
    },
    {
      name: "Warm voice",
      params: {
        "lowcut-on": 1,
        "lowcut-freq": 65,
        "lowshelf-freq": 180,
        "lowshelf-gain": 2.5,
        "b2-freq": 500,
        "b2-gain": -1.5,
        "highshelf-gain": -1,
      },
    },
    {
      name: "Phone call",
      params: {
        "lowcut-on": 1,
        "lowcut-freq": 400,
        "lowcut-slope": 2,
        "highcut-on": 1,
        "highcut-freq": 3200,
        "highcut-slope": 2,
        "b2-freq": 1500,
        "b2-gain": 5,
      },
    },
    { name: "Remove rumble", params: { "lowcut-on": 1, "lowcut-freq": 90, "lowcut-slope": 2 } },
    { name: "Less mud", params: { "b1-freq": 300, "b1-gain": -4, "b1-q": 0.9 } },
    { name: "More air", params: { "highshelf-freq": 11000, "highshelf-gain": 4 } },
    {
      name: "Bright acoustic guitar",
      params: {
        "lowcut-on": 1,
        "lowcut-freq": 80,
        "b1-freq": 220,
        "b1-gain": -2.5,
        "b4-freq": 5500,
        "b4-gain": 2.5,
        "b4-q": 0.7,
      },
    },
    {
      name: "Punchy kick drum",
      params: {
        "lowshelf-freq": 75,
        "lowshelf-gain": 4,
        "b1-freq": 350,
        "b1-gain": -6,
        "b3-freq": 3800,
        "b3-gain": 4,
      },
    },
  ],
  create: (rate) => new Eq(eqParams, rate),
  response: eqResponse,
};

const CENTERS = Array.from({ length: 10 }, (_, i) => 31.25 * 2 ** i);
const BAND_Q = 1.4;
const graphicParams = [
  ...CENTERS.map((f) => {
    const name = f < 1000 ? `${Math.round(f)} Hz` : `${f / 1000} kHz`;
    return linear(`g${Math.round(f)}`, name, -12, 12, 0, "dB");
  }),
  linear("output", "Output", -24, 24, 0, "dB"),
];

const inverses = new Map<number, number[][]>();
/**
 * Neighboring bands overlap, so sliders set to the same height would add up to more than they show.
 * This table turns slider heights into band gains whose sum passes through the sliders.
 */
const inverseFor = (rate: number): number[][] => {
  const known = inverses.get(rate);
  if (known) return known;
  const n = CENTERS.length,
    // How much each center gets from a band, per dB: the matrix to invert, next to an identity matrix.
    rows = CENTERS.map((f, i) => [
      ...CENTERS.map((c) => biquadDb(biquad("peak", c, BAND_Q, 6, rate), f, rate) / 6),
      ...CENTERS.map((_, j) => (i === j ? 1 : 0)),
    ]);
  for (let c = 0; c < n; c++) {
    const pivot = rows[c][c];
    rows[c] = rows[c].map((x) => x / pivot);
    for (let r = 0; r < n; r++) {
      const k = rows[r][c];
      if (r !== c) rows[r] = rows[r].map((x, i) => x - k * rows[c][i]);
    }
  }
  const inverse = rows.map((row) => row.slice(n));
  inverses.set(rate, inverse);
  return inverse;
};
const bandGain = (row: number[], v: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += row[i] * v[i];
  return sum;
};

class GraphicEq extends Live {
  private readonly inverse = inverseFor(this.rate);
  private readonly bands = CENTERS.map(() => new StereoFilter());
  private readonly out = new Ramp();
  private flat = false;
  protected update() {
    this.flat = true;
    for (let i = 0; i < CENTERS.length; i++) {
      const gain = bandGain(this.inverse[i], this.v);
      if (gain !== 0) this.flat = false;
      this.bands[i].set(biquad("peak", CENTERS[i], BAND_Q, gain, this.rate, coeffs), this.glide);
    }
    this.aim(this.out, 10 ** (this.v[CENTERS.length] / 20));
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    if (this.flat) this.clear();
    else for (let b = 0; b < this.bands.length; b++) this.bands[b].process(l, r, from, to);
    for (let i = from; i < to; i++) {
      const gain = this.out.next();
      l[i] *= gain;
      r[i] *= gain;
    }
  }
  protected clear() {
    for (const b of this.bands) b.reset();
  }
}

const graphic: EffectDef = {
  id: "graphic-eq",
  name: "Graphic equalizer",
  group: "Tone",
  summary: "Ten sliders, one for each octave",
  params: graphicParams,
  presets: [
    {
      name: "Smile",
      params: { g31: 4, g63: 4, g125: 2, g500: -2, g1000: -2, g4000: 1, g8000: 3, g16000: 4 },
    },
    { name: "Voice", params: { g31: -12, g63: -6, g250: -2, g2000: 2, g4000: 3, g8000: 1 } },
    { name: "Bass boost", params: { g31: 5, g63: 5, g125: 3, g250: 1 } },
    { name: "Softer highs", params: { g4000: -2, g8000: -4, g16000: -6 } },
  ],
  create: (rate) => new GraphicEq(graphicParams, rate),
  response: (params, rate, freqs) => {
    const v = valuesOf(graphicParams, params),
      bands = inverseFor(rate).map((row, i) =>
        biquad("peak", CENTERS[i], BAND_Q, bandGain(row, v), rate),
      );
    return freqs.map((f) =>
      bands.reduce((sum, c) => sum + biquadDb(c, f, rate), v[CENTERS.length]),
    );
  },
};

const HARMONICS = 16;
const humParams = [
  choice("mains", "Mains frequency", ["50 Hz", "60 Hz"]),
  linear("tune", "Fine tune", -1, 1, 0, "Hz", 0.01),
  linear("harmonics", "Overtones", 1, HARMONICS, 8, "", 1),
  linear("depth", "Reduction", 0, 60, 40, "dB", 1),
  log("width", "Width", 0.5, 20, 3, "Hz", 0.1),
];
const [MAINS, TUNE, COUNT, DEPTH, WIDTH] = humParams.keys();

/** Takes a narrow band out of the sound. Unlike a deep bell, its width does not change with its depth. */
const humNotch = (v: ArrayLike<number>, n: number, rate: number, out: Coeffs) => {
  const freq = (50 + 10 * v[MAINS] + v[TUNE]) * (n + 1),
    // Overtones come in one by one while their number changes.
    amount = Math.min(1, Math.max(0, v[COUNT] - n)),
    cut = 1 - 10 ** ((-v[DEPTH] * amount) / 20);
  biquad("bandpass", freq, freq / v[WIDTH], 0, rate, out);
  out.b0 = 1 - cut * out.b0;
  out.b1 = out.a1;
  out.b2 = out.a2 - cut * out.b2;
  return out;
};

class Hum extends Live {
  private readonly notches = Array.from({ length: HARMONICS }, () => new StereoFilter());
  protected update() {
    for (let i = 0; i < HARMONICS; i++)
      this.notches[i].set(humNotch(this.v, i, this.rate, coeffs), this.glide);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    for (let i = 0; i < HARMONICS; i++) {
      if (i < this.v[COUNT]) this.notches[i].process(l, r, from, to);
      else this.notches[i].reset();
    }
  }
  protected clear() {
    for (const n of this.notches) n.reset();
  }
}

const hum: EffectDef = {
  id: "hum",
  name: "Hum remover",
  group: "Repair",
  summary: "Remove mains hum and its overtones",
  params: humParams,
  presets: [
    { name: "Europe, Asia, Africa, Australia (50 Hz)", params: { mains: 0 } },
    { name: "North America (60 Hz)", params: { mains: 1 } },
    { name: "Gentle", params: { harmonics: 4, depth: 20, width: 2 } },
    { name: "Strong buzz", params: { harmonics: 16, depth: 60, width: 5 } },
  ],
  create: (rate) => new Hum(humParams, rate),
  tail: (params) => 2.2 / valuesOf(humParams, params)[WIDTH],
  response: (params, rate, freqs) => {
    const v = valuesOf(humParams, params),
      notches = Array.from({ length: HARMONICS }, (_, i) => humNotch(v, i, rate, newCoeffs()));
    return freqs.map((f) => notches.reduce((sum, c) => sum + biquadDb(c, f, rate), 0));
  },
};

const widthParams = [
  percent("width", "Width", 100, 0, 200),
  toggle("mono-bass", "Keep bass in the middle"),
  log("mono-freq", "Bass below", 40, 500, 120, "Hz"),
];
const [SPREAD, MONO_BASS, MONO_FREQ] = widthParams.keys();

class Width extends Live {
  private readonly cut = new Cut("highpass", this.rate);
  private readonly width = new Ramp();
  private readonly side = new Float32Array(16);
  private readonly unused = new Float32Array(16);
  protected update() {
    this.aim(this.width, this.v[SPREAD] / 100);
    this.cut.set(this.v[MONO_BASS], this.v[MONO_FREQ], 0, this.glide);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { side, unused, width } = this;
    unused.fill(0);
    for (let i = from; i < to; i++) side[i - from] = (l[i] - r[i]) / 2;
    this.cut.process(side, unused, 0, to - from);
    for (let i = from; i < to; i++) {
      const mid = (l[i] + r[i]) / 2,
        s = side[i - from] * width.next();
      l[i] = mid + s;
      r[i] = mid - s;
    }
  }
  protected clear() {
    this.cut.clear();
  }
}

const width: EffectDef = {
  id: "width",
  name: "Stereo width",
  group: "Space",
  summary: "Make a stereo sound wider or narrower",
  params: widthParams,
  presets: [
    { name: "Wider", params: { width: 140, "mono-bass": 1 } },
    { name: "Narrower", params: { width: 60 } },
    { name: "Solid bass", params: { width: 100, "mono-bass": 1, "mono-freq": 150 } },
  ],
  create: (rate) => new Width(widthParams, rate),
};

export const toneEffects = [eq, graphic];
export const humEffect = hum;
export const widthEffect = width;
