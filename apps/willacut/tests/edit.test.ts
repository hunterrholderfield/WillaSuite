import { type Draft, produce } from "immer";
import { beforeEach, describe, expect, test } from "vitest";
import {
  animatedOf,
  changeSpeed,
  closeGap,
  type Mode,
  matchSequence,
  moveClips,
  placeFiles,
  placeMade,
  removeClips,
  removeSpan,
  roll,
  slide,
  slip,
  splitAt,
  tracksOf,
  trimEdge,
  withLinks,
} from "../src/core/edit";
import { makeClip, makeProject, makeSequence } from "../src/core/factory";
import { clipEnd, sample, sourceSpan, sourceTime, toSeconds } from "../src/core/time";
import type { Clip, MediaRef, Project, Sequence } from "../src/core/types";
import * as actions from "../src/state/actions";
import { activeSequence, get, loadProject, redo, set, undo } from "../src/state/store";

const file = (id: string, init: Partial<MediaRef> = {}): MediaRef => ({
  id,
  name: `${id}.mp4`,
  kind: "video",
  path: `/${id}`,
  size: 1,
  binId: null,
  duration: 10,
  width: 1920,
  height: 1080,
  fps: 30,
  hasAudio: true,
  mark: { in: null, out: null },
  ...init,
});
const MEDIA = [
  file("a"),
  file("b", { duration: 4.02, fps: 25, width: 1280, height: 720 }),
  file("mute", { hasAudio: false, duration: 7 }),
  file("song", { kind: "audio", duration: 20, fps: 0, width: 0, height: 0 }),
  file("pic", { kind: "image", duration: 0, fps: 0, hasAudio: false }),
];

const clip = (id: string, start: number, length: number, init: Partial<Clip> = {}) =>
  makeClip({ id, name: id, kind: "media", mediaId: "a", start, length, srcIn: 3, ...init });

/** Builds a project from clips per track, bottom video track first. */
function build(video: Clip[][], audio: Clip[][] = [[], []]): Project {
  const p = makeProject();
  const seq = makeSequence();
  seq.video.forEach((t, i) => {
    t.clips = video[i] ?? [];
  });
  seq.audio.forEach((t, i) => {
    t.clips = audio[i] ?? [];
  });
  return { ...p, media: structuredClone(MEDIA), sequences: [seq], activeSequenceId: seq.id };
}
const run = (p: Project, recipe: (p: Draft<Project>, seq: Draft<Sequence>) => unknown) =>
  produce(p, (d) => void recipe(d, d.sequences[0]));

/** Clips as "id start-end", or the name for clips made along the way. */
const row = (clips: Clip[]) => clips.map((c) => `${c.name} ${c.start}-${clipEnd(c)}`);
const v = (p: Project, i = 0) => row(p.sequences[0].video[i].clips);
const a = (p: Project, i = 0) => row(p.sequences[0].audio[i].clips);
const find = (p: Project, name: string) =>
  tracksOf(p.sequences[0])
    .flatMap((t) => t.clips)
    .find((c) => c.name === name)!;

