import { biquad, newCoeffs, StereoFilter } from "../biquad";
import type { EffectDef } from "../types";
import {
  choice,
  dryGain,
  Line,
  Live,
  linear,
  log,
  percent,
  Ramp,
  Reader,
  STEP,
  settle,
  sine,
  valuesOf,
  wetGain,
} from "./core";

const coeffs = newCoeffs();

const delayParams = [
  log("time", "Time", 1, 2000, 350, "ms"),
  percent("feedback", "Repeats", 35, 0, 95),
  choice("mode", "Pattern", ["Stereo", "Ping-pong"]),
  log("lowcut", "Low cut", 20, 2000, 120, "Hz"),
  log("highcut", "High cut", 500, 20000, 6000, "Hz"),
  percent("mix", "Mix", 25),
];
const [TIME, FEEDBACK, MODE, LOW_CUT, HIGH_CUT, DELAY_MIX] = delayParams.keys();

class Delay extends Live {
  private readonly lines = [new Line(this.rate * 2), new Line(this.rate * 2)];
  private readonly wetL = new Float32Array(STEP);
  private readonly wetR = new Float32Array(STEP);
  private readonly low = new StereoFilter();
  private readonly high = new StereoFilter();
  private readonly feedback = new Ramp();
  private readonly mode = new Ramp();
  private readonly dry = new Ramp();
  private readonly wet = new Ramp();
  private readonly reader = new Reader(this.rate);
  protected update() {
    const { v, rate } = this;
    this.low.set(biquad("highpass", v[LOW_CUT], Math.SQRT1_2, 0, rate, coeffs), this.glide);
    this.high.set(biquad("lowpass", v[HIGH_CUT], Math.SQRT1_2, 0, rate, coeffs), this.glide);
    this.aim(this.feedback, v[FEEDBACK] / 100);
    this.aim(this.mode, v[MODE]);
    this.aim(this.dry, dryGain(v[DELAY_MIX]));
    this.aim(this.wet, wetGain(v[DELAY_MIX]));
  }
  protected step() {
    // One less, because lines are read before the new sample goes in.
    const wanted = Math.max(STEP, Math.round((this.target[TIME] * this.rate) / 1000)) - 1;
    this.reader.aim(wanted, this.fresh);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { wetL, wetR } = this,
      n = to - from,
      [left, right] = this.lines;
    for (let i = 0; i < n; i++) {
      // The delay is never shorter than a step, so a whole step can be read ahead.
      wetL[i] = this.reader.read(left, i);
      wetR[i] = this.reader.read(right, i);
      this.reader.next();
    }
    this.low.process(wetL, wetR, 0, n);
    this.high.process(wetL, wetR, 0, n);
    for (let i = 0; i < n; i++) {
      const x = l[from + i],
        y = r[from + i],
        a = wetL[i],
        b = wetR[i],
        feedback = this.feedback.next(),
        cross = this.mode.next(),
        dry = this.dry.next(),
        wet = this.wet.next();
      // Ping-pong: everything enters on the left, and each repeat changes sides.
      left.write(settle(x + ((y - x) / 2) * cross + (a + (b - a) * cross) * feedback));
      right.write(settle(y * (1 - cross) + (b + (a - b) * cross) * feedback));
      l[from + i] = x * dry + a * wet;
      r[from + i] = y * dry + b * wet;
    }
  }
  protected clear() {
    for (const x of this.lines) x.clear();
    this.low.reset();
    this.high.reset();
    this.reader.clear();
  }
}

const delay: EffectDef = {
  id: "delay",
  name: "Delay",
  group: "Space",
  summary: "Echoes that repeat and fade away",
  params: delayParams,
  presets: [
    { name: "Short slap", params: { time: 95, feedback: 5, mix: 22, highcut: 5000 } },
    { name: "Side to side", params: { time: 330, feedback: 45, mode: 1, mix: 25 } },
    { name: "Dark and long", params: { time: 620, feedback: 60, highcut: 2200, mix: 28 } },
    {
      name: "Behind a voice",
      params: { time: 240, feedback: 20, lowcut: 300, highcut: 3500, mix: 14 },
    },
  ],
  create: (rate) => new Delay(delayParams, rate),
  tail: (params) => {
    const v = valuesOf(delayParams, params),
      // Repeats until they are 60 dB down.
      repeats = v[FEEDBACK] ? Math.ceil(-3 / Math.log10(v[FEEDBACK] / 100)) : 0;
    return (v[TIME] / 1000) * (1 + repeats);
  },
};

