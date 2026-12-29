import { describe, expect, it } from "vitest";
import { learnNoiseAsync, measureAsync, runEffect, runProcess } from "../src/dsp/jobs";
import { integrated, measure, truePeak } from "../src/dsp/loudness";
import { learnNoise, processById, processes } from "../src/dsp/processes";
import { defaults } from "../src/dsp/types";
import type { Params } from "../src/model/types";

const RATE = 48000;
const TAU = 2 * Math.PI;
const make = (n: number, f: (i: number) => number) =>
  Float32Array.from({ length: n }, (_, i) => f(i));
const sine = (hz: number, n: number, gain = 0.5) =>
  make(n, (i) => gain * Math.sin((TAU * hz * i) / RATE));
const randoms = (seed = 1) => {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return s / 2 ** 31;
  };
};
const noise = (n: number, gain: number, seed = 1) => {
  const next = randoms(seed);
  return make(n, () => next() * gain);
};
const add = (...xs: Float32Array[]) => make(xs[0].length, (i) => xs.reduce((s, x) => s + x[i], 0));
const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);
const peak = (x: Float32Array) => x.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
const db = (gain: number) => 20 * Math.log10(gain + 1e-12);
const levelAt = (x: Float32Array, hz: number) => {
  let re = 0,
    im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 1 - Math.cos((TAU * (i + 0.5)) / x.length);
    re += x[i] * w * Math.cos((TAU * hz * i) / RATE);
    im += x[i] * w * Math.sin((TAU * hz * i) / RATE);
  }
  return (2 * Math.hypot(re, im)) / x.length;
};
/** What is left after taking the best fitting tone out, relative to the tone, in dB. */
const impurity = (x: Float32Array, hz: number) => {
  let sc = 0,
    ss = 0;
  for (let i = 0; i < x.length; i++) {
    sc += x[i] * Math.cos((TAU * hz * i) / RATE);
    ss += x[i] * Math.sin((TAU * hz * i) / RATE);
  }
  const a = (2 * sc) / x.length,
    b = (2 * ss) / x.length,
    rest = make(
      x.length,
      (i) => x[i] - a * Math.cos((TAU * hz * i) / RATE) - b * Math.sin((TAU * hz * i) / RATE),
    );
  return db((rms(rest) * Math.SQRT2) / Math.hypot(a, b));
};
const inner = (x: Float32Array, cut = 5000) => x.slice(cut, -cut);
const run = (id: string, input: Float32Array[], params: Params = {}, noise?: Float32Array[]) => {
  const def = processById(id)!;
  return def.run(input, RATE, { ...defaults(def.params), ...params }, { progress() {}, noise });
};

describe("every process", () => {
  it("have ids of their own", () => {
    expect(new Set(processes.map((p) => p.id)).size).toBe(processes.length);
  });
  // One test each, because all of them together come near the time limit on a busy machine.
  it.each(processes.map((p) => [p.id, p] as const))(
    "%s handles mono, stereo, silence and tiny input, and leaves its input alone",
    (_, def) => {
      for (const n of [1, 2, 37, 3000, 20000])
        for (const make of [
          () => [new Float32Array(n)],
          () => [noise(n, 0.5)],
          () => [noise(n, 0.9, 2), sine(200, n, 0.1)],
        ]) {
          const input = make(),
            print = learnNoise(
              input.map(() => noise(9000, 0.01)),
              RATE,
            );
          for (const params of [{}, ...(def.presets ?? []).map((p) => p.params)]) {
            const extra = { length: 80, semitones: 3, speed: 130 },
              own = Object.fromEntries(
                Object.entries(extra).filter(
                  ([k]) => def.group === "Time and pitch" && def.params.some((p) => p.id === k),
                ),
              ),
              out = run(def.id, input, { ...own, ...params }, print);
            expect(out.length, def.id).toBe(input.length);
            for (const x of out) {
              expect(x.length, def.id).toBe(out[0].length);
              expect(x.every(Number.isFinite), `${def.id} ${n}`).toBe(true);
            }
          }
          expect(input).toEqual(make());
        }
    },
  );
  it("offers presets with only known values in range", () => {
    for (const def of processes)
      for (const { params } of def.presets ?? [])
        for (const [id, value] of Object.entries(params)) {
          const spec = def.params.find((p) => p.id === id)!;
          expect(value).toBeGreaterThanOrEqual(spec.min);
          expect(value).toBeLessThanOrEqual(spec.max);
        }
  });
});

