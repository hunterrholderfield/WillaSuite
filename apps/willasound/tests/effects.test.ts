import { expect, test } from "vitest";
import { effectById, effects } from "../src/dsp/effects";
import { defaults, type EffectDef, type Processor } from "../src/dsp/types";
import type { Params } from "../src/model/types";

const RATE = 48000;
const get = (id: string): EffectDef => {
  const def = effectById(id);
  if (!def) throw new Error(`No effect ${id}`);
  return def;
};
const start = (id: string, params: Params, rate = RATE) => {
  const p = get(id).create(rate);
  p.set(params);
  return p;
};
/** Runs a sound through an effect in blocks and returns the result as new arrays. */
const run = (p: Processor, left: Float32Array, right = left, block = 128) => {
  const l = left.slice(),
    r = right.slice();
  for (let i = 0; i < l.length; i += block) {
    const n = Math.min(block, l.length - i);
    p.process(l.subarray(i, i + n), r.subarray(i, i + n), n);
  }
  return [l, r];
};
const tone = (freq: number, gain: number, seconds = 1, rate = RATE) =>
  Float32Array.from(
    { length: Math.round(seconds * rate) },
    (_, i) => gain * Math.sin((2 * Math.PI * freq * i) / rate),
  );
const noise = (length: number, gain: number, seed = 1) => {
  let s = seed;
  return Float32Array.from({ length }, () => {
    s = (s * 48271) % 2147483647;
    return gain * ((2 * s) / 2147483647 - 1);
  });
};
const click = (length: number, at = 0) => {
  const x = new Float32Array(length);
  x[at] = 1;
  return x;
};
const level = (x: Float32Array, from = x.length / 2, to = x.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i] * x[i];
  return 10 * Math.log10(sum / (to - from) + 1e-30);
};
const highest = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const loudestAt = (x: Float32Array) => {
  const most = highest(x);
  return x.findIndex((v) => Math.abs(v) === most);
};
/** The gain at one frequency, from what the effect does to a click. */
const gainAt = (x: Float32Array, freq: number, rate: number) => {
  let re = 0,
    im = 0;
  for (let i = 0; i < x.length; i++) {
    re += x[i] * Math.cos((2 * Math.PI * freq * i) / rate);
    im += x[i] * Math.sin((2 * Math.PI * freq * i) / rate);
  }
  return 10 * Math.log10(re * re + im * im);
};
const limits = (def: EffectDef, side: "min" | "max"): Params =>
  Object.fromEntries(def.params.map((p) => [p.id, p[side]]));

test("definitions are complete and presets only use values that exist", () => {
  expect(new Set(effects.map((e) => e.id)).size).toBe(effects.length);
  expect(effectById("nothing")).toBeUndefined();
  for (const def of effects) {
    expect(new Set(def.params.map((p) => p.id)).size).toBe(def.params.length);
    for (const p of def.params) {
      expect(p.default).toBeGreaterThanOrEqual(p.min);
      expect(p.default).toBeLessThanOrEqual(p.max);
      if (p.scale === "log") expect(p.min).toBeGreaterThan(0);
    }
    expect(def.presets.length).toBeGreaterThan(0);
    for (const preset of def.presets)
      for (const [id, value] of Object.entries(preset.params)) {
        const spec = def.params.find((p) => p.id === id);
        expect(spec, `${def.id}, ${preset.name}, ${id}`).toBeDefined();
        expect(value).toBeGreaterThanOrEqual(spec!.min);
        expect(value).toBeLessThanOrEqual(spec!.max);
      }
  }
});

test.each([44100, 96000])("measured gain matches the drawn curve at %i Hz", (rate) => {
  const settings: [string, Params][] = [
    [
      "eq",
      {
        "lowcut-on": 1,
        "lowcut-freq": 60,
        "lowcut-slope": 2,
        "highcut-on": 1,
        "highcut-freq": 14000,
        "lowshelf-gain": 5,
        "highshelf-gain": -7,
        "b1-gain": -12,
        "b1-q": 6,
        "b3-gain": 9,
        output: 2,
      },
    ],
    ["graphic-eq", { g31: 6, g250: -9, g1000: 12, g8000: -4, g16000: 5 }],
    ["hum", { mains: 1, harmonics: 5, depth: 30 }],
  ];
  const freqs = Float32Array.of(25, 60, 100, 250, 300, 1000, 2500, 8000, 15000);
  for (const [id, params] of settings) {
    const [heard] = run(start(id, params, rate), click(rate * 2)),
      drawn = get(id).response!(params, rate, freqs);
    freqs.forEach((f, i) => {
      expect(Math.abs(gainAt(heard, f, rate) - drawn[i]), `${id} at ${f} Hz`).toBeLessThan(0.05);
    });
  }
});

