import { biquad, newCoeffs, StereoFilter } from "../biquad";
import type { EffectDef } from "../types";
import {
  choice,
  follow,
  Line,
  Live,
  linear,
  log,
  percent,
  Ramp,
  STEP,
  settle,
  toggle,
  Upsampler,
} from "./core";

const coeffs = newCoeffs();
const toDb = (power: number) => 10 * Math.log10(power + 1e-20);
const toGain = (db: number) => Math.exp(db * 0.11512925464970229);

/** How many dB to turn down at `over` dB above the threshold. The bend is spread over `knee` dB. */
const squash = (over: number, slope: number, knee: number) => {
  if (over <= -knee / 2) return 0;
  if (over >= knee / 2) return slope * over;
  return (slope * (over + knee / 2) ** 2) / (2 * knee);
};

/** Follows the wanted reduction: slowly down after a peak, and never with a sudden corner. */
class Envelope {
  private held = 0;
  private now = 0;
  next(wanted: number, attack: number, release: number) {
    this.held = wanted > this.held ? wanted : this.held + (wanted - this.held) * release;
    this.now = settle(this.now + (this.held - this.now) * attack);
    return this.now;
  }
  reset() {
    this.held = this.now = 0;
  }
}

/** Splits sound in two, so that both parts add up to an even response again. */
class Crossover {
  private readonly lows = [new StereoFilter(), new StereoFilter()];
  private readonly highs = [new StereoFilter(), new StereoFilter()];
  set(freq: number, rate: number, glide: number) {
    biquad("lowpass", freq, Math.SQRT1_2, 0, rate, coeffs);
    for (const f of this.lows) f.set(coeffs, glide);
    biquad("highpass", freq, Math.SQRT1_2, 0, rate, coeffs);
    for (const f of this.highs) f.set(coeffs, glide);
  }
  /** `low` holds the whole sound at first. */
  split(low: Float32Array[], high: Float32Array[], n: number) {
    for (let i = 0; i < n; i++) {
      high[0][i] = low[0][i];
      high[1][i] = low[1][i];
    }
    for (const f of this.lows) f.process(low[0], low[1], 0, n);
    for (const f of this.highs) f.process(high[0], high[1], 0, n);
  }
  reset() {
    for (const f of this.lows) f.reset();
    for (const f of this.highs) f.reset();
  }
}
const pair = () => [new Float32Array(STEP), new Float32Array(STEP)];

const compressorParams = [
  linear("threshold", "Threshold", -60, 0, -20, "dB"),
  log("ratio", "Ratio", 1, 20, 3, ":1", 0.1),
  log("attack", "Attack", 0.1, 200, 10, "ms", 0.1),
  log("release", "Release", 10, 2000, 120, "ms"),
  linear("knee", "Softness", 0, 24, 6, "dB"),
  linear("makeup", "Make-up gain", -12, 24, 0, "dB"),
  percent("mix", "Mix", 100),
  choice("detect", "React to", ["Peaks", "Average level"], 1),
  log("key-cut", "Ignore bass below", 20, 500, 20, "Hz"),
];
const [THRESHOLD, RATIO, ATTACK, RELEASE, KNEE, MAKEUP, MIX, DETECT, KEY_CUT] =
  compressorParams.keys();

class Compressor extends Live {
  reduction = 0;
  private readonly key = pair();
  private readonly cut = new StereoFilter();
  private readonly envelope = new Envelope();
  private readonly makeup = new Ramp();
  private readonly mix = new Ramp();
  private readonly average = follow(10, this.rate);
  private power = 0;
  private attack = 0;
  private release = 0;
  protected update() {
    const { v } = this;
    this.attack = follow(v[ATTACK], this.rate);
    this.release = follow(v[RELEASE], this.rate);
    this.cut.set(biquad("highpass", v[KEY_CUT], Math.SQRT1_2, 0, this.rate, coeffs), this.glide);
    this.aim(this.makeup, toGain(v[MAKEUP]));
    this.aim(this.mix, v[MIX] / 100);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { v, key, envelope } = this,
      slope = 1 - 1 / v[RATIO],
      // Below this no logarithm is needed.
      quiet = toGain(2 * (v[THRESHOLD] - v[KNEE] / 2));
    for (let i = from; i < to; i++) {
      key[0][i - from] = l[i];
      key[1][i - from] = r[i];
    }
    this.cut.process(key[0], key[1], 0, to - from);
    for (let i = from; i < to; i++) {
      const a = key[0][i - from],
        b = key[1][i - from],
        peak = Math.max(a * a, b * b);
      this.power = settle(this.power + (peak - this.power) * this.average);
      const level = peak + (this.power - peak) * v[DETECT],
        wanted = level <= quiet ? 0 : squash(toDb(level) - v[THRESHOLD], slope, v[KNEE]),
        down = envelope.next(wanted, this.attack, this.release),
        mix = this.mix.next(),
        gain = 1 - mix + toGain(-down) * this.makeup.next() * mix;
      if (down > this.reduction) this.reduction = down;
      l[i] *= gain;
      r[i] *= gain;
    }
  }
  protected clear() {
    this.cut.reset();
    this.envelope.reset();
    this.power = 0;
  }
}

