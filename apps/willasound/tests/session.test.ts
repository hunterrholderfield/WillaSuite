import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { effects } from "../src/dsp/effects";
import { defaults } from "../src/dsp/types";
import { readSession, writeSession } from "../src/io/session";
import { decodeWav } from "../src/io/wav";
import { addBuffer, getBuffer, readSound, silence, soundFrom } from "../src/model/audio";
import {
  type Clip,
  MAX_DB,
  MIN_DB,
  newClip,
  newProject,
  newTrack,
  type Project,
} from "../src/model/types";
import { connectToast } from "../src/state/store";

const ramp = (n: number, scale = 1) => Float32Array.from({ length: n }, (_, i) => (i / n) * scale);
const def = effects.find((e) => e.params.length > 0)!;
const effect = (id: string) => ({ id, type: def.id, on: true, params: defaults(def.params) });

/** Uses everything a session can hold. */
const full = (): Project => {
  const p = newProject(44100),
    stereo = soundFrom("Voice", [ramp(5000), ramp(5000, -1)]),
    mono = soundFrom("Drum", [ramp(300)]),
    bus = { ...newTrack("bus", "Reverb", 3), effects: [effect("fxbus")], volume: -3 };
  stereo.pieces = [
    { ...stereo.pieces[0], start: 1000, length: 2000 },
    ...silence(500),
    { ...stereo.pieces[0], start: 100, length: 50 },
  ];
  stereo.length = 2550;
  const clip: Clip = {
    ...newClip(stereo, 12345),
    offset: 10,
    length: 2000,
    gain: -4.5,
    fadeIn: { length: 100, shape: "slow" },
    fadeOut: { length: 200, shape: "smooth" },
    muted: true,
  };
  const { id, min, max } = def.params[0];
  return {
    ...p,
    tempo: { bpm: 93.5, beats: 3 },
    sounds: [stereo, mono],
    tracks: [
      {
        ...p.tracks[0],
        effects: [{ ...effect("fxone"), on: false }],
        lanes: [
          {
            target: "volume",
            points: [
              { at: 0, value: -6 },
              { at: 900, value: 3 },
            ],
          },
          { target: `fxone/${id}`, points: [{ at: 5, value: (min + max) / 2 }] },
        ],
        output: bus.id,
        sends: [{ bus: bus.id, level: -12 }],
        pan: -0.25,
        solo: true,
        armed: true,
        input: [2, 3],
        clips: [clip, newClip(mono, 0)],
      },
      { ...p.tracks[1], mute: true, color: 5 },
      bus,
    ],
    master: { volume: -1, effects: [effect("fxmain")] },
    markers: [{ id: "m1", at: 77, name: "Chorus é" }],
  };
};
/** Everything but where the samples are kept. */
const shape = (p: Project) => ({ ...p, sounds: p.sounds.map(({ pieces, ...s }) => s) });
const sessionJson = (bytes: Uint8Array) => JSON.parse(strFromU8(unzipSync(bytes)["session.json"]));
const pack = (json: unknown, files: Record<string, Uint8Array> = {}) =>
  zipSync({ "session.json": strToU8(JSON.stringify(json)), ...files }, { level: 0 });

let messages: string[] = [];
beforeEach(() => {
  messages = [];
  connectToast((text) => messages.push(text));
});

describe("session files", () => {
  it("keep everything, under new buffer ids", async () => {
    const p = full(),
      back = await readSession(await writeSession(p));
    expect(shape(back)).toEqual(shape(p));
    back.sounds.forEach((s, i) => {
      expect(readSound(s, 0, s.length)).toEqual(readSound(p.sounds[i], 0, s.length));
      expect(s.pieces[0].buffer).not.toBe(p.sounds[i].pieces[0].buffer);
    });
    expect(back.sounds[0].pieces.map((x) => x.length)).toEqual([2000, 500, 50]);
    expect(messages).toEqual([]);
  });

  it("leave out samples that nothing uses", async () => {
    const p = newProject(8000),
      sound = soundFrom("Long", [ramp(200000)]),
      { buffer } = sound.pieces[0];
    addBuffer([ramp(9999)]);
    sound.pieces = [
      { buffer, start: 150000, length: 100 },
      { buffer, start: 10, length: 100 },
      { buffer, start: 60, length: 100 },
    ];
    sound.length = 300;
    const bytes = await writeSession({ ...p, sounds: [sound] }),
      files = unzipSync(bytes);
    expect(Object.keys(files)).toEqual(["session.json", "audio/1.wav"]);
    expect(decodeWav(files["audio/1.wav"]).channels[0]).toHaveLength(250);
    const [back] = (await readSession(bytes)).sounds;
    expect(readSound(back, 0, 300)).toEqual(readSound(sound, 0, 300));
  });

  it("store silence as a level, not as zero dB", async () => {
    const p = newProject();
    p.tracks[0].volume = -Infinity;
    expect((await readSession(await writeSession(p))).tracks[0].volume).toBe(MIN_DB);
  });
});

