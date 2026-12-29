import { describe, expect, it } from "vitest";
import type { EffectDef } from "../src/dsp/types";
import { Deck, type FromDeck } from "../src/engine/deck";
import { Mixer, type PlayRange } from "../src/engine/mixer";
import { renderMix } from "../src/engine/render";
import { applyPatch, buffersOf, diff, type MixSession, toMix } from "../src/engine/session";
import { getBuffer, soundFrom } from "../src/model/audio";
import {
  type Clip,
  type Effect,
  gainToDb,
  newClip,
  newProject,
  newTrack,
  type Project,
  type Sound,
  type Track,
} from "../src/model/types";

const RATE = 48000;

/** Small effects whose output is easy to predict. */
const effects: Record<string, EffectDef> = {
  gain: {
    id: "gain",
    name: "",
    group: "Utility",
    summary: "",
    params: [{ id: "by", label: "", min: 0, max: 10, default: 1 }],
    presets: [],
    create() {
      let by = 1;
      return {
        set: (p) => {
          by = p.by;
        },
        reset() {},
        process(l, r, n) {
          for (let i = 0; i < n; i++) {
            l[i] *= by;
            r[i] *= by;
          }
        },
      };
    },
  },
  /** Passes sound on late, and says so. */
  late: {
    id: "late",
    name: "",
    group: "Utility",
    summary: "",
    params: [],
    presets: [],
    create() {
      const latency = 700,
        old = [new Float32Array(latency), new Float32Array(latency)];
      let at = 0;
      return {
        latency,
        set() {},
        reset() {
          for (const x of old) x.fill(0);
        },
        process(l, r, n) {
          for (let i = 0; i < n; i++) {
            const [a, b] = [old[0][at], old[1][at]];
            old[0][at] = l[i];
            old[1][at] = r[i];
            l[i] = a;
            r[i] = b;
            at = (at + 1) % latency;
          }
        },
      };
    },
  },
  /** Adds up everything it hears and fades slowly, so its output shows what it remembers. */
  ring: {
    id: "ring",
    name: "",
    group: "Space",
    summary: "",
    params: [],
    presets: [],
    tail: () => 1,
    create() {
      let l0 = 0,
        r0 = 0;
      return {
        set() {},
        reset() {
          l0 = r0 = 0;
        },
        process(l, r, n) {
          for (let i = 0; i < n; i++) {
            l[i] = l0 = l0 * 0.9995 + l[i];
            r[i] = r0 = r0 * 0.9995 + r[i];
          }
        },
      };
    },
  },
};
const find = (id: string) => effects[id];

let ids = 0;
const fx = (type: string, params = {}, on = true): Effect => ({
  id: `fx${ids++}`,
  type,
  on,
  params,
});
const ramp = (n: number, scale = 1) =>
  Float32Array.from({ length: n }, (_, i) => ((i + 1) / n) * scale);
const ones = (n: number, value = 1) => new Float32Array(n).fill(value);
const noise = (n: number, seed: number) => {
  let s = seed;
  return Float32Array.from({ length: n }, () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647 - 0.5;
  });
};

const session = (
  tracks: Track[],
  sounds: Sound[],
  master?: Partial<Project["master"]>,
): Project => ({
  ...newProject(RATE),
  sounds,
  tracks,
  master: { volume: 0, effects: [], ...master },
});
const track = (clips: Clip[], more: Partial<Track> = {}, kind: Track["kind"] = "audio"): Track => ({
  ...newTrack(kind, "", 0),
  clips,
  ...more,
});

const mixerFor = (p: Project) => {
  const m = new Mixer(RATE, find),
    s = toMix(p);
  for (const id of buffersOf(s)) m.addBuffer(id, getBuffer(id)!.channels);
  m.load(s);
  return m;
};
const make = (m: Mixer, n: number, block = 128) => {
  const l = new Float32Array(n),
    r = new Float32Array(n);
  for (let i = 0; i < n; i += block)
    m.render(l.subarray(i, i + block), r.subarray(i, i + block), Math.min(block, n - i));
  return [l, r];
};
const play = (
  p: Project,
  n: number,
  { from = 0, ...range }: PlayRange & { from?: number } = {},
  block = 128,
) => {
  const m = mixerFor(p);
  m.start(from, range);
  return make(m, n, block);
};
const near = (a: ArrayLike<number>, b: ArrayLike<number>, within = 1e-6) => {
  expect(a.length).toBe(b.length);
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  expect(worst).toBeLessThanOrEqual(within);
};
const biggestStep = (x: Float32Array) => {
  let most = 0;
  for (let i = 1; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - x[i - 1]));
  return most;
};

