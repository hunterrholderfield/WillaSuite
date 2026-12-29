/** The parts that effects are built from. Everything is allocated up front, never while sound plays. */
import { clamp, type Params } from "../../model/types";
import type { ParamSpec, Processor } from "../types";

type Unit = ParamSpec["unit"];
export const linear = (
  id: string,
  label: string,
  min: number,
  max: number,
  value: number,
  unit: Unit = "",
  step = 0.1,
): ParamSpec => ({ id, label, min, max, default: value, unit, step });
export const log = (
  id: string,
  label: string,
  min: number,
  max: number,
  value: number,
  unit: Unit,
  step = 1,
): ParamSpec => ({ id, label, min, max, default: value, unit, step, scale: "log" });
export const percent = (id: string, label: string, value: number, min = 0, max = 100): ParamSpec =>
  linear(id, label, min, max, value, "%", 1);
export const choice = (id: string, label: string, options: string[], value = 0): ParamSpec => ({
  id,
  label,
  min: 0,
  max: options.length - 1,
  default: value,
  step: 1,
  options,
});
export const toggle = (id: string, label: string, value = 0) =>
  choice(id, label, ["Off", "On"], value);

const safeValue = (spec: ParamSpec, params: Params): number => {
  const given = params[spec.id],
    value = Number.isFinite(given) ? clamp(given, spec.min, spec.max) : spec.default;
  return spec.options ? Math.round(value) : value;
};
/** Every value in the order of `specs`, made safe to use. */
export const valuesOf = (specs: ParamSpec[], params: Params): number[] =>
  specs.map((s) => safeValue(s, params));

/** Values are updated once per this many samples, on a grid that does not depend on the block size. */
export const STEP = 16;
/** Steps to fade out, and again to fade in, around a change that cannot be made gradually. */
const FADE_STEPS = 8;
/** How long values take to follow a change, in seconds. */
const GLIDE = 0.01;
/** The same for values that move sound in time, because the pitch bends while they change. */
const SLOW_GLIDE = 0.15;

/** Moves in a straight line from one step to the next. */
export class Ramp {
  value = 0;
  goal = 0;
  private slope = 0;
  aim(goal: number, jump: boolean) {
    this.value = jump ? goal : this.goal;
    this.slope = (goal - this.value) / STEP;
    this.goal = goal;
  }
  next() {
    this.value += this.slope;
    return this.value;
  }
}

/** Handles values, smoothing and bad input, so that each effect only holds its own sound. */
export abstract class Live implements Processor {
  latency?: number;
  reduction?: number;
  /** Current values, in the order of the specs. On/off switches glide between 0 and 1 like the rest. */
  protected readonly v: Float64Array;
  protected readonly target: Float64Array;
  /** True until the first step after a start or reset, while values may jump. */
  protected fresh = true;
  private readonly pace: number;
  private readonly slowPace: number;
  /** Where values are on the slider's scale. */
  private readonly place: Float64Array;
  /** Fades the sound out and in around changes of choices. */
  private readonly cover = new Ramp();
  private gridAt = 0;
  private moving = true;

  constructor(
    private readonly specs: ParamSpec[],
    protected readonly rate: number,
    /** The one value that must change slowly, if any. */
    private readonly slow = -1,
  ) {
    this.target = Float64Array.from(specs, (s) => s.default);
    this.v = this.target.slice();
    this.place = new Float64Array(specs.length);
    this.pace = 1 - Math.exp(-STEP / (GLIDE * rate));
    this.slowPace = 1 - Math.exp(-STEP / (SLOW_GLIDE * rate));
    this.jump();
  }

  /** Called when values in `v` changed, and once more after they settle. */
  protected abstract update(): void;
  /** Called at every step, for things that move by themselves. */
  protected step() {}
  /** Changes samples `from` up to `to`, at most STEP of them. */
  protected abstract render(l: Float32Array, r: Float32Array, from: number, to: number): void;
  /** Empties delay lines, filters and so on. */
  protected abstract clear(): void;

  set(params: Params) {
    for (let i = 0; i < this.specs.length; i++) this.target[i] = safeValue(this.specs[i], params);
    if (this.fresh) this.jump();
    this.moving = true;
  }

  reset() {
    this.clear();
    this.jump();
    this.gridAt = 0;
    this.fresh = this.moving = true;
    if (this.reduction !== undefined) this.reduction = 0;
  }