const reverbParams = [
  percent("size", "Room size", 55),
  log("decay", "Decay", 0.2, 15, 1.8, "s", 0.1),
  percent("damping", "Soften highs", 50),
  linear("predelay", "Pre-delay", 0, 250, 15, "ms", 1),
  percent("width", "Width", 100),
  log("lowcut", "Low cut", 20, 1000, 100, "Hz"),
  percent("mix", "Mix", 20),
];
const [SIZE, DECAY, DAMPING, PREDELAY, REVERB_WIDTH, REVERB_CUT, REVERB_MIX] = reverbParams.keys();

/** Sixteen echo paths, in ms at normal size. Uneven, so that their repeats never line up. */
const PATHS = [
  23.17, 26.41, 28.93, 31.79, 34.63, 38.27, 41.51, 45.23, 48.71, 52.37, 56.89, 60.13, 64.97, 69.31,
  74.83, 79.49,
];
const COUNT = PATHS.length;
/** The first reflections from the walls on each side: times in ms at normal size, and gains. */
const EARLY_LEFT = [7.3, 13.9, 21.1, 29.7, 38.3];
const EARLY_RIGHT = [8.9, 12.1, 22.7, 31.3, 36.1];
const GAIN_LEFT = [0.52, -0.4, 0.33, 0.26, -0.21];
const GAIN_RIGHT = [0.5, 0.38, -0.34, 0.24, 0.22];
/** Short echoes that smear the sound before it enters the room, in ms. */
const SMEAR_LEFT = [1.61, 2.83, 5.17, 8.39];
const SMEAR_RIGHT = [1.79, 3.07, 4.73, 7.91];
const SMEAR = 0.6;
/** Damping is set so that this frequency dies away faster than the lows by a chosen amount. */
const DAMPING_FREQ = 5000;
/** How far the paths drift, in seconds. It keeps long tails from ringing. */
const DRIFT = 0.00012;
/** The echo paths of the smallest and largest room, compared to normal size. */
const SMALLEST = 0.3;
const LARGEST = 1.6;

class Smear {
  private readonly line: Line;
  constructor(private readonly delay: number) {
    this.line = new Line(delay);
  }
  next(x: number) {
    const old = this.line.tap(this.delay - 1),
      into = settle(x + SMEAR * old);
    this.line.write(into);
    return old - SMEAR * into;
  }
  clear() {
    this.line.clear();
  }
}

/** A network of delays that feed each other, after a few direct reflections. */
class Reverb extends Live {
  private readonly before = [new Line(this.rate * 0.25), new Line(this.rate * 0.25)];
  private readonly input = [new Line(this.rate * 0.07), new Line(this.rate * 0.07)];
  private readonly smear = [SMEAR_LEFT, SMEAR_RIGHT].map((times) =>
    times.map((ms) => new Smear(Math.round((ms * this.rate) / 1000))),
  );
  /** The paths, one after the other in a single array and all written at the same place, for speed. */
  private readonly size =
    2 ** Math.ceil(Math.log2(((PATHS[COUNT - 1] * LARGEST) / 1000 + DRIFT) * this.rate + 4));
  private readonly paths = new Float32Array(this.size * COUNT);
  private head = 0;
  private readonly lengths = new Float64Array(COUNT);
  private readonly slopes = new Float64Array(COUNT);
  private readonly goals = new Float64Array(COUNT);
  private readonly gains = new Float64Array(COUNT);
  private readonly damping = new Float64Array(COUNT);
  private readonly damped = new Float64Array(COUNT);
  private readonly mixed = new Float64Array(COUNT);
  private readonly cut = new StereoFilter();
  private readonly keyL = new Float32Array(STEP);
  private readonly keyR = new Float32Array(STEP);
  private readonly predelay = new Reader(this.rate);
  private readonly early = new Ramp();
  private readonly level = new Ramp();
  private readonly width = new Ramp();
  private readonly dry = new Ramp();
  private readonly wet = new Ramp();
  private scale = 1;
  private clock = 0;
  private loudness = 0;
  private stale = true;

