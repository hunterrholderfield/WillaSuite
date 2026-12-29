import { beforeEach, describe, expect, it, vi } from "vitest";
import { readPeaks, readSound, soundFrom } from "../src/model/audio";
import { newClip, newProject, type Sound, soundById } from "../src/model/types";
import { edit, get, loadProject, putSound, set, undo } from "../src/state/store";
import * as wave from "../src/state/wave";
import { formatTime, parseTime } from "../src/ui/time/format";
import { snapTo } from "../src/ui/time/snap";
import { ticks } from "../src/ui/time/ticks";
import { zoomAt } from "../src/ui/time/zoom";
import { readLevels } from "../src/ui/wave/energy";

vi.mock("../src/engine/player", () => ({ createPlayer: () => ({}) }));
vi.mock("../src/engine/record", () => ({ startRecording: () => Promise.reject() }));

const RATE = 48000;
const constant = (value: number, length = 1000) => new Float32Array(length).fill(value);
const sine = (hz: number, length: number, level = 0.5) =>
  Float32Array.from({ length }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));
const open = (...channels: Float32Array[]) => {
  const sound = soundFrom("Test", channels),
    p = newProject(RATE);
  p.sounds = [sound];
  p.tracks[0].clips = [newClip(sound, 0)];
  loadProject(p, "Test", null);
  set({ open: sound.id, view: "wave", clipboard: null });
  return sound;
};
const current = (): Sound => soundById(get().project, get().open)!;
const read = () => readSound(current(), 0, current().length);
const select = (from: number, to: number) => set({ waveSel: { from, to } });
const biggestStep = (x: Float32Array) => {
  let most = 0;
  for (let i = 1; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - x[i - 1]));
  return most;
};
const rms = (x: Float32Array) => Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length);

beforeEach(() => {
  open(constant(0.5));
});

describe("cutting and pasting", () => {
  it("cuts exactly the selection, without a click, as one undo step", () => {
    const x = constant(0.6, 4000).fill(-0.6, 2000);
    const before = open(x);
    select(1000, 2500);
    wave.cutAudio();
    expect(current().length).toBe(2500);
    expect(biggestStep(read()[0])).toBeLessThan(0.05);
    expect(get().waveSel).toEqual({ from: 1000, to: 1000 });
    expect(get().project.tracks[0].clips[0].length).toBe(2500);
    expect(get().past).toHaveLength(1);
    undo();
    expect(current()).toBe(before);
  });

  it("inserts at the cursor and replaces a selection, with exact lengths and smooth joins", () => {
    open(constant(0.5, 3000).fill(-0.5, 2000));
    select(2200, 2700);
    wave.copyAudio();
    select(0, 0);
    set({ waveCursor: 1000 });
    wave.pasteAudio();
    expect(current().length).toBe(3500);
    expect(get().waveSel).toEqual({ from: 1000, to: 1500 });
    expect(read()[0][1250]).toBe(-0.5);
    expect(read()[0][999]).toBe(0.5);
    expect(biggestStep(read()[0].subarray(0, 2000))).toBeLessThan(0.05);
    select(0, 2000);
    wave.pasteAudio();
    expect(current().length).toBe(2000);
  });

  it("does not click when pasting after the very end", () => {
    select(0, 500);
    wave.copyAudio();
    select(0, 0);
    set({ waveCursor: 1000 });
    wave.gainAudio(-20);
    set({ waveCursor: 1000 });
    select(0, 0);
    wave.pasteAudio();
    expect(current().length).toBe(1500);
    expect(biggestStep(read()[0])).toBeLessThan(0.05);
  });

  it("converts between mono and stereo", () => {
    open(constant(0.2), constant(0.6));
    wave.copyAudio();
    const mono = soundFrom("Mono", [constant(0)]);
    edit("Add", (p) => putSound(p, mono), { open: mono.id, waveCursor: 500 });
    wave.pasteAudio();
    expect(read()).toHaveLength(1);
    expect(read()[0][1000]).toBeCloseTo(0.4);
    // The waveform must show the average as well, not only the left channel.
    expect(readPeaks(current(), 0, 1000, 1, 1)[1]).toBeCloseTo(0.4);
  });

  it("mixes into what is there and grows the sound when needed", () => {
    select(0, 600);
    wave.copyAudio();
    select(0, 0);
    set({ waveCursor: 700 });
    wave.pasteMix();
    expect(current().length).toBe(1300);
    expect(read()[0][850]).toBeCloseTo(1);
    expect(read()[0][1150]).toBeCloseTo(0.5);
    expect(biggestStep(read()[0])).toBeLessThan(0.05);
  });
});

