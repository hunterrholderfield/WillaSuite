import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeAiff } from "../src/io/aiff";
import { type EncodeOptions, encodeAudio, FORMATS } from "../src/io/encode";
import { importAudio, toStereo } from "../src/io/import";
import { Md5 } from "../src/io/md5";
import { decodeWav, encodeWav } from "../src/io/wav";

afterEach(() => vi.unstubAllGlobals());

const RATE = 48000;
const tone = (n: number, hz: number, level = 0.5) =>
  Float32Array.from({ length: n }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
const chunk = (id: string, body: number[], size = body.length) => [
  ...ascii(id),
  ...u32(size),
  ...body,
  ...(body.length & 1 ? [0] : []),
];
const fmt = (tag: number, channels: number, bits: number, more: number[] = []) =>
  chunk("fmt ", [
    ...[tag & 255, tag >> 8, channels, 0],
    ...u32(RATE),
    ...u32((RATE * channels * bits) / 8),
    ...[(channels * bits) / 8, 0, bits, 0],
    ...more,
  ]);
const wav = (...chunks: number[][]) =>
  Uint8Array.from([...ascii("RIFF"), ...u32(0), ...ascii("WAVE"), ...chunks.flat()]);
const largest = (a: Float32Array, b: Float32Array) =>
  a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

describe("WAV", () => {
  it("reads known samples of every size", () => {
    const eight = decodeWav(wav(fmt(1, 1, 8), chunk("data", [128, 255, 0])));
    expect([...eight.channels[0]]).toEqual([0, 127 / 128, -1]);
    const sixteen = decodeWav(wav(fmt(1, 2, 16), chunk("data", [0, 64, 0, 128, 255, 255, 1, 0])));
    expect(sixteen.channels.map((c) => [...c])).toEqual([
      [0.5, -1 / 32768],
      [-1, 1 / 32768],
    ]);
    const deep = decodeWav(wav(fmt(1, 1, 24), chunk("data", [0, 0, 192, 0, 0, 64])));
    expect([...deep.channels[0]]).toEqual([-0.5, 0.5]);
    // Extensible, where the real format comes first in a long id.
    const guid = [22, 0, 32, 0, 0, 0, 0, 0, 3, 0, ...new Array(14).fill(0)];
    const bytes = [...new Uint8Array(Float32Array.of(0.25, Number.NaN, 1.5).buffer)];
    const float = decodeWav(wav(fmt(0xfffe, 1, 32, guid), chunk("data", bytes)));
    expect([...float.channels[0]]).toEqual([0.25, 0, 1.5]);
  });

  it("recovers interrupted recordings and skips what it does not know", () => {
    const body = [0, 64, 0, 64, 0, 64];
    for (const size of [0, 0xffffffff, 1000])
      expect(
        decodeWav(wav(chunk("junk", [1, 2, 3]), fmt(1, 1, 16), chunk("data", body, size)))
          .channels[0],
      ).toHaveLength(3);
    const empty = decodeWav(wav(fmt(1, 1, 16), chunk("data", []), chunk("LIST", ascii("INFO"))));
    expect(empty.channels[0]).toHaveLength(0);
  });

  it("explains damaged files", () => {
    expect(() => decodeWav(new Uint8Array(3))).toThrow("not a WAV");
    expect(() => decodeWav(wav(fmt(1, 1, 16)))).toThrow("no sound");
    expect(() => decodeWav(wav(fmt(1, 0, 16), chunk("data", [0, 0])))).toThrow("damaged");
  });

  it("keeps samples and markers", async () => {
    const channels = [tone(5001, 440), tone(5001, 1000)],
      markers = [
        { at: 10, name: "Één" },
        { at: 4000, name: "" },
      ];
    for (const [depth, error] of [
      [16, 0.51 / 32768],
      [24, 0.51 / 8388608],
      [32, 0],
    ] as const) {
      const back = decodeWav(await encodeAudio(channels, 44100, { format: "wav", depth, markers }));
      expect(back.rate).toBe(44100);
      expect(back.markers).toEqual(markers);
      back.channels.forEach((c, i) => {
        expect(c).toHaveLength(5001);
        expect(largest(c, channels[i])).toBeLessThanOrEqual(error);
      });
    }
  });

  it("clips instead of wrapping, and dithers within two steps", async () => {
    const loud = Float32Array.of(3, -3, 1);
    const back = decodeWav(await encodeWav([loud], RATE, { depth: 16 }, () => undefined));
    expect([...back.channels[0]]).toEqual([32767 / 32768, -1, 32767 / 32768]);
    const quiet = new Float32Array(20000).fill(0.3 / 32768),
      noisy = decodeWav(
        await encodeWav([quiet], RATE, { depth: 16, dither: true }, () => undefined),
      ).channels[0];
    // Without dither this would all round to zero.
    expect((noisy.reduce((a, b) => a + b, 0) / noisy.length) * 32768).toBeCloseTo(0.3, 1);
    expect(Math.max(...noisy) * 32768).toBeLessThanOrEqual(1);
  });
});

describe("AIFF", () => {
  it("keeps samples, rate and markers", async () => {
    const channels = [tone(3001, 440)],
      markers = [
        { at: 5, name: "Intro" },
        { at: 3000, name: "Fin" },
      ];
    for (const depth of [16, 24] as const) {
      const back = decodeAiff(
        await encodeAudio(channels, 88200, { format: "aiff", depth, markers }),
      );
      expect(back.rate).toBe(88200);
      expect(back.markers).toEqual(markers);
      expect(largest(back.channels[0], channels[0])).toBeLessThan(0.51 / 2 ** (depth - 1));
    }
  });

  it("reads both byte orders and floats in AIFF-C", () => {
    const big = (n: number) => u32(n).reverse(),
      part = (id: string, body: number[]) => [...ascii(id), ...big(body.length), ...body],
      make = (kind: string, bits: number, data: number[]) => {
        const rate = [0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0],
          comm = [0, 1, ...big(2), 0, bits, ...rate, ...ascii(kind), 0, 0];
        return Uint8Array.from([
          ...ascii("FORM"),
          ...big(0),
          ...ascii("AIFC"),
          ...part("COMM", comm),
          ...part("SSND", [...big(0), ...big(0), ...data]),
        ]);
      };
    const little = decodeAiff(make("sowt", 16, [0, 64, 0, 192]));
    expect(little.rate).toBe(44100);
    expect([...little.channels[0]]).toEqual([0.5, -0.5]);
    expect([...decodeAiff(make("fl32", 32, [0x3f, 0, 0, 0, 0xbf, 0, 0, 0])).channels[0]]).toEqual([
      0.5, -0.5,
    ]);
    expect(() => decodeAiff(make("ima4", 16, [0, 0]))).toThrow("not supported");
  });
});

describe("FLAC", () => {
  it("computes MD5 across uneven pieces", () => {
    const md5 = new Md5(),
      text = new TextEncoder().encode("1234567890".repeat(8));
    md5.update(text.subarray(0, 7));
    md5.update(text.subarray(7, 75));
    md5.update(text.subarray(75));
    expect(hex(md5.digest())).toBe("57edf4a22be3c955ac49da2e2107b67a");
  });

  it("describes the sound correctly and is much smaller than WAV", async () => {
    const channels = [tone(50000, 440), tone(50000, 440, 0.4)],
      flac = await encodeAudio(channels, RATE, { format: "flac", depth: 16 }),
      wavFile = await encodeAudio(channels, RATE, { format: "wav", depth: 16 }),
      md5 = new Md5();
    md5.update(wavFile.subarray(44));
    const view = new DataView(flac.buffer);
    expect(hex(flac.subarray(0, 4))).toBe("664c6143");
    expect(view.getUint32(18) >>> 12).toBe(RATE);
    expect(view.getUint32(22)).toBe(50000);
    expect(hex(flac.subarray(26, 42))).toBe(hex(md5.digest()));
    expect(flac.length).toBeLessThan(wavFile.length * 0.5);
  });

  it("does not grow noise by more than its headers", async () => {
    const noise = [0, 1].map(() =>
      Float32Array.from({ length: 9000 }, () => Math.random() * 2 - 1),
    );
    const flac = await encodeAudio(noise, RATE, { format: "flac", depth: 24 });
    expect(flac.length).toBeLessThan(9000 * 6 + 200);
  });
});

describe("MP3", () => {
  it("writes tags and frames at the chosen bitrate", async () => {
    const mp3 = await encodeAudio([tone(RATE, 440)], RATE, {
      format: "mp3",
      bitrate: 128,
      tags: { title: "Hé" },
    });
    expect(String.fromCharCode(...mp3.subarray(0, 3))).toBe("ID3");
    const size = 10 + mp3[9];
    expect(hex(mp3.subarray(21, size))).toBe("fffe4800e900");
    // MPEG 1 layer 3, 128 kbps, 48 kHz.
    expect(mp3[size]).toBe(0xff);
    expect(mp3[size + 1] & 0xfe).toBe(0xfa);
    expect(mp3[size + 2] >> 2).toBe(0b100101);
    expect((mp3.length - size) / 16000).toBeCloseTo(1, 0);
  });

  it("refuses rates that MP3 does not have", async () => {
    const go = (rate: number, o: Partial<EncodeOptions> = {}) =>
      encodeAudio([tone(100, 440)], rate, { format: "mp3", ...o });
    await expect(go(96000)).rejects.toThrow("96000 Hz");
    await expect(go(RATE, { bitrate: 100 })).rejects.toThrow("100 kbps");
  });
});

it("encodes silence of no length in every format", async () => {
  for (const { id } of FORMATS)
    await expect(encodeAudio([new Float32Array()], RATE, { format: id })).resolves.toBeTruthy();
});

describe("importing", () => {
  it("converts the rate and moves markers along", async () => {
    const file = await encodeAudio([tone(4410, 440)], 44100, {
      format: "wav",
      markers: [{ at: 441, name: "A" }],
    });
    const { channels, markers } = await importAudio("a.wav", file, RATE);
    expect(channels[0]).toHaveLength(4800);
    expect(markers).toEqual([{ at: 480, name: "A" }]);
  });

  it("mixes 5.1 down to stereo without the bass channel", () => {
    const [l, r] = toStereo([1, 2, 4, 100, 8, 16].map((v) => Float32Array.of(v)));
    expect(l[0]).toBeCloseTo(1 + (4 + 8) * Math.SQRT1_2, 4);
    expect(r[0]).toBeCloseTo(2 + (4 + 16) * Math.SQRT1_2, 4);
  });

  it("names the file when nothing can read it", async () => {
    vi.stubGlobal(
      "OfflineAudioContext",
      class {
        decodeAudioData = () => Promise.reject(new Error("no"));
      },
    );
    await expect(importAudio("x.ogg", new Uint8Array(20), RATE)).rejects.toThrow(
      /"x\.ogg".*Convert it to WAV/,
    );
    await expect(importAudio("e.wav", wav(fmt(1, 1, 16), chunk("data", [])), RATE)).rejects.toThrow(
      '"e.wav" has no sound',
    );
  });
});
