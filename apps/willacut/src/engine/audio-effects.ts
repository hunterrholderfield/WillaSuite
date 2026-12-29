import type { EffectDef, ParamDef } from "../core/effects";
import { sample } from "../core/time";
import type { Animated, Effect } from "../core/types";

const db = (key: string, label: string, range = 18): ParamDef => ({
  key,
  label,
  type: "number",
  default: 0,
  min: -range,
  max: range,
  step: 0.5,
  unit: "dB",
});
const percent = (key: string, label: string, value: number, max = 100): ParamDef => ({
  key,
  label,
  type: "number",
  default: value,
  min: 0,
  max,
  step: 1,
  unit: "%",
});
const hertz = (key: string, label: string, value: number, min: number, max: number): ParamDef => ({
  key,
  label,
  type: "number",
  default: value,
  min,
  max,
  step: 10,
  unit: "Hz",
});

export const AUDIO_EFFECTS: EffectDef[] = [
  {
    id: "voice",
    label: "Voice clarity",
    group: "Voice",
    hint: "Cuts rumble and boxiness, lifts the words and evens out the level.",
    params: [percent("amount", "Amount", 60)],
  },
  {
    id: "eq",
    label: "Equalizer",
    group: "Tone",
    hint: "Turns low, middle and high sounds up or down.",
    params: [
      db("low", "Low"),
      db("mid", "Middle"),
      hertz("midFreq", "Middle frequency", 1000, 200, 8000),
      db("high", "High"),
    ],
  },
  {
    id: "highpass",
    label: "Low cut",
    group: "Tone",
    hint: "Removes rumble and wind below a frequency.",
    params: [hertz("freq", "Frequency", 100, 20, 2000)],
  },
  {
    id: "lowpass",
    label: "High cut",
    group: "Tone",
    hint: "Removes hiss above a frequency, or muffles the sound.",
    params: [hertz("freq", "Frequency", 8000, 200, 20000)],
  },
  {
    id: "compressor",
    label: "Compressor",
    group: "Level",
    hint: "Turns loud moments down so that everything is easier to hear.",
    params: [
      {
        key: "threshold",
        label: "Threshold",
        type: "number",
        default: -24,
        min: -60,
        max: 0,
        step: 1,
        unit: "dB",
      },
      {
        key: "ratio",
        label: "Ratio",
        type: "number",
        default: 4,
        min: 1,
        max: 20,
        step: 0.5,
        unit: ":1",
      },
      {
        key: "attack",
        label: "Attack",
        type: "number",
        default: 5,
        min: 0,
        max: 200,
        step: 1,
        unit: "ms",
      },
      {
        key: "release",
        label: "Release",
        type: "number",
        default: 200,
        min: 10,
        max: 1000,
        step: 10,
        unit: "ms",
      },
      { ...db("makeup", "Makeup gain"), min: 0, max: 24, default: 6 },
    ],
  },
  {
    id: "reverb",
    label: "Reverb",
    group: "Space",
    hint: "Places the sound in a room.",
    params: [
      {
        key: "space",
        label: "Space",
        type: "choice",
        default: "room",
        options: [
          ["booth", "Small room"],
          ["room", "Room"],
          ["hall", "Hall"],
          ["church", "Church"],
        ],
      },
      percent("mix", "Mix", 25),
      hertz("tone", "Brightness", 6000, 500, 16000),
    ],
  },
  {
    id: "echo",
    label: "Echo",
    group: "Space",
    hint: "Repeats the sound, a little softer each time.",
    params: [
      {
        key: "time",
        label: "Time",
        type: "number",
        default: 300,
        min: 20,
        max: 1000,
        step: 10,
        unit: "ms",
      },
      percent("repeats", "Repeats", 35, 80),
      percent("mix", "Mix", 30),
    ],
  },
  {
    id: "channels",
    label: "Channels",
    group: "Level",
    hint: "Fixes sound that is only on one side.",
    params: [
      {
        key: "use",
        label: "Use",
        type: "choice",
        default: "left",
        options: [
          ["left", "Left on both sides"],
          ["right", "Right on both sides"],
          ["mono", "Mix to both sides"],
          ["swap", "Swap left and right"],
        ],
      },
    ],
  },
];

/** Seconds each kind of space rings. */
const SPACES: Record<string, number> = { booth: 0.4, room: 1, hall: 2.4, church: 5 };

/** A knob of a sound node, driven by a number that changes over the clip. */
export interface Knob {
  param: AudioParam;
  /** The value `t` frames into the clip. */
  at: (t: number) => number;
  moving: () => boolean;
}

export interface EffectNodes {
  input: AudioNode;
  output: AudioNode;
  knobs: Knob[];
}

