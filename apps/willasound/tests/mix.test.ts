import { beforeEach, expect, test } from "vitest";
import { readSound, soundFrom } from "../src/model/audio";
import {
  type Clip,
  laneValue,
  newClip,
  newProject,
  newTrack,
  type Project,
  type Sound,
  type Track,
} from "../src/model/types";
import * as mix from "../src/state/mix";
import {
  beginGesture,
  endGesture,
  get,
  loadProject,
  mapTrack,
  set,
  undo,
} from "../src/state/store";
import { clipBox, hitTest, type Scene } from "../src/ui/mix/geometry";
import { dbToPos, formatValue, parseValue, posToDb, scaleOf } from "../src/ui/mix/levels";

const RATE = 1000;
let sound: Sound;
/** Clips are written as [start, length, offset?] on one line per track. */
const lay = (...rows: [number, number, number?][][]) => {
  sound = soundFrom("Tone", [new Float32Array(1000).fill(0.5)]);
  const p: Project = {
    ...newProject(RATE),
    sounds: [sound],
    tracks: rows.map((clips, i) => ({
      ...newTrack("audio", `Track ${i + 1}`, i),
      clips: clips.map(([start, length, offset = 0]) => ({
        ...newClip(sound, start),
        length,
        offset,
      })),
    })),
  };
  loadProject(p, "Test", null);
  set({ snap: false });
};
const track = (i: number): Track => get().project.tracks[i];
const clip = (row: number, i: number): Clip => track(row).clips[i];
const spans = (row: number) =>
  track(row)
    .clips.map((c) => [c.start, c.length, c.offset])
    .sort((a, b) => a[0] - b[0]);
const fade = (length: number) => ({ length, shape: "equal" as const });

beforeEach(() => lay([[100, 400]], [[600, 200]]));

test("clips move as a group and stop at zero and at the first and last audio track", () => {
  mix.addBus();
  const ids = [clip(0, 0).id, clip(1, 0).id];
  mix.moveClips(ids, -500, 0);
  expect([spans(0), spans(1)]).toEqual([[[0, 400, 0]], [[500, 200, 0]]]);
  mix.moveClips(ids, 0, 1);
  expect(spans(0)).toEqual([[0, 400, 0]]);
  mix.moveClips([ids[0]], 50, 5);
  expect(track(0).clips).toHaveLength(0);
  expect(spans(1)).toEqual([
    [50, 400, 0],
    [500, 200, 0],
  ]);
  expect(track(2).clips).toHaveLength(0);
  undo();
  expect(spans(0)).toEqual([[0, 400, 0]]);
});

test("a split keeps the fade-in left and the fade-out right, and the sound continuous", () => {
  const { id } = clip(0, 0);
  mix.setClip({ fadeIn: fade(50), fadeOut: fade(80) }, [id]);
  set({ clips: [], track: track(0).id });
  mix.splitClips(300);
  const [a, b] = track(0).clips;
  expect([a.fadeIn.length, a.fadeOut.length, b.fadeIn.length, b.fadeOut.length]).toEqual([
    50, 0, 0, 80,
  ]);
  expect(spans(0)).toEqual([
    [100, 200, 0],
    [300, 200, 200],
  ]);
  const before = get().past.length;
  mix.splitClips(300);
  expect(get().past).toHaveLength(before);
});

test("trimming stops at the ends of the sound and never makes an empty clip", () => {
  const { id } = clip(0, 0);
  mix.trimClip(id, "end", 5000);
  expect(spans(0)).toEqual([[100, 1000, 0]]);
  mix.trimClip(id, "start", 300);
  expect(spans(0)).toEqual([[300, 800, 200]]);
  mix.trimClip(id, "start", 0);
  expect(spans(0)).toEqual([[100, 1000, 0]]);
  mix.trimClip(id, "start", 9000);
  expect(clip(0, 0).length).toBe(1);
});

