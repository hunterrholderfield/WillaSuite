import { describe, expect, it } from "vitest";
import { realFFT } from "../src/dsp/fft";
import { measure, truePeak } from "../src/dsp/loudness";
import { resample, StreamResampler } from "../src/dsp/resample";
import { gainInBand, healBand, spectrogram } from "../src/dsp/spectral";
import { stft } from "../src/dsp/stft";

const RATE = 48000;
const sine = (hz: number, n: number, gain = 1, rate = RATE, phase = 0) =>
  Float32Array.from(
    { length: n },
    (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / rate + phase),
  );
const noise = (n: number, gain: number, seed = 1) => {
  let s = seed;
  return Float32Array.from({ length: n }, () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return (s / 2 ** 31) * gain;
  });
};
/** The level of one frequency as gain, measured with a Hann window. */
const levelAt = (x: Float32Array, hz: number, rate = RATE) => {
  let re = 0,
    im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 1 - Math.cos((2 * Math.PI * (i + 0.5)) / x.length),
      t = (2 * Math.PI * hz * i) / rate;
    re += x[i] * w * Math.cos(t);
    im += x[i] * w * Math.sin(t);
  }
  return (2 * Math.hypot(re, im)) / x.length;
};
const db = (gain: number) => 20 * Math.log10(gain + 1e-12);
const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);
const worst = (a: Float32Array, b: Float32Array) =>
  a.reduce((max, v, i) => Math.max(max, Math.abs(v - b[i])), 0);

describe("fft", () => {
  it("matches the plain sum and comes back exactly, at odd and even powers of two", () => {
    for (const size of [4, 8, 16, 32, 128, 256]) {
      const x = noise(size, 1),
        fft = realFFT(size),
        re = new Float64Array(fft.bins),
        im = new Float64Array(fft.bins),
        back = new Float32Array(size);
      fft.forward(x, re, im);
      for (let k = 0; k < fft.bins; k++) {
        let sr = 0,
          si = 0;
        for (let i = 0; i < size; i++) {
          sr += x[i] * Math.cos((2 * Math.PI * i * k) / size);
          si -= x[i] * Math.sin((2 * Math.PI * i * k) / size);
        }
        expect(re[k]).toBeCloseTo(sr, 9);
        expect(im[k]).toBeCloseTo(si, 9);
      }
      fft.inverse(re, im, back);
      expect(worst(x, back)).toBeLessThan(1e-7);
    }
  });
  it("puts a sound back together exactly, ends included", () => {
    for (const n of [1, 100, 5000]) {
      const x = noise(n, 1);
      expect(worst(x, stft([x], 512, () => {})[0])).toBeLessThan(1e-6);
    }
  });
});

describe("resample", () => {
  it("keeps tones clean and the length exact", () => {
    for (const [from, to] of [
      [44100, 48000],
      [48000, 44100],
      [96000, 44100],
      [48000, 47999.5],
    ]) {
      const n = from / 2 + 7,
        [out] = resample([sine(1000, n, 0.5, from)], from, to);
      expect(out.length).toBe(Math.round((n * to) / from));
      const want = sine(1000, out.length, 0.5, to),
        middle = [2000, out.length - 2000] as const;
      expect(db(worst(out.slice(...middle), want.slice(...middle)))).toBeLessThan(-90);
    }
  });
  it("keeps the highest tones and removes what the new rate cannot hold", () => {
    const at = (hz: number) => {
      const [out] = resample([sine(hz, 96000, 1, 96000)], 96000, 44100);
      return db(rms(out.slice(2000, -2000)) * Math.SQRT2);
    };
    expect(Math.abs(at(19500))).toBeLessThan(0.1);
    expect(at(23000)).toBeLessThan(-85);
    expect(at(40000)).toBeLessThan(-85);
  });
  it("gives the same result live as all at once", () => {
    for (const [from, to] of [
      [44100, 48000],
      [96000, 44100],
      [48000, 48000],
    ]) {
      const x = noise(20011, 0.5),
        live = new StreamResampler(from, to),
        parts: number[] = [];
      for (let at = 0, size = 1; at < x.length; at += size, size = ((size * 7) % 997) + 1)
        parts.push(...live.push(x.subarray(at, at + size)));
      parts.push(...live.flush());
      const [whole] = resample([x], from, to);
      expect(parts.length).toBe(whole.length);
      expect(worst(whole, Float32Array.from(parts))).toBeLessThan(1e-6);
    }
  });
});