export const gainOf = (decibels: number) => (decibels <= -60 ? 0 : 10 ** (decibels / 20));

const number = (e: Effect, key: string): Animated => {
  const p = e.params[key];
  if (p && typeof p !== "string") return p;
  const def = AUDIO_EFFECTS.find((d) => d.id === e.type)?.params.find((d) => d.key === key);
  return { value: typeof def?.default === "number" ? def.default : 0, keys: [] };
};
const choice = (e: Effect, key: string) => {
  const p = e.params[key];
  return typeof p === "string" ? p : "";
};
/** The largest value a number reaches. */
const peak = (a: Animated) => Math.max(a.keys.length ? 0 : a.value, ...a.keys.map((k) => k.v));

/** Browsers delay sound this long inside a DynamicsCompressorNode, to see peaks coming. */
const COMPRESSOR_DELAY = 0.006;
const hasCompressor = (e: Effect) => e.type === "compressor" || e.type === "voice";
const on = (effects: Effect[]) => effects.filter((e) => e.enabled);

/** Seconds that effects delay the sound. */
export const effectsDelay = (effects: Effect[]) =>
  on(effects).filter(hasCompressor).length * COMPRESSOR_DELAY;

/** Seconds until effects have gone quiet, and equally until they have forgotten earlier sound. */
export function effectsTail(effects: Effect[]): number {
  let tail = 0;
  for (const e of on(effects)) {
    if (e.type === "reverb") tail += SPACES[choice(e, "space")] ?? SPACES.room;
    else if (e.type === "echo") {
      const repeats = Math.min(0.8, peak(number(e, "repeats")) / 100);
      const count = repeats > 0.001 ? Math.log(3e-5) / Math.log(repeats) : 1;
      tail += (peak(number(e, "time")) / 1000) * (1 + count);
    } else if (hasCompressor(e)) tail += 3;
    else if (e.type !== "channels") tail += 0.5;
  }
  return tail;
}

const impulses = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

/** Decaying noise. The seed is fixed, so that a preview and its export sound the same. */
function impulse(ctx: BaseAudioContext, space: string): AudioBuffer {
  const made = impulses.get(ctx) ?? new Map<string, AudioBuffer>();
  impulses.set(ctx, made);
  const known = made.get(space);
  if (known) return known;
  const seconds = SPACES[space] ?? SPACES.room;
  const n = Math.round(seconds * ctx.sampleRate);
  const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return seed / 2 ** 31;
  };
  const early = Math.round(0.008 * ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    // Down 60 dB at three quarters of its length, then to nothing at the end.
    for (let i = 0; i < n; i++) {
      const t = i / n;
      data[i] = random() * 10 ** (-4 * t) * Math.min(1, i / early) * (1 - t);
    }
  }
  made.set(space, buffer);
  return buffer;
}