describe("one channel", () => {
  beforeEach(() => {
    open(constant(0.5), constant(0.25));
    set({ waveChannels: [false, true] });
    select(200, 800);
  });
  it("deletes to silence and leaves the length and the other channel alone", () => {
    wave.deleteAudio();
    const [l, r] = read();
    expect(current().length).toBe(1000);
    expect(l.every((v) => v === 0.5)).toBe(true);
    expect(r[500]).toBe(0);
    expect(r[900]).toBe(0.25);
    expect(biggestStep(r)).toBeLessThan(0.05);
  });
  it("copies it as mono and pastes over it", () => {
    wave.copyAudio();
    expect(get().clipboard).toMatchObject({ channels: 1 });
    set({ waveChannels: [true, false], waveSel: { from: 0, to: 0 }, waveCursor: 600 });
    wave.pasteAudio();
    expect(current().length).toBe(1000);
    expect(read()[0][900]).toBe(0.25);
    expect(read()[1][900]).toBe(0.25);
  });
  it("crops by silencing the rest", () => {
    wave.cropAudio();
    const [l, r] = read();
    expect([current().length, l[50], r[50], r[500], r[950]]).toEqual([1000, 0.5, 0, 0.25, 0]);
  });
  it("keeps the length when a process changes it", async () => {
    await wave.applyProcess("stretch", { length: 200, speed: 50 });
    expect(current().length).toBe(1000);
    expect(read()[0].every((v) => v === 0.5)).toBe(true);
  });
});

describe("levels, silence and fades", () => {
  it("changes only the selection", () => {
    select(300, 700);
    wave.gainAudio(-6.0206);
    const [x] = read();
    expect(x[500]).toBeCloseTo(0.25);
    expect([x[299], x[700]]).toEqual([0.5, 0.5]);
    expect(biggestStep(x)).toBeLessThan(0.01);
  });
  it("covers the whole sound without a selection", () => {
    wave.gainAudio(6.0206);
    expect([...new Set([...read()[0]].map((v) => v.toFixed(3)))]).toEqual(["1.000"]);
  });
  it("silences and inserts silence", () => {
    select(300, 700);
    wave.silenceAudio();
    expect(read()[0][500]).toBe(0);
    expect(current().length).toBe(1000);
    expect(biggestStep(read()[0])).toBeLessThan(0.05);
    select(0, 0);
    set({ waveCursor: 100 });
    wave.insertSilence(1);
    expect(current().length).toBe(1000 + RATE);
    expect(get().waveSel).toEqual({ from: 100, to: 100 + RATE });
  });
  it("fades from nothing to full and back", () => {
    wave.fadeAudio("in", "linear");
    expect(read()[0][0]).toBe(0);
    expect(read()[0][500]).toBeCloseTo(0.25, 2);
    expect(read()[0][999]).toBeCloseTo(0.5);
    wave.fadeAudio("out", "linear");
    expect(read()[0][999]).toBe(0);
  });
  it("makes mono from the average and stereo from the same on both sides", () => {
    open(constant(0.2), constant(0.6));
    wave.toMono();
    expect([current().channels, read()[0][10]]).toEqual([1, expect.closeTo(0.4)]);
    wave.toStereo();
    expect(read().map((x) => x[10])).toEqual([expect.closeTo(0.4), expect.closeTo(0.4)]);
  });
  it("opens the selection as a new sound", () => {
    select(100, 400);
    wave.copyToNewSound();
    expect(get().project.sounds).toHaveLength(2);
    expect(current()).toMatchObject({ name: "Test copy", length: 300 });
  });
});