function check(p: Project) {
  for (const seq of p.sequences) {
    const all = tracksOf(seq).flatMap((t) => t.clips);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    for (const t of tracksOf(seq)) {
      let end = 0;
      for (const c of t.clips) {
        const label = `${c.name} on ${t.name}`;
        expect(Number.isInteger(c.start) && Number.isInteger(c.length), label).toBe(true);
        expect(c.length, label).toBeGreaterThanOrEqual(1);
        expect(c.start, label).toBeGreaterThanOrEqual(end);
        end = clipEnd(c);
        expect(c.fadeIn + c.fadeOut, label).toBeLessThanOrEqual(c.length);
        if (c.linkId && !t.locked)
          expect(all.filter((x) => x.linkId === c.linkId).length, label).toBeGreaterThan(1);
        const m = p.media.find((x) => x.id === c.mediaId);
        if (m && m.kind !== "image") {
          const [low, high] = sourceSpan(seq, c);
          const slack = 0.05 * toSeconds(seq.rate, c.speed);
          expect(low, label).toBeGreaterThanOrEqual(-slack);
          expect(high, label).toBeLessThanOrEqual(m.duration + slack);
        }
        for (const n of animatedOf(c))
          n.keys.forEach((k, i) => {
            expect(Number.isInteger(k.t), label).toBe(true);
            if (i) expect(k.t, label).toBeGreaterThan(n.keys[i - 1].t);
          });
      }
      for (const tr of t.transitions) {
        const left = t.clips.find((c) => c.id === tr.left);
        const right = t.clips.find((c) => c.id === tr.right);
        expect(!!left, "left clip exists").toBe(tr.left !== null);
        expect(!!right, "right clip exists").toBe(tr.right !== null);
        expect(!!left || !!right).toBe(true);
        if (left && right) expect(clipEnd(left)).toBe(right.start);
        expect(tr.length).toBeGreaterThanOrEqual(2);
        if (left) expect(Math.floor(tr.length / 2)).toBeLessThanOrEqual(left.length);
        if (right) expect(Math.floor(tr.length / 2)).toBeLessThanOrEqual(right.length);
      }
    }
  }
}

describe("overwrite and insert", () => {
  const base = () => build([[clip("x", 0, 100), clip("y", 100, 50)]], [[clip("s", 0, 150)]]);
  const solid = (start: number, length: number) =>
    makeClip({ name: "new", kind: "solid", start, length });

  test("overwrite splits, trims and removes what it lands on", () => {
    const put = (start: number, length: number) =>
      v(run(base(), (p, seq) => placeMade(p, seq, solid(start, length), 0)));
    expect(put(20, 30)).toEqual(["x 0-20", "new 20-50", "x 50-100", "y 100-150"]);
    expect(put(90, 20)).toEqual(["x 0-90", "new 90-110", "y 110-150"]);
    expect(put(95, 80)).toEqual(["x 0-95", "new 95-175"]);
  });

  test("a trimmed clip still shows the same picture at the same time", () => {
    const before = base();
    const after = run(before, (p, seq) => placeMade(p, seq, solid(20, 90), 0));
    const at = (p: Project) => sourceTime(p.sequences[0], find(p, "y"), 120);
    expect(at(after)).toBeCloseTo(at(before));
  });

  test("insert splits every unlocked track and keeps sync", () => {
    const p = base();
    const locked = structuredClone(p);
    locked.sequences[0].audio[0].locked = true;
    const go = (from: Project) =>
      run(from, (d, seq) => placeMade(d, seq, solid(40, 10), 0, "insert"));
    expect(v(go(p))).toEqual(["x 0-40", "new 40-50", "x 50-110", "y 110-160"]);
    expect(a(go(p))).toEqual(["s 0-40", "s 50-160"]);
    expect(a(go(locked))).toEqual(["s 0-150"]);
  });

  test("insert moves later markers and captions", () => {
    const p = base();
    p.sequences[0].markers = [
      { id: "m", frame: 10, name: "", color: "" },
      { id: "n", frame: 60, name: "", color: "" },
    ];
    p.sequences[0].captions = [{ id: "c", start: 50, end: 70, text: "hi" }];
    const seq = run(p, (d, s) => placeMade(d, s, solid(40, 10), 0, "insert")).sequences[0];
    expect(seq.markers.map((m) => m.frame)).toEqual([10, 70]);
    expect(seq.captions[0]).toMatchObject({ start: 60, end: 80 });
  });

  test("the first video sets up an empty sequence, and a missing track is made", () => {
    const p = run(build([]), (d, seq) => {
      const done = placeFiles(d, seq, [MEDIA[1]], { frame: 0, video: 2, audio: 0 }, "overwrite");
      expect(done.matched?.id).toBe("b");
    });
    const seq = p.sequences[0];
    expect(seq).toMatchObject({ width: 1280, height: 720, rate: [25, 1] });
    expect(seq.video).toHaveLength(3);
    expect(v(p, 2)).toEqual(["b.mp4 0-100"]);
    expect(seq.video[2].clips[0].linkId).toBe(seq.audio[0].clips[0].linkId);
    // A second file leaves the settings alone.
    const more = run(p, (d, s) => {
      const at = { frame: 100, video: 0, audio: 0 };
      expect(placeFiles(d, s, [MEDIA[0]], at, "overwrite").matched).toBeNull();
    });
    expect(more.sequences[0].width).toBe(1280);
  });

  test("matching keeps markers at the same time", () => {
    const seq = makeSequence({ markers: [{ id: "m", frame: 60, name: "", color: "" }] });
    matchSequence(seq, MEDIA[1]);
    expect(seq.markers[0].frame).toBe(50);
  });
});