/** `now` gives the effect as it is at the moment, so that its numbers can change without new nodes. */
function build(ctx: BaseAudioContext, now: () => Effect): EffectNodes | null {
  const knobs: Knob[] = [];
  const turn = (param: AudioParam, key: string, map: (v: number) => number) => {
    const at = (t: number) => {
      const v = map(sample(number(now(), key), t));
      return Math.min(param.maxValue, Math.max(param.minValue, v));
    };
    param.value = at(0);
    knobs.push({ param, at, moving: () => number(now(), key).keys.length > 1 });
  };
  const filter = (type: BiquadFilterType, frequency: number, q = 0, gain = 0) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    node.gain.value = gain;
    return node;
  };
  const chain = (...nodes: AudioNode[]): EffectNodes => {
    for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
    return { input: nodes[0], output: nodes[nodes.length - 1], knobs };
  };
  const self = (v: number) => v;
  const share = (v: number) => v / 100;
  /** `wet` nodes beside the untouched sound, blended with the `mix` number. */
  const beside = (wetIn: AudioNode, wetOut: AudioNode): EffectNodes => {
    const input = ctx.createGain();
    const output = ctx.createGain();
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    input.connect(dry).connect(output);
    input.connect(wetIn);
    wetOut.connect(wet).connect(output);
    turn(dry.gain, "mix", (v) => Math.cos((share(v) * Math.PI) / 2));
    turn(wet.gain, "mix", (v) => Math.sin((share(v) * Math.PI) / 2));
    return { input, output, knobs };
  };

  const { type } = now();
  switch (type) {
    case "eq": {
      const low = filter("lowshelf", 200);
      const mid = filter("peaking", 1000, 0.9);
      const high = filter("highshelf", 5000);
      turn(low.gain, "low", self);
      turn(mid.gain, "mid", self);
      turn(mid.frequency, "midFreq", self);
      turn(high.gain, "high", self);
      return chain(low, mid, high);
    }
    case "highpass":
    case "lowpass": {
      // The two together make a steep cut without a bump (fourth-order Butterworth, Q in dB).
      const a = filter(type, 1000, -5.33);
      const b = filter(type, 1000, 2.32);
      turn(a.frequency, "freq", self);
      turn(b.frequency, "freq", self);
      return chain(a, b);
    }
    case "compressor": {
      const node = ctx.createDynamicsCompressor();
      const out = ctx.createGain();
      node.knee.value = 0;
      turn(node.threshold, "threshold", self);
      turn(node.ratio, "ratio", self);
      turn(node.attack, "attack", (v) => v / 1000);
      turn(node.release, "release", (v) => v / 1000);
      const all = () => ["threshold", "ratio", "makeup"].map((key) => number(now(), key));
      const at = (t: number) => {
        const [threshold, ratio, makeup] = all().map((a) => sample(a, t));
        return gainOf(makeup - builtInGain(threshold, ratio));
      };
      out.gain.value = at(0);
      knobs.push({ param: out.gain, at, moving: () => all().some((a) => a.keys.length > 1) });
      return chain(node, out);
    }
    case "reverb": {
      const tone = filter("lowpass", 6000);
      const room = ctx.createConvolver();
      room.buffer = impulse(ctx, choice(now(), "space"));
      turn(tone.frequency, "tone", self);
      tone.connect(room);
      return beside(tone, room);
    }
    case "echo": {
      const delay = ctx.createDelay(1);
      const again = ctx.createGain();
      turn(delay.delayTime, "time", (v) => v / 1000);
      turn(again.gain, "repeats", (v) => Math.min(0.8, share(v)));
      delay.connect(again).connect(delay);
      return beside(delay, delay);
    }
    case "voice": {
      const rumble = filter("highpass", 85, -3);
      const mud = filter("peaking", 320, 1);
      const words = filter("peaking", 3500, 0.8);
      const air = filter("highshelf", 9000);
      const level = ctx.createDynamicsCompressor();
      const out = ctx.createGain();
      level.knee.value = 0;
      level.attack.value = 0.005;
      level.release.value = 0.2;
      turn(rumble.frequency, "amount", (v) => 20 + 0.75 * v);
      turn(mud.gain, "amount", (v) => -4 * share(v));
      turn(words.gain, "amount", (v) => 5 * share(v));
      turn(air.gain, "amount", (v) => 2.5 * share(v));
      const threshold = (v: number) => -26 * share(v);
      turn(level.threshold, "amount", threshold);
      turn(level.ratio, "amount", (v) => 1 + 2 * share(v));
      turn(out.gain, "amount", (v) =>
        gainOf(5 * share(v) - builtInGain(threshold(v), 1 + 2 * share(v))),
      );
      return chain(rumble, mud, words, air, level, out);
    }
    case "channels": {
      const input = ctx.createChannelSplitter(2);
      const output = ctx.createChannelMerger(2);
      const half = (from: number) => {
        const gain = ctx.createGain();
        gain.gain.value = 0.5;
        input.connect(gain, from);
        gain.connect(output, 0, 0);
        gain.connect(output, 0, 1);
      };
      const use = choice(now(), "use");
      if (use === "mono") {
        half(0);
        half(1);
      } else {
        input.connect(output, use === "left" ? 0 : 1, 0);
        input.connect(output, use === "right" ? 1 : 0, 1);
      }
      return { input, output, knobs };
    }
  }
  return null;
}

/** Decibels that every DynamicsCompressorNode adds by itself, as the Web Audio standard defines. */
const builtInGain = (threshold: number, ratio: number) => -0.6 * threshold * (1 - 1 / ratio);

/** Everything about effects that needs new nodes when it changes. */
export const effectsShape = (effects: Effect[]) =>
  on(effects)
    .map((e) => `${e.type}:${Object.values(e.params).filter((p) => typeof p === "string")}`)
    .join("|");

/** Connects a clip's effects one after another. */
export function connectEffects(ctx: BaseAudioContext, from: AudioNode, effects: Effect[]) {
  const knobs: Knob[] = [];
  let current = on(effects);
  let last = from;
  current.forEach((_, i) => {
    const nodes = build(ctx, () => current[i]);
    if (!nodes) return;
    last.connect(nodes.input);
    last = nodes.output;
    knobs.push(...nodes.knobs);
  });
  return {
    output: last,
    knobs,
    /** Takes new numbers. The effects must have the same shape. */
    update(changed: Effect[]) {
      current = on(changed);
    },
  };
}