describe("long tasks", () => {
  it("applies an effect to the selection only", async () => {
    select(200, 800);
    await wave.applyEffects([{ type: "gain", params: { gain: -6.0206 } }], false);
    expect(read()[0][500]).toBeCloseTo(0.25, 2);
    expect(read()[0][100]).toBe(0.5);
    expect(current().length).toBe(1000);
    expect(get().busy).toBeNull();
  });
  it("fills the selection with a tone, or inserts it at the cursor", async () => {
    await wave.applyProcess("tone", { shape: 0, frequency: 440, end: 440, level: -6 }, 0.5);
    expect(current().length).toBe(1000 + RATE / 2);
    select(100, 700);
    await wave.applyProcess("tone", { shape: 0, frequency: 440, end: 440, level: -6 });
    expect(current().length).toBe(1000 + RATE / 2);
  });
  it("lowers one band and leaves the others", async () => {
    const low = sine(200, RATE),
      high = sine(5000, RATE);
    open(low.map((v, i) => v + high[i]));
    set({ band: { low: 3000, high: 8000 } });
    select(10000, 40000);
    await wave.bandGain(-60);
    const [x] = read();
    expect(rms(x.slice(15000, 35000))).toBeCloseTo(rms(low), 2);
    expect(rms(x.slice(0, 5000))).toBeCloseTo(0.5, 2);
    expect(current().length).toBe(RATE);
  });
  it("heals next to the start without changing the length", async () => {
    open(sine(300, RATE).fill(0.9, 500, 700));
    select(500, 700);
    await wave.healBand();
    expect(current().length).toBe(RATE);
    expect(Math.max(...read()[0].slice(520, 680))).toBeLessThan(0.7);
  });
  it("changes nothing when cancelled, and refuses edits meanwhile", async () => {
    const before = current(),
      task = wave.applyEffects([{ type: "gain", params: { gain: -6 } }], false);
    expect(get().busy).toMatchObject({ label: "Gain" });
    wave.deleteAudio();
    expect(current()).toBe(before);
    wave.cancelBusy();
    expect(get().busy).toBeNull();
    await task;
    expect(current()).toBe(before);
  });
  it("drops a result when the sound changed in the meantime", async () => {
    const task = wave.applyEffects([{ type: "gain", params: { gain: -6 } }], false),
      other = { ...current(), name: "Renamed" };
    edit("Rename", (p) => putSound(p, other));
    await task;
    expect(current()).toBe(other);
  });
});

describe("time axis", () => {
  const p = newProject(RATE);
  it("writes and reads positions in every format", () => {
    expect(formatTime(RATE * 59.9999, p, "time", true)).toBe("1:00.000");
    expect(formatTime(RATE * 3725.5, p, "time")).toBe("1:02:05.5");
    expect(formatTime(RATE * 4.25, p, "beats", true)).toBe("3.1.500");
    for (const format of ["time", "beats", "samples"] as const)
      expect(parseTime(formatTime(RATE * 83.25, p, format, true), p, format)).toBe(RATE * 83.25);
    expect(parseTime("1:02,5", p, "beats")).toBe(RATE * 62.5);
    expect(parseTime("250 ms", p, "samples")).toBe(RATE / 4);
    expect(["", "abc", "1:2:3:4", "0.1"].map((t) => parseTime(t, p, "beats"))).toEqual(
      Array(4).fill(null),
    );
  });
  it("labels round steps with room between them at every zoom", () => {
    for (const format of ["time", "beats", "samples"] as const)
      for (let per = 1 / 40; per < 1e6; per *= 1.7) {
        const major = ticks(p, format, { from: per * 5000, per }, 1200).filter((t) => t.major);
        expect(major.length).toBeGreaterThan(1);
        expect(major[1].x - major[0].x).toBeGreaterThanOrEqual(major[1].label.length * 6);
        expect(new Set(major.map((t) => t.label)).size).toBe(major.length);
      }
  });
  it("zooms around the pointer", () => {
    open(constant(0, 100000));
    set({ axisWidth: 1000, waveZoom: { from: 0, per: 100 } });
    zoomAt("wave", 4, 600);
    const { from, per } = get().waveZoom;
    expect(per).toBe(25);
    expect(from + 600 * per).toBe(60000);
    zoomAt("wave", 0.01, 600);
    expect(get().waveZoom).toEqual({ from: 0, per: 100 });
  });
  it("snaps to clip edges within 8 px, but not to clips being moved", () => {
    open(constant(0, 100000));
    set({ snap: true, timeFormat: "time" });
    const { project } = get(),
      clip = project.tracks[0].clips[0].id;
    expect(snapTo(project, 100070, 10)).toBe(100000);
    expect(snapTo(project, 100070, 10, [], [clip])).not.toBe(100000);
    expect(snapTo(project, 5030, 10, [5000])).toBe(5000);
  });
});

it("reads average levels at any zoom", async () => {
  const sound = soundFrom("Sine", [sine(480, RATE * 4)]);
  readLevels(sound, 0, 0, RATE, 4);
  await vi.waitFor(() => expect(readLevels(sound, 0, 0, RATE, 4)[3]).toBeGreaterThan(0));
  for (const per of [200, 5000, RATE])
    expect(readLevels(sound, 0, RATE, per, 2)[1]).toBeCloseTo(0.5 / Math.SQRT2, 1);
});