describe("splitting", () => {
  const moving = () => {
    const c = clip("x", 10, 100, { linkId: "L", fadeIn: 5, fadeOut: 8 });
    c.props.x.keys = [
      { id: "k1", t: 20, v: 0, ease: "smooth" },
      { id: "k2", t: 80, v: 100, ease: "linear" },
    ];
    return c;
  };

  test("keeps the motion, and moves the fades to the outer ends", () => {
    const before = moving();
    const p = run(build([[before]]), (d, seq) => splitAt(d, seq, ["x"], 60));
    const [left, right] = p.sequences[0].video[0].clips;
    for (const f of [15, 45, 59])
      expect(sample(left.props.x, f - left.start)).toBeCloseTo(sample(before.props.x, f - 10));
    for (const f of [60, 75, 100])
      expect(sample(right.props.x, f - right.start)).toBeCloseTo(sample(before.props.x, f - 10));
    expect([left.fadeIn, left.fadeOut, right.fadeIn, right.fadeOut]).toEqual([5, 0, 0, 8]);
    expect(right.props.x.keys[0].id).not.toBe("k1");
  });

  test("a split pair becomes two pairs", () => {
    const p = run(build([[moving()]], [[clip("s", 10, 100, { linkId: "L" })]]), (d, seq) =>
      splitAt(d, seq, ["x", "s"], 60),
    );
    const [v1, v2] = p.sequences[0].video[0].clips;
    const [a1, a2] = p.sequences[0].audio[0].clips;
    expect(v1.linkId).toBe(a1.linkId);
    expect(v2.linkId).toBe(a2.linkId);
    expect(v2.linkId).not.toBe(v1.linkId);
  });

  test("a transition stays with the right half", () => {
    const p = build([[clip("x", 0, 100), clip("y", 100, 100)]]);
    p.sequences[0].video[0].transitions = [
      { id: "t", type: "dissolve", left: "x", right: "y", length: 20 },
    ];
    const track = run(p, (d, seq) => splitAt(d, seq, ["x"], 50)).sequences[0].video[0];
    expect(track.transitions[0].left).toBe(track.clips[1].id);
  });
});

