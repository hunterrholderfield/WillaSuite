import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, test } from "vitest";
import {
  convertPixels,
  type Inks,
  inGamut,
  inksToRgb,
  maxInk,
  type Profile,
  parseProfile,
  proofPixels,
  type Rgb,
  rgbToInks,
} from "../src/color/icc";
import { drawingSwatches, inksOf, screenRgb } from "../src/color/manage";
import {
  conditionOf,
  importProfile,
  loadProfile,
  PROFILES,
  profileOf,
  profileSource,
} from "../src/color/profiles";
import { newDoc } from "../src/model/doc";
import { cssPaint } from "../src/model/style";
import type { Color, Doc } from "../src/model/types";
import { get } from "../src/state/store";
import { makeProfile, type Shape, useDiskProfiles } from "./colorFiles";
/** Made with LittleCMS 2.19: relative colorimetric, black point compensation, not optimized. */
import golden from "./colorGolden.json";

const shapes: Shape[] = (["mft1", "mft2", "new"] as const).flatMap((table) =>
  (["Lab ", "XYZ "] as const).map((pcs) => ({ table, pcs })),
);
const all = new Map<string, Profile>();
beforeAll(async () => {
  useDiskProfiles();
  for (const { id } of PROFILES)
    all.set(id, parseProfile(new Uint8Array(await readFile(`public/profiles/${id}.icc`))));
  for (const s of shapes) all.set(`s-${s.table}-${s.pcs.trim()}`, parseProfile(makeProfile(s)));
});
const coated = () => all.get("coated-eu") as Profile;
const pixels = (list: number[][]) => new Uint8ClampedArray(list.flatMap((c) => [...c, 255]));

describe("conversion", () => {
  test.each(Object.entries(golden.profiles))("%s matches LittleCMS", (name, want) => {
    const p = all.get(name) as Profile;
    const inks = golden.rgb.flatMap((c) => rgbToInks(p, c as Rgb).map((v) => v * 2.55));
    const screen = golden.cmyk.flatMap((c) => inksToRgb(p, c.map((v) => v / 2.55) as Inks));
    // In steps of a byte. The reference is rounded.
    for (const [i, v] of want.inks.entries())
      expect(Math.abs(inks[i] - v), `ink ${i}`).toBeLessThan(1);
    for (const [i, v] of want.screen.entries())
      expect(Math.abs(screen[i] - v), `screen ${i}`).toBeLessThanOrEqual(1);
  });

  test("pixels follow the exact conversion, and gray stays gray without steps", () => {
    for (const { id } of PROFILES) {
      const p = all.get(id) as Profile;
      const list: number[][] = [];
      for (let i = 0; i < 1500; i++) list.push([(i * 67) & 255, (i * 131) & 255, (i * 29) & 255]);
      const inks = convertPixels(p, pixels(list));
      let off = 0;
      for (const [i, c] of list.entries())
        for (const [j, v] of rgbToInks(p, c as Rgb).entries())
          off = Math.max(off, Math.abs(v - inks[i * 4 + j] / 2.55));
      expect(off).toBeLessThan(4);

      const grays = pixels(Array.from({ length: 256 }, (_, v) => [v, v, v]));
      const separated = convertPixels(p, grays);
      let before = -1;
      for (let v = 0; v < 256; v++) {
        const s = separated.subarray(v * 4, v * 4 + 4);
        const [l, a, b] = p.toLab(Array.from(s, (x) => x / 255) as Inks);
        expect(Math.hypot(a, b)).toBeLessThan(1);
        expect(l).toBeGreaterThan(before - 0.05);
        expect(l - before).toBeLessThan(v ? 1 : 100);
        before = l;
      }
      expect([...separated.subarray(255 * 4)]).toEqual([0, 0, 0, 0]);
      proofPixels(p, grays);
      expect([...grays.subarray(255 * 4)]).toEqual([255, 255, 255, 255]);
    }
  });

  test("paper, total ink and colors that cannot be printed", () => {
    const p = coated();
    expect(inksToRgb(p, [0, 0, 0, 0])).toEqual([255, 255, 255]);
    const paper = inksToRgb(p, [0, 0, 0, 0], { paper: true });
    expect(Math.min(...paper)).toBeGreaterThan(230);
    expect(Math.max(...paper)).toBeLessThan(250);
    const px = pixels([[255, 255, 255]]);
    proofPixels(p, px, { paper: true });
    expect([...px.subarray(0, 3)]).toEqual(paper);
    expect(maxInk(p)).toBe(300);
    expect(inGamut(p, [150, 110, 90])).toBe(true);
    expect(inGamut(p, [0, 255, 0])).toBe(false);
  });
});