const compressor: EffectDef = {
  id: "compressor",
  name: "Compressor",
  group: "Dynamics",
  summary: "Even out loud and quiet parts",
  params: compressorParams,
  presets: [
    {
      name: "Even voice",
      params: { threshold: -24, ratio: 3, attack: 8, release: 120, knee: 8, makeup: 5 },
    },
    {
      name: "Close radio voice",
      params: {
        threshold: -30,
        ratio: 5,
        attack: 3,
        release: 90,
        knee: 6,
        makeup: 10,
        "key-cut": 90,
      },
    },
    {
      name: "Gentle glue",
      params: { threshold: -18, ratio: 2, attack: 30, release: 250, knee: 10, makeup: 2 },
    },
    {
      name: "Punchy drums",
      params: { threshold: -18, ratio: 4, attack: 25, release: 80, knee: 3, makeup: 4, detect: 0 },
    },
    {
      name: "Heavy drums, mixed in",
      params: {
        threshold: -40,
        ratio: 10,
        attack: 1,
        release: 60,
        makeup: 16,
        mix: 35,
        detect: 0,
      },
    },
    {
      name: "Steady bass",
      params: { threshold: -24, ratio: 4, attack: 20, release: 180, knee: 6, makeup: 5 },
    },
  ],
  create: (rate) => new Compressor(compressorParams, rate),
};

const limiterParams = [
  linear("gain", "Gain", 0, 24, 0, "dB"),
  linear("ceiling", "Ceiling", -24, 0, -1, "dB"),
  log("release", "Release", 10, 1000, 100, "ms"),
];
const [LIMIT_GAIN, CEILING, LIMIT_RELEASE] = limiterParams.keys();
const LOOKAHEAD = 0.005;
const PEAK_TAPS = 12;

class Limiter extends Live {
  reduction = 0;
  private readonly size = Math.round(LOOKAHEAD * this.rate);
  readonly latency = this.size - 1 + PEAK_TAPS / 2;
  private readonly lines = [new Line(this.latency), new Line(this.latency)];
  /** Peaks between samples count too, because they come back when the sound is played. */
  private readonly between = Array.from(
    { length: 2 },
    () => new Upsampler(this.rate > 80000 ? 2 : 4, PEAK_TAPS),
  );
  /** Candidates for the lowest gain in the window, lowest first, and when each was heard. */
  private readonly lowest = new Float64Array(this.size + 1);
  private readonly heard = new Float64Array(this.size + 1);
  private first = 0;
  private count = 0;
  private now = 0;
  /** The newest gains, whose average is used, so that the gain moves in slopes and not in jumps. */
  private readonly gains = new Float64Array(this.size).fill(1);
  private sum = this.size;
  private at = 0;
  private lowered = 1;
  private lastPeak = 0;
  private release = 0;
  private readonly drive = new Ramp();
  private readonly ceiling = new Ramp();
  protected update() {
    this.release = follow(this.v[LIMIT_RELEASE], this.rate);
    // Sound is scaled so that the ceiling is 1. Moving the ceiling then never forces hard clipping.
    this.aim(this.drive, toGain(this.v[LIMIT_GAIN] - this.v[CEILING]));
    // Just under, so that rounding to 32 bits cannot end up above it.
    this.aim(this.ceiling, toGain(this.v[CEILING]) * 0.9999999);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { lines, between, lowest, heard, gains, size, latency } = this,
      ring = lowest.length;
    for (let i = from; i < to; i++) {
      const drive = this.drive.next();
      lines[0].write(l[i] * drive);
      lines[1].write(r[i] * drive);
      let peak = 0;
      for (let c = 0; c < 2; c++) {
        between[c].push(lines[c].tap(0));
        const { out } = between[c];
        for (let k = 0; k < out.length; k++) peak = Math.max(peak, Math.abs(out[k]));
      }
      // A peak between two samples concerns both.
      const need = 1 / Math.max(1, peak, this.lastPeak);
      this.lastPeak = peak;
      while (this.count && lowest[(this.first + this.count - 1) % ring] >= need) this.count--;
      const last = (this.first + this.count++) % ring;
      lowest[last] = need;
      heard[last] = this.now;
      if (heard[this.first] <= this.now - size) {
        this.first = (this.first + 1) % ring;
        this.count--;
      }
      this.now++;
      this.lowered = Math.min(lowest[this.first], this.lowered + (1 - this.lowered) * this.release);
      this.sum += this.lowered - gains[this.at];
      gains[this.at] = this.lowered;
      this.at = (this.at + 1) % size;
      const gain = Math.min(1, this.sum / size),
        ceiling = this.ceiling.next(),
        down = -toDb(gain * gain);
      if (down > this.reduction) this.reduction = down;
      l[i] = Math.max(-1, Math.min(1, lines[0].tap(latency) * gain)) * ceiling;
      r[i] = Math.max(-1, Math.min(1, lines[1].tap(latency) * gain)) * ceiling;
    }
  }
  protected clear() {
    for (const x of this.lines) x.clear();
    for (const x of this.between) x.clear();
    this.gains.fill(1);
    this.sum = this.size;
    this.lowered = 1;
    this.first = this.count = this.now = this.at = this.lastPeak = 0;
  }
}

