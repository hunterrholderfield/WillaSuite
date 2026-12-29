import { describe, expect, it } from "vitest";
import { makeEffect } from "../src/core/effects";
import { makeClip, makeSequence, still } from "../src/core/factory";
import { partsOf } from "../src/engine/audio";
import { AUDIO_EFFECTS, effectsTail } from "../src/engine/audio-effects";
import { type ExportSettings, estimateSize } from "../src/engine/export";
import type { MediaFile } from "../src/engine/files";
import { blockReader, sniff } from "../src/engine/open-file";
import { type PcmReader, resample } from "../src/engine/pcm";

const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

function memoryFile(size: number) {
  const data = Uint8Array.from({ length: size }, (_, i) => (i * 31) % 251);
  const reads: [number, number][] = [];
  const file: MediaFile = {
    name: "x",
    path: null,
    size,
    read: async (a, b) => {
      reads.push([a, b]);
      return data.slice(a, b);
    },
  };
  return { data, reads, file };
}

describe("reading files", () => {
  it("returns the exact bytes across block borders and at the end", async () => {
    const { data, file } = memoryFile(3_000_001);
    const read = blockReader(file);
    for (const [a, b] of [
      [0, 10],
      [524_280, 524_300],
      [500_000, 2_200_000],
      [2_999_990, 3_000_001],
    ])
      expect(Buffer.compare(await read(a, b), data.slice(a, b))).toBe(0);
  });

  it("reads a block once and tries again after a failure", async () => {
    const { reads, file } = memoryFile(100);
    const read = blockReader(file);
    await Promise.all([read(0, 10), read(5, 50)]);
    expect(reads).toHaveLength(1);

    let broken = true;
    const flaky = blockReader({
      ...file,
      read: (a, b) => (broken ? Promise.reject(new Error("gone")) : file.read(a, b)),
    });
    await expect(flaky(0, 4)).rejects.toThrow("gone");
    broken = false;
    expect(await flaky(0, 4)).toHaveLength(4);
  });

  it("recognises files by content", () => {
    expect(sniff(bytes("RIFF1234WEBPVP8 "))).toEqual({ image: "WebP" });
    expect(sniff(bytes("RIFF1234WAVEfmt "))).toBeNull();
    expect(sniff(bytes("RIFF1234AVI LIST"))).toEqual({ unsupported: "an AVI" });
    expect(sniff(bytes("\0\0\0\x18ftypheic"))).toEqual({ image: "HEIC" });
    expect(sniff(bytes("\0\0\0\x18ftypisom"))).toBeNull();
  });
});

describe("clips on audio tracks", () => {
  const clip = (start: number, length: number) =>
    makeClip({ name: "a", kind: "media", mediaId: "m", start, length });

  it("reach into a crossfade and keep the same power", () => {
    const track = makeSequence().audio[0];
    track.clips = [clip(0, 100), clip(100, 100)];
    const [left, right] = track.clips.map((c) => c.id);
    track.transitions = [{ id: "t", type: "crossfade", left, right, length: 20 }];
    const [a, b] = partsOf(track);
    expect([a.from, a.to, b.from, b.to]).toEqual([0, 110, 90, 200]);
    for (const f of [90, 95, 100, 107, 110]) expect(a.gain(f) ** 2 + b.gain(f) ** 2).toBeCloseTo(1);
    expect(a.gain(110)).toBeCloseTo(0);
    expect(a.gain(50)).toBe(1);
  });

  it("follow volume keyframes and fades, and are silent at -60 dB", () => {
    const track = makeSequence().audio[0];
    const c = clip(10, 100);
    c.fadeIn = 10;
    c.props.volume = {
      value: 0,
      keys: [
        { id: "1", t: 50, v: 0, ease: "linear" },
        { id: "2", t: 60, v: -60, ease: "linear" },
      ],
    };
    track.clips = [c, { ...clip(200, 5), enabled: false }];
    const parts = partsOf(track);
    expect(parts).toHaveLength(1);
    const { gain } = parts[0];
    expect(gain(10)).toBe(0);
    expect(gain(15)).toBeCloseTo(0.5);
    expect(gain(61)).toBeCloseTo(10 ** (-6 / 20));
    expect(gain(70)).toBe(0);
  });
});

describe("resampling", () => {
  const rate = 44100;
  const tone = (i: number) => Math.sin((2 * Math.PI * 1000 * i) / rate);
  const reader = {
    read: async (from: number, to: number) => {
      const data = Float32Array.from({ length: to - from }, (_, i) => tone(from + i));
      return [data, data.slice()];
    },
  } as unknown as PcmReader;

  it.each([
    ["another rate", 5000.3, rate / 48000],
    ["double speed", 5000, 2],
    ["backwards", 90_000, -rate / 48000],
  ])("keeps a tone clean with %s, also across calls", async (_, base, step) => {
    const [a] = await resample(reader, base, step, 0, 700);
    const [b] = await resample(reader, base, step, 700, 700);
    const off = [...a, ...b].map((v, i) => Math.abs(v - tone(base + i * step)));
    expect(Math.max(...off)).toBeLessThan(2e-3);
  });

  it("plays whole samples backwards exactly", async () => {
    const [a] = await resample(reader, 1000, -1, 10, 3);
    expect([...a]).toEqual([989, 988, 987].map((i) => Math.fround(tone(i))));
  });
});

describe("effects", () => {
  it("give every number a sensible range", () => {
    for (const { params } of AUDIO_EFFECTS)
      for (const p of params)
        if (p.type === "number") {
          expect(p.default).toBeGreaterThanOrEqual(p.min!);
          expect(p.default).toBeLessThanOrEqual(p.max!);
        } else expect(p.options!.map(([v]) => v)).toContain(p.default);
  });

  it("know how long an echo rings, and ignore disabled ones", () => {
    const echo = makeEffect("echo");
    echo.params = { time: still(500), repeats: still(50), mix: still(50) };
    const tail = effectsTail([echo]);
    expect(0.5 ** (tail / 0.5 - 1)).toBeLessThan(1e-4);
    expect(effectsTail([{ ...echo, enabled: false }])).toBe(0);
  });
});

describe("export sizes", () => {
  const seq = makeSequence();
  const s: ExportSettings = {
    format: "wav",
    height: 1080,
    quality: "good",
    from: 0,
    to: 300,
    captions: true,
  };
  it("are exact for WAV and grow with quality and height", () => {
    expect(estimateSize(seq, s)).toBe(44 + 10 * 48000 * 4);
    const mp4 = { ...s, format: "mp4" as const };
    expect(estimateSize(seq, { ...mp4, quality: "best" })).toBeGreaterThan(estimateSize(seq, mp4));
    expect(estimateSize(seq, { ...mp4, height: 720 })).toBeLessThan(estimateSize(seq, mp4));
  });
});