  process(left: Float32Array, right: Float32Array, n: number) {
    if (this.reduction !== undefined) this.reduction = 0;
    for (let i = 0; i < n; i++) {
      left[i] = Number.isFinite(left[i]) ? clamp(left[i], -1000, 1000) : 0;
      right[i] = Number.isFinite(right[i]) ? clamp(right[i], -1000, 1000) : 0;
    }
    for (let from = 0; from < n; ) {
      if (this.gridAt === 0) this.advance();
      const to = Math.min(n, from + STEP - this.gridAt);
      this.render(left, right, from, to);
      if (this.cover.goal < 1 || this.cover.value < 1)
        for (let i = from; i < to; i++) {
          const gain = clamp(this.cover.next(), 0, 1);
          left[i] *= gain;
          right[i] *= gain;
        }
      this.gridAt = (this.gridAt + to - from) % STEP;
      from = to;
    }
  }

  /** How many samples filters take to change: the same as everything else, or none at first. */
  protected get glide() {
    return this.fresh ? 0 : STEP;
  }
  protected aim(ramp: Ramp, goal: number) {
    ramp.aim(goal, this.fresh);
  }

  private jump() {
    for (let i = 0; i < this.specs.length; i++) {
      this.v[i] = this.target[i];
      this.place[i] = this.placeOf(i);
    }
    this.cover.aim(1, true);
  }

  private placeOf(i: number) {
    return this.specs[i].scale === "log" ? Math.log(this.target[i]) : this.target[i];
  }

  private advance() {
    if (this.moving) {
      let moved = false,
        waiting = false;
      for (let i = 0; i < this.specs.length; i++) {
        if (this.v[i] === this.target[i]) continue;
        const spec = this.specs[i],
          log = spec.scale === "log";
        if (spec.options && spec.options.length > 2) {
          // There is nothing between two choices, so they change while the effect is silent.
          if (this.cover.goal > 0) waiting = true;
          else {
            this.v[i] = this.target[i];
            moved = true;
          }
          continue;
        }
        const goal = this.placeOf(i),
          range = log ? Math.log(spec.max / spec.min) : spec.max - spec.min;
        this.place[i] += (goal - this.place[i]) * (i === this.slow ? this.slowPace : this.pace);
        if (Math.abs(goal - this.place[i]) < range * 1e-4) {
          this.place[i] = goal;
          this.v[i] = this.target[i];
        } else this.v[i] = log ? Math.exp(this.place[i]) : this.place[i];
        moved = true;
      }
      const fade = this.cover.goal + (waiting ? -1 : 1) / FADE_STEPS;
      this.cover.aim(clamp(fade, 0, 1), false);
      this.update();
      this.moving = moved || waiting || this.cover.value < 1;
    }
    this.step();
    this.fresh = false;
  }
}

/** Part of a low-frequency wave's cycle, from -1 to 1. */
export const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles);
/** How far a one-pole filter moves per sample to follow a change in `ms`. */
export const follow = (ms: number, rate: number) =>
  1 - Math.exp(-1000 / (Math.max(ms, 0.01) * rate));
/** Keeps feedback loops away from extremely small numbers, which are very slow to compute with. */
export const settle = (x: number) => (x < 1e-15 && x > -1e-15 ? 0 : x);
/** For echoes and reverb: the dry sound stays full up to 50%, and is gone at 100%. */
export const dryGain = (mix: number) => Math.min(1, 2 - mix / 50);
export const wetGain = (mix: number) => Math.min(1, mix / 50);

/** Remembers the newest samples. A delay of 0 is the sample written last. */
export class Line {
  private readonly data: Float32Array;
  private readonly mask: number;
  private at = 0;
  constructor(longest: number) {
    const size = 2 ** Math.ceil(Math.log2(longest + 4));
    this.data = new Float32Array(size);
    this.mask = size - 1;
  }
  write(x: number) {
    this.at = (this.at + 1) & this.mask;
    this.data[this.at] = x;
  }
  tap(delay: number) {
    return this.data[(this.at - delay) & this.mask];
  }
  /** Reads between samples on a smooth curve. `delay` must be at least 1. */
  read(delay: number) {
    const { data, mask } = this,
      pos = this.at - delay,
      i = Math.floor(pos),
      t = pos - i,
      a = data[(i - 1) & mask],
      b = data[i & mask],
      c = data[(i + 1) & mask],
      d = data[(i + 2) & mask],
      slope = (c - a) / 2,
      bend = a - 2.5 * b + 2 * c - d / 2;
    return (((d - a) / 2 + 1.5 * (b - c)) * t + bend) * t * t + slope * t + b;
  }
  clear() {
    this.data.fill(0);
    this.at = 0;
  }
}