describe("clips", () => {
  it("lands on the exact sample, from pieces, silence and an offset", () => {
    const a = soundFrom("", [ramp(1000)]),
      b = soundFrom("", [ramp(500, 0.5), ramp(500, -0.5)]),
      cut: Sound = {
        ...b,
        length: 900,
        pieces: [
          { ...b.pieces[0], start: 100, length: 300 },
          { buffer: "", start: 0, length: 200 },
          { ...b.pieces[0], start: 0, length: 400 },
        ],
      },
      clip = { ...newClip(cut, 333), offset: 50, length: 700 },
      [l, r] = play(session([track([clip]), track([newClip(a, 700)])], [a, cut]), 2000);
    const wantL = new Float32Array(2000),
      wantR = new Float32Array(2000);
    for (let i = 0; i < 700; i++) {
      const s = i + 50,
        v = s < 300 ? (s + 101) / 1000 : s < 500 ? 0 : (s - 499) / 1000;
      wantL[333 + i] += v;
      wantR[333 + i] -= v;
    }
    for (let i = 0; i < 1000; i++) {
      wantL[700 + i] += (i + 1) / 1000;
      wantR[700 + i] += (i + 1) / 1000;
    }
    near(l, wantL);
    near(r, wantR);
  });

  it("applies gain and fades, and adds overlapping clips up", () => {
    const s = soundFrom("", [ones(1000)]),
      out = { ...newClip(s, 0), fadeOut: { length: 400, shape: "linear" as const } },
      into = { ...newClip(s, 600), fadeIn: { length: 400, shape: "linear" as const } },
      quiet = { ...newClip(s, 2000), gain: -20, fadeIn: { length: 100, shape: "equal" as const } },
      [l] = play(session([track([quiet, into, out])], [s]), 3100);
    near(l.subarray(0, 1600), ones(1600));
    expect(l[2000]).toBe(0);
    expect(l[2050]).toBeCloseTo(0.1 * Math.SQRT1_2, 6);
    expect(l[2500]).toBeCloseTo(0.1, 6);
    expect(l[3000]).toBe(0);
  });

  it("goes round a loop without losing a sample, also from the middle", () => {
    const s = soundFrom("", [ramp(5000)]),
      p = session([track([newClip(s, 0)])], [s]),
      [l] = play(p, 3000, { from: 700, loop: [500, 1277] });
    near(
      l,
      Float32Array.from({ length: 3000 }, (_, i) => (500 + ((200 + i) % 777) + 1) / 5000),
      1e-6,
    );
  });

  it("is silent after the end, except for effects that still ring", () => {
    const s = soundFrom("", [ones(5000)]),
      p = (list: Effect[]) => session([track([newClip(s, 0)], { effects: list })], [s]);
    expect(play(p([]), 3000, { end: 1001 })[0].indexOf(0)).toBe(1001);
    const [l] = play(p([fx("ring")]), 3000, { end: 1001 });
    expect(l[1500]).toBeCloseTo(l[1000] * 0.9995 ** 500, 1);
  });
});

describe("levels", () => {
  const mono = soundFrom("", [ones(4000)]),
    stereo = soundFrom("", [ones(4000), ones(4000)]);
  const at = (sound: Sound, more: Partial<Track>) => {
    const [l, r] = play(session([track([newClip(sound, 0)], more)], [sound]), 1000);
    return [l[500], r[500]];
  };

  it("pans mono at constant power and balances stereo, with no change in the middle", () => {
    expect(at(mono, {})).toEqual([1, 1]);
    expect(at(stereo, {})).toEqual([1, 1]);
    for (const pan of [-1, -0.4, 0.3, 1]) {
      const [l, r] = at(mono, { pan });
      expect(l * l + r * r).toBeCloseTo(2, 5);
      expect(r > l).toBe(pan > 0);
    }
    expect(at(stereo, { pan: 1 })[0]).toBeCloseTo(0, 6);
    expect(at(stereo, { pan: 1 })[1]).toBe(1);
    expect(at(stereo, { pan: -0.5 })[0]).toBe(1);
  });

  it("keeps the buses of a soloed track open, and only its own share of them", () => {
    const bus = track([], { effects: [fx("gain", { by: 10 })] }, "bus"),
      a = track([newClip(mono, 0)], { volume: -20, sends: [{ bus: bus.id, level: -20 }] }),
      b = track([newClip(mono, 0)], { output: bus.id }),
      out = (...tracks: Track[]) => play(session(tracks, [mono]), 1000)[0][500];
    expect(out(a, b, bus)).toBeCloseTo(0.1 + 0.1 + 10, 5);
    expect(out({ ...a, solo: true }, b, bus)).toBeCloseTo(0.2, 5);
    expect(out(a, { ...b, solo: true }, bus)).toBeCloseTo(10, 5);
    // A soloed bus plays what is sent to it, but not the tracks themselves.
    expect(out(a, b, { ...bus, solo: true })).toBeCloseTo(10.1, 5);
    expect(out({ ...a, solo: true }, b, { ...bus, mute: true })).toBeCloseTo(0.1, 5);
  });

  it("follows automation of volume and of effects", () => {
    const effect = fx("gain"),
      lanes = [
        {
          target: "volume",
          points: [
            { at: 0, value: -20 },
            { at: 2000, value: 0 },
          ],
        },
        {
          target: `${effect.id}/by`,
          points: [
            { at: 3000, value: 1 },
            { at: 3001, value: 2 },
          ],
        },
      ],
      [l] = play(
        session([track([newClip(mono, 0)], { volume: -60, effects: [effect], lanes })], [mono]),
        4000,
      );
    for (const i of [0, 700, 1500])
      expect(Math.abs(gainToDb(l[i]) - (-20 + i / 100))).toBeLessThan(0.03);
    expect(l[2500]).toBeCloseTo(1, 6);
    expect(l[3500]).toBeCloseTo(2, 6);
  });
});

