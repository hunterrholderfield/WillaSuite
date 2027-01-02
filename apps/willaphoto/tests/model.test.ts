import { describe, expect, it } from "vitest";
import { histogram } from "../src/engine/auto";
import { dabsOf } from "../src/engine/engine";
import {
  apply,
  bandWeights,
  kelvinAt,
  luma,
  neutralize,
  srgbToWork,
  tempFor,
  whiteBalance,
  workToSrgb,
} from "../src/model/color";
import { fullEdits, nextId, pick, same, startOf, trim } from "../src/model/edits";
import {
  around,
  cropOf,
  finalSize,
  fitInside,
  flipped,
  mapping,
  stageToUv,
  turned,
  upright,
  uvToStage,
} from "../src/model/geometry";
import { bake, LUT_SIZE, master, through } from "../src/model/tone";
import type { Edits } from "../src/model/types";

const e = (part: Partial<Edits> = {}): Edits => ({ ...startOf(false), ...part });
const size = { w: 6000, h: 4000 };

describe("color", () => {
  it("goes to the working colors and back", () => {
    const back = apply(workToSrgb, apply(srgbToWork, [0.2, 0.5, 0.9]));
    for (const [i, v] of [0.2, 0.5, 0.9].entries()) expect(back[i]).toBeCloseTo(v, 5);
  });
  it("keeps the brightness of gray when warming", () => {
    const [r, g, b] = apply(whiteBalance(5500, 60, 0), [1, 1, 1]);
    expect(r).toBeGreaterThan(b);
    expect(r * luma[0] + g * luma[1] + b * luma[2]).toBeCloseTo(1, 6);
  });
  it("finds the setting that makes a cast gray", () => {
    const cast = apply(whiteBalance(4000, -30, 20), [0.4, 0.4, 0.4]),
      { temp, tint } = neutralize(4000, cast),
      [r, g, b] = apply(whiteBalance(4000, temp, tint), cast);
    expect(Math.abs(Math.log2(r / g))).toBeLessThan(0.04);
    expect(Math.abs(Math.log2(b / g))).toBeLessThan(0.04);
  });
  it("turns warmth into kelvin and back", () => {
    for (const t of [-60, -10, 0, 25, 70])
      expect(Math.abs(tempFor(5000, kelvinAt(5000, t)) - t)).toBeLessThanOrEqual(2);
  });
  it("shares every hue between two bands", () => {
    for (let h = 0; h < 360; h += 7) {
      const w = bandWeights(h);
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
      expect(w.filter(Boolean).length).toBeLessThanOrEqual(2);
    }
  });
});

describe("tone", () => {
  it("leaves an unedited photo alone", () => {
    const f = master(e(), false);
    for (const x of [0, 0.1, 0.5, 0.9, 1]) expect(f(x)).toBeCloseTo(x, 9);
  });
  it("never goes down when contrast goes up", () => {
    for (const contrast of [-100, 100]) {
      const f = master(e({ contrast }), false);
      let last = -1;
      for (let i = 0; i <= 100; i++) {
        expect(f(i / 100)).toBeGreaterThanOrEqual(last);
        last = f(i / 100);
      }
    }
  });
  it("goes through its points without swinging past them", () => {
    const f = through([
      [0, 0],
      [0.3, 0.6],
      [0.35, 0.62],
      [1, 1],
    ]);
    expect(f(0.3)).toBeCloseTo(0.6, 9);
    for (let i = 0; i <= 100; i++) expect(f(i / 100)).toBeLessThanOrEqual(1);
  });
  it("bakes four values per step", () => {
    const lut = bake(e(), false);
    expect(lut).toHaveLength(LUT_SIZE * 4);
    expect([...lut.slice(-4)]).toEqual([1, 1, 1, 1]);
  });
});