describe("files that cannot be used", () => {
  const good = makeProfile({ table: "new", pcs: "Lab " });
  test("say what is wrong", async () => {
    expect(() => parseProfile(new Uint8Array(10))).toThrow("not a color profile");
    expect(() => parseProfile(new Uint8Array(4000))).toThrow("not a color profile");
    const screen = good.slice();
    screen.set(
      [..."mntrRGB "].map((c) => c.charCodeAt(0)),
      12,
    );
    expect(() => parseProfile(screen)).toThrow("is for a screen, not for printing");
    const rgb = good.slice();
    rgb.set(
      [..."RGB "].map((c) => c.charCodeAt(0)),
      16,
    );
    expect(() => parseProfile(rgb)).toThrow("works in RGB");
    expect(() => parseProfile(good.subarray(0, 3000))).toThrow("damaged");
  });
  test("never hang, and never give colors that are not numbers", () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    for (const shape of shapes) {
      const file = makeProfile(shape);
      for (let i = 0; i < 150; i++) {
        const bad = file.slice(0, i % 3 ? file.length : random(file.length));
        // Mostly in the headers, where it hurts.
        for (let j = 0; j < 4 && bad.length; j++)
          bad[random(j % 2 ? bad.length : Math.min(bad.length, 1200))] = random(256);
        try {
          const p = parseProfile(bad);
          for (const v of [...rgbToInks(p, [200, 100, 50]), ...inksToRgb(p, [10, 60, 90, 5])])
            expect(Number.isFinite(v)).toBe(true);
        } catch (e) {
          expect((e as Error).message).toMatch(/color profile/);
        }
      }
    }
  });
});

describe("documents", () => {
  const cmyk = (c: number, m: number, y: number, k: number): Color => ({
    space: "cmyk",
    c,
    m,
    y,
    k,
  });
  const rgb = (r: number, g: number, b: number): Color => ({ space: "rgb", r, g, b });
  const withProfile = (d: Partial<Doc["setup"]>): Doc => newDoc(d);

  test("a profile loads once, and then colors are worked out again", async () => {
    const doc = withProfile({ profile: "news" }),
      brick = cmyk(12, 82, 78, 4),
      before = get().colorRev;
    expect(profileOf(doc)).toBeNull();
    // The plain formula until then.
    expect(screenRgb(doc, brick)).toEqual([215, 44, 54]);
    const p = await loadProfile(doc);
    expect(profileOf(doc)).toBe(p);
    expect(get().colorRev).toBe(before + 1);
    expect(screenRgb(doc, brick)).toEqual(inksToRgb(p as Profile, [12, 82, 78, 4]));
    expect(conditionOf(doc)).toMatchObject({ identifier: "IFRA26" });
  });

  test("tints, black and proof", async () => {
    const doc = withProfile({ profile: "coated-eu" });
    const p = (await loadProfile(doc)) as Profile;
    expect(inksOf(doc, cmyk(80, 40, 0, 10), 50)).toEqual([40, 20, 0, 5]);
    expect(screenRgb(doc, cmyk(80, 40, 0, 10), 50)).toEqual(inksToRgb(p, [40, 20, 0, 5]));
    expect(inksOf(doc, rgb(0, 0, 0))).toEqual([0, 0, 0, 100]);
    expect(inksOf(doc, rgb(255, 0, 0), 50)).toEqual(rgbToInks(p, [255, 128, 128]));
    expect(screenRgb(doc, rgb(0, 255, 0))).toEqual([0, 255, 0]);
    expect(screenRgb(doc, rgb(0, 255, 0), 100, { proof: true })).not.toEqual([0, 255, 0]);
    expect(cssPaint(doc, { swatch: "paper", tint: 100 })).toBe("rgb(255 255 255)");
    expect(cssPaint(doc, { swatch: "paper", tint: 100 }, true)).not.toBe("rgb(255 255 255)");
    // A swatch that is gone looks like black.
    expect(cssPaint(doc, { swatch: "gone", tint: 100 })).toBe(
      cssPaint(doc, { swatch: "black", tint: 100 }),
    );
  });

  test("screen documents keep the plain formula", () => {
    const doc = withProfile({ profile: null });
    expect(profileOf(doc)).toBeNull();
    expect(screenRgb(doc, cmyk(0, 100, 100, 0), 50, { proof: true })).toEqual([255, 128, 128]);
    expect(inksOf(doc, rgb(255, 0, 0))).toEqual([0, 100, 100, 0]);
  });

  test("swatches are found by their plain color in drawings", () => {
    const doc = newDoc();
    const swatch = { id: "brick", name: "", color: cmyk(12, 82, 78, 4), spot: false };
    const map = drawingSwatches({ ...doc, swatches: [...doc.swatches, swatch] });
    expect(map.get("#000000")?.id).toBe("black");
    expect(map.get("#ffffff")?.id).toBe("paper");
    expect(map.get("#d72c36")?.id).toBe("brick");
  });

  test("a profile from a print shop travels in the document", async () => {
    const bytes = makeProfile({ table: "new", pcs: "Lab " });
    const customProfile = importProfile("shop.icc", bytes);
    expect(customProfile.name).toBe("Test new Lab");
    const doc = { ...withProfile({ profile: "custom" }), customProfile };
    expect((await loadProfile(doc))?.bytes).toEqual(bytes);
    expect(conditionOf(doc)).toEqual({
      identifier: "Test new Lab",
      info: "Test new Lab",
      registry: "",
    });
    const broken = { ...doc, customProfile: { name: "x", data: "***" } };
    await expect(loadProfile(broken)).rejects.toThrow("damaged");
    expect(profileOf(broken)).toBeNull();
  });

  test("a profile that failed to load is tried again for an export", async () => {
    const { read } = profileSource,
      doc = withProfile({ profile: "magazine-us" });
    profileSource.read = async () => {
      throw new Error("The color profile could not be loaded.");
    };
    await expect(loadProfile(doc)).rejects.toThrow("could not be loaded");
    expect(profileOf(doc)).toBeNull();
    profileSource.read = read;
    expect(await loadProfile(doc)).not.toBeNull();
  });
});
