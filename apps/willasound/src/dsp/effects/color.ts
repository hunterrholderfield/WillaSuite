import type { EffectDef } from "../types";
import {
  choice,
  Downsampler,
  follow,
  Line,
  Live,
  linear,
  log,
  percent,
  Ramp,
  settle,
  Upsampler,
} from "./core";

const saturationParams = [
  linear("drive", "Drive", 0, 36, 8, "dB"),
  choice("type", "Type", ["Soft", "Tube", "Hard", "Fold"]),
  log("tone", "Soften above", 1000, 20000, 20000, "Hz"),
  linear("output", "Output", -24, 12, 0, "dB"),
  percent("mix", "Mix", 100),
];
const [DRIVE, TYPE, TONE, OUTPUT, SAT_MIX] = saturationParams.keys();
const TAPS = 32;
/** How far off center the tube works. This is what makes its even overtones. */
const BIAS = 0.35;
const BIAS_OUT = Math.tanh(BIAS);
const BIAS_SLOPE = 1 - BIAS_OUT ** 2;

const shape = (type: number, x: number) => {
  switch (type) {
    case 0:
      return Math.tanh(x);
    case 1:
      return (Math.tanh(x + BIAS) - BIAS_OUT) / BIAS_SLOPE;
    case 2:
      return Math.max(-1, Math.min(1, x));
    default:
      return Math.sin(x);
  }
};

class Saturation extends Live {
  readonly latency = TAPS;
  private readonly up: Upsampler[];
  private readonly down: Downsampler[];
  private readonly dry = [new Line(TAPS), new Line(TAPS)];
  private readonly steady = [0, 0];
  private readonly soft = [0, 0];
  private readonly drift = follow(30, this.rate);
  private readonly drive = new Ramp();
  private readonly level = new Ramp();
  private readonly tone = new Ramp();
  private readonly mix = new Ramp();
  constructor(rate: number) {
    super(saturationParams, rate);
    // The bent sound has overtones above what the rate can hold. Working faster leaves room to remove them.
    const factor = rate > 80000 ? 2 : 4;
    this.up = [new Upsampler(factor, TAPS), new Upsampler(factor, TAPS)];
    this.down = [new Downsampler(factor, TAPS), new Downsampler(factor, TAPS)];
  }
  protected update() {
    const { v, rate } = this;
    this.aim(this.drive, 10 ** (v[DRIVE] / 20));
    // More drive is louder. Taking half of it back leaves the change in tone to judge.
    this.aim(this.level, 10 ** ((v[OUTPUT] - v[DRIVE] / 2) / 20));
    // All the way up means off.
    this.aim(this.tone, v[TONE] >= 20000 ? 1 : 1 - Math.exp((-2 * Math.PI * v[TONE]) / rate));
    this.aim(this.mix, v[SAT_MIX] / 100);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const type = this.v[TYPE],
      { steady, soft } = this;
    for (let i = from; i < to; i++) {
      const drive = this.drive.next(),
        level = this.level.next(),
        tone = this.tone.next(),
        mix = this.mix.next();
      for (let c = 0; c < 2; c++) {
        const side = c ? r : l,
          { out } = this.up[c];
        this.dry[c].write(side[i]);
        this.up[c].push(side[i] * drive);
        for (let k = 0; k < out.length; k++) out[k] = shape(type, out[k]);
        const y = this.down[c].push(out);
        // Uneven bending shifts the whole wave up or down, which is taken out here.
        steady[c] = settle(steady[c] + (y - steady[c]) * this.drift);
        soft[c] = settle(soft[c] + (y - steady[c] - soft[c]) * tone);
        const dry = this.dry[c].tap(TAPS);
        side[i] = dry + (soft[c] * level - dry) * mix;
      }
    }
  }
  protected clear() {
    for (const x of this.up) x.clear();
    for (const x of this.down) x.clear();
    for (const x of this.dry) x.clear();
    this.steady.fill(0);
    this.soft.fill(0);
  }
}

const saturation: EffectDef = {
  id: "saturation",
  name: "Saturation",
  group: "Color",
  summary: "Add warmth, grit or heavy distortion",
  params: saturationParams,
  presets: [
    { name: "A touch of warmth", params: { drive: 4, type: 0, mix: 70 } },
    { name: "Tube warmth", params: { drive: 9, type: 1, tone: 12000 } },
    { name: "Gritty bass", params: { drive: 18, type: 1, tone: 5000, mix: 60 } },
    { name: "Broken speaker", params: { drive: 30, type: 2, tone: 4000, output: -6 } },
  ],
  create: (rate) => new Saturation(rate),
  tail: () => 0.03,
};

const crusherParams = [
  linear("bits", "Bits", 1, 16, 8),
  log("rate", "Sample rate", 500, 48000, 12000, "Hz"),
  percent("mix", "Mix", 100),
];
const [BITS, HOLD_RATE, CRUSH_MIX] = crusherParams.keys();

class Crusher extends Live {
  private readonly mix = new Ramp();
  private readonly held = [0, 0];
  private phase = 1;
  protected update() {
    this.aim(this.mix, this.v[CRUSH_MIX] / 100);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { held, v } = this,
      levels = 2 ** (v[BITS] - 1),
      speed = v[HOLD_RATE] / this.rate;
    for (let i = from; i < to; i++) {
      this.phase += speed;
      if (this.phase >= 1) {
        this.phase %= 1;
        held[0] = Math.round(l[i] * levels) / levels;
        held[1] = Math.round(r[i] * levels) / levels;
      }
      const mix = this.mix.next();
      l[i] += (held[0] - l[i]) * mix;
      r[i] += (held[1] - r[i]) * mix;
    }
  }
  protected clear() {
    this.held.fill(0);
    this.phase = 1;
  }
}

const crusher: EffectDef = {
  id: "crusher",
  name: "Bit crusher",
  group: "Color",
  summary: "Rough, low-quality digital sound",
  params: crusherParams,
  presets: [
    { name: "Old sampler", params: { bits: 12, rate: 26000 } },
    { name: "Old game console", params: { bits: 5, rate: 11000 } },
    { name: "Destroyed", params: { bits: 3, rate: 3000 } },
  ],
  create: (rate) => new Crusher(crusherParams, rate),
};

export const colorEffects = [saturation, crusher];
