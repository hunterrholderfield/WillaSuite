import { beforeEach, expect, test } from "vitest";
import { renderMix } from "../src/engine/render";
import { encodeWav } from "../src/io/wav";
import { readSound, soundFrom } from "../src/model/audio";
import { newClip, newProject, projectLength } from "../src/model/types";
import { COMMANDS, canRun, matchKey } from "../src/state/commands";
import { makeExample } from "../src/state/example";
import { dropFiles } from "../src/state/session";
import { edit, get, isDirty, loadProject, putSound, redo, set, undo } from "../src/state/store";
import { soloSound } from "../src/state/transport";

beforeEach(() => loadProject(newProject(48000), "Untitled", null));

const wav = async (
  name: string,
  rate: number,
  seconds: number,
  markers: { at: number; name: string }[] = [],
) => {
  const data = Float32Array.from({ length: rate * seconds }, (_, i) => Math.sin(i / 20) / 2),
    bytes = await encodeWav([data], rate, { depth: 24, markers }, () => undefined);
  const file = new File([bytes as BlobPart], name);
  // jsdom has no File.arrayBuffer.
  file.arrayBuffer = async () => bytes.slice().buffer as ArrayBuffer;
  return file;
};

test("no two commands share an id or a key", () => {
  const ids = COMMANDS.map((c) => c.id),
    keys = COMMANDS.flatMap((c) => c.key ?? []);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(keys).size).toBe(keys.length);
});

test("keys find their command and habits from other programs work", () => {
  const press = (key: string, more: KeyboardEventInit = {}) =>
    matchKey(new KeyboardEvent("keydown", { key, ...more }))?.id;
  expect(press(" ")).toBe("play");
  expect(press("z", { ctrlKey: true })).toBe("undo");
  expect(press("Y", { ctrlKey: true })).toBe("redo");
  expect(press("Backspace")).toBe("delete");
  expect(press("+", { ctrlKey: true, shiftKey: true, code: "Equal" })).toBe("zoomIn");
  expect(press("é", { code: "Digit2" })).toBe("mixer");
});

test("cutting and deleting need a selection", () => {
  const sound = soundFrom("a", [new Float32Array(100)]);
  edit("Add", (p) => putSound(p, sound), { open: sound.id, view: "wave" });
  const cut = COMMANDS.find((c) => c.id === "cut"),
    del = COMMANDS.find((c) => c.id === "delete");
  expect(cut && canRun(cut)).toBe(false);
  expect(del && canRun(del)).toBe(false);
  set({ waveSel: { from: 10, to: 20 } });
  expect(cut && canRun(cut)).toBe(true);
});

test("an empty session takes the rate of the first file, later files are converted", async () => {
  await dropFiles([await wav("first.wav", 44100, 1, [{ at: 4410, name: "Here" }])], {
    track: null,
    at: 1000,
  });
  expect(get().project.rate).toBe(44100);
  expect(get().project.markers).toMatchObject([{ at: 5410, name: "Here" }]);
  await dropFiles([await wav("second.wav", 48000, 1)], { track: null, at: 0 });
  const { sounds, tracks } = get().project;
  expect(sounds.map((s) => [s.name, s.length])).toEqual([
    ["first", 44100],
    ["second", 44100],
  ]);
  expect(tracks.map((t) => [t.name, t.clips.length])).toEqual([
    ["first", 1],
    ["second", 1],
    ["Track 3", 0],
  ]);
  undo();
  undo();
  expect(get().project.sounds).toHaveLength(0);
  expect(isDirty()).toBe(false);
  redo();
  expect(readSound(get().project.sounds[0], 0, 100)[0][31]).toBeCloseTo(Math.sin(31 / 20) / 2, 3);
});

test("clips stay inside a sound that gets shorter, and grow with it when they showed all of it", () => {
  const sound = soundFrom("a", [new Float32Array(1000)]),
    whole = newClip(sound, 0),
    part = { ...newClip(sound, 2000), offset: 600, length: 300 };
  let p = putSound(newProject(), sound);
  p = { ...p, tracks: p.tracks.map((t, i) => (i ? t : { ...t, clips: [whole, part] })) };
  const shorter = putSound(p, {
    ...sound,
    length: 700,
    pieces: [{ ...sound.pieces[0], length: 700 }],
  });
  expect(shorter.tracks[0].clips.map((c) => c.length)).toEqual([700, 100]);
});

test("the example plays without going over the limit, and one sound can play alone", async () => {
  const p = await makeExample(),
    bar = (p.rate * 240) / p.tempo.bpm,
    from = Math.round(bar * 8);
  expect(projectLength(p) / p.rate).toBeGreaterThan(30);
  const mix = await renderMix(p, { from, to: from + p.rate * 2 });
  const peak = mix[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  expect(peak).toBeGreaterThan(0.1);
  expect(peak).toBeLessThanOrEqual(1);
  const solo = soloSound(p, p.sounds[0].id),
    alone = await renderMix(solo, { from: 0, to: 4800 });
  const source = readSound(p.sounds[0], 0, 4800)[0];
  for (let i = 0; i < 4800; i += 97) expect(alone[1][i]).toBeCloseTo(source[i], 5);
});