describe("levels", () => {
  it("normalizes both channels by the same gain unless asked not to", () => {
    const input = [sine(100, 9600, 0.5), sine(100, 9600, 0.25)];
    expect(run("normalize", input, { level: -6 }).map((x) => db(peak(x)))).toEqual([
      expect.closeTo(-6, 3),
      expect.closeTo(-12.02, 1),
    ]);
    expect(db(peak(run("normalize", input, { level: -6, channels: 1 })[1]))).toBeCloseTo(-6, 3);
  });
  it("matches loudness and holds the true peak by limiting", () => {
    const hits = noise(RATE * 8, 0.05).map((v, i) => v * (i % 24000 < 1500 ? 12 : 1)),
      [out] = run("loudness", [hits], { target: -16, ceiling: -1 });
    expect(db(truePeak([hits.map((v) => v)])) - integrated([hits], RATE)).toBeGreaterThan(15);
    expect(integrated([out], RATE)).toBeCloseTo(-16, 0);
    expect(db(truePeak([out]))).toBeLessThan(-0.999);
    const [soft] = run("loudness", [sine(1000, RATE * 2, 0.5)], { target: -30 });
    expect(integrated([soft], RATE)).toBeCloseTo(-30, 1);
  });
  it("brings a quiet and a loud speaker together without lifting the pause", () => {
    const n = RATE * 4,
      voice = (gain: number) =>
        sine(400, n, gain).map((v, i) => v * (0.6 + 0.4 * Math.sin(i / 2000))),
      x = new Float32Array(3 * n);
    x.set(voice(0.5), 0);
    x.set(noise(n, 0.001), n);
    x.set(voice(0.05), 2 * n);
    const [y] = run("leveler", [x], { amount: 100, target: -20 }),
      at = (s: Float32Array, k: number) => db(rms(s.slice(k * n + 40000, (k + 1) * n - 40000)));
    expect(at(x, 0) - at(x, 2)).toBeCloseTo(20, 0);
    expect(at(y, 0) - at(y, 2)).toBeLessThan(6);
    expect(at(y, 1)).toBeLessThan(at(x, 1) + 15);
    expect(db(truePeak([y]))).toBeLessThan(-0.99);
  });
});

describe("repair", () => {
  it("lowers noise by more than 15 dB and keeps a tone", () => {
    const n = RATE * 3,
      hiss = noise(n, 0.02, 5),
      tone = sine(1000, n, 0.2).map((v, i) => (i >= RATE && i < 2 * RATE ? v : 0)),
      print = learnNoise([noise(RATE, 0.02, 9)], RATE),
      [out] = run("denoise", [add(hiss, tone)], {}, print),
      quiet = out.slice(8000, 40000);
    expect(db(rms(quiet) / rms(hiss))).toBeLessThan(-15);
    expect(Math.abs(db(levelAt(out.slice(RATE + 5000, 2 * RATE - 5000), 1000) / 0.2))).toBeLessThan(
      0.3,
    );
    // No chirps: what is left is as even as the noise was.
    const crest = (x: Float32Array) => peak(x) / rms(x);
    expect(crest(quiet)).toBeLessThan(crest(hiss) * 3);
    const [rest] = run("denoise", [add(hiss, tone)], { listen: 1 }, print);
    expect(peak(add(rest, out).map((v, i) => v - hiss[i] - tone[i]))).toBeLessThan(1e-5);
  });
  it("removes added clicks and leaves the rest", () => {
    const n = RATE,
      clean = add(sine(220, n, 0.2), sine(1370, n, 0.1), noise(n, 0.002)),
      dirty = clean.slice();
    for (let k = 1; k < 12; k++)
      for (let i = 0; i < 1 + k * 4; i++) dirty[k * 4000 + i] += 0.5 * (i % 2 ? -0.7 : 1);
    const [out] = run("declick", [dirty]),
      rest = (x: Float32Array) => rms(x.map((v, i) => v - clean[i]));
    expect(db(rest(out) / rest(dirty))).toBeLessThan(-30);
    expect(run("declick", [clean])[0]).toEqual(clean);
  });
  it("rebuilds clipped peaks", () => {
    const n = RATE,
      clean = add(sine(220, n, 0.8), sine(530, n, 0.5)),
      clipped = clean.map((v) => Math.max(-0.8, Math.min(0.8, v))),
      [out] = run("declip", [clipped], { fit: 1 }),
      rest = (x: Float32Array) => rms(x.map((v, i) => v - clean[i]));
    expect(db(rest(out) / rest(clipped))).toBeLessThan(-20);
    expect(peak(run("declip", [clipped])[0])).toBeLessThanOrEqual(0.991);
  });
  it("centers the wave", () => {
    const [out] = run("dc", [sine(100, RATE, 0.3).map((v) => v + 0.2)]);
    expect(Math.abs(measure([out], RATE).dcOffset)).toBeLessThan(1e-6);
  });
});