test("slipping moves the sound inside the clip, within what there is", () => {
  lay([[100, 400, 300]]);
  const { id } = clip(0, 0);
  mix.slipClip(id, 100);
  expect(spans(0)).toEqual([[100, 400, 200]]);
  mix.slipClip(id, -9999);
  expect(spans(0)).toEqual([[100, 400, 600]]);
});

test("ripple delete closes the space of the deleted clips on their track only", () => {
  lay(
    [
      [0, 100],
      [100, 200],
      [400, 100],
    ],
    [[500, 100]],
  );
  set({ clips: [clip(0, 1).id] });
  mix.deleteClips(true);
  expect(spans(0)).toEqual([
    [0, 100, 0],
    [200, 100, 0],
  ]);
  expect(spans(1)).toEqual([[500, 100, 0]]);
});

test("deleting time cuts clips, and moves markers and automation up", () => {
  const { id } = track(0);
  mix.addMarker(700, "Chorus");
  mix.addMarker(250, "Gone");
  mix.setPoint(id, "volume", { at: 0, value: -20 });
  mix.setPoint(id, "volume", { at: 1000, value: 0 });
  mix.deleteRange(true, { from: 200, to: 300 });
  expect(spans(0)).toEqual([
    [100, 100, 0],
    [200, 200, 200],
  ]);
  expect(spans(1)).toEqual([[500, 200, 0]]);
  expect(get().project.markers.map((m) => [m.name, m.at])).toEqual([["Chorus", 600]]);
  const points = mix.lanePoints(track(0), "volume");
  expect(laneValue(points, 200)).toBeCloseTo(-16);
  expect(laneValue(points, 201)).toBeCloseTo(-14);
  expect(laneValue(points, 900)).toBeCloseTo(0);
});

test("copied clips paste from the selected track down and add missing tracks", () => {
  set({ clips: [clip(0, 0).id, clip(1, 0).id] });
  mix.copyClips();
  set({ track: track(1).id });
  mix.pasteClips(2000);
  expect(get().project.tracks).toHaveLength(3);
  expect(spans(1)).toEqual([
    [600, 200, 0],
    [2000, 400, 0],
  ]);
  expect(spans(2)).toEqual([[2500, 200, 0]]);
  expect(get().mixCursor).toBe(2700);
  undo();
  expect(get().project.tracks).toHaveLength(2);
});

test("ending a drag fades an overlap, and pulling the clips apart removes the fades", () => {
  lay([
    [0, 400],
    [600, 400],
  ]);
  const [a, b] = track(0).clips.map((c) => c.id);
  const drag = (by: number) => {
    beginGesture();
    mix.moveClips([b], by);
    mix.settleClips([b]);
    endGesture("Move clips");
  };
  drag(-300);
  const of = (id: string) => track(0).clips.find((c) => c.id === id) as Clip;
  expect([of(a).fadeOut, of(b).fadeIn]).toEqual([fade(100), fade(100)]);
  drag(500);
  expect([of(a).fadeOut.length, of(b).fadeIn.length]).toEqual([0, 0]);
  expect(get().past).toHaveLength(2);
});

test("joined clips sound the same as before, with gains, fades and gaps", () => {
  lay([
    [100, 200],
    [250, 200],
    [500, 100],
  ]);
  const [a, b, c] = track(0).clips;
  mix.setClip({ gain: -6.0206 }, [c.id]);
  mix.crossfade([a.id, b.id]);
  set({ clips: [a.id, b.id, c.id] });
  mix.joinClips();
  expect(spans(0)).toEqual([[100, 500, 0]]);
  const joined = get().project.sounds.at(-1) as Sound,
    [data] = readSound(joined, 0, 500);
  expect(data[10]).toBeCloseTo(0.5);
  // Halfway through an even crossfade both sides are at 0.707.
  expect(data[175]).toBeCloseTo(0.5 * Math.SQRT2, 2);
  expect(data[370]).toBe(0);
  expect(data[450]).toBeCloseTo(0.25);
});