test("equalizer curves do what their values say", () => {
  const at = (id: string, params: Params, freq: number) =>
    get(id).response!(params, RATE, Float32Array.of(freq))[0];
  expect(at("eq", { "b2-freq": 800, "b2-gain": 6 }, 800)).toBeCloseTo(6, 3);
  expect(at("eq", { "lowcut-on": 1, "lowcut-freq": 100 }, 100)).toBeCloseTo(-3.01, 1);
  expect(at("eq", { "lowcut-on": 1, "lowcut-freq": 100 }, 50)).toBeCloseTo(-24.1, 0);
  const all = Object.fromEntries(get("graphic-eq").params.map((p) => [p.id, 6]));
  for (const f of [62.5, 500, 4000])
    expect(at("graphic-eq", { ...all, output: 0 }, f)).toBeCloseTo(6, 0);
  expect(at("hum", {}, 50)).toBeLessThan(-39);
  expect(at("hum", {}, 75)).toBeGreaterThan(-0.2);
});

test("compressor follows its ratio, knee, makeup and mix", () => {
  const params = { threshold: -30, ratio: 4, knee: 0, attack: 5, release: 200, detect: 1 };
  // A sine at gain 1 has an average level of -3 dB.
  const out = (db: number, more: Params = {}) => {
    const p = start("compressor", { ...params, ...more }),
      [l] = run(p, tone(1000, 10 ** (db / 20) * Math.SQRT2, 2));
    return { level: level(l), reduction: p.reduction };
  };
  expect(out(-40).level).toBeCloseTo(-40, 1);
  const quiet = out(-20),
    loud = out(-8);
  expect(Math.abs(quiet.level - -27.5)).toBeLessThan(0.3);
  expect(Math.abs((loud.level - quiet.level) / 12 - 1 / 4)).toBeLessThan(0.01);
  expect(Math.abs(loud.reduction! - 16.5)).toBeLessThan(0.5);
  expect(out(-20, { makeup: 6 }).level - quiet.level).toBeCloseTo(6, 1);
  expect(out(-20, { mix: 0 }).level).toBeCloseTo(-20, 1);
  // The knee starts early, right at the threshold it already does something.
  expect(out(-30, { knee: 12 }).reduction).toBeGreaterThan(0.8);
});

test("limiter stays under its ceiling, also between samples, and only delays quiet sound", () => {
  for (const ceiling of [-0, -1, -12]) {
    const p = start("limiter", { gain: 24, ceiling, release: 10 }),
      input = noise(RATE, 1);
    for (let i = 0; i < input.length; i++) input[i] *= i % 9000 < 3000 ? 3 : 0.05;
    const [l, r] = run(p, input, noise(RATE, 2, 7));
    expect(highest(l)).toBeLessThanOrEqual(10 ** (ceiling / 20));
    expect(highest(r)).toBeLessThanOrEqual(10 ** (ceiling / 20));
    expect(highest(l)).toBeGreaterThan(10 ** (ceiling / 20) * 0.8);
  }
  // At a quarter of the rate and between the peaks, samples alone would miss 3 dB.
  const between = Float32Array.from({ length: RATE }, (_, i) =>
    Math.sin((i + 0.5) * (Math.PI / 2)),
  );
  const [held] = run(start("limiter", { ceiling: -1 }), between);
  expect(level(held)).toBeLessThan(-1 - 3.01 + 0.15);
  const p = start("limiter", {}),
    input = noise(RATE / 4, 0.5),
    [out] = run(p, input);
  for (let i = p.latency!; i < out.length; i += 97)
    expect(out[i]).toBeCloseTo(input[i - p.latency!], 5);
});