describe("time and pitch", () => {
  it("stretches to the asked length and keeps the pitch pure", () => {
    for (const length of [50, 80, 125, 200, 400])
      for (const kind of [0, 1]) {
        const [out] = run("stretch", [sine(440, RATE * 2)], { length, kind });
        expect(out.length).toBe(Math.round((RATE * 2 * length) / 100));
        expect(Math.abs(db(levelAt(inner(out), 440) / 0.5))).toBeLessThan(0.2);
        expect(impurity(inner(out), 440)).toBeLessThan(-35);
      }
  });
  it("keeps attacks sharp and in place", () => {
    const hits = [0.3, 0.8, 1.4, 1.9].map((s) => Math.round(s * RATE)),
      next = randoms(3),
      x = make(RATE * 2.4, (i) => {
        const since = i - (hits.findLast((h) => h <= i) ?? Infinity);
        return 0.02 * Math.sin(i * 0.03) + (since >= 0 ? next() * 0.6 * Math.exp(-since / 900) : 0);
      });
    for (const [length, kind] of [
      [70, 1],
      [150, 0],
      [150, 1],
      [200, 1],
    ]) {
      const [y] = run("stretch", [x], { length, kind });
      for (const h of hits) {
        const at = Math.round((h * length) / 100),
          before = peak(y.slice(at - 1500, at - 200)),
          after = peak(y.slice(at - 100, at + 400));
        expect(after, `${length} ${h}`).toBeGreaterThan(0.4);
        expect(before, `${length} ${h}`).toBeLessThan(after / 4);
      }
    }
  });
  it("keeps a chord clean", () => {
    const notes = [110, 220, 277.18, 329.63],
      [out] = run("stretch", [add(...notes.map((hz) => sine(hz, RATE * 2, 0.15)))], {
        length: 150,
      });
    for (const hz of notes) expect(Math.abs(db(levelAt(inner(out), hz) / 0.15))).toBeLessThan(0.5);
    // Between the notes there is nothing.
    for (const hz of [165, 245, 300, 400]) expect(levelAt(inner(out), hz)).toBeLessThan(0.002);
  });
  it("keeps left and right in step", () => {
    const x = add(sine(300, RATE), noise(RATE, 0.1)),
      [l, r] = run("stretch", [x, x.map((v) => v * -0.5)], { length: 140 });
    expect(peak(l.map((v, i) => v * 0.5 + r[i]))).toBeLessThan(1e-5);
  });
  it("moves 440 Hz by the asked interval and keeps the length", () => {
    for (const [semitones, cents, kind] of [
      [12, 0, 0],
      [-12, 0, 1],
      [3, 50, 0],
      [-5, -20, 1],
    ]) {
      const x = [sine(440, RATE * 2)],
        [out] = run("pitch", x, { semitones, cents, kind }),
        hz = 440 * 2 ** ((semitones + cents / 100) / 12);
      expect(out.length).toBe(RATE * 2);
      expect(Math.abs(db(levelAt(inner(out), hz) / 0.5))).toBeLessThan(0.2);
      expect(levelAt(inner(out), 440)).toBeLessThan(0.005);
    }
  });
  it("changes speed like a tape", () => {
    const [out] = run("speed", [sine(440, RATE)], { speed: 150 });
    expect(out.length).toBe(32000);
    expect(impurity(inner(out), 660)).toBeLessThan(-80);
  });
});

