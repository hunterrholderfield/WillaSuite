import { describe, expect, it } from "vitest";
import { ADJUSTMENT_TYPES, ADJUSTMENTS, curveLut } from "../src/engine/adjustments";
import { hsvToRgb, parseHex, rgbToHsv, toHex } from "../src/engine/color";
import { FILTER_TYPES, FILTERS, gaussianBlur, type Pixels, runFilter } from "../src/engine/filters";
import { floodMask, morph } from "../src/engine/flood";
import * as g from "../src/engine/geometry";
import { heal } from "../src/engine/heal";

function image(w: number, h: number, f: (x: number, y: number) => number[]): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4);
  return { data, width: w, height: h };
}
const noisy = image(24, 18, (x, y) => [
  (x * 37 + y * 11) % 256,
  (x * 5 + y * 71) % 256,
  (x * y * 13) % 256,
  255,
]);
const at = (p: Pixels, x: number, y: number) => [
  ...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4),
];

describe("geometry", () => {
  it("inverts a composed matrix", () => {
    const m = g.multiply(g.translate(5, -3), g.multiply(g.rotate(0.7), g.scale(2, 0.5)));
    const p = g.apply(g.invert(m), g.apply(m, { x: 12, y: 34 }));
    expect(p.x).toBeCloseTo(12);
    expect(p.y).toBeCloseTo(34);
  });
  it("rounds rectangles outward but ignores float noise", () => {
    expect(g.roundOut({ x: 0.2, y: 1, w: 1, h: 2.0000000001 })).toEqual({ x: 0, y: 1, w: 2, h: 2 });
  });
});

describe("color", () => {
  it("round-trips hex and HSV", () => {
    for (const hex of ["#000000", "#ffffff", "#d99a4e", "#0a64ff", "#22cc88"]) {
      const c = rgbToHsv(parseHex(hex)!);
      expect(toHex(hsvToRgb(c.h, c.s, c.v))).toBe(hex);
    }
    expect(parseHex("nope")).toBeNull();
  });
});

describe("adjustments", () => {
  const neutral = ADJUSTMENT_TYPES.filter(
    (t) => !["mono", "tint", "duotone", "invert", "posterize", "threshold"].includes(t),
  );
  it.each(neutral)("%s leaves pixels alone at its defaults", (t) => {
    const d = noisy.data.slice();
    ADJUSTMENTS[t].compile(ADJUSTMENTS[t].defaults)(d);
    let worst = 0;
    d.forEach((v, i) => {
      worst = Math.max(worst, Math.abs(v - noisy.data[i]));
    });
    expect(worst).toBeLessThanOrEqual(1);
  });
  it.each(ADJUSTMENT_TYPES)("%s never changes alpha", (t) => {
    const d = image(8, 1, (x) => [x * 30, 90, 200, x * 36]).data,
      a = d.filter((_, i) => i % 4 === 3);
    ADJUSTMENTS[t].compile(ADJUSTMENTS[t].defaults)(d);
    expect(d.filter((_, i) => i % 4 === 3)).toEqual(a);
  });
  it("moves values the right way", () => {
    const run = (t: keyof typeof ADJUSTMENTS, p: object, px: number[]) => {
      const d = new Uint8ClampedArray(px);
      ADJUSTMENTS[t].compile({ ...ADJUSTMENTS[t].defaults, ...p })(d);
      return [...d];
    };
    expect(run("light", { brightness: 50 }, [100, 100, 100, 255])[0]).toBeGreaterThan(110);
    expect(run("light", { shadows: 60 }, [50, 50, 50, 255])[0]).toBeGreaterThan(60);
    expect(run("exposure", { stops: 1 }, [100, 100, 100, 255])[0]).toBeGreaterThan(130);
    expect(run("levels", { black: 100, white: 200 }, [100, 150, 200, 255])).toEqual([
      0, 128, 255, 255,
    ]);
    expect(run("invert", {}, [10, 20, 30, 40])).toEqual([245, 235, 225, 40]);
    expect(run("hueSat", { hue: 120 }, [255, 0, 0, 255])).toEqual([0, 255, 0, 255]);
    expect(
      run("vibrance", { saturation: -100 }, [200, 50, 10, 255])
        .slice(0, 3)
        .every((v, _, a) => v === a[0]),
    ).toBe(true);
    const warm = run("whiteBalance", { temperature: 60 }, [128, 128, 128, 255]);
    expect(warm[0]).toBeGreaterThan(warm[2]);
  });
  it("curves pass through their points and never overshoot", () => {
    const t = curveLut([
      [0, 0],
      [0.5, 0.8],
      [0.6, 0.8],
      [1, 1],
    ]);
    expect(t[0]).toBe(0);
    expect(t[255]).toBe(255);
    expect(Math.abs(t[128] - 204)).toBeLessThan(2);
    for (let i = 1; i < 256; i++) expect(t[i]).toBeGreaterThanOrEqual(t[i - 1]);
  });
});