const limiter: EffectDef = {
  id: "limiter",
  name: "Limiter",
  group: "Dynamics",
  summary: "Make it louder without going over a ceiling",
  params: limiterParams,
  presets: [
    { name: "Safety net", params: { gain: 0, ceiling: -1 } },
    { name: "Louder", params: { gain: 6, ceiling: -1, release: 120 } },
    { name: "Much louder", params: { gain: 12, ceiling: -1, release: 60 } },
  ],
  create: (rate) => new Limiter(limiterParams, rate),
};

const gateParams = [
  linear("threshold", "Threshold", -80, 0, -45, "dB"),
  linear("range", "Reduction", 0, 80, 40, "dB"),
  log("ratio", "Ratio", 1, 20, 10, ":1", 0.1),
  log("attack", "Attack", 0.1, 100, 1, "ms", 0.1),
  linear("hold", "Hold", 0, 1000, 60, "ms", 1),
  log("release", "Release", 5, 2000, 150, "ms"),
  linear("hysteresis", "Steadiness", 0, 12, 4, "dB"),
  log("key-cut", "Ignore bass below", 20, 1000, 60, "Hz"),
];
const [GATE_THRESHOLD, RANGE, GATE_RATIO, GATE_ATTACK, HOLD, GATE_RELEASE, HYSTERESIS, GATE_CUT] =
  gateParams.keys();

class Gate extends Live {
  reduction = 0;
  private readonly key = pair();
  private readonly cut = new StereoFilter();
  /** Bridges the gaps between the waves of a low note. */
  private readonly fall = follow(10, this.rate);
  private power = 0;
  private open = false;
  private left = 0;
  private gain = 0;
  private attack = 0;
  private release = 0;
  protected update() {
    const { v } = this;
    this.attack = follow(v[GATE_ATTACK], this.rate);
    this.release = follow(v[GATE_RELEASE], this.rate);
    this.cut.set(biquad("highpass", v[GATE_CUT], Math.SQRT1_2, 0, this.rate, coeffs), this.glide);
    if (this.fresh) this.gain = toGain(-v[RANGE]);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { v, key } = this,
      opens = toGain(2 * v[GATE_THRESHOLD]),
      closes = toGain(2 * (v[GATE_THRESHOLD] - v[HYSTERESIS])),
      hold = (v[HOLD] * this.rate) / 1000;
    for (let i = from; i < to; i++) {
      key[0][i - from] = l[i];
      key[1][i - from] = r[i];
    }
    this.cut.process(key[0], key[1], 0, to - from);
    let lowest = 1;
    for (let i = from; i < to; i++) {
      const a = key[0][i - from],
        b = key[1][i - from];
      this.power = Math.max(a * a, b * b, settle(this.power * (1 - this.fall)));
      if (this.power >= opens) this.open = true;
      if (this.power >= closes) this.left = hold;
      else if (this.left-- <= 0) this.open = false;
      let wanted = 1;
      if (!this.open) {
        const under = v[GATE_THRESHOLD] - toDb(this.power);
        wanted = toGain(-Math.min(v[RANGE], Math.max(0, under) * (v[GATE_RATIO] - 1)));
      }
      this.gain += (wanted - this.gain) * (wanted > this.gain ? this.attack : this.release);
      if (this.gain < lowest) lowest = this.gain;
      l[i] *= this.gain;
      r[i] *= this.gain;
    }
    this.reduction = Math.max(this.reduction, -toDb(lowest * lowest));
  }
  protected clear() {
    this.cut.reset();
    this.open = false;
    this.left = this.power = 0;
  }
}