describe("removing", () => {
  const p = () =>
    build(
      [
        [
          clip("x", 0, 50, { linkId: "1" }),
          clip("y", 50, 30, { linkId: "2" }),
          clip("z", 80, 40, { linkId: "3" }),
        ],
        [clip("title", 90, 10)],
      ],
      [
        [
          clip("xa", 0, 50, { linkId: "1" }),
          clip("ya", 50, 30, { linkId: "2" }),
          clip("za", 80, 40, { linkId: "3" }),
        ],
        [clip("song", 0, 300, { mediaId: "song", srcIn: 0 })],
      ],
    );

  test("ripple delete moves every track together and leaves a long bed alone", () => {
    const after = run(p(), (d, seq) => removeClips(d, seq, ["y", "ya"], true));
    expect(v(after)).toEqual(["x 0-50", "z 50-90"]);
    expect(a(after)).toEqual(["xa 0-50", "za 50-90"]);
    expect(v(after, 1)).toEqual(["title 60-70"]);
    expect(a(after, 1)).toEqual(["song 0-300"]);
  });

  test("a plain delete leaves the gap, and closing it is a ripple", () => {
    const after = run(p(), (d, seq) => removeClips(d, seq, ["y", "ya"], false));
    expect(v(after)).toEqual(["x 0-50", "z 80-120"]);
    const track = after.sequences[0].video[0].id;
    const closed = run(after, (d, seq) => closeGap(d, seq, track, 60));
    expect(v(closed)).toEqual(["x 0-50", "z 50-90"]);
    expect(a(closed)).toEqual(["xa 0-50", "za 50-90"]);
  });

  test("a locked track is left out", () => {
    const start = p();
    start.sequences[0].audio[0].locked = true;
    const after = run(start, (d, seq) => removeClips(d, seq, ["y", "ya"], true));
    expect(after.sequences[0].audio[0]).toEqual(start.sequences[0].audio[0]);
  });

  test("removing a range", () => {
    expect(
      a(
        run(p(), (d, seq) => removeSpan(d, seq, 40, 90, true)),
        1,
      ),
    ).toEqual(["song 0-40", "song 40-250"]);
    expect(v(run(p(), (d, seq) => removeSpan(d, seq, 40, 90, true)))).toEqual([
      "x 0-40",
      "z 40-70",
    ]);
  });

  test("a transition moves to the clip that takes over, or goes", () => {
    const start = p();
    start.sequences[0].video[0].transitions = [
      { id: "t", type: "dissolve", left: "x", right: "y", length: 10 },
    ];
    const kept = run(start, (d, seq) => removeClips(d, seq, ["y", "ya"], true));
    expect(kept.sequences[0].video[0].transitions[0]).toMatchObject({ left: "x", right: "z" });
    const gone = run(start, (d, seq) => removeClips(d, seq, ["y", "ya"], false));
    expect(gone.sequences[0].video[0].transitions).toEqual([]);
  });
});