describe("filters", () => {
  const whole = { x: 0, y: 0, width: 24, height: 18 };
  it.each(FILTER_TYPES)("%s returns an image of the same size and keeps the source", (t) => {
    const before = noisy.data.slice(),
      r = runFilter(t, noisy, FILTERS[t].defaults, whole);
    expect([r.width, r.height, r.data.length]).toEqual([24, 18, noisy.data.length]);
    expect(noisy.data).toEqual(before);
    expect(r.data.some((v, i) => v !== before[i])).toBe(true);
  });
  it.each(
    FILTER_TYPES.filter(
      (t) => !["noise", "vignette", "halftone", "edges", "highPass", "emboss", "glow"].includes(t),
    ),
  )("%s keeps a flat color flat", (t) => {
    const flat = image(20, 20, () => [120, 60, 200, 255]);
    const r = runFilter(t, flat, FILTERS[t].defaults, { x: 0, y: 0, width: 20, height: 20 });
    expect(Math.max(...r.data.map((v, i) => Math.abs(v - flat.data[i])))).toBeLessThanOrEqual(1);
  });
  it.each([0.6, 2, 5])("gaussian of %s matches the true spread", (sigma) => {
    const dot = image(61, 1, (x) => (x === 30 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const tall = image(61, 61, (x) => (x === 30 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    expect(dot.width).toBe(61);
    const r = gaussianBlur(tall, sigma);
    let sum = 0,
      v = 0;
    for (let x = 0; x < 61; x++) {
      const y = at(r, x, 30)[0];
      sum += y;
      v += y * (x - 30) ** 2;
    }
    expect(Math.abs(Math.sqrt(v / sum) - sigma)).toBeLessThan(sigma * 0.2);
  });
  it("blur does not darken the edge of a transparent area", () => {
    const r = gaussianBlur(
      image(20, 20, (x) => (x < 10 ? [255, 0, 0, 255] : [0, 0, 0, 0])),
      3,
    );
    expect(at(r, 11, 10)[0]).toBeGreaterThan(250);
    expect(at(r, 11, 10)[3]).toBeLessThan(200);
  });
});

describe("flood", () => {
  const two = image(9, 5, (x) => (x === 4 ? [0, 0, 0, 255] : [200, 200, 200, 255]));
  const count = (m: Uint8Array) => m.filter(Boolean).length;
  it("stops at a barrier when contiguous", () => {
    expect(count(floodMask(two, 0, 0, 10, true))).toBe(20);
    expect(count(floodMask(two, 0, 0, 10, false))).toBe(40);
    expect(count(floodMask(two, 0, 0, 255, true))).toBe(45);
    expect(count(floodMask(two, -1, 0, 255, true))).toBe(0);
  });
  it("fills around concave shapes", () => {
    const u = image(7, 7, (x, y) =>
      (x === 3 && y < 6) || (y === 3 && x > 0 && x < 6) ? [0, 0, 0, 255] : [255, 255, 255, 255],
    );
    expect(count(floodMask(u, 0, 0, 0, true))).toBe(49 - 6 - 4);
  });
  it("grows and shrinks", () => {
    const m = new Uint8Array(121);
    for (let y = 4; y < 7; y++) for (let x = 4; x < 7; x++) m[y * 11 + x] = 255;
    expect(count(morph(m, 11, 11, 1))).toBe(21);
    expect(count(morph(m, 11, 11, -1))).toBe(1);
  });
});

describe("heal", () => {
  it("replaces a blemish on a gradient without a seam", () => {
    const clean = (x: number, y: number) => [80 + x, 90 + y, 120, 255];
    const mask = new Uint8Array(80 * 80);
    const spot = image(80, 80, (x, y) => {
      const hit = Math.hypot(x - 40, y - 40) < 7;
      if (Math.hypot(x - 40, y - 40) < 9) mask[y * 80 + x] = 255;
      return hit ? [255, 0, 0, 255] : clean(x, y);
    });
    const r = heal(spot, mask);
    for (const [x, y] of [
      [40, 40],
      [34, 40],
      [45, 44],
    ])
      at(r, x, y).forEach((v, c) => expect(Math.abs(v - clean(x, y)[c])).toBeLessThanOrEqual(3));
    expect(at(r, 10, 10)).toEqual(clean(10, 10));
  });
});