describe("timing", () => {
  it("lines up tracks, buses and sends when effects are late, even while those are off", async () => {
    const click = ones(1),
      s = soundFrom("", [click]);
    for (const on of [true, false]) {
      const bus = track([], { effects: [fx("late", {}, on)] }, "bus"),
        p = session(
          [
            track([newClip(s, 400)]),
            track([newClip(s, 400)], { effects: [fx("late", {}, on), fx("late")] }),
            track([newClip(s, 400)], { sends: [{ bus: bus.id, level: 0 }] }),
            track([newClip(s, 400)], { output: bus.id, effects: [fx("late")] }),
            bus,
          ],
          [s],
          { effects: [fx("late")] },
        ),
        m = mixerFor(p);
      expect(m.latency).toBe(2800);
      m.metronome = true;
      m.start(0);
      const [l] = make(m, 5000);
      expect(l[400 + 2800]).toBeGreaterThan(4.5);
      expect(l[399 + 2800]).toBeLessThan(0.5);
      // The metronome's first beat is as late as everything else.
      expect(l.findIndex((v) => v !== 0)).toBe(2801);
    }
  });

  it("does not depend on how many samples are asked for at a time", () => {
    const s = soundFrom("", [noise(20000, 5)]),
      ring = fx("ring"),
      bus = track([], { effects: [fx("late")], pan: 0.3 }, "bus"),
      p = session(
        [
          track([newClip(s, 100)], {
            effects: [ring],
            lanes: [
              {
                target: "pan",
                points: [
                  { at: 0, value: -1 },
                  { at: 9000, value: 1 },
                ],
              },
            ],
          }),
          track([newClip(s, 0)], { sends: [{ bus: bus.id, level: -3 }] }),
          bus,
        ],
        [s],
      ),
      range = { from: 50, loop: [1000, 6011] as [number, number] },
      a = play(p, 12000, range, 128);
    for (const block of [1, 77, 4096]) {
      const b = play(p, 12000, range, block);
      expect(b[0]).toEqual(a[0]);
      expect(b[1]).toEqual(a[1]);
    }
  });

  it("makes stems that add up to the mix", async () => {
    const s = soundFrom("", [noise(9000, 1)]),
      t = soundFrom("", [noise(9000, 2), noise(9000, 3)]),
      bus = track([], { volume: -4 }, "bus"),
      p = session(
        [
          track([newClip(s, 0)], { pan: 0.4, sends: [{ bus: bus.id, level: -6 }] }),
          track([newClip(t, 1500)], { volume: 3 }),
          track([newClip(t, 100)], { output: bus.id }),
          bus,
        ],
        [s, t],
        { volume: -2 },
      ),
      range = { from: 300, to: 9300 },
      mix = await renderMix(p, range),
      stems = await Promise.all(
        [p.tracks[0], p.tracks[1], bus].map((x) => renderMix(p, { ...range, only: x.id })),
      );
    expect(mix[0].length).toBe(9000);
    for (const side of [0, 1])
      near(
        mix[side],
        mix[side].map((_, i) => stems.reduce((n, x) => n + x[side][i], 0)),
        1e-5,
      );
  });
});