describe("cleanup and sound makers", () => {
  it("shortens long pauses only", () => {
    const x = new Float32Array(RATE * 6),
      tone = sine(500, RATE);
    // Pauses of 0.5 and 2 seconds, and 0.5 at the end.
    x.set(tone, 0);
    x.set(tone, 1.5 * RATE);
    x.set(tone, 4.5 * RATE);
    const [out] = run("pauses", [x], { longest: 1, keep: 0.3 });
    expect(Math.abs(out.length / RATE - 4.3)).toBeLessThan(0.03);
    expect(rms(out) ** 2 * out.length).toBeCloseTo(rms(x) ** 2 * x.length, 0);
  });
  it("makes tones without aliasing, noise with the right slope, and beats on time", () => {
    const empty = [new Float32Array(RATE)],
      [saw] = run("tone", empty, { shape: 2, frequency: 5000, level: -6 });
    expect(db(peak(saw))).toBeCloseTo(-6, 1);
    expect(db(levelAt(saw, 10000) / levelAt(saw, 5000))).toBeCloseTo(-6.02, 1);
    // 25 kHz would fold back to 23 kHz.
    expect(db(levelAt(saw, 23000))).toBeLessThan(-100);
    const band = (x: Float32Array, hz: number) => {
      let sum = 0;
      for (let k = 0; k < 40; k++) sum += levelAt(x, hz * (1 + k / 200)) ** 2;
      return 5 * Math.log10(sum) * 2;
    };
    for (const [color, slope] of [
      [0, 0],
      [1, -3],
      [2, -6],
    ]) {
      const [x] = run("noise", empty, { color });
      expect(Math.abs((band(x, 6400) - band(x, 400)) / 4 - slope)).toBeLessThan(1);
    }
    const [beat] = run("clicks", empty, { bpm: 240, level: 0 });
    expect(peak(beat.slice(12000, 12400))).toBeGreaterThan(0.4);
    expect(peak(beat.slice(10000, 11999))).toBe(0);
  });
});

describe("jobs", () => {
  it("reports progress and passes the noise print and errors on", async () => {
    const x = [noise(RATE, 0.1)],
      steps: number[] = [],
      print = await learnNoiseAsync(x, RATE),
      out = await runProcess(
        "denoise",
        x,
        RATE,
        {},
        { noise: print, onProgress: (d) => steps.push(d) },
      );
    expect(rms(out[0])).toBeLessThan(rms(x[0]) / 5);
    expect(steps.length).toBeGreaterThan(1);
    await expect(runProcess("denoise", x, RATE, {})).rejects.toThrow("learn it first");
    expect((await measureAsync(x, RATE)).integrated).toBeLessThan(-20);
  });
  it("stops when asked", async () => {
    const stop = new AbortController(),
      job = runProcess(
        "stretch",
        [noise(RATE, 0.1)],
        RATE,
        { length: 200 },
        {
          signal: stop.signal,
          onProgress: () => stop.abort(),
        },
      );
    await expect(job).rejects.toMatchObject({ name: "AbortError" });
    await expect(measureAsync([], RATE, { signal: stop.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });
  it("runs live effects in line with the original", async () => {
    const x = [sine(440, 10000)];
    expect(await runEffect([], x, RATE)).toEqual(x);
    // The limiter looks ahead, which must not show, and a reverb rings on only when asked.
    const limited = await runEffect([{ type: "limiter", params: {} }], x, RATE);
    expect(
      peak(
        add(
          limited[0],
          x[0].map((v) => -v),
        ),
      ),
    ).toBeLessThan(0.01);
    const reverb = [{ type: "reverb", params: {} }];
    expect((await runEffect(reverb, x, RATE))[0].length).toBe(10000);
    expect((await runEffect(reverb, x, RATE, { tail: true }))[0].length).toBeGreaterThan(20000);
    await expect(runEffect([{ type: "nope", params: {} }], x, RATE)).rejects.toThrow("nope");
  });
});
