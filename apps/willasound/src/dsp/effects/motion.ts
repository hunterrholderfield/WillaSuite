/** Effects that move by themselves: chorus, flanger, phaser and tremolo. */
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
  sine,
  valuesOf,
} from "./core";

const chorusParams = [
  log("rate", "Speed", 0.05, 8, 0.7, "Hz", 0.01),
  percent("depth", "Depth", 50),
  linear("delay", "Delay", 5, 40, 14, "ms"),
  percent("width", "Width", 100),
  percent("mix", "Mix", 45),
];
const [RATE, DEPTH, DELAY, WIDTH, MIX] = chorusParams.keys();
const VOICES = 3;

class Chorus extends Live {
  private readonly lines = [new Line(this.rate * 0.06), new Line(this.rate * 0.06)];
  /** Where each voice reads: left voices, then right ones. */
  private readonly places = Array.from({ length: VOICES * 2 }, () => new Ramp());
  private readonly width = new Ramp();
  private readonly mix = new Ramp();
  private phase = 0;
  protected update() {
    this.aim(this.width, this.v[WIDTH] / 100);
    this.aim(this.mix, this.v[MIX] / 100);
  }
  protected step() {
    const { v, rate, places } = this,
      // Fast movement is made smaller, or the pitch would wobble more and more.
      depth = (v[DEPTH] / 100) * Math.min(0.0045, 0.03 / (2 * Math.PI * v[RATE]));
    this.phase = (this.phase + (v[RATE] * STEP) / rate) % 1;
    for (let i = 0; i < places.length; i++) {
      const voice = i % VOICES,
        side = i < VOICES ? 0 : 0.25,
        wave = sine(this.phase + voice / VOICES + side);
      this.aim(places[i], (v[DELAY] / 1000 + voice * 0.0031 + depth * wave) * rate);
    }
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { lines, places } = this;
    for (let i = from; i < to; i++) {
      lines[0].write(l[i]);
      lines[1].write(r[i]);
      let a = 0,
        b = 0;
      for (let k = 0; k < VOICES; k++) {
        a += lines[0].read(places[k].next());
        b += lines[1].read(places[k + VOICES].next());
      }
      const mid = (a + b) / 2,
        side = ((a - b) / 2) * this.width.next(),
        mix = this.mix.next(),
        wet = mix / Math.sqrt(VOICES);
      l[i] = l[i] * (1 - mix) + (mid + side) * wet;
      r[i] = r[i] * (1 - mix) + (mid - side) * wet;
    }
  }
  protected clear() {
    for (const x of this.lines) x.clear();
    this.phase = 0;
  }
}

const chorus: EffectDef = {
  id: "chorus",
  name: "Chorus",
  group: "Color",
  summary: "Make one voice or instrument sound like several",
  params: chorusParams,
  presets: [
    { name: "Wide guitar", params: { rate: 0.6, depth: 55, mix: 45 } },
    { name: "Doubled voice", params: { rate: 0.35, depth: 35, delay: 24, mix: 30 } },
    { name: "Seasick", params: { rate: 2.5, depth: 100, delay: 10, mix: 60 } },
  ],
  create: (rate) => new Chorus(chorusParams, rate, DELAY),
  tail: () => 0.06,
};

const flangerParams = [
  log("rate", "Speed", 0.02, 10, 0.25, "Hz", 0.01),
  percent("depth", "Depth", 70),
  linear("delay", "Delay", 0.1, 10, 1, "ms"),
  percent("feedback", "Feedback", 45, -95, 95),
  percent("width", "Width", 50),
  percent("mix", "Mix", 50),
];
const [F_RATE, F_DEPTH, F_DELAY, F_FEEDBACK, F_WIDTH, F_MIX] = flangerParams.keys();