  protected update() {
    const { v, rate } = this;
    this.aim(this.width, v[REVERB_WIDTH] / 100);
    this.aim(this.dry, dryGain(v[REVERB_MIX]));
    this.aim(this.wet, wetGain(v[REVERB_MIX]));
    this.cut.set(biquad("highpass", v[REVERB_CUT], Math.SQRT1_2, 0, rate, coeffs), this.glide);
    this.scale = SMALLEST + (LARGEST - SMALLEST) * (v[SIZE] / 100) ** 1.3;
    this.stale = true;
  }

  protected step() {
    const { rate } = this;
    this.predelay.aim(Math.round((this.target[PREDELAY] * rate) / 1000), this.fresh);
    if (this.stale) this.decay();
    this.clock += STEP / rate;
    for (let i = 0; i < COUNT; i++) {
      const drift = DRIFT * sine(this.clock * (0.17 + 0.061 * i) + i * 0.29),
        // One less, because paths are read before the new sample goes in.
        goal = ((PATHS[i] * this.scale) / 1000 + drift) * rate - 1;
      this.lengths[i] = this.fresh ? goal : this.goals[i];
      this.slopes[i] = (goal - this.lengths[i]) / STEP;
      this.goals[i] = goal;
    }
    this.aim(this.early, (this.scale * rate) / 1000);
    // Longer decays pile up more sound, so less goes in.
    this.aim(this.level, this.loudness);
  }