describe("files that cannot be trusted", () => {
  it("are refused with a reason", async () => {
    await expect(readSession(strToU8("hello"))).rejects.toThrow("damaged");
    await expect(readSession(zipSync({ "a.txt": strToU8("x") }))).rejects.toThrow("damaged");
    await expect(readSession(pack([]))).rejects.toThrow("not a WillaSound session");
    await expect(readSession(pack({ version: 2 }))).rejects.toThrow("newer version");
    const good = await writeSession(full());
    await expect(readSession(good.subarray(0, good.length - 30))).rejects.toThrow("damaged");
  });

  it("cannot fill the memory", async () => {
    // Just over what a session may unpack to, because packing it is the slow part.
    const zeros = new Uint8Array(66 * 2 ** 20),
      bomb = zipSync({ "session.json": strToU8('{"version":1}'), "audio/1.wav": zeros });
    expect(bomb.length).toBeLessThan(200_000);
    await expect(readSession(bomb)).rejects.toThrow("damaged");
    await expect(readSession(zipSync({ "session.json": zeros }))).rejects.toThrow("damaged");
  }, 30_000);

  it("are repaired where possible", async () => {
    const bytes = await writeSession(full()),
      json = sessionJson(bytes),
      wav = unzipSync(bytes)["audio/1.wav"],
      [track, second, bus] = json.tracks,
      [clip] = track.clips,
      { id: param, max } = def.params[0];
    json.rate = 1e9;
    json.tempo = { bpm: "fast", beats: -4 };
    json.sounds[0].name = "a\n\u202egnp.exe";
    json.sounds[0].pieces = [
      { buffer: "1", start: 2040, length: 1e12 },
      { buffer: "1", start: -5, length: 10.4 },
      { buffer: "9", start: 0, length: 40 },
      { buffer: "../../etc", start: 0, length: null },
      null,
    ];
    json.sounds.push({ ...json.sounds[0], name: "Double" });
    track.volume = 1e9;
    track.pan = null;
    track.color = 99;
    track.input = [-1, "x"];
    track.output = second.id;
    track.sends = [{ bus: "nowhere", level: 0 }, { bus: bus.id }, { bus: bus.id, level: 99 }];
    track.effects = [
      { id: "fxone", type: def.id, params: { [param]: 1e300, evil: 1 } },
      { id: "x", type: "constructor", params: {} },
      { id: "fxone", type: def.id },
    ];
    track.lanes = [
      { target: "pan", points: [{ at: 9, value: 5 }, { at: 1, value: -5 }, { at: "2" }] },
      { target: "x/amount", points: [{ at: 0, value: 0 }] },
      { target: "volume", points: "none" },
    ];
    track.clips = [
      { ...clip, offset: 60, length: 1e9, start: -7, fadeIn: { length: 1e9, shape: "zigzag" } },
      { ...clip, sound: "gone" },
      { ...clip, offset: 1e9 },
      clip,
    ];
    second.id = "__proto__";
    bus.id = track.id;
    bus.output = bus.id;
    json.markers = [{ at: 5 }, { at: null, name: "x" }, { at: 2, name: 7 }];
    json.tracks = [bus, track, second];

    const p = await readSession(pack(json, { "audio/1.wav": wav, "audio/../../x": wav }));
    expect(p.rate).toBe(192000);
    expect(p.tempo).toEqual({ bpm: 120, beats: 1 });
    expect(p.sounds).toHaveLength(2);
    const [s] = p.sounds;
    expect(s.name).toBe("agnp.exe");
    expect(s.pieces.map((x) => x.length)).toEqual([
      getBuffer(s.pieces[0].buffer)!.length - 2040,
      10,
      40,
    ]);
    expect(s.pieces[2].buffer).toBe("");
    expect(s.length).toBe(s.pieces.reduce((n, x) => n + x.length, 0));

    expect(p.tracks.map((t) => t.kind)).toEqual(["audio", "audio", "bus"]);
    const [t] = p.tracks;
    expect(t).toMatchObject({ volume: MAX_DB, pan: 0, color: 7, input: [0], output: null });
    expect(t.effects).toHaveLength(2);
    expect(t.effects[0].params).toEqual({ ...defaults(def.params), [param]: max });
    expect(t.lanes).toEqual([
      {
        target: "pan",
        points: [
          { at: 1, value: -1 },
          { at: 9, value: 1 },
        ],
      },
    ]);
    expect(t.clips).toHaveLength(2);
    expect(t.clips[0]).toMatchObject({ start: 0, offset: 60, length: s.length - 60 });
    expect(t.clips[0].fadeIn).toEqual({ length: s.length - 60, shape: "equal" });
    expect(t.clips[0].fadeOut.length).toBe(0);
    expect(p.markers.map((m) => [m.at, m.name])).toEqual([
      [2, ""],
      [5, ""],
    ]);
    const ids = [...p.tracks, ...p.markers, ...p.sounds, ...t.effects, ...t.clips].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain("__proto__");
    expect(messages[0]).toContain("replaced with silence");
  });
});