class Flanger extends Live {
  private readonly lines = [new Line(this.rate * 0.02), new Line(this.rate * 0.02)];
  private readonly places = [new Ramp(), new Ramp()];
  private readonly feedback = new Ramp();
  private readonly mix = new Ramp();
  private phase = 0;
  protected update() {
    this.aim(this.feedback, this.v[F_FEEDBACK] / 100);
    this.aim(this.mix, this.v[F_MIX] / 100);
  }
  protected step() {
    const { v, rate } = this,
      depth = (v[F_DEPTH] / 100) * Math.min(0.005, 0.04 / (2 * Math.PI * v[F_RATE]));
    this.phase = (this.phase + (v[F_RATE] * STEP) / rate) % 1;
    for (let c = 0; c < 2; c++) {
      const wave = 0.5 - 0.5 * sine(this.phase + 0.25 + (c * v[F_WIDTH]) / 200);
      // One less, because the line is read before the new sample goes in.
      this.aim(this.places[c], Math.max(1, (v[F_DELAY] / 1000 + depth * wave) * rate - 1));
    }
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { lines, places } = this;
    for (let i = from; i < to; i++) {
      const a = lines[0].read(places[0].next()),
        b = lines[1].read(places[1].next()),
        feedback = this.feedback.next(),
        mix = this.mix.next();
      lines[0].write(settle(l[i] + a * feedback));
      lines[1].write(settle(r[i] + b * feedback));
      l[i] += (a - l[i]) * mix;
      r[i] += (b - r[i]) * mix;
    }
  }
  protected clear() {
    for (const x of this.lines) x.clear();
    this.phase = 0;
  }
}

const flanger: EffectDef = {
  id: "flanger",
  name: "Flanger",
  group: "Color",
  summary: "A sweeping, jet-like swirl",
  params: flangerParams,
  presets: [
    { name: "Slow jet", params: { rate: 0.1, depth: 90, feedback: 70 } },
    { name: "Light shimmer", params: { rate: 0.4, depth: 40, feedback: 15, mix: 30 } },
    { name: "Hollow", params: { rate: 0.2, depth: 60, feedback: -75 } },
  ],
  create: (rate) => new Flanger(flangerParams, rate, F_DELAY),
  tail: (params) => {
    const loop = Math.abs(valuesOf(flangerParams, params)[F_FEEDBACK]) / 100;
    return 0.015 * (1 + (loop ? -3 / Math.log10(loop) : 0));
  },
};

const STAGES = [4, 6, 8, 12];
const phaserParams = [
  log("rate", "Speed", 0.02, 10, 0.4, "Hz", 0.01),
  percent("depth", "Depth", 70),
  log("center", "Center", 100, 5000, 800, "Hz"),
  choice("stages", "Stages", STAGES.map(String), 1),
  percent("feedback", "Feedback", 40, 0, 95),
  percent("width", "Width", 50),
  percent("mix", "Mix", 50),
];
const [P_RATE, P_DEPTH, P_CENTER, P_STAGES, P_FEEDBACK, P_WIDTH, P_MIX] = phaserParams.keys();

class Phaser extends Live {
  /** What each stage remembers: twelve for the left, then twelve for the right. */
  private readonly memory = new Float64Array(24);
  private readonly shift = [new Ramp(), new Ramp()];
  private readonly last = [0, 0];
  private readonly feedback = new Ramp();
  private readonly mix = new Ramp();
  private phase = 0;
  protected update() {
    this.aim(this.feedback, this.v[P_FEEDBACK] / 100);
    this.aim(this.mix, this.v[P_MIX] / 100);
  }
  protected step() {
    const { v, rate } = this;
    this.phase = (this.phase + (v[P_RATE] * STEP) / rate) % 1;
    for (let c = 0; c < 2; c++) {
      // Up to two octaves each way.
      const octaves = (2 * v[P_DEPTH] * sine(this.phase + (c * v[P_WIDTH]) / 200)) / 100,
        t = Math.tan((Math.PI * Math.min(v[P_CENTER] * 2 ** octaves, rate * 0.45)) / rate);
      this.aim(this.shift[c], (t - 1) / (t + 1));
    }
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    const { memory, last } = this,
      stages = STAGES[this.v[P_STAGES]];
    for (let i = from; i < to; i++) {
      const feedback = this.feedback.next(),
        mix = this.mix.next();
      for (let c = 0; c < 2; c++) {
        const side = c ? r : l,
          k = this.shift[c].next();
        let x = side[i] + last[c] * feedback;
        for (let s = c * 12; s < c * 12 + stages; s++) {
          const y = k * x + memory[s];
          memory[s] = settle(x - k * y);
          x = y;
        }
        last[c] = settle(x);
        side[i] += (x - side[i]) * mix;
      }
    }
  }
  protected clear() {
    this.memory.fill(0);
    this.last.fill(0);
    this.phase = 0;
  }
}

