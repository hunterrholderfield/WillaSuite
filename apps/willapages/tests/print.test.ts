import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { drawingSwatches, hex, inksOf, screenRgb } from "../src/color/manage";
import { loadProfile, profileSource } from "../src/color/profiles";
import { deserialize, serialize } from "../src/io/document";
import { inkLimit, preflight } from "../src/io/preflight";
import { templates } from "../src/io/templates";
import { newDoc, newShape, newText, para } from "../src/model/doc";
import { toRgb } from "../src/model/style";
import type { Color, Doc, ProfileId } from "../src/model/types";
import { changedArea } from "../src/render/changes";
import { setProfile } from "../src/state/actions";
import { get, loadDoc } from "../src/state/store";
import { PRESETS, setupFor } from "../src/ui/presets";
import { useDiskFonts } from "./textFonts";

beforeAll(async () => {
  profileSource.read = async (file) => new Uint8Array(await readFile(`public/profiles/${file}`));
  await useDiskFonts();
});

/** A page with a shape and small text in one color. */
const colored = async (color: Color, profile: ProfileId | null, size = 7) => {
  const doc = newDoc({ profile });
  doc.swatches = [...doc.swatches, { id: "s", name: "Test", color, spot: false }];
  const on = doc.layers[0].id,
    box = { x: 60, y: 60, w: 300, h: 60 };
  const p = para("Some small words");
  p.runs[0].over = { size, color: { swatch: "s", tint: 100 } };
  const { item, story } = newText(on, { ...box, y: 200 }, [p]);
  doc.stories[story.id] = story;
  doc.pages[0].items.push({ ...newShape(on, box), fill: { swatch: "s", tint: 100 } }, item);
  await loadProfile(doc);
  return doc;
};
const kinds = (doc: Doc) => preflight(doc).map((i) => i.id.split(":")[0]);

describe("checks for print colors", () => {
  const heavy: Color = { space: "cmyk", c: 80, m: 70, y: 70, k: 90 };
  it("knows how much ink a paper takes", async () => {
    expect(kinds(await colored(heavy, "coated-eu", 20))).toEqual([]);
    expect(kinds(await colored(heavy, "uncoated-eu", 20))).toEqual(["ink"]);
    expect(inkLimit(await colored(heavy, "news"))).toBe(260);
  });
  it("warns about small text in several inks, not about black", async () => {
    expect(kinds(await colored({ space: "cmyk", c: 0, m: 80, y: 90, k: 0 }, "coated-eu"))).toEqual(
      [],
    );
    expect(kinds(await colored({ space: "cmyk", c: 30, m: 80, y: 90, k: 0 }, "coated-eu"))).toEqual(
      ["mixed"],
    );
    expect(kinds(await colored({ space: "rgb", r: 0, g: 0, b: 0 }, "coated-eu"))).toEqual([]);
  });
  it("finds screen colors that inks cannot make, unless the document is for screens", async () => {
    const neon: Color = { space: "rgb", r: 0, g: 255, b: 80 };
    expect(kinds(await colored(neon, "coated-eu", 20))).toEqual(["gamut"]);
    expect(kinds(await colored(neon, null, 4))).toEqual([]);
  });
});

describe("the printing a document is made for", () => {
  it("is kept in the file, and repaired", () => {
    const read = (setup: object, more: object = {}) => {
      const raw = JSON.parse(serialize(newDoc()));
      return deserialize(JSON.stringify({ ...raw, ...more, setup: { ...raw.setup, ...setup } }));
    };
    expect(read({ profile: "news" }).setup.profile).toBe("news");
    expect(read({ profile: null }).setup.profile).toBeNull();
    // Files from before there were profiles, unknown ones, and one whose data is gone.
    expect(read({ profile: undefined }).setup.profile).toBe("coated-eu");
    expect(read({ profile: "gravure" }).setup.profile).toBe("coated-eu");
    expect(read({ profile: "custom" }).setup.profile).toBe("coated-eu");
    const own = { name: "Press 4", data: "AAAA" };
    const doc = read({ profile: "custom" }, { customProfile: own });
    expect([doc.setup.profile, doc.customProfile]).toEqual(["custom", own]);
    expect(deserialize(serialize(doc)).customProfile).toEqual(own);
  });
  it("follows the page size of a new document", () => {
    const of = (id: string) => setupFor(PRESETS.find((p) => p.id === id)!).profile;
    expect([of("A4"), of("Letter"), of("slide"), of("square")]).toEqual([
      "coated-eu",
      "coated-us",
      null,
      null,
    ]);
  });
  it("changes without touching any ink, and paints whole pages again", () => {
    loadDoc(newDoc(), "Test", null);
    const before = get().doc;
    setProfile("news");
    expect(get().doc.swatches).toBe(before.swatches);
    expect(changedArea(before, get().doc, before.pages[0].id)).toBeNull();
  });
});

it("gives every template clean inks that its drawings share", async () => {
  for (const t of templates) {
    const doc = t.make();
    await loadProfile(doc);
    const marks = drawingSwatches(doc);
    let shared = 0;
    for (const a of Object.values(doc.assets))
      for (const [, code] of decodeURIComponent(a.data).matchAll(/"(#[0-9a-f]{6})"/g))
        if (marks.has(code)) shared++;
    if (["magazine", "report", "poster", "brochure", "zine", "card"].includes(t.id))
      expect(shared, t.name).toBeGreaterThan(0);
    if (!doc.setup.profile) continue;
    for (const s of doc.swatches) {
      // Two swatches that look the same to the plain formula would be one in a drawing.
      if (s.id !== "black" && s.color.space === "cmyk" && s.color.k < 100)
        expect(marks.get(hex(toRgb(s.color))), s.name).toBe(s);
      const inks = inksOf(doc, s.color);
      expect(
        inks.every((v) => v === Math.round(v) && (v === 0 || v > 3)),
        `${t.name}: ${s.name} ${inks}`,
      ).toBe(true);
      expect(inks.reduce((a, b) => a + b)).toBeLessThanOrEqual(inkLimit(doc));
    }
    expect(screenRgb(doc, doc.swatches[0].color)).toEqual([255, 255, 255]);
  }
});