describe("geometry", () => {
  const shapes: Partial<Edits>[] = [
    {},
    { turns: 1 },
    { turns: 2, flipX: true },
    { turns: 3, flipY: true, angle: 7 },
    { angle: -20, vertical: 40, horizontal: -25 },
    { distortion: 60, angle: 3 },
    { distortion: -60, turns: 1 },
  ];
  it("finds the way back from every place", () => {
    for (const part of shapes) {
      const m = mapping(size, e(part));
      for (const [u, v] of [
        [0.5, 0.5],
        [0.1, 0.2],
        [0.9, 0.7],
      ]) {
        const [x, y] = uvToStage(m, u, v),
          [a, b] = stageToUv(m, x, y);
        expect(a).toBeCloseTo(u, 4);
        expect(b).toBeCloseTo(v, 4);
      }
    }
  });
  it("turns clockwise", () => {
    // The top left corner of the photo moves to the top right.
    const [x, y] = uvToStage(mapping(size, e({ turns: 1 })), 0, 0);
    expect([Math.round(x), Math.round(y)]).toEqual([2000, -3000]);
  });
  it("never shows empty corners", () => {
    for (const part of shapes) {
      const edits = e(part),
        c = cropOf(size, edits),
        up = upright(size, edits),
        m = mapping(size, edits);
      expect(c.w * c.h).toBeGreaterThan(0.1);
      for (const [x, y] of [
        [c.x, c.y],
        [c.x + c.w, c.y],
        [c.x, c.y + c.h],
        [c.x + c.w, c.y + c.h],
      ]) {
        const [u, v] = stageToUv(m, (x - 0.5) * up.w, (y - 0.5) * up.h);
        for (const n of [u, v]) {
          expect(n).toBeGreaterThan(-0.001);
          expect(n).toBeLessThan(1.001);
        }
      }
    }
  });
  it("keeps a crop that fits and the shape of one that does not", () => {
    const c = { x: 0.2, y: 0.2, w: 0.3, h: 0.3 };
    expect(fitInside(size, e(), c)).toBe(c);
    const small = fitInside(size, e({ angle: 30 }), { x: 0, y: 0, w: 1, h: 0.5 });
    expect(small.w / small.h).toBeCloseTo(2, 6);
  });
  it("crops to the shape people asked for", () => {
    const s = finalSize(size, e({ ratio: 1 }));
    expect(s).toEqual({ w: 4000, h: 4000 });
  });
  it("comes back after four turns and two flips", () => {
    const start = e({
      crop: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
      ratio: 1.5,
      horizontal: 10,
      flipX: true,
    });
    let now = start;
    for (let i = 0; i < 4; i++) now = turned(now, 1);
    for (const k of ["x", "y", "w", "h"] as const)
      expect(now.crop?.[k]).toBeCloseTo(start.crop?.[k] ?? 0, 9);
    expect({ ...now, crop: null, ratio: 0 }).toEqual({ ...start, crop: null, ratio: 0 });
    expect(flipped(flipped(start, "x"), "x").flipX).toBe(true);
  });
  it("turns what is on screen, also when it is flipped", () => {
    // Whatever was at the top left before the turn has to be at the top right after it.
    for (const start of [e({ flipX: true }), e({ flipY: true, turns: 1 })]) {
      const a = stageToUv(mapping(size, start), -900, -700),
        b = stageToUv(mapping(size, turned(start, 1)), 700, -900);
      expect(a[0]).toBeCloseTo(b[0], 6);
      expect(a[1]).toBeCloseTo(b[1], 6);
    }
  });
  it("makes room for a turned photo", () => {
    expect(around(size, e()).x).toBeCloseTo(0, 9);
    const box = around(size, e({ angle: 10 }));
    expect(box.w).toBeGreaterThan(1.05);
    expect(box.x).toBeLessThan(0);
  });
});

describe("edits", () => {
  it("keeps only what differs", () => {
    expect(trim(e(), false)).toBeNull();
    expect(trim(e({ exposure: 1 }), false)).toEqual({ exposure: 1 });
    expect(trim({ sharpen: 35 }, true)).toBeNull();
    expect(trim({ sharpen: 0 }, true)).toEqual({ sharpen: 0 });
  });
  it("fills in the rest", () => {
    expect(fullEdits({ raw: true, edits: { tint: 4 } })).toMatchObject({ tint: 4, sharpen: 35 });
  });
  it("compares by content", () => {
    expect(same({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(same([1, 2], [1, 2, 3])).toBe(false);
    expect(same(null, {})).toBe(false);
  });
  it("copies only the chosen parts", () => {
    expect(Object.keys(pick(e(), ["white", "curves"]))).toEqual(["temp", "tint", "curves"]);
  });
  it("numbers new things past the highest", () => {
    expect(nextId([])).toBe(1);
    expect(nextId([{ id: 4 }, { id: 2 }])).toBe(5);
  });
});

describe("engine helpers", () => {
  it("places dabs evenly, also around corners", () => {
    const d = dabsOf({
      points: [0, 0, 0.1, 0, 0.1, 0.1],
      radius: 0.05,
      feather: 0,
      flow: 50,
      erase: false,
    });
    expect(d.length / 4).toBe(Math.floor(0.2 / 0.009) + 1);
    expect(d[3]).toBeCloseTo(0.5);
  });
  it("counts lost shadows and highlights", () => {
    const h = histogram(new Float32Array([0, 0, 0, 1, 1, 1, 1, 1, 0.5, 0.5, 0.5, 1, 1, 0, 0, 0]));
    expect(h.black).toBeCloseTo(1 / 3);
    expect(h.white).toBeCloseTo(1 / 3);
  });
});