test("removing a bus sends its tracks to the main output and drops their sends", () => {
  const bus = mix.addBus(),
    { id } = track(0);
  mix.setTrack(id, { output: bus });
  mix.setSend(id, bus, -6);
  mix.removeTrack(bus);
  expect(track(0).output).toBeNull();
  expect(track(0).sends).toEqual([]);
});

test("tracks stay above buses when moved, and copies have their own effects and automation", () => {
  mix.addBus();
  const { id } = track(0);
  mix.moveTrack(id, 9);
  expect(get().project.tracks.map((t) => t.kind)).toEqual(["audio", "audio", "bus"]);
  expect(track(1).id).toBe(id);
  const effect = mix.addEffect(id, "eq") as string;
  mix.setPoint(id, `${effect}/b1-gain`, { at: 10, value: 3 });
  const copy = mix.duplicateTrack(id),
    made = get().project.tracks.find((t) => t.id === copy) as Track;
  expect(made.effects[0].id).not.toBe(effect);
  expect(made.lanes[0].target).toBe(`${made.effects[0].id}/b1-gain`);
  mix.removeEffect(id, effect);
  expect(track(1).lanes).toEqual([]);
  expect(mix.laneTargets(made).find((t) => t.target === made.lanes[0].target)?.label).toBe(
    "Equalizer: Band 1 gain",
  );
});

test("automation points stay sorted and unique", () => {
  const { id } = track(0),
    at = () => mix.lanePoints(track(0), "pan").map((p) => p.at);
  for (const x of [300, 100, 200]) mix.setPoint(id, "pan", { at: x, value: 0 });
  expect(at()).toEqual([100, 200, 300]);
  mix.setPoint(id, "pan", { at: 250, value: 1 }, 100);
  expect(at()).toEqual([200, 250, 300]);
  mix.setPoint(id, "pan", { at: 200, value: 1 }, 300);
  expect(mix.lanePoints(track(0), "pan")).toEqual([
    { at: 200, value: 1 },
    { at: 250, value: 1 },
  ]);
  mix.clearLane(id, "pan");
  expect(track(0).lanes).toEqual([]);
});

test("faders and number fields translate both ways", () => {
  for (const db of [-72, -40, -6, 0, 3.3, 12]) expect(posToDb(dbToPos(db))).toBeCloseTo(db);
  const hz = {
    id: "f",
    label: "",
    min: 20,
    max: 20000,
    default: 100,
    unit: "Hz",
    scale: "log",
  } as const;
  expect(scaleOf(hz).fromPos(0.5)).toBeCloseTo(632.46, 1);
  expect(formatValue(hz, 1250)).toBe("1.25 kHz");
  expect(parseValue(hz, "1.25k")).toBe(1250);
  expect(parseValue(hz, "loud")).toBeNull();
  const pan = { id: "pan", label: "", min: -1, max: 1, default: 0 };
  expect(parseValue(pan, "L30")).toBeCloseTo(-0.3);
  expect(formatValue(pan, -0.3)).toBe("L30");
});

test("the pointer finds edges, fade handles and automation of a clip", () => {
  const s: Scene = {
      ...get(),
      project: mapTrack(get().project, track(0).id, (t) => ({
        ...t,
        clips: t.clips.map((c) => ({ ...c, fadeIn: fade(100) })),
      })),
      mixZoom: { from: 0, per: 1 },
      trackHeight: 100,
      top: 0,
      width: 1000,
      height: 200,
    },
    b = clipBox(s, 0, clip(0, 0)),
    zone = (x: number, y: number, scene = s) => {
      const h = hitTest(scene, x, y);
      return h.kind === "clip" ? h.zone : h.kind;
    };
  expect(b).toMatchObject({ x: 100, w: 400 });
  expect(zone(102, 80)).toBe("start");
  expect(zone(498, 80)).toBe("end");
  expect(zone(200, 25)).toBe("fadeIn");
  expect(zone(300, 80)).toBe("body");
  expect(zone(50, 80)).toBe("empty");
  const laned = { ...s, shownLanes: { [track(0).id]: "pan" } };
  expect(zone(300, 57.5, laned)).toBe("lane");
});
