import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { encodeCmykJpeg } from "../src/color/cmykJpeg";
import { drawingInks, drawingSource, recolorSvg } from "../src/color/drawing";
import { inksToRgb, type Profile } from "../src/color/icc";
import { hex, screenRgb } from "../src/color/manage";
import { convertPhoto } from "../src/color/photo";
import { loadProfile, profileSource } from "../src/color/profiles";
import { readJpeg } from "../src/io/pdfImages";
import { newDoc } from "../src/model/doc";
import type { Asset, Color, Doc } from "../src/model/types";

const RED: Color = { space: "cmyk", c: 10, m: 90, y: 80, k: 0 },
  BLUE: Color = { space: "cmyk", c: 80, m: 30, y: 10, k: 0 };
// Their colors by the plain formula.
const red = [230, 25, 51],
  blue = [51, 179, 230];
let doc: Doc, profile: Profile;
beforeAll(async () => {
  profileSource.read = async (file) => new Uint8Array(await readFile(`public/profiles/${file}`));
  const base = newDoc({ profile: "coated-eu" });
  doc = {
    ...base,
    swatches: [
      ...base.swatches.filter((s) => s.id === "paper" || s.id === "black"),
      { id: "r", name: "Red", color: RED, spot: false },
      { id: "b", name: "Blue", color: BLUE, spot: false },
    ],
  };
  profile = (await loadProfile(doc)) as Profile;
});
const asset = (svg: string): Asset => ({
  id: "a",
  name: "Art",
  mime: "image/svg+xml",
  data: `data:image/svg+xml,${encodeURIComponent(svg)}`,
  w: 9,
  h: 5,
});

describe("CMYK JPEG", () => {
  it("is marked as stored upside down, with four channels", () => {
    for (const quality of [60, 92]) {
      const jpeg = encodeCmykJpeg(new Uint8Array(21 * 13 * 4).fill(90), 21, 13, quality);
      expect(readJpeg(jpeg)).toMatchObject({ w: 21, h: 13, channels: 4, inverted: true });
      expect([...jpeg.slice(-2)]).toEqual([0xff, 0xd9]);
    }
  });
  it("is made from a photo without a worker too", async () => {
    const { jpeg } = await convertPhoto(profile, new Uint8ClampedArray(16 * 8 * 4), 16, 8, 90);
    expect(readJpeg(jpeg)).toMatchObject({ w: 16, h: 8, channels: 4 });
  });
});

describe("colors in drawings", () => {
  it("change where they stand for a swatch, and nowhere else", () => {
    const to = hex(screenRgb(doc, RED));
    const svg = `<svg fill="none" color="#123456"><style>#e61933{fill:#E61933;stroke : rgb(230, 25, 51)}</style>
<g id="#e61933" style="stop-color:#e61933;fill:url(#e61933)"><use href="#e61933" data-x=" fill='#e61933'"/>
<path fill='#e61933' stroke="rgb(230 25 51 / 50%)"/><path fill="url(#e61933)" stroke="#e61934"/>
<!-- fill="#e61933" --><text>fill="#e61933"</text></g></svg>`;
    expect(
      recolorSvg(doc, svg),
    ).toBe(`<svg fill="none" color="#123456"><style>#e61933{fill:${to};stroke : ${to}}</style>
<g id="#e61933" style="stop-color:${to};fill:url(#e61933)"><use href="#e61933" data-x=" fill='#e61933'"/>
<path fill='${to}' stroke="${to}80"/><path fill="url(#e61933)" stroke="#e61934"/>
<!-- fill="#e61933" --><text>fill="#e61933"</text></g></svg>`);
  });
  it("cover short hex, and shapes that are black because nothing says otherwise", () => {
    const black = hex(screenRgb(doc, { space: "cmyk", c: 0, m: 0, y: 0, k: 100 }));
    expect(recolorSvg(doc, `<svg><path/><path fill="#000"/></svg>`)).toBe(
      `<svg fill="${black}" color="${black}"><path/><path fill="${black}"/></svg>`,
    );
  });
  it("leave the file alone in a screen document", () => {
    const art = asset(`<svg><path fill="#e61933"/></svg>`),
      screen = { ...doc, setup: { ...doc.setup, profile: null } };
    expect(drawingSource(screen, art)).toBe(art.data);
  });
});

describe("inks of a drawing", () => {
  /** Rows of nine pixels: four of one color, one in between, four of the other. */
  const edge = (a: number[], b: number[]) => {
    const rgba = new Uint8ClampedArray(9 * 5 * 4);
    for (let i = 0; i < 45; i++) {
      const x = i % 9;
      const t = x < 4 ? 0 : x > 4 ? 1 : 0.5;
      rgba.set(
        [0, 1, 2, 3].map((n) => a[n] + (b[n] - a[n]) * t),
        i * 4,
      );
    }
    return rgba;
  };
  const row = (inks: Uint8Array) =>
    Array.from({ length: 9 }, (_, x) => [...inks.subarray((18 + x) * 4, (19 + x) * 4)]);
  const art = asset(`<svg><path fill="#e61933"/><path fill="rgb(51,179,230)"/></svg>`);

  it("are exactly those of the swatches, and in between at an edge", async () => {
    const px = row(await drawingInks(doc, profile, edge([...red, 255], [...blue, 255]), 9, 5, art));
    expect(px[0]).toEqual([26, 230, 204, 0]);
    expect(px[3]).toEqual(px[0]);
    expect(px[8]).toEqual([204, 77, 26, 0]);
    // Black never appears between two colors without it, and the edge is as light as on screen.
    expect(px[4][3]).toBe(0);
    const light = (v: number[]) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    const look = (v: number[]) =>
      light(inksToRgb(profile, v.map((n) => n / 2.55) as [number, number, number, number]));
    expect(Math.abs(look(px[4]) - (look(px[0]) + look(px[8])) / 2)).toBeLessThan(3);
  });
  it("use only black ink for black on paper", async () => {
    const px = row(
      await drawingInks(doc, profile, edge([0, 0, 0, 255], [255, 255, 255, 255]), 9, 5, art),
    );
    expect(px[0]).toEqual([0, 0, 0, 255]);
    expect(px[4].slice(0, 3)).toEqual([0, 0, 0]);
    expect(px[4][3]).toBeGreaterThan(90);
    expect(px[8]).toEqual([0, 0, 0, 0]);
  });
  it("carry on under the transparent part", async () => {
    const rgba = edge([...red, 255], [...red, 0]);
    // A faint pixel, moved a little by the browser's rounding.
    for (let y = 0; y < 5; y++) rgba.set([226, 30, 55, 20], (y * 9 + 4) * 4);
    for (const px of row(await drawingInks(doc, profile, rgba, 9, 5, art)))
      expect(px).toEqual([26, 230, 204, 0]);
  });
});
