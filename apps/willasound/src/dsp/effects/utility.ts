import { dbToGain, MIN_DB } from "../../model/types";
import type { EffectDef } from "../types";
import { Live, linear, Ramp, toggle } from "./core";

const gainParams = [linear("gain", "Gain", MIN_DB, 24, 0, "dB")];

class Gain extends Live {
  private readonly gain = new Ramp();
  protected update() {
    this.aim(this.gain, dbToGain(this.v[0]));
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    for (let i = from; i < to; i++) {
      const gain = this.gain.next();
      l[i] *= gain;
      r[i] *= gain;
    }
  }
  protected clear() {}
}

const gain: EffectDef = {
  id: "gain",
  name: "Gain",
  group: "Utility",
  summary: "Turn the sound up or down",
  params: gainParams,
  presets: [
    { name: "Twice as strong", params: { gain: 6 } },
    { name: "Half as strong", params: { gain: -6 } },
  ],
  create: (rate) => new Gain(gainParams, rate),
};

const channelParams = [
  toggle("swap", "Swap left and right"),
  toggle("mono", "Mono"),
  toggle("invert-left", "Flip left"),
  toggle("invert-right", "Flip right"),
  linear("gain", "Gain", MIN_DB, 24, 0, "dB"),
];
const [SWAP, MONO, FLIP_LEFT, FLIP_RIGHT, LEVEL] = channelParams.keys();

class Channels extends Live {
  /** How much of each input goes to each output: left to left, right to left, left to right, right to right. */
  private readonly parts = Array.from({ length: 4 }, () => new Ramp());
  protected update() {
    const { v, parts } = this,
      gain = dbToGain(v[LEVEL]),
      left = gain * (1 - 2 * v[FLIP_LEFT]),
      right = gain * (1 - 2 * v[FLIP_RIGHT]),
      // Swapping and mono both move sound across. Mono ends halfway.
      across = v[SWAP] + (0.5 - v[SWAP]) * v[MONO];
    this.aim(parts[0], left * (1 - across));
    this.aim(parts[1], right * across);
    this.aim(parts[2], left * across);
    this.aim(parts[3], right * (1 - across));
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const [ll, rl, lr, rr] = this.parts;
    for (let i = from; i < to; i++) {
      const x = l[i],
        y = r[i];
      l[i] = x * ll.next() + y * rl.next();
      r[i] = x * lr.next() + y * rr.next();
    }
  }
  protected clear() {}
}

const channels: EffectDef = {
  id: "channels",
  name: "Channel tools",
  group: "Utility",
  summary: "Swap sides, mix to mono or flip the wave",
  params: channelParams,
  presets: [
    { name: "Mono", params: { mono: 1 } },
    { name: "Swap sides", params: { swap: 1 } },
    { name: "Only the difference between sides", params: { mono: 1, "invert-right": 1 } },
  ],
  create: (rate) => new Channels(channelParams, rate),
};

export const utilityEffects = [gain, channels];