test("gate closes in pauses and leaves loud sound alone", () => {
  const params = { threshold: -40, range: 50, ratio: 20 };
  const [loud] = run(start("gate", params), tone(500, 0.3));
  expect(level(loud)).toBeCloseTo(level(tone(500, 0.3)), 1);
  const [soft] = run(start("gate", params), tone(500, 0.001));
  expect(level(soft) - level(tone(500, 0.001))).toBeCloseTo(-50, 0);
});

test("de-esser turns down harsh sound and not the rest", () => {
  const change = (freq: number) =>
    level(run(start("deesser", { range: 10 }), tone(freq, 0.5))[0]) - level(tone(freq, 0.5));
  expect(Math.abs(change(400))).toBeLessThan(0.1);
  expect(change(14000)).toBeCloseTo(-10, 0);
});

test("multiband is flat when it has nothing to do", () => {
  const idle = { "low-ratio": 1, "mid-ratio": 1, "high-ratio": 1 };
  const [out] = run(start("multiband", idle), click(RATE));
  for (const f of [30, 100, 200, 450, 1000, 3500, 5000, 12000, 20000])
    expect(Math.abs(gainAt(out, f, RATE))).toBeLessThan(0.05);
  // Each band answers only to its own sound.
  const [low] = run(start("multiband", { "low-gain": 6 }), tone(50, 0.001));
  expect(level(low) - level(tone(50, 0.001))).toBeCloseTo(6, 0);
});

test("delay repeats on time, and ping-pong changes sides", () => {
  const params = { time: 250, feedback: 50, mix: 100, lowcut: 20, highcut: 20000 };
  const [l] = run(start("delay", params), click(RATE));
  expect(Math.abs(loudestAt(l) - 12000)).toBeLessThanOrEqual(1);
  const second = l.subarray(18000, 30000);
  expect(Math.abs(loudestAt(second) + 18000 - 24000)).toBeLessThanOrEqual(2);
  const [a, b] = run(start("delay", { ...params, mode: 1 }), click(RATE));
  expect(highest(a.subarray(11000, 13000))).toBeGreaterThan(0.5);
  expect(highest(b.subarray(11000, 13000))).toBe(0);
  expect(highest(b.subarray(23000, 25000))).toBeGreaterThan(0.25);
  expect(highest(a.subarray(23000, 25000))).toBeLessThan(0.001);
});

test("reverb fades as fast as its decay says", () => {
  const [l, r] = run(
    start("reverb", { decay: 2, damping: 0, predelay: 0, mix: 100 }),
    click(RATE * 3),
  );
  const drop = level(l, 0.3 * RATE, 0.5 * RATE) - level(l, 1.3 * RATE, 1.5 * RATE);
  expect(Math.abs(drop - 30)).toBeLessThan(3);
  // Both sides differ, which is what makes it sound wide.
  let same = 0;
  for (let i = 0; i < l.length; i++) same += l[i] * r[i];
  expect(Math.abs(same) / l.length / 10 ** ((level(l, 0) + level(r, 0)) / 20)).toBeLessThan(0.35);
});

test("saturation adds overtones without folding them back", () => {
  const freq = 7000,
    p = start("saturation", { drive: 18, type: 0 }),
    [out] = run(p, tone(freq, 0.7)),
    part = out.subarray(RATE / 2),
    at = (f: number) => gainAt(part, f, RATE) - gainAt(part, freq, RATE);
  // The third overtone fits, the fifth and seventh would come back at 13 and 1 kHz.
  expect(at(21000)).toBeGreaterThan(-30);
  expect(at(13000)).toBeLessThan(-60);
  expect(at(1000)).toBeLessThan(-60);
  const clean = start("saturation", { drive: 0 }),
    input = tone(300, 0.01),
    [same] = run(clean, input);
  for (let i = RATE / 2; i < RATE; i += 101)
    expect(Math.abs(same[i] - input[i - clean.latency!])).toBeLessThan(0.0002);
});