describe("loudness", () => {
  it("measures the reference tones of EBU Tech 3341", () => {
    for (const rate of [44100, 48000, 96000]) {
      const x = sine(1000, rate * 5, 10 ** (-23 / 20), rate),
        l = measure([x, x], rate);
      expect(l.integrated).toBeCloseTo(-23, 1);
      expect(l.shortTermMax).toBeCloseTo(-23, 1);
      expect(l.momentaryMax).toBeCloseTo(-23, 1);
      expect(l.samplePeak).toBeCloseTo(-23, 1);
      expect(l.rms).toBeCloseTo(-26, 1);
      expect(l.range).toBeLessThan(0.1);
    }
  });
  it("leaves quiet parts out of the loudness and finds the range", () => {
    // Case 3 of Tech 3341, and case 1 of Tech 3342.
    const parts = (levels: [number, number][]) => {
      const x = new Float32Array(levels.reduce((n, [, s]) => n + s * RATE, 0));
      let at = 0;
      for (const [level, s] of levels) {
        x.set(sine(1000, s * RATE, 10 ** (level / 20)), at);
        at += s * RATE;
      }
      return [x, x];
    };
    const gated = parts([
      [-36, 10],
      [-23, 60],
      [-36, 10],
    ]);
    expect(Math.abs(measure(gated, RATE).integrated + 23)).toBeLessThan(0.1);
    const range = parts([
      [-20, 20],
      [-30, 20],
    ]);
    expect(Math.abs(measure(range, RATE).range - 10)).toBeLessThan(1);
  });
  it("finds peaks between samples, offsets and clipping", () => {
    const x = sine(RATE / 4, 4800, 1, RATE, Math.PI / 4);
    expect(db(Math.max(...x))).toBeCloseTo(-3.01, 1);
    expect(
      Math.abs(db(truePeak([x.map((v, i) => v * Math.min(1, i / 500, (4799 - i) / 500))]))),
    ).toBeLessThan(0.1);
    const clipped = sine(100, RATE, 2).map((v) => Math.max(-1, Math.min(1, v))),
      l = measure([clipped.map((v) => v * 0.5 + 0.1), clipped], RATE);
    expect(l.dcOffset).toBeCloseTo(0.1, 3);
    expect(l.clipped / RATE).toBeCloseTo(2 / 3, 1);
  });
  it("copes with silence, nothing and almost nothing", () => {
    for (const n of [0, 1, 100, RATE]) {
      const l = measure([new Float32Array(n)], RATE);
      expect(l).toMatchObject({ integrated: -Infinity, range: 0, truePeak: -Infinity, clipped: 0 });
    }
    expect(measure([sine(1000, 4800, 0.1)], RATE).integrated).toBeCloseTo(-23, 0);
  });
});

describe("frequency view", () => {
  const view = { columns: 40, rows: 60, fftSize: 2048, minHz: 50, maxHz: 20000, pad: 1024 };
  it("shows a tone at its level, row and time", () => {
    const x = new Float32Array(RATE + 2048);
    x.set(sine(1000, RATE / 2, 0.1), 1024 + RATE / 2);
    for (const scale of ["log", "linear"] as const) {
      const out = spectrogram(x, RATE, { ...view, scale }),
        column = (c: number) => out.subarray(c * 60, (c + 1) * 60),
        late = column(30),
        top = late.indexOf(Math.max(...late)),
        t = (top + 0.5) / 60,
        hz = scale === "log" ? 50 * 400 ** t : 50 + 19950 * t;
      expect(out.length).toBe(2400);
      expect(Math.max(...late)).toBeGreaterThan(-21.5);
      expect(Math.max(...late)).toBeLessThan(-19.9);
      expect(Math.abs(hz - 1000)).toBeLessThan(scale === "log" ? 60 : 170);
      expect(Math.max(...column(10))).toBeLessThan(-100);
      // The last column is as bright as the rest thanks to the context.
      expect(late[top] - column(38)[top]).toBeLessThan(0.5);
    }
  });
});

describe("band edits", () => {
  const n = RATE,
    x = sine(300, n, 0.2).map((v, i) => v + 0.2 * Math.sin((2 * Math.PI * 3000 * i) / RATE));
  it("lowers only the band, and only in the middle", () => {
    const pad = 12000,
      [y] = gainInBand([x], RATE, 2000, 4000, -30, pad),
      middle = y.slice(14000, -14000);
    expect(db(levelAt(middle, 3000) / 0.2)).toBeCloseTo(-30, 0);
    expect(Math.abs(db(levelAt(middle, 300) / 0.2))).toBeLessThan(0.05);
    expect(worst(x.slice(0, pad - 480), y.slice(0, pad - 480))).toBe(0);
    expect(worst(x.slice(-pad + 480), y.slice(-pad + 480))).toBe(0);
    const [all] = gainInBand([x], RATE, 2000, 4000, 6);
    expect(db(levelAt(all, 3000) / 0.2)).toBeCloseTo(6, 1);
  });
  it("takes a beep out and leaves the room sound", () => {
    const pad = 24000,
      room = noise(3 * pad, 0.02),
      beep = room.map((v, i) => (i >= pad && i < 2 * pad ? v + 0.3 * Math.sin(i * 0.13) : v)),
      hz = (0.13 * RATE) / (2 * Math.PI),
      [y] = healBand([beep], RATE, hz - 200, hz + 200, pad),
      part = (s: Float32Array) => s.slice(pad + 2000, 2 * pad - 2000);
    expect(db(levelAt(part(y), hz) / 0.3)).toBeLessThan(-45);
    expect(Math.abs(db(rms(part(y)) / rms(part(room))))).toBeLessThan(0.5);
    // Other frequencies are untouched.
    expect(levelAt(part(y), 5000)).toBeCloseTo(levelAt(part(beep), 5000), 5);
  });
});