const phaser: EffectDef = {
  id: "phaser",
  name: "Phaser",
  group: "Color",
  summary: "Moving notches for a soft swirl",
  params: phaserParams,
  presets: [
    { name: "Slow swirl", params: { rate: 0.15, depth: 80, feedback: 35 } },
    { name: "Electric piano", params: { rate: 0.8, depth: 50, stages: 0, feedback: 20, mix: 45 } },
    { name: "Deep space", params: { rate: 0.06, depth: 100, stages: 3, feedback: 75, width: 100 } },
  ],
  create: (rate) => new Phaser(phaserParams, rate),
  tail: () => 0.1,
};

const tremoloParams = [
  log("rate", "Speed", 0.05, 20, 5, "Hz", 0.01),
  percent("depth", "Depth", 50),
  choice("mode", "Move", ["Volume", "Left and right"]),
  choice("shape", "Shape", ["Smooth", "Triangle", "Square"]),
];
const [T_RATE, T_DEPTH, T_MODE, T_SHAPE] = tremoloParams.keys();

class Tremolo extends Live {
  private readonly wave = new Ramp();
  private readonly depth = new Ramp();
  private readonly mode = new Ramp();
  /** Takes the clicks off the corners of the square wave. */
  private readonly soften = follow(1.5, this.rate);
  private soft = 0;
  private phase = 0;
  protected update() {
    this.aim(this.depth, this.v[T_DEPTH] / 100);
    this.aim(this.mode, this.v[T_MODE]);
  }
  protected step() {
    this.phase = (this.phase + (this.v[T_RATE] * STEP) / this.rate) % 1;
    const wave = sine(this.phase),
      shape = this.v[T_SHAPE];
    this.aim(
      this.wave,
      shape === 0 ? wave : shape === 1 ? (2 / Math.PI) * Math.asin(wave) : Math.sign(wave),
    );
    if (this.fresh) this.soft = this.wave.goal;
  }
  protected render(l: Float32Array, r: Float32Array, from: number, to: number) {
    for (let i = from; i < to; i++) {
      this.soft += (this.wave.next() - this.soft) * this.soften;
      const depth = this.depth.next(),
        mode = this.mode.next(),
        volume = 1 - (depth * (1 - this.soft)) / 2,
        // Moves along a quarter circle, so that the loudness stays the same.
        angle = (Math.PI / 4) * (1 + depth * this.soft);
      l[i] *= volume + (Math.SQRT2 * Math.cos(angle) - volume) * mode;
      r[i] *= volume + (Math.SQRT2 * Math.sin(angle) - volume) * mode;
    }
  }
  protected clear() {
    this.phase = 0;
  }
}

const tremolo: EffectDef = {
  id: "tremolo",
  name: "Tremolo and auto-pan",
  group: "Color",
  summary: "Pulse the volume, or move from side to side",
  params: tremoloParams,
  presets: [
    { name: "Vintage amp", params: { rate: 5.5, depth: 45, mode: 0, shape: 0 } },
    { name: "Slow side to side", params: { rate: 0.25, depth: 70, mode: 1, shape: 0 } },
    { name: "Chopper", params: { rate: 8, depth: 100, mode: 0, shape: 2 } },
  ],
  create: (rate) => new Tremolo(tremoloParams, rate),
};

export const motionEffects = [chorus, flanger, phaser, tremolo];
