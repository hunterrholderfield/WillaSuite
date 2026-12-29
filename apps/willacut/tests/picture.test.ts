import { expect, test } from "vitest";
import { makeClip, makeSequence, still } from "../src/core/factory";
import { clipCorners, naturalSize } from "../src/engine/compositor";
import { EFFECT_SHADERS } from "../src/engine/effect-shaders";
import { lutBytes, parseCube } from "../src/engine/lut";
import { TRANSITION_SHADERS, TRANSITIONS } from "../src/engine/transitions";
import { VIDEO_EFFECTS } from "../src/engine/video-effects";

const cube = (size: number, color: (r: number, g: number, b: number) => number[]) => {
  const rows: string[] = [];
  const at = (i: number) => i / (size - 1);
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) rows.push(color(at(r), at(g), at(b)).join(" "));
  return rows.join("\n");
};

test("reads a 3D cube with a title, comments and Windows line ends", () => {
  const text = `# made by hand\nTITLE "Warm dusk"\nLUT_3D_SIZE 2\n\n${cube(2, (r, g, b) => [r, g, b])}`;
  const lut = parseCube(text.replaceAll("\n", "\r\n"), "x.cube");
  expect([lut.name, lut.size]).toEqual(["Warm dusk", 2]);
  // Red changes fastest.
  expect([...lutBytes(lut).slice(0, 9)]).toEqual([0, 0, 0, 255, 0, 0, 0, 255, 0]);
});

test("names a cube after its file and clamps values outside 0 to 1", () => {
  const lut = parseCube(`LUT_3D_SIZE 2\n${cube(2, (r) => [r * 2, -r, 1e-1])}`, "Night.CUBE");
  expect(lut.name).toBe("Night");
  expect([...lutBytes(lut).slice(3, 6)]).toEqual([255, 0, 26]);
});

test("turns a 1D table into a cube", () => {
  const lut = parseCube("LUT_1D_SIZE 3\n0 0 1\n0.25 0.5 0.5\n1 1 0", "curve.cube");
  const bytes = lutBytes(lut);
  expect(bytes.length).toBe(lut.size ** 3 * 3);
  const middle = (lut.size - 1) / 2;
  const at = (r: number, g: number, b: number) => {
    const i = (r + (g + b * lut.size) * lut.size) * 3;
    return [...bytes.slice(i, i + 3)];
  };
  expect(at(middle, 0, lut.size - 1)).toEqual([64, 0, 0]);
  expect(at(0, middle, middle)).toEqual([0, 128, 128]);
});

test("applies the domain of a cube", () => {
  // An identity over 0 to 2 only uses its lower half for 0 to 1.
  const body = cube(3, (r, g, b) => [r * 2, g * 2, b * 2]);
  const lut = parseCube(`DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\nLUT_3D_SIZE 3\n${body}`, "d");
  expect([...lutBytes(lut).slice(0, 9)]).toEqual([0, 0, 0, 128, 0, 0, 255, 0, 0]);
});

test("makes very large cubes smaller", () => {
  // Black except for the last color. Writing out 343,000 different rows takes longer than reading them.
  const lut = parseCube(`LUT_3D_SIZE 70\n${"0 0 0\n".repeat(70 ** 3 - 1)}1 1 1`, "big");
  expect(lut.size).toBe(65);
  expect([...lutBytes(lut).slice(-3)]).toEqual([255, 255, 255]);
});

test.each([
  ["hello", /no LUT_3D_SIZE/],
  ["LUT_3D_SIZE 1", /whole number from 2 to 256/],
  ["LUT_3D_SIZE 2\n0 0 0", /8 rows of colors but has 1/],
  ["LUT_3D_SIZE 2\n0 0", /Line 2 should have 3 numbers/],
  ["LUT_1D_SIZE 2\nDOMAIN_MIN 1 1 1\n0 0 0\n1 1 1", /DOMAIN_MIN has to be below/],
])("explains what is wrong with %j", (text, message) => {
  expect(() => parseCube(text, "bad.cube")).toThrow(message);
});

const seq = makeSequence({ width: 200, height: 100 });
const media = { width: 400, height: 400 };
const corners = (props: Record<string, number>, frame = 0) => {
  const clip = makeClip({ name: "a", kind: "media", length: 10 });
  for (const [key, value] of Object.entries(props))
    clip.props[key as keyof typeof clip.props] = still(value);
  return clipCorners(seq, clip, frame, media).map((p) => p.map((v) => Math.round(v * 100) / 100));
};

test("fits media inside the picture", () => {
  const box = [
    [50, 0],
    [150, 0],
    [150, 100],
    [50, 100],
  ];
  expect(corners({})).toEqual(box);
  const clip = makeClip({ name: "a", kind: "media" });
  const natural = naturalSize(seq, clip, media);
  expect(natural).toEqual({ width: 100, height: 100 });
  // The fitted size gives the same corners as the size of the file.
  expect(clipCorners(seq, clip, 0, natural)).toEqual(box);
});

test("moves, scales, crops and turns corners like the picture", () => {
  expect(corners({ x: 10, y: -5, scale: 50 })[0]).toEqual([85, 20]);
  expect(corners({ cropL: 20, cropB: 10 })).toEqual([
    [70, 0],
    [150, 0],
    [150, 90],
    [70, 90],
  ]);
  // A quarter turn clockwise takes the top left corner to the top right.
  expect(corners({ rotation: 90 })[0]).toEqual([150, 0]);
});

test("follows keyframes from the clip's start", () => {
  const clip = makeClip({ name: "a", kind: "solid", start: 100, length: 50 });
  clip.props.x.keys = [
    { id: "1", t: 0, v: 0, ease: "linear" },
    { id: "2", t: 10, v: 20, ease: "linear" },
  ];
  expect(clipCorners(seq, clip, 105, naturalSize(seq, clip, undefined))[0]).toEqual([10, 0]);
});

test("every listed effect and transition can be drawn", () => {
  expect(Object.keys(EFFECT_SHADERS).sort()).toEqual(VIDEO_EFFECTS.map((d) => d.id).sort());
  expect(Object.keys(TRANSITION_SHADERS).sort()).toEqual(TRANSITIONS.map((d) => d.id).sort());
});