test("channel tools, width, gain and crusher", () => {
  const left = Float32Array.of(...Array(64).fill(0.5)),
    right = Float32Array.of(...Array(64).fill(-0.25)),
    last = (id: string, params: Params) => run(start(id, params), left, right).map((x) => x[63]);
  expect(last("channels", { swap: 1 })).toEqual([-0.25, 0.5]);
  expect(last("channels", { mono: 1 })).toEqual([0.125, 0.125]);
  expect(last("channels", { "invert-left": 1 })).toEqual([-0.5, -0.25]);
  expect(last("width", { width: 0 })).toEqual([0.125, 0.125]);
  expect(last("gain", { gain: -72 }).map(Math.abs)).toEqual([0, 0]);
  expect(last("crusher", { bits: 2, rate: 48000 })).toEqual([0.5, 0]);
  const bass = tone(40, 0.5),
    flipped = bass.map((x) => -x),
    params = { "mono-bass": 1, "mono-freq": 300 };
  expect(level(run(start("width", params), bass, flipped)[0]) - level(bass)).toBeLessThan(-30);
});

for (const rate of [44100, 96000])
  test.each(effects.map((e) => [e.id, e] as const))(`%s behaves at ${rate} Hz`, (_, def) => {
    const freqs = Float32Array.from({ length: 200 }, (_, i) => 20000 / 1.035 ** i),
      length = Math.round(rate / 2),
      left = noise(length, 0.7),
      right = noise(length, 0.7, 99),
      absurd = Object.fromEntries(
        def.params.map((p, i) => [p.id, [Number.NaN, Infinity, -1e30, 1e30][i % 4]]),
      );
    const sets = [{}, defaults(def.params), limits(def, "min"), limits(def, "max"), absurd];
    for (const params of sets) {
      const p = def.create(rate);
      p.set(params);
      const first = run(p, left, right),
        // A curve with everything all the way up really is that loud.
        curve = def.response?.(params, rate, freqs) ?? [0],
        most = 200 * 10 ** (Math.max(0, ...curve) / 20);
      for (const side of first) {
        expect(side.every(Number.isFinite)).toBe(true);
        expect(highest(side)).toBeLessThan(most);
      }
      // Forgets everything, also in the middle of a block.
      run(p, left.subarray(0, 1003));
      p.reset();
      expect(run(p, left, right)).toEqual(first);
      p.reset();
      const other = run(p, left, right, 333);
      for (let c = 0; c < 2; c++)
        expect(highest(other[c].map((x, i) => x - first[c][i]))).toBeLessThan(
          1e-6 * Math.max(1, highest(first[c])),
        );
    }
    // One bad sample must not stay inside.
    const p = def.create(rate),
      bad = left.slice();
    bad[100] = Number.NaN;
    bad[200] = Infinity;
    expect(run(p, bad)[0].every(Number.isFinite)).toBe(true);
  });

/** The largest jump in the slope of a wave. A click is a sudden corner, whatever the volume does slowly. */
const corner = (x: Float32Array) => {
  let most = 0;
  for (let i = 2; i < x.length; i++)
    most = Math.max(most, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]));
  return most;
};
test("changing any value while playing does not click", () => {
  const input = tone(110, 0.25, 0.6),
    clicks: string[] = [];
  for (const def of effects) {
    // These two are rough by design.
    if (def.id === "crusher" || def.id === "saturation") continue;
    const base: Params = { ...defaults(def.params), mix: 50 };
    if (!def.params.some((p) => p.id === "mix")) delete base.mix;
    for (const spec of def.params)
      for (const value of [spec.min, spec.max]) {
        const p = def.create(RATE);
        p.set(base);
        const l = input.slice(),
          r = input.slice();
        for (let i = 0; i < l.length; i += 128) {
          if (i === 128 * 100) p.set({ ...base, [spec.id]: value });
          p.process(l.subarray(i, i + 128), r.subarray(i, i + 128), Math.min(128, l.length - i));
        }
        // The wave itself has 0.00005.
        const worst = corner(l.subarray(4800));
        if (worst > 0.004) clicks.push(`${def.id}, ${spec.id} to ${value}: ${worst}`);
      }
  }
  expect(clicks).toEqual([]);
});

test("all effects together take far less time than the sound lasts", () => {
  const seconds = 2,
    chain = effects.map((e) => e.create(RATE)),
    l = noise(RATE * seconds, 0.3),
    // Silence after sound is where extremely small numbers would show up.
    quiet = new Float32Array(RATE * seconds);
  const before = performance.now();
  for (const p of chain) {
    run(p, l);
    run(p, quiet);
  }
  expect((performance.now() - before) / 1000).toBeLessThan(seconds);
});