describe("trimming", () => {
  const pair = () =>
    build(
      [[clip("x", 30, 60, { linkId: "1", srcIn: 1 }), clip("y", 90, 60, { srcIn: 1 })]],
      [[clip("xa", 30, 60, { linkId: "1", srcIn: 1 })], [clip("late", 100, 20)]],
    );

  test("stops at the neighbor, at the start of the file and at one frame", () => {
    let by = 0;
    const go = (id: string, edge: "start" | "end", d: number) =>
      run(pair(), (p, seq) => {
        by = trimEdge(p, seq, id, edge, d);
      });
    expect(a(go("x", "end", 5))).toEqual(["xa 30-90"]);
    expect(by).toBe(0);
    expect(a(go("x", "start", -100))).toEqual(["xa 0-90"]);
    expect(by).toBe(-30);
    expect(v(go("x", "end", -500))).toEqual(["x 30-31", "y 90-150"]);
    expect(a(go("late", "end", 5000), 1)).toEqual(["late 100-310"]);
  });

  test("speed and reverse decide how much file is left", () => {
    const go = (init: Partial<Clip>, edge: "start" | "end") => {
      const p = build([[clip("x", 1000, 30, init)]]);
      let by = 0;
      run(p, (d, seq) => {
        by = trimEdge(d, seq, "x", edge, edge === "start" ? -900 : 900);
      });
      return by;
    };
    expect(go({ srcIn: 4, speed: 2 }, "start")).toBe(-60);
    expect(go({ srcIn: 4, speed: 2 }, "end")).toBe(60);
    expect(go({ srcIn: 4, reverse: true }, "start")).toBe(-180);
    expect(go({ srcIn: 4, reverse: true }, "end")).toBe(90);
    expect(go({ mediaId: "pic", srcIn: 0 }, "start")).toBe(-900);
  });

  test("keyframes stay in place when the head moves", () => {
    const p = pair();
    p.sequences[0].video[0].clips[0].props.x.keys = [{ id: "k", t: 20, v: 1, ease: "linear" }];
    const x = find(
      run(p, (d, seq) => trimEdge(d, seq, "x", "start", 8)),
      "x",
    );
    expect(x.start + x.props.x.keys[0].t).toBe(50);
    expect(x.srcIn).toBeCloseTo(1 + 8 / 30);
  });

  test("ripple trims carry every track", () => {
    const tail = run(pair(), (d, seq) => trimEdge(d, seq, "x", "end", -10, { ripple: true }));
    expect(v(tail)).toEqual(["x 30-80", "y 80-140"]);
    expect(a(tail)).toEqual(["xa 30-80"]);
    expect(a(tail, 1)).toEqual(["late 90-110"]);
    const head = run(pair(), (d, seq) => trimEdge(d, seq, "x", "start", 10, { ripple: true }));
    expect(v(head)).toEqual(["x 30-80", "y 80-140"]);
    expect(find(head, "x").srcIn).toBeCloseTo(1 + 10 / 30);
    const longer = run(pair(), (d, seq) => trimEdge(d, seq, "x", "start", -10, { ripple: true }));
    expect(v(longer)).toEqual(["x 30-100", "y 100-160"]);
    expect(a(longer, 1)).toEqual(["late 110-130"]);
  });

  test("roll, slip and slide", () => {
    const three = () => build([[clip("x", 0, 50), clip("y", 50, 50), clip("z", 100, 50)]]);
    expect(v(run(three(), (d, seq) => roll(d, seq, "x", "y", 12)))).toEqual([
      "x 0-62",
      "y 62-100",
      "z 100-150",
    ]);
    const slid = run(three(), (d, seq) => slide(d, seq, ["y"], -12));
    expect(v(slid)).toEqual(["x 0-38", "y 38-88", "z 88-150"]);
    expect(find(slid, "y").srcIn).toBe(3);
    expect(find(slid, "z").srcIn).toBeCloseTo(3 - 12 / 30);
    const slipped = run(three(), (d, seq) => slip(d, seq, ["y"], 10_000));
    expect(sourceSpan(slipped.sequences[0], find(slipped, "y"))[1]).toBeCloseTo(10);
    expect(v(slipped)).toEqual(v(three()));
  });
});

describe("moving", () => {
  const p = () =>
    build(
      [[clip("x", 0, 50, { linkId: "1" }), clip("y", 50, 50), clip("z", 100, 50)]],
      [[clip("xa", 0, 50, { linkId: "1" })]],
    );

  test("to another track, making one when needed", () => {
    const after = run(p(), (d, seq) => moveClips(d, seq, ["x", "xa"], { by: 10, video: 2 }));
    expect(v(after, 2)).toEqual(["x 10-60"]);
    expect(a(after)).toEqual(["xa 10-60"]);
    expect(find(after, "x").linkId).toBe(find(after, "xa").linkId);
  });

  test("several clips keep their distance and stop at zero", () => {
    const after = run(p(), (d, seq) => moveClips(d, seq, ["y", "z"], { by: -80 }));
    expect(v(after)).toEqual(["y 0-50", "z 50-100"]);
  });

  test("insert reorders without leaving a hole", () => {
    const after = run(p(), (d, seq) => moveClips(d, seq, ["x", "xa"], { by: 100, mode: "insert" }));
    expect(v(after)).toEqual(["y 0-50", "x 50-100", "z 100-150"]);
    expect(a(after)).toEqual(["xa 50-100"]);
  });

  test("copies get their own link, and a locked track refuses", () => {
    const after = run(p(), (d, seq) => moveClips(d, seq, ["x", "xa"], { by: 200, copy: true }));
    const [first, , , copy] = after.sequences[0].video[0].clips;
    expect(copy.linkId).toBe(after.sequences[0].audio[0].clips[1].linkId);
    expect(copy.linkId).not.toBe(first.linkId);
    const locked = p();
    locked.sequences[0].video[1].locked = true;
    expect(run(locked, (d, seq) => moveClips(d, seq, ["y"], { by: 0, video: 1 }))).toBe(locked);
  });
});

