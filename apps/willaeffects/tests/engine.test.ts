import { describe, expect, it } from "vitest";
import {
  bezierEase,
  evalProp,
  makeKey,
  pointOnPath,
  sampleKeys,
  upsertKey,
} from "../src/engine/anim";
import { collectClips } from "../src/engine/audio";
import { checkExpression, type ExprEnv, runExpression } from "../src/engine/expr";
import {
  cloneLayer,
  MOVES,
  makeEffect,
  makeLayer,
  makeProject,
  makeScene,
  titleCard,
} from "../src/engine/factory";
import { compose, invert, mul } from "../src/engine/matrix";
import { MediaStore } from "../src/engine/media";
import { ellipsePath, fromPoints, pathLength, rectPath, toPoints } from "../src/engine/path";
import { packProject, readProject, unpackProject } from "../src/engine/project";
import { worldMatrix } from "../src/engine/render";
import type { Prop } from "../src/engine/types";

const env = (o: Partial<ExprEnv> = {}): ExprEnv => ({
  value: 10,
  axis: 0,
  t: 1,
  frame: 30,
  fps: 30,
  seed: 1,
  sample: (f) => f * 2,
  keyRange: [0, 20],
  link: () => 7,
  ...o,
});
const number = (...keys: [number, number][]): Prop => ({
  type: "number",
  value: 0,
  keys: keys.map(([t, v]) => makeKey(t, v, "linear")),
});

describe("expressions", () => {
  it.each([
    ["1 + 2 * 3", 7],
    ["-2 ^ 2", -4],
    ["2 ^ -1", 0.5],
    ["10 - 3 - 2", 5],
    ["(1 + 2) * value", 30],
    ["t > 0.5 ? 4 : 5", 4],
    ["clamp(15, 0, 10)", 10],
    ["-7 % 5", 3],
    ["1 / 0", 0],
    ["loop()", 20],
    ["pingpong()", 20],
    ['link("A", "rotation")', 7],
    ["!0 + 1", 2],
  ])("%s = %s", (src, want) => expect(runExpression(src, env())).toBeCloseTo(want));

  it("reports mistakes and keeps the plain value", () => {
    for (const bad of [
      "",
      "1 +",
      "nope",
      "constructor",
      "sin()",
      "toString()",
      "(1",
      "1 2",
      '"a',
    ]) {
      expect(checkExpression(bad), bad).toBeTruthy();
      expect(runExpression(bad, env())).toBe(10);
    }
    expect(runExpression("sqrt(-1)", env())).toBe(10);
  });

  it("wiggle stays within its range and is repeatable", () => {
    for (let t = 0; t < 5; t += 0.1) {
      const v = runExpression("wiggle(3, 5)", env({ t }));
      expect(Math.abs(v - 10)).toBeLessThanOrEqual(5);
      expect(runExpression("wiggle(3, 5)", env({ t }))).toBe(v);
    }
  });

  it("survives layers that link to each other", () => {
    const scene = makeScene("S");
    const a = makeLayer("rig", scene, "A");
    const b = makeLayer("rig", scene, "B");
    a.props.rotation.expr = 'link("B", "rotation") + 1';
    b.props.rotation.expr = 'link("A", "rotation") + 1';
    scene.layers = [a, b];
    expect(Number.isFinite(evalProp(a.props.rotation, "rotation", { scene, layer: a, t: 0 }))).toBe(
      true,
    );
  });
});

describe("keyframes", () => {
  it("blends, holds and stops at the ends", () => {
    const p = number([10, 0], [20, 100]);
    expect([0, 10, 15, 20, 99].map((t) => sampleKeys(p, t))).toEqual([
      0,
      0,
      expect.closeTo(50, 3),
      100,
      100,
    ]);
    p.keys[0].hold = true;
    expect(sampleKeys(p, 19)).toBe(0);
    expect(sampleKeys(p, 20)).toBe(100);
  });
  it("blends colors and paths", () => {
    const c: Prop = {
      type: "color",
      value: "#000000",
      keys: [makeKey(0, "#000000", "linear"), makeKey(10, "#ff0000", "linear")],
    };
    expect(sampleKeys(c, 5)).toBe("#800000");
    const p: Prop = {
      type: "path",
      value: [],
      keys: [makeKey(0, rectPath(10, 10), "linear"), makeKey(10, rectPath(30, 10), "linear")],
    };
    expect((sampleKeys(p, 5) as number[])[1]).toBeCloseTo(-10);
  });
  it("replaces the key already on a frame", () => {
    const p = number([0, 1]);
    upsertKey(p, 0, 5);
    upsertKey(p, -4, 2);
    expect(p.keys.map((k) => [k.t, k.v])).toEqual([
      [-4, 2],
      [0, 5],
    ]);
  });
  it("solves easing curves", () => {
    expect(bezierEase(1 / 3, 1 / 3, 2 / 3, 2 / 3, 0.3)).toBeCloseTo(0.3);
    expect(bezierEase(0.42, 0, 0.58, 1, 0.5)).toBeCloseTo(0.5);
    expect(bezierEase(0.3, 0.9, 0.45, 1.35, 0.7)).toBeGreaterThan(1);
  });
  it("moves along curved paths at an even speed", () => {
    const a = { ...makeKey(0, [0, 0]), tout: [0, 100] as [number, number] };
    const b = { ...makeKey(10, [100, 0]), tin: [0, 5] as [number, number] };
    const steps = Array.from({ length: 11 }, (_, i) => pointOnPath(a, b, i / 10));
    const gaps = steps.slice(1).map((p, i) => Math.hypot(p[0] - steps[i][0], p[1] - steps[i][1]));
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeLessThan(1.15);
    expect(steps[10]).toEqual([100, 0]);
  });
});

