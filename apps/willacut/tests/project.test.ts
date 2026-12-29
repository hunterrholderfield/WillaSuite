import { describe, expect, test } from "vitest";
import { makeEffect } from "../src/core/effects";
import { clipsFromMedia, makeClip, makeProject, makeTitle } from "../src/core/factory";
import { mediaPlaces, readProject, writeProject } from "../src/core/project";
import { parseTimecode, sample, timecode } from "../src/core/time";
import type { MediaRef } from "../src/core/types";

const shot: MediaRef = {
  id: "m1",
  name: "shot.mov",
  kind: "video",
  path: "/v/shot.mov",
  size: 5e9,
  binId: null,
  duration: 10,
  width: 1920,
  height: 1080,
  fps: 30,
  hasAudio: true,
  mark: { in: null, out: 4 },
};

function sampleProject() {
  const p = makeProject();
  const [seq] = p.sequences;
  p.media.push(shot);
  const { video, audio } = clipsFromMedia(seq, shot);
  video!.effects.push(makeEffect("blur"));
  video!.props.x.keys.push({ id: "k", t: -4, v: 10, ease: "smooth" });
  const title = makeClip({ name: "T", kind: "title", start: 200, length: 30, title: makeTitle() });
  seq.video[0].clips.push(video!, title);
  seq.audio[0].clips.push(audio!);
  seq.video[0].transitions.push({
    id: "t",
    type: "dissolve",
    left: video!.id,
    right: null,
    length: 12,
  });
  return p;
}

describe("project files", () => {
  test("come back exactly as saved", () => {
    const p = sampleProject();
    expect(readProject(writeProject(p, "/v/film.willacut"))).toEqual({
      project: p,
      savedAt: "/v/film.willacut",
    });
  });

  test("damaged values are repaired and unknown parts dropped", () => {
    const p = sampleProject();
    const file = JSON.parse(writeProject(p, null));
    const track = file.project.sequences[0].video[0];
    track.clips[0].start = "soon";
    track.clips[0].speed = 0;
    track.clips[0].effects.push({ type: "from-the-future", params: {} });
    track.clips.push({ ...track.clips[0], id: "overlapping", start: 1 });
    track.transitions.push({ id: "x", type: "dissolve", left: "gone", right: null, length: 5 });
    file.project.luts = [{ id: "l", name: "Bad", size: 33, data: "AAAA" }];
    const { project } = readProject(JSON.stringify(file));
    const fixed = project.sequences[0].video[0];
    expect(fixed.clips.map((c) => c.start)).toEqual([0, 200]);
    expect(fixed.clips[0].speed).toBeGreaterThan(0);
    expect(fixed.clips[0].effects).toHaveLength(1);
    expect(fixed.transitions.map((t) => t.id)).toEqual(["t"]);
    expect(project.luts).toEqual([]);
  });

  test("other files are refused with a clear message", () => {
    expect(() => readProject("not json")).toThrow(/damaged/);
    expect(() => readProject('{"app":"willadraw"}')).toThrow(/not a WillaCut/);
    expect(() => readProject('{"app":"willacut","version":2}')).toThrow(/newer/);
  });
});

test("media is looked for where it moved together with the project", () => {
  expect(
    mediaPlaces(
      "/home/a/film/shots/1.mov",
      "/home/a/film/cut/x.willacut",
      "/usb/film/cut/x.willacut",
    ),
  ).toEqual(["/home/a/film/shots/1.mov", "/usb/film/shots/1.mov", "/usb/film/cut/1.mov"]);
  expect(mediaPlaces("C:\\film\\1.mov", "C:\\film\\x.willacut", "D:\\film\\x.willacut")).toEqual([
    "C:\\film\\1.mov",
    "D:\\film\\1.mov",
  ]);
});

test("timecode is read the way editors type it", () => {
  expect(timecode([30000, 1001], 1800)).toBe("00:01:00:00");
  expect(parseTimecode([25, 1], "110")).toBe(35);
  expect(parseTimecode([25, 1], "1:00:00")).toBe(1500);
  expect(parseTimecode([25, 1], "+10", 5)).toBe(15);
  expect(parseTimecode([25, 1], "hello")).toBeNull();
});

test("keyframes hold their ends and ease between", () => {
  const key = (t: number, v: number, ease: "linear" | "hold") => ({ id: `${t}`, t, v, ease });
  const a = { value: 0, keys: [key(0, 0, "linear"), key(10, 100, "hold"), key(20, 0, "linear")] };
  expect([-5, 5, 15, 25].map((t) => sample(a, t))).toEqual([0, 50, 100, 0]);
});