describe("speed", () => {
  test("shows the same part of the file, either way round", () => {
    const p = build([[clip("x", 0, 60), clip("y", 60, 30)]]);
    const span = (q: Project) => sourceSpan(q.sequences[0], find(q, "x"));
    const go = (speed: number, reverse: boolean, ripple = true) =>
      run(p, (d, seq) => changeSpeed(d, seq, ["x"], speed, reverse, ripple));
    for (const q of [go(2, false), go(2, true), go(0.5, true)]) {
      expect(span(q)[0]).toBeCloseTo(3);
      expect(span(q)[1]).toBeCloseTo(5);
      check(q);
    }
    expect(v(go(0.5, false))).toEqual(["x 0-120", "y 120-150"]);
    expect(v(go(2, false))).toEqual(["x 0-30", "y 30-60"]);
    expect(v(go(2, false, false))).toEqual(["x 0-30", "y 60-90"]);
    expect(v(go(0.5, false, false))).toEqual(["x 0-60", "y 60-90"]);
  });
});

/** Small and repeatable, so that a failure can be run again from its seed. */
function random(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)),
    pick: <T>(list: T[]): T => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
  };
}

describe("any order of edits", () => {
  beforeEach(() => {
    loadProject({ ...makeProject(), media: structuredClone(MEDIA) }, null);
  });

  test.each(Array.from({ length: 40 }, (_, i) => i + 1))("holds together, seed %i", (seed) => {
    const r = random(seed);
    const start = get().project;
    const states = [start];
    for (let i = 0; i < 70; i++) {
      const seq = activeSequence(get().project);
      const all = tracksOf(seq).flatMap((t) => t.clips);
      const one = () => (all.length ? r.pick(all).id : "none");
      const some = () => withLinks(seq, [one(), one()]);
      const mode = r.pick<Mode>(["insert", "overwrite"]);
      const d = r.int(-90, 90);
      set({ linked: r.chance(0.8) });
      actions.selectClips([one(), one()]);
      const span = Math.max(0, ...all.map(clipEnd));
      set({ frame: r.int(0, span) });
      const core = (recipe: (p: Project, s: Sequence) => unknown) =>
        actions.run((p, s) => void recipe(p, s));
      const track = r.pick(tracksOf(seq));
      const locked = tracksOf(seq).filter((t) => t.locked);
      const ops: (() => void)[] = [
        () => actions.placeMedia([r.pick(MEDIA).id], r.pick(["insert", "overwrite", "append"])),
        () => actions.placeMedia([r.pick(MEDIA).id, r.pick(MEDIA).id], mode),
        () => actions.addTitle({}, "Title"),
        () => core((p, s) => moveClips(p, s, some(), { by: d, video: r.int(-1, 1), mode })),
        () => core((p, s) => moveClips(p, s, some(), { by: d, audio: r.int(-1, 1), copy: true })),
        () => core((p, s) => trimEdge(p, s, one(), "start", d, { ripple: r.chance(0.5) })),
        () => core((p, s) => trimEdge(p, s, one(), "end", d, { ripple: r.chance(0.5) })),
        () => core((p, s) => slip(p, s, some(), d)),
        () => core((p, s) => slide(p, s, some(), d)),
        () => {
          const cut = r.pick(tracksOf(seq).flatMap(actions.cutsOf));
          if (cut?.left && cut.right) core((p, s) => roll(p, s, cut.left!, cut.right!, d));
        },
        () => {
          const cut = r.pick(tracksOf(seq).flatMap(actions.cutsOf));
          if (cut) actions.putTransition(cut.track.kind === "audio" ? "crossfade" : "any", cut);
        },
        () => actions.splitAtPlayhead(r.chance(0.3)),
        () => actions.removeSelected(r.chance(0.5)),
        () => actions.duplicateSelected(),
        () => {
          actions.copySelected();
          actions.paste(mode);
        },
        () => actions.nudgeSelected(r.int(-5, 5)),
        () => actions.linkSelected(r.chance(0.5)),
        () =>
          actions.setSpeed([one()], r.pick([0.25, 0.5, 1.5, 2, 7]), r.chance(0.3), r.chance(0.5)),
        () => actions.trimToPlayhead(r.pick(["start", "end"]), r.chance(0.5)),
        () => actions.setValue([one()], "opacity", r.int(0, 100)),
        () => actions.toggleKeyframe(one(), "x"),
        () => actions.toggleKeyframe(one(), "x"),
        () => actions.patchClips([one()], { fadeIn: r.int(0, 60) }),
        () => actions.patchClips([one()], { fadeOut: r.int(0, 60) }),
        () => {
          actions.mark("in");
          set({ frame: Math.min(span, get().frame + 25) });
          actions.mark("out");
          actions.removeRange(r.chance(0.5));
        },
        () => core((p, s) => closeGap(p, s, track.id, r.int(0, 400))),
        () => actions.patchTrack(track.id, { locked: !track.locked && r.chance(0.3) }),
      ];
      const op = r.pick(ops);
      op();
      const now = get().project;
      check(now);
      if (op !== ops[ops.length - 1])
        for (const t of locked)
          expect(tracksOf(activeSequence(now)).find((x) => x.id === t.id)).toBe(t);
      if (now !== states[states.length - 1]) states.push(now);
    }
    const end = get().project;
    while (get().past.length) undo();
    expect(get().project).toBe(start);
    while (get().future.length) redo();
    expect(get().project).toBe(end);
  });
});