/** How long a change from one delay to another takes, in seconds. */
const SWITCH_TIME = 0.03;
/** Reads a line at a place that can jump: the new place fades in while the old one fades out. */
export class Reader {
  private from = 0;
  private to = 0;
  private fade = 1;
  private readonly speed: number;
  constructor(rate: number) {
    this.speed = 1 / (SWITCH_TIME * rate);
  }
  /** Call at every step, so that a change that came during a fade is picked up after it. */
  aim(delay: number, jump: boolean) {
    if (jump) this.from = this.to = delay;
    else if (this.fade >= 1 && delay !== this.to) {
      this.from = this.to;
      this.to = delay;
      this.fade = 0;
    }
  }
  /** `newer` is how many samples to stay in front of the delay. */
  read(line: Line, newer = 0) {
    const now = line.tap(this.to - newer);
    return this.fade < 1 ? now * this.fade + line.tap(this.from - newer) * (1 - this.fade) : now;
  }
  next() {
    this.fade = Math.min(1, this.fade + this.speed);
  }
  clear() {
    this.fade = 1;
  }
}

const bessel = (x: number) => {
  let sum = 1,
    term = 1;
  for (let k = 1; k < 30; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
};
/** A low-pass at half the original rate, for `factor` times that rate and `taps` original samples long. */
const kernel = (factor: number, taps: number) => {
  const half = (factor * taps) / 2,
    beta = 7.5;
  return Float64Array.from({ length: factor * taps + 1 }, (_, i) => {
    const x = ((i - half) / factor) * Math.PI,
      window = bessel(beta * Math.sqrt(1 - ((i - half) / half) ** 2)) / bessel(beta);
    return (i === half ? 1 : Math.sin(x) / x) * window;
  });
};

/** Fills in samples between samples. `taps` must be even; the result is `taps / 2` samples late. */
export class Upsampler {
  /** The result: `factor` samples, the first of which is an original one. */
  readonly out: Float64Array;
  private readonly phases: Float64Array[];
  /** Every sample is stored twice, so that the newest ones are always in one piece. */
  private readonly past: Float64Array;
  private at = 0;
  constructor(
    private readonly factor: number,
    private readonly taps: number,
  ) {
    const all = kernel(factor, taps);
    this.out = new Float64Array(factor);
    this.past = new Float64Array(taps * 2);
    this.phases = Array.from({ length: factor }, (_, p) => {
      const phase = Float64Array.from({ length: taps }, (_, k) => all[k * factor + p]),
        sum = phase.reduce((a, b) => a + b);
      return phase.map((x) => x / sum);
    });
  }
  push(x: number) {
    const { past, taps, out } = this;
    this.at = (this.at || taps) - 1;
    past[this.at] = past[this.at + taps] = settle(x);
    out[0] = past[this.at + taps / 2];
    for (let p = 1; p < this.factor; p++) {
      const phase = this.phases[p];
      let sum = 0;
      for (let k = 0; k < taps; k++) sum += phase[k] * past[this.at + k];
      out[p] = sum;
    }
  }
  clear() {
    this.past.fill(0);
    this.out.fill(0);
    this.at = 0;
  }
}

/** The way back: removes what the original rate cannot hold and keeps one sample in `factor`. */
export class Downsampler {
  private readonly half: Float64Array;
  private readonly past: Float64Array;
  private readonly size: number;
  private at = 0;
  constructor(
    private readonly factor: number,
    taps: number,
  ) {
    const all = kernel(factor, taps);
    this.size = all.length;
    this.half = all.slice(0, (this.size + 1) / 2).map((x) => x / factor);
    this.past = new Float64Array(this.size * 2);
  }
  /** Takes `factor` samples. The result is `taps / 2` original samples late. */
  push(x: Float64Array) {
    const { past, half, size } = this,
      middle = half.length - 1;
    let sum = 0;
    for (let i = 0; i < this.factor; i++) {
      this.at = (this.at || size) - 1;
      past[this.at] = past[this.at + size] = x[i];
      if (i) continue;
      const first = this.at,
        last = first + size - 1;
      sum = half[middle] * past[first + middle];
      for (let k = 0; k < middle; k++) sum += half[k] * (past[first + k] + past[last - k]);
    }
    return sum;
  }
  clear() {
    this.past.fill(0);
    this.at = 0;
  }
}