  /** Works out how much each path loses per round, so that all of them fade at the same speed. */
  private decay() {
    const { v } = this,
      highDecay = v[DECAY] * (1 - 0.9 * (v[DAMPING] / 100)),
      cos = Math.cos((2 * Math.PI * DAMPING_FREQ) / this.rate);
    let power = 0;
    for (let i = 0; i < COUNT; i++) {
      const seconds = (PATHS[i] * this.scale) / 1000,
        gain = 10 ** ((-3 * seconds) / v[DECAY]),
        // What the highs lose on top of that, and the one-pole filter that loses it.
        extra = 10 ** (-6 * seconds * (1 / highDecay - 1 / v[DECAY])),
        b = (1 - extra * cos) / Math.max(1 - extra, 1e-9);
      this.gains[i] = gain;
      this.damping[i] = extra > 0.999999 ? 1 : 1 - (b - Math.sqrt(b * b - 1));
      power += (gain * gain) / COUNT;
    }
    this.loudness = Math.sqrt(1 - power);
    this.stale = false;
  }

  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const {
        before,
        input,
        paths,
        size,
        lengths,
        slopes,
        damped,
        mixed,
        gains,
        damping,
        keyL,
        keyR,
      } = this,
      mask = size - 1,
      [smearL, smearR] = this.smear;
    for (let i = from; i < to; i++) {
      keyL[i - from] = l[i];
      keyR[i - from] = r[i];
    }
    this.cut.process(keyL, keyR, 0, to - from);
    for (let i = from; i < to; i++) {
      before[0].write(keyL[i - from]);
      before[1].write(keyR[i - from]);
      let a = this.predelay.read(before[0]),
        b = this.predelay.read(before[1]),
        outL = 0,
        outR = 0;
      this.predelay.next();
      input[0].write(a);
      input[1].write(b);
      const early = this.early.next(),
        level = this.level.next();
      for (let k = 0; k < EARLY_LEFT.length; k++) {
        // Each side also hears a little of the other, as in a real room.
        const x = input[0].read(EARLY_LEFT[k] * early) * GAIN_LEFT[k],
          y = input[1].read(EARLY_RIGHT[k] * early) * GAIN_RIGHT[k];
        outL += x + 0.3 * y;
        outR += y + 0.3 * x;
      }
      for (let k = 0; k < smearL.length; k++) {
        a = smearL[k].next(a);
        b = smearR[k].next(b);
      }
      let tailL = 0,
        tailR = 0;
      for (let k = 0; k < COUNT; k++) {
        // The same curve as Line.read.
        lengths[k] += slopes[k];
        const pos = this.head - lengths[k],
          whole = Math.floor(pos),
          t = pos - whole,
          at = k * size,
          p = paths[at + ((whole - 1) & mask)],
          q = paths[at + (whole & mask)],
          u = paths[at + ((whole + 1) & mask)],
          w = paths[at + ((whole + 2) & mask)],
          bend = p - 2.5 * q + 2 * u - w / 2,
          heard = (((w - p) / 2 + 1.5 * (q - u)) * t + bend) * t * t + ((u - p) / 2) * t + q;
        damped[k] += (heard - damped[k]) * damping[k];
        const x = damped[k] * gains[k];
        mixed[k] = x;
        // Alternate signs, so that the paths do not add up at low frequencies.
        const signed = k & 2 ? -x : x;
        if (k & 1) tailR += signed;
        else tailL += signed;
      }
      // Every path feeds every other one equally, without gaining or losing energy.
      for (let half = 1; half < COUNT; half *= 2)
        for (let k = 0; k < COUNT; k += 2 * half)
          for (let j = k; j < k + half; j++) {
            const x = mixed[j],
              y = mixed[j + half];
            mixed[j] = x + y;
            mixed[j + half] = x - y;
          }
      a *= level;
      b *= level;
      this.head = (this.head + 1) & mask;
      for (let k = 0; k < COUNT; k++)
        paths[k * size + this.head] = settle(mixed[k] / 4 + (k & 1 ? b : a) * (k & 4 ? -1 : 1));
      outL = 0.45 * outL + 0.4 * tailL;
      outR = 0.45 * outR + 0.4 * tailR;
      const mid = (outL + outR) / 2,
        side = ((outL - outR) / 2) * this.width.next(),
        dry = this.dry.next(),
        wet = this.wet.next();
      l[i] = l[i] * dry + (mid + side) * wet;
      r[i] = r[i] * dry + (mid - side) * wet;
    }
    for (let k = 0; k < COUNT; k++) damped[k] = settle(damped[k]);
  }

  protected clear() {
    for (const x of this.before) x.clear();
    for (const x of this.input) x.clear();
    this.predelay.clear();
    this.paths.fill(0);
    this.head = 0;
    for (const side of this.smear) for (const x of side) x.clear();
    this.damped.fill(0);
    this.cut.reset();
    this.clock = 0;
    this.stale = true;
  }
}

const reverb: EffectDef = {
  id: "reverb",
  name: "Reverb",
  group: "Space",
  summary: "Place the sound in a room, hall or plate",
  params: reverbParams,
  presets: [
    { name: "Small room", params: { size: 15, decay: 0.5, damping: 60, predelay: 2, mix: 18 } },
    {
      name: "Vocal plate",
      params: { size: 35, decay: 1.6, damping: 25, predelay: 25, lowcut: 200, mix: 18 },
    },
    { name: "Concert hall", params: { size: 80, decay: 2.6, damping: 50, predelay: 28, mix: 24 } },
    {
      name: "Cathedral",
      params: { size: 100, decay: 6, damping: 60, predelay: 45, lowcut: 120, mix: 32 },
    },
    {
      name: "Endless space",
      params: { size: 100, decay: 13, damping: 35, predelay: 60, lowcut: 200, mix: 45 },
    },
  ],
  create: (rate) => new Reverb(reverbParams, rate, SIZE),
  tail: (params) => {
    const v = valuesOf(reverbParams, params);
    return v[DECAY] + v[PREDELAY] / 1000 + 0.1;
  },
};

export const spaceEffects = [reverb, delay];