describe("actions", () => {
  beforeEach(() => loadProject(build([[clip("x", 0, 100)]]), null));

  test("a number is set plainly until it has keyframes", () => {
    set({ frame: 10 });
    actions.setValue(["x"], "scale", 50);
    const scale = () => find(get().project, "x").props.scale;
    expect(scale()).toEqual({ value: 50, keys: [] });
    actions.toggleAnimated("x", "scale");
    set({ frame: 30 });
    actions.setValue(["x"], "scale", 80);
    expect(scale().keys.map((k) => [k.t, k.v])).toEqual([
      [10, 50],
      [30, 80],
    ]);
    actions.toggleAnimated("x", "scale");
    expect(scale()).toEqual({ value: 80, keys: [] });
  });

  test("a transition on a clip's open end, then on the cut that replaces it", () => {
    set({ frame: 98 });
    actions.applyTransition("dissolve");
    const track = () => activeSequence(get().project).video[0];
    expect(track().transitions[0]).toMatchObject({ left: "x", right: null, length: 30 });
    actions.applyTransition("wipe");
    expect(track().transitions).toHaveLength(1);
    expect(track().transitions[0].type).toBe("wipe");
  });

  test("a locked track says so and does not change", () => {
    const { id } = activeSequence(get().project).video[0];
    actions.patchTrack(id, { locked: true });
    const before = get().project;
    actions.selectClips(["x"]);
    actions.removeSelected(true);
    expect(get().project).toBe(before);
    expect(get().notice?.text).toContain("locked");
  });

  test("media used on a locked track cannot be removed", () => {
    const { id } = activeSequence(get().project).video[0];
    actions.patchTrack(id, { locked: true });
    actions.removeMedia(["a"]);
    expect(find(get().project, "x")).toBeTruthy();
    actions.patchTrack(id, { locked: false });
    actions.removeMedia(["a"]);
    expect(v(get().project)).toEqual([]);
  });

  test("a copied sequence shares nothing with the first", () => {
    const { id } = activeSequence(get().project);
    actions.duplicateSequence(id);
    expect(get().project.sequences).toHaveLength(2);
    actions.selectAll();
    actions.removeSelected(false);
    expect(v(get().project)).toEqual(["x 0-100"]);
    actions.removeSequence(get().project.activeSequenceId);
    expect(get().project.activeSequenceId).toBe(id);
    undo();
    expect(get().project.sequences).toHaveLength(2);
  });
});