describe("geometry", () => {
  it("inverts transforms", () => {
    const m = compose([40, 50], [3, 4], [200, 50], 33);
    mul(m, invert(m)!).forEach((v, i) => {
      expect(v).toBeCloseTo([1, 0, 0, 1, 0, 0][i]);
    });
    expect(invert(compose([0, 0], [0, 0], [0, 100], 0))).toBeNull();
  });
  it("measures and round-trips paths", () => {
    expect(pathLength(rectPath(100, 50))).toBeCloseTo(300);
    expect(pathLength(ellipsePath(100, 100))).toBeCloseTo(Math.PI * 100, 0);
    const p = rectPath(100, 50, 10);
    const { points, closed } = toPoints(p);
    expect(fromPoints(points, closed)).toEqual(p);
  });
  it("does not hang when parents form a circle", () => {
    const s = makeScene("S");
    const a = makeLayer("rig", s, "A");
    const b = makeLayer("rig", s, "B");
    a.parentId = b.id;
    b.parentId = a.id;
    s.layers = [a, b];
    expect(worldMatrix(s, a, 0).every(Number.isFinite)).toBe(true);
  });
});

describe("sound", () => {
  it("maps clips in nested scenes onto the outer clock", () => {
    const inner = makeScene("Inner", { fps: 25, duration: 250 });
    const song = makeLayer("audio", inner, "Song");
    Object.assign(song, { assetId: "x", start: 25, in: 50, out: 150 });
    inner.layers = [song];
    const outer = makeScene("Outer", { fps: 50, duration: 1000 });
    const hold = makeLayer("scene", outer, "Hold");
    Object.assign(hold, { sceneId: inner.id, start: 100, in: 100, out: 200, speed: 2 });
    hold.props.volume.value = 50;
    outer.layers = [hold];
    const project = { ...makeProject("P", outer), scenes: [outer, inner] };
    const [c] = collectClips(project, outer);
    // The inner clip runs from 2s to 6s, so at double speed it is heard from 3s and cut at 4s.
    expect(c).toMatchObject({ at: 3, length: 1, offset: 1, rate: 2 });
    expect(c.gain(3.5)).toBeCloseTo(0.5);
  });
});

describe("project files", () => {
  it("saves and opens without losing anything", async () => {
    const project = titleCard();
    const layer = project.scenes[0].layers[0];
    layer.effects.push(makeEffect("glow", { radius: 12 }));
    for (const m of MOVES)
      if (!m.only || m.only.includes("text"))
        m.run(layer, 0, (s) => Math.round(s * 30), project.scenes[0]);
    const media = new MediaStore();
    const asset = {
      id: "clip1",
      name: "a.wav",
      type: "audio" as const,
      mime: "audio/wav",
      width: 0,
      height: 0,
      duration: 1,
    };
    project.assets.push(asset);
    URL.createObjectURL ??= () => "blob:x";
    media.get = (id) =>
      id === "clip1"
        ? { blob: { arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } as Blob, url: "" }
        : undefined;
    const { project: back, blobs } = await unpackProject(await packProject(project, media));
    expect(back).toEqual(JSON.parse(JSON.stringify(project)));
    expect(blobs.get("clip1")?.size).toBe(3);
  });
  it("repairs what it can and refuses the rest", () => {
    const p = JSON.parse(JSON.stringify(titleCard()));
    const l = p.scenes[0].layers[0];
    l.props.opacity = {
      value: "high",
      keys: [
        { id: "k", t: 5, v: 50, out: [9, 0] },
        { id: "j", t: "x", v: 1 },
      ],
    };
    l.blend = "evil";
    delete l.props.scale;
    p.scenes[0].layers.push({ kind: "mystery" });
    p.scenes[0].width = 1e9;
    const back = readProject(p);
    const layer = back.scenes[0].layers[0];
    expect(layer.props.opacity).toMatchObject({ value: 100, keys: [{ t: 5, v: 50, out: [1, 0] }] });
    expect(layer.props.scale.value).toEqual([100, 100]);
    expect(layer.blend).toBe("source-over");
    expect(back.scenes[0].layers).toHaveLength(6);
    expect(back.scenes[0].width).toBe(8192);
    expect(() => readProject({})).toThrow("not a WillaEffects project");
    expect(() => readProject({ ...p, version: 2 })).toThrow("newer version");
    l.id = "a.b";
    expect(() => readProject(p)).toThrow("damaged");
  });
  it("gives copies their own ids", () => {
    const l = titleCard().scenes[0].layers[0];
    const c = cloneLayer(l);
    expect(c.id).not.toBe(l.id);
    expect(c.props.reveal.keys[0].id).not.toBe(l.props.reveal.keys[0].id);
  });
});