/* ---------- recovery ---------- */

/** Just enough of IndexedDB: transactions that finish by themselves, and copies on the way in and out. */
const fakeDatabase = () => {
  const data: Record<string, Map<string, unknown>> = { session: new Map(), buffers: new Map() },
    puts: string[] = [];
  const state = { data, puts, full: false };
  const later = (fn: () => void) => void Promise.resolve().then(fn);
  const request = (result: unknown) => {
    const r: Record<string, unknown> = { result };
    later(() => (r.onsuccess as () => void)?.());
    return r;
  };
  const objectStore = (name: string) => ({
    get: (key: string) => request(structuredClone(data[name].get(key))),
    getAllKeys: () => request([...data[name].keys()]),
    put: (value: unknown, key: string) => {
      if (state.full) return;
      puts.push(`${name}/${key}`);
      data[name].set(key, structuredClone(value));
    },
    delete: (key: string) => data[name].delete(key),
    clear: () => data[name].clear(),
  });
  const db = {
    transaction: () => {
      const t: Record<string, unknown> = { objectStore, error: new Error("full") };
      setTimeout(() => (t[state.full ? "onabort" : "oncomplete"] as () => void)?.());
      return t;
    },
  };
  vi.stubGlobal("indexedDB", { open: () => request(db) });
  return state;
};
/** The module as it is when the app has just started. */
const launch = async () => {
  vi.resetModules();
  const recovery = await import("../src/io/recovery"),
    store = await import("../src/state/store"),
    audio = await import("../src/model/audio");
  store.connectToast((text) => messages.push(text));
  const stop = recovery.startRecovery();
  await recovery.recoveryReady();
  return { ...recovery, ...store, ...audio, stop };
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("recovery", () => {
  it("brings back unsaved work, storing samples only once", async () => {
    const disk = fakeDatabase(),
      app = await launch();
    expect(messages).toEqual([]);
    const sound = app.soundFrom("Take", [ramp(100)]),
      { buffer } = sound.pieces[0];
    app.edit("Add", (p) => ({ ...p, sounds: [sound] }));
    expect(disk.puts).toEqual([]);
    await wait(1700);
    expect(disk.puts).toEqual([`buffers/${buffer}/0`, `buffers/${buffer}`, "session/unsaved"]);
    app.beginGesture();
    app.edit("Move", (p) => ({ ...p, markers: [{ id: "a", at: 1, name: "" }] }));
    await wait(1700);
    expect(disk.puts).toHaveLength(3);
    app.endGesture("Move");
    await wait(1700);
    expect(disk.puts.slice(3)).toEqual(["session/unsaved"]);
    app.stop();

    const again = await launch();
    expect(messages).toEqual(['Brought back unsaved changes to "Untitled".']);
    const { project } = again.get();
    expect(again.isDirty()).toBe(true);
    expect(project.markers).toEqual([{ id: "a", at: 1, name: "" }]);
    expect(again.readSound(project.sounds[0], 0, 100)[0]).toEqual(ramp(100));

    // Saving removes the copy, but keeps the samples for the next edit.
    again.set({ saved: project });
    await wait(20);
    expect(disk.data.session.size).toBe(0);
    expect([...disk.data.buffers.keys()]).toEqual([`${buffer}/0`, buffer]);
    await again.clearRecovery();
    expect(disk.data.buffers.size).toBe(0);
    again.stop();
  }, 10000);

  it("warns once when there is no room", async () => {
    const disk = fakeDatabase(),
      app = await launch();
    disk.full = true;
    for (const name of ["a", "b"]) {
      app.edit("Name", (p) => ({ ...p, markers: [{ id: name, at: 1, name }] }));
      await wait(1600);
    }
    expect(messages).toEqual(["This session could not be backed up automatically. Save it often."]);
    app.stop();
  }, 10000);
});