const gate: EffectDef = {
  id: "gate",
  name: "Noise gate",
  group: "Dynamics",
  summary: "Turn down the pauses between sounds",
  params: gateParams,
  presets: [
    {
      name: "Quiet pauses in speech",
      params: { threshold: -45, range: 15, ratio: 3, attack: 2, hold: 150, release: 300 },
    },
    {
      name: "Tight drums",
      params: { threshold: -30, range: 60, ratio: 20, attack: 0.2, hold: 40, release: 80 },
    },
    {
      name: "Guitar amp hiss",
      params: { threshold: -55, range: 50, ratio: 8, attack: 1, hold: 100, release: 250 },
    },
  ],
  create: (rate) => new Gate(gateParams, rate),
};

const deesserParams = [
  log("freq", "Harsh above", 2000, 12000, 5500, "Hz"),
  linear("threshold", "Threshold", -60, 0, -30, "dB"),
  linear("range", "Most reduction", 0, 24, 8, "dB"),
  choice("mode", "Turn down", ["Harsh part only", "Whole sound"]),
  toggle("listen", "Hear only the harsh part"),
];
const [HARSH, ESS_THRESHOLD, ESS_RANGE, ESS_MODE, LISTEN] = deesserParams.keys();

class Deesser extends Live {
  reduction = 0;
  private readonly low = pair();
  private readonly high = pair();
  private readonly crossover = new Crossover();
  private readonly envelope = new Envelope();
  private readonly attack = follow(1, this.rate);
  private readonly release = follow(50, this.rate);
  private readonly whole = new Ramp();
  private readonly listen = new Ramp();
  protected update() {
    this.crossover.set(this.v[HARSH], this.rate, this.glide);
    this.aim(this.whole, this.v[ESS_MODE]);
    this.aim(this.listen, this.v[LISTEN]);
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { v, low, high } = this;
    for (let i = from; i < to; i++) {
      low[0][i - from] = l[i];
      low[1][i - from] = r[i];
    }
    this.crossover.split(low, high, to - from);
    for (let i = from; i < to; i++) {
      const k = i - from,
        a = high[0][k],
        b = high[1][k],
        over = toDb(Math.max(a * a, b * b)) - v[ESS_THRESHOLD],
        wanted = Math.min(v[ESS_RANGE], squash(over, 0.8, 6)),
        down = this.envelope.next(wanted, this.attack, this.release),
        gain = toGain(-down),
        rest = (1 + (gain - 1) * this.whole.next()) * (1 - this.listen.next());
      if (down > this.reduction) this.reduction = down;
      l[i] = low[0][k] * rest + a * gain;
      r[i] = low[1][k] * rest + b * gain;
    }
  }
  protected clear() {
    this.crossover.reset();
    this.envelope.reset();
  }
}

const deesser: EffectDef = {
  id: "deesser",
  name: "De-esser",
  group: "Dynamics",
  summary: "Soften sharp S sounds in a voice",
  params: deesserParams,
  presets: [
    { name: "Low voice", params: { freq: 4500, threshold: -32, range: 7 } },
    { name: "High voice", params: { freq: 6500, threshold: -32, range: 7 } },
    { name: "Harsh cymbals", params: { freq: 7500, threshold: -28, range: 5 } },
  ],
  create: (rate) => new Deesser(deesserParams, rate),
};

const BANDS = [
  { id: "low", name: "Low", attack: 30, release: 200 },
  { id: "mid", name: "Middle", attack: 15, release: 150 },
  { id: "high", name: "High", attack: 5, release: 100 },
];
const PER_BAND = 5;
const multibandParams = [
  log("low-split", "Low to middle", 40, 1000, 200, "Hz"),
  log("high-split", "Middle to high", 1000, 12000, 3500, "Hz"),
  ...BANDS.flatMap(({ id, name, attack, release }) => [
    linear(`${id}-threshold`, `${name} threshold`, -60, 0, -20, "dB"),
    log(`${id}-ratio`, `${name} ratio`, 1, 20, 2, ":1", 0.1),
    log(`${id}-attack`, `${name} attack`, 0.1, 200, attack, "ms", 0.1),
    log(`${id}-release`, `${name} release`, 10, 2000, release, "ms"),
    linear(`${id}-gain`, `${name} gain`, -24, 24, 0, "dB"),
  ]),
  percent("mix", "Mix", 100),
];
const [LOW_SPLIT, HIGH_SPLIT, FIRST_BAND] = multibandParams.keys();
const BAND_MIX = multibandParams.length - 1;