describe("changes while playing", () => {
  const s = soundFrom("", [ones(200000, 0.5)]);

  it("moves faders and mutes smoothly, and leaves other tracks alone", () => {
    const a = track([newClip(s, 0)]),
      b = track([newClip(s, 0)]),
      p = session([a, b], [s]),
      m = mixerFor(p);
    m.start(0);
    make(m, 1000);
    m.load(toMix({ ...p, tracks: [{ ...a, volume: -20 }, b] }));
    const [l] = make(m, 6000);
    expect(biggestStep(l)).toBeLessThan(0.003);
    expect(l[5999]).toBeCloseTo(0.55, 5);
    m.load(toMix({ ...p, tracks: [{ ...a, mute: true }, b] }));
    expect(make(m, 6000)[0][5999]).toBe(0.5);
    m.load(toMix({ ...p, tracks: [b] }));
    const [rest] = make(m, 6000);
    expect(rest).toEqual(ones(6000, 0.5));
  });

  it("keeps what effects remember, and switches them without a click", () => {
    const ring = fx("ring"),
      a = track([newClip(s, 0)], { effects: [ring], volume: -40 }),
      p = session([a], [s]),
      m = mixerFor(p),
      same = mixerFor(p),
      other = fx("gain", { by: 0.2 });
    m.start(0);
    same.start(0);
    make(m, 20000);
    const before = make(same, 40000)[0].subarray(20000);
    const withGain = (on: boolean) =>
      toMix(session([{ ...a, effects: [ring, { ...other, on }] }], [s]));
    m.load(withGain(false));
    near(make(m, 5000)[0], before.subarray(0, 5000));
    m.load(withGain(true));
    const [on] = make(m, 5000);
    expect(biggestStep(on)).toBeLessThan(0.05);
    expect(on[4999]).toBeCloseTo(before[9999] * 0.2, 3);
    m.load(toMix(p));
    const [off] = make(m, 5000);
    expect(biggestStep(off)).toBeLessThan(0.05);
    near(off.subarray(1000), before.subarray(11000, 15000));
  });

  it("adds a late effect without a click and stays in time", () => {
    const wave = Float32Array.from({ length: 60000 }, (_, i) => 0.5 * Math.sin(i / 40)),
      tone = soundFrom("", [wave]),
      a = track([newClip(tone, 0)]),
      b = track([newClip(tone, 0)]),
      p = session([a, b], [tone]),
      m = mixerFor(p);
    m.start(0);
    make(m, 10000);
    m.load(toMix({ ...p, tracks: [{ ...a, effects: [fx("late")] }, b] }));
    const [l] = make(m, 10000);
    expect(biggestStep(l)).toBeLessThan(0.05);
    expect(m.latency).toBe(700);
    near(
      l.subarray(5000),
      wave.subarray(15000 - 700, 20000 - 700).map((v) => v * 2),
      1e-5,
    );
  });
});

describe("messages", () => {
  it("sends only what changed", () => {
    const s = soundFrom("", [ones(100)]),
      clips = [newClip(s, 0), newClip(s, 200)],
      a = track(clips),
      b = track([newClip(s, 0)]),
      p = session([a, b], [s]),
      first = toMix(p);
    let there: MixSession = applyPatch(null, structuredClone(diff(null, first)!));
    expect(there).toEqual(first);
    expect(diff(first, toMix({ ...p, markers: [] }))).toBeNull();

    const louder = toMix({ ...p, tracks: [{ ...a, volume: 3 }, b] }),
      fader = diff(first, louder)!;
    expect(fader.heads.map((h) => h.id)).toEqual([a.id]);
    expect(fader.clips).toEqual([]);
    there = applyPatch(there, structuredClone(fader));
    expect(there).toEqual(louder);

    const moved = toMix({
        ...p,
        tracks: [b, { ...a, volume: 3, clips: [{ ...clips[0], start: 50 }] }],
      }),
      move = diff(louder, moved)!;
    expect(move.clips).toEqual([
      { track: a.id, gone: [clips[1].id], put: [moved.tracks[1].clips[0]] },
    ]);
    expect(applyPatch(there, move)).toEqual(moved);
  });

  it("says where playback is and when it ended", () => {
    const heard: FromDeck[] = [],
      deck = new Deck(RATE, (m) => heard.push(m)),
      s = soundFrom("", [ones(1000)]),
      l = new Float32Array(128),
      r = new Float32Array(128);
    for (const x of s.pieces)
      deck.receive({ type: "buffer", id: x.buffer, channels: getBuffer(x.buffer)!.channels });
    deck.receive({
      type: "session",
      patch: diff(null, toMix(session([track([newClip(s, 0)])], [s])))!,
    });
    deck.receive({ type: "play", run: 7, from: 100, loop: null, end: 1000 });
    for (let i = 0; i < 100; i++) deck.process(l, r, 5000 + i * 128);
    expect(heard.filter((m) => m.type === "anchor")).toEqual([
      { type: "anchor", run: 7, frame: 5000, at: 100, loop: null },
    ]);
    expect(heard.filter((m) => m.type === "ended")).toEqual([
      { type: "ended", run: 7, frame: 5900 },
    ]);
  });
});