class Multiband extends Live {
  reduction = 0;
  private readonly crossovers = [new Crossover(), new Crossover()];
  /** The low band misses the second split, so it gets the same shift in timing here. */
  private readonly align = new StereoFilter();
  private readonly bands = BANDS.map(() => ({
    sound: pair(),
    envelope: new Envelope(),
    makeup: new Ramp(),
    attack: 0,
    release: 0,
    power: 0,
  }));
  private readonly average = follow(5, this.rate);
  protected update() {
    const { v, rate, bands } = this;
    this.crossovers[0].set(v[LOW_SPLIT], rate, this.glide);
    this.crossovers[1].set(v[HIGH_SPLIT], rate, this.glide);
    this.align.set(biquad("allpass", v[HIGH_SPLIT], Math.SQRT1_2, 0, rate, coeffs), this.glide);
    for (let b = 0; b < bands.length; b++) {
      const at = FIRST_BAND + b * PER_BAND;
      bands[b].attack = follow(v[at + 2], rate);
      bands[b].release = follow(v[at + 3], rate);
      this.aim(bands[b].makeup, toGain(v[at + 4]));
    }
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { v, bands, crossovers } = this,
      n = to - from,
      mix = v[BAND_MIX] / 100,
      [low, mid, high] = bands;
    for (let i = 0; i < n; i++) {
      low.sound[0][i] = l[from + i];
      low.sound[1][i] = r[from + i];
      l[from + i] = r[from + i] = 0;
    }
    crossovers[0].split(low.sound, mid.sound, n);
    crossovers[1].split(mid.sound, high.sound, n);
    this.align.process(low.sound[0], low.sound[1], 0, n);
    for (let b = 0; b < bands.length; b++) {
      const band = bands[b],
        [left, right] = band.sound,
        at = FIRST_BAND + b * PER_BAND,
        threshold = v[at],
        slope = 1 - 1 / v[at + 1];
      for (let i = 0; i < n; i++) {
        const x = left[i],
          y = right[i];
        band.power = settle(band.power + (Math.max(x * x, y * y) - band.power) * this.average);
        const wanted = squash(toDb(band.power) - threshold, slope, 6),
          down = band.envelope.next(wanted, band.attack, band.release),
          // Mixing with the split sound, not the original, keeps both in step.
          gain = 1 + (toGain(-down) * band.makeup.next() - 1) * mix;
        if (down > this.reduction) this.reduction = down;
        l[from + i] += x * gain;
        r[from + i] += y * gain;
      }
    }
  }
  protected clear() {
    for (const c of this.crossovers) c.reset();
    this.align.reset();
    for (const b of this.bands) {
      b.envelope.reset();
      b.power = 0;
    }
  }
}

const multiband: EffectDef = {
  id: "multiband",
  name: "Multiband compressor",
  group: "Dynamics",
  summary: "Even out lows, middle and highs separately",
  params: multibandParams,
  presets: [
    {
      name: "Polish a mix",
      params: {
        "low-threshold": -24,
        "low-ratio": 2,
        "low-gain": 1,
        "mid-threshold": -24,
        "mid-ratio": 1.6,
        "mid-gain": 1,
        "high-threshold": -30,
        "high-ratio": 1.8,
        "high-gain": 1.5,
      },
    },
    {
      name: "Podcast voice",
      params: {
        "low-split": 180,
        "high-split": 4500,
        "low-threshold": -28,
        "low-ratio": 3,
        "low-gain": 2,
        "mid-threshold": -26,
        "mid-ratio": 3,
        "mid-gain": 4,
        "high-threshold": -34,
        "high-ratio": 4,
        "high-gain": 3,
      },
    },
    {
      name: "Tame boomy bass",
      params: {
        "low-split": 150,
        "low-threshold": -28,
        "low-ratio": 5,
        "mid-ratio": 1,
        "high-ratio": 1,
      },
    },
  ],
  create: (rate) => new Multiband(multibandParams, rate),
};

export const dynamicsEffects = [compressor, multiband, limiter, gate, deesser];
