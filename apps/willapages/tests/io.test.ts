import { decodePDFRawStream, PDFDocument, PDFName, type PDFRawStream } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { beforeAll, describe, expect, it } from "vitest";
import { encodeCmykJpeg } from "../src/color/cmykJpeg";
import { inksToRgb, type Profile } from "../src/color/icc";
import { loadProfile } from "../src/color/profiles";
import { deserialize, serialize } from "../src/io/document";
import { exportPdf, type PdfOptions } from "../src/io/pdf";
import { grayInks, readJpeg } from "../src/io/pdfImages";
import { withDpi } from "../src/io/png";
import { preflight } from "../src/io/preflight";
import { templates } from "../src/io/templates";
import { parseText } from "../src/io/textImport";
import { insertToc, updateToc, withToc } from "../src/io/toc";
import { newDoc, newImage, newShape, newTable, newText, para } from "../src/model/doc";
import { paraText, storyText } from "../src/model/story";
import type { Asset, Doc, Item, Para, Story } from "../src/model/types";
import { get, loadDoc } from "../src/state/store";
import { ensureFonts } from "../src/text/fonts";
import { useDiskProfiles } from "./colorFiles";
import { useDiskFonts } from "./textFonts";

beforeAll(useDiskFonts);
beforeAll(useDiskProfiles);

const put = (doc: Doc, page: number, item: Item, ...stories: Story[]) => {
  doc.pages[page].items.push(item);
  for (const s of stories) doc.stories[s.id] = s;
  return item;
};
const text = (doc: Doc, page: number, paras: Para[], box = { x: 60, y: 60, w: 300, h: 300 }) => {
  const { item, story } = newText(doc.layers[0].id, box, paras);
  put(doc, page, item, story);
  return { item, story };
};
/** The headers of a gray JPEG of 40 by 30 pixels, which is all that gets read when it is embedded. */
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 30, 0, 40, 1, 1, 0x11, 0, 0xff, 0xd9,
]);
const dataUrl = (b: Uint8Array) => `data:image/jpeg;base64,${btoa(String.fromCharCode(...b))}`;
const WHITE = { swatch: "paper", tint: 100 };
const jpeg = (): Asset => ({
  id: "photo",
  name: "Photo.jpg",
  mime: "image/jpeg",
  data: dataUrl(JPEG),
  w: 40,
  h: 30,
});

const OPTIONS: PdfOptions = {
  pages: null,
  spreads: false,
  bleed: false,
  marks: false,
  color: "cmyk",
  standard: null,
  imageDpi: null,
  title: "Test (one)",
  bookmarks: true,
};
const pdfOf = async (doc: Doc, opts: Partial<PdfOptions> = {}) => {
  const bytes = await exportPdf(doc, { ...OPTIONS, ...opts });
  const file = await PDFDocument.load(bytes, { updateMetadata: false });
  const reader = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const words = async (n: number) =>
    (await (await reader.getPage(n)).getTextContent()).items
      .map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : ""))
      .join("");
  return { file, reader, words };
};
const streams = (file: PDFDocument, subtype: string) =>
  file.context
    .enumerateIndirectObjects()
    .map(([, o]) => o as PDFRawStream)
    .filter((o) => o.dict?.get?.(PDFName.of("Subtype")) === PDFName.of(subtype));

describe("PDF", () => {
  it("holds text that can be selected, with ligatures, accents and small capitals", async () => {
    const doc = newDoc({}, 1);
    text(doc, 0, [
      para("An office fjord, naïve café"),
      { ...para(), runs: [{ text: "WIDE Words", style: null, over: { tracking: 100 } }] },
    ]);
    const { words, file } = await pdfOf(doc);
    expect(await words(1)).toBe("An office fjord, naïve café\nWIDE Words");
    expect(file.getTitle()).toBe("Test (one)");
    expect(streams(file, "Type0")).toHaveLength(1);
  });

  it("has page boxes for the bleed and marks, and puts facing pages together", async () => {
    const doc = newDoc({ w: 200, h: 300, bleed: 9, facing: true }, 3);
    const { file } = await pdfOf(doc, { spreads: true, bleed: true, marks: true });
    expect(file.getPageCount()).toBe(2);
    const page = file.getPage(1);
    const trim = page.getTrimBox(),
      bleed = page.getBleedBox(),
      media = page.getMediaBox();
    expect([trim.width, trim.height]).toEqual([400, 300]);
    expect([bleed.width, bleed.x]).toEqual([418, trim.x - 9]);
    expect(media.width).toBeGreaterThan(bleed.width + 30);
  });

  it("puts a picture in once and leaves its data alone", async () => {
    const photo = (bytes: Uint8Array) => {
      const doc = newDoc({}, 2);
      const asset = { ...jpeg(), data: dataUrl(bytes) };
      doc.assets[asset.id] = asset;
      for (const p of [0, 1, 1])
        put(doc, p, newImage(doc.layers[0].id, { x: 0, y: 0, w: 80, h: 60 }, asset));
      return doc;
    };
    const screen = streams((await pdfOf(photo(JPEG), { color: "rgb" })).file, "Image");
    expect(screen).toHaveLength(1);
    expect(screen[0].contents).toEqual(JPEG);
    // Inks go to print as they are, but without the profile that tells how they look elsewhere.
    const inks = encodeCmykJpeg(new Uint8Array(40 * 30 * 4).fill(90), 40, 30, 90);
    const noted = new Uint8Array([
      ...inks.subarray(0, 2),
      ...[0xff, 0xe2, 0, 16, ...new TextEncoder().encode("ICC_PROFILE\0"), 1, 1],
      ...inks.subarray(2),
    ]);
    const print = streams((await pdfOf(photo(noted))).file, "Image");
    expect(print).toHaveLength(1);
    expect(print[0].contents).toEqual(inks);
    expect(print[0].dict.get(PDFName.of("ColorSpace"))).toBe(PDFName.of("DeviceCMYK"));
  });

  it("follows PDF/X-4 for print", async () => {
    const doc = newDoc({ bleed: 9 }, 1);
    doc.swatches = [
      ...doc.swatches,
      { id: "red", name: "Red", color: { space: "rgb", r: 200, g: 30, b: 30 }, spot: false },
    ];
    const box = { x: 10, y: 10, w: 50, h: 50 };
    put(doc, 0, { ...newShape(doc.layers[0].id, box), fill: { swatch: "red", tint: 100 } });
    text(doc, 0, [
      { ...para(), runs: [{ text: "link", style: null, over: { link: "https://a.example" } }] },
      { ...para(), runs: [{ text: "white", style: null, over: { color: WHITE } }] },
    ]);
    const opts: Partial<PdfOptions> = { standard: "x4", bleed: true, marks: true, title: "A & B" };
    const bytes = await exportPdf(doc, { ...OPTIONS, ...opts });
    expect(new TextDecoder("latin1").decode(bytes.subarray(0, 8))).toBe("%PDF-1.6");
    const file = await PDFDocument.load(bytes, { updateMetadata: false });
    const { context, catalog } = file;
    const all = context.enumerateIndirectObjects().map(([, o]) => o);
    const everything = all.map(String).join("\n");
    expect(everything).toMatch(/\/S \/GTS_PDFX\n\/OutputConditionIdentifier \(FOGRA39\)/);
    expect(everything).not.toMatch(/DeviceRGB|\/Annot|\/URI|ICCBased/);
    expect(context.trailerInfo.ID?.toString()).toMatch(/^\[ <\w{32}> <\w{32}> \]$/);
    const xmp = new TextDecoder().decode(
      (catalog.lookup(PDFName.of("Metadata")) as PDFRawStream).contents,
    );
    expect(xmp).toContain("<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>");
    expect(xmp).toContain("A &#38; B");
    // Black text goes on top of what is under it, white text never does.
    const page = file.getPage(0).node.Contents() as PDFRawStream;
    const ops = new TextDecoder("latin1").decode(decodePDFRawStream(page).decode());
    const states = ops.match(/\/GS\d+ gs|0 0 0 [01] k(?=\n)|\] TJ/g);
    expect(states?.slice(0, 6)).toEqual([
      "0 0 0 1 k",
      "/GS0 gs",
      "] TJ",
      "0 0 0 0 k",
      "/GS1 gs",
      "] TJ",
    ]);
    expect(everything).toMatch(/\/OP true\n\/op true\n\/OPM 1/);
  });

  it("shows gray in black ink as light as on screen", async () => {
    const profile = (await loadProfile(newDoc())) as Profile;
    const table = grayInks(profile);
    expect([table[0], table[255]]).toEqual([255, 0]);
    expect(inksToRgb(profile, [0, 0, 0, table[128] / 2.55])[0]).toBeCloseTo(128, -1);
  });

  it("keeps inks, and gives spot colors a plate of their own", async () => {
    const doc = newDoc({}, 1);
    doc.swatches = [
      ...doc.swatches,
      { id: "s", name: "Gold #1", color: { space: "cmyk", c: 0, m: 20, y: 60, k: 20 }, spot: true },
    ];
    const box = { x: 10, y: 10, w: 50, h: 50 };
    put(doc, 0, { ...newShape(doc.layers[0].id, box), fill: { swatch: "s", tint: 50 } });
    const print = (await pdfOf(doc)).file.context.enumerateIndirectObjects().join("\n");
    expect(print).toContain("/Separation /Gold#20#231 /DeviceCMYK");
    const screen = (await pdfOf(doc, { color: "rgb" })).file.context
      .enumerateIndirectObjects()
      .join("\n");
    expect(screen).not.toMatch(/Separation|DeviceCMYK/);
  });

  it("nests bookmarks and makes links, but only to safe addresses", async () => {
    const doc = newDoc({}, 1);
    const link = (url: string): Para => ({
      ...para(),
      runs: [{ text: "here", style: null, over: { link: url } }],
    });
    text(doc, 0, [
      para("Top", "heading"),
      para("Inner", "subheading"),
      para("Next", "heading"),
      link("https://example.com/a(b)"),
      link("javascript:alert(1)"),
    ]);
    const { reader } = await pdfOf(doc);
    const outline = await reader.getOutline();
    expect(outline.map((o) => [o.title, o.items.map((i) => i.title)])).toEqual([
      ["Top", ["Inner"]],
      ["Next", []],
    ]);
    const links = await (await reader.getPage(1)).getAnnotations();
    expect(links.map((l) => l.url)).toEqual(["https://example.com/a(b)"]);
  });
});

describe("document files", () => {
  it("come back as they were", () => {
    for (const t of templates) {
      const doc = t.make();
      expect(deserialize(serialize(doc))).toEqual(doc);
    }
  });

  it("are refused with a reason when they are something else", () => {
    expect(() => deserialize("nope")).toThrow("damaged");
    expect(() => deserialize('{"app":"Other"}')).toThrow("not a WillaPages");
    expect(() => deserialize('{"app":"WillaPages","pages":[],"version":9}')).toThrow("newer");
  });

  it("are repaired when parts are missing or point nowhere", () => {
    const doc = newDoc({}, 1);
    const { item, story } = text(doc, 0, [para("Kept")]);
    const lost = newText("gone", { x: 0, y: 0, w: 10, h: 10 }).item;
    const table = newTable("gone", { x: 0, y: 0, w: 90, h: 40 }, 2, 2);
    table.item.cells[1][1].story = table.item.cells[0][0].story;
    const photo = newImage("gone", { x: 0, y: 0, w: 10, h: 10 }, jpeg());
    put(doc, 0, lost);
    put(doc, 0, table.item, table.stories[0]);
    put(doc, 0, photo);
    const raw = JSON.parse(serialize(doc));
    raw.pages[0].base = "gone";
    raw.pages[0].items[0].fill = { swatch: "gone", tint: 900 };
    raw.stories[story.id].frames = ["ghost"];
    raw.stories[story.id].paras[0].style = "gone";
    raw.stories[story.id].paras.push({ style: 5, runs: [] });
    raw.assets = { photo: { ...jpeg(), data: "https://example.com/track.png" } };
    raw.paraStyles[1].basedOn = raw.paraStyles[2].id;
    raw.paraStyles[2].basedOn = raw.paraStyles[1].id;
    delete raw.setup;
    raw.extra = { future: true };

    const got = deserialize(JSON.stringify(raw));
    const [t, l, tab, pic] = got.pages[0].items;
    expect(got.pages[0].base).toBeNull();
    expect(t.fill).toEqual({ swatch: "black", tint: 100 });
    expect(got.stories[story.id].frames).toEqual([item.id]);
    expect(got.stories[story.id].paras.map((p) => p.style)).toEqual(["body", "body"]);
    expect(got.stories[story.id].paras[1].runs).toHaveLength(1);
    expect(l.type === "text" && got.stories[l.story].frames).toEqual([l.id]);
    expect(l.layer).toBe(got.layers[0].id);
    const cells = tab.type === "table" ? tab.cells.flat().map((c) => c.story) : [];
    expect(new Set(cells).size).toBe(4);
    expect(cells.every((c) => got.stories[c])).toBe(true);
    expect(pic.type === "image" && pic.asset).toBeNull();
    expect(got.assets).toEqual({});
    expect(got.setup.w).toBeGreaterThan(100);
    // Repaired once, there is nothing left to repair.
    expect(deserialize(serialize(got))).toEqual(got);
  });
});

describe("preflight", () => {
  const kinds = (doc: Doc) => preflight(doc).map((i) => `${i.level} ${i.id.split(":")[0]}`);

  it("finds what would go wrong", async () => {
    const doc = newDoc({}, 1),
      layer = doc.layers[0].id;
    const small = { ...para("tiny"), runs: [{ text: "tiny", style: null, over: { size: 4 } }] };
    text(doc, 0, [small]);
    text(doc, 0, [para()]);
    text(doc, 0, [para("Far too much text for so little room")], { x: 60, y: 60, w: 40, h: 20 });
    const strange = { ...para(), runs: [{ text: "Hm", style: null, over: { family: "Nope" } }] };
    text(doc, 0, [strange]);
    doc.assets.photo = jpeg();
    put(doc, 0, newImage(layer, { x: 60, y: 60, w: 40, h: 30 }, jpeg()));
    put(doc, 0, newImage(layer, { x: 60, y: 60, w: 40, h: 30 }));
    put(doc, 0, newShape(layer, { x: 0, y: 60, w: 100, h: 100 }));
    put(doc, 0, {
      ...newShape(layer, { x: 60, y: 60, w: 9, h: 9 }),
      stroke: { paint: { swatch: "black", tint: 100 }, width: 0.1, dash: "solid" },
    });
    await ensureFonts(doc);
    expect(kinds(doc).sort()).toEqual([
      "error font",
      "error overset",
      "error resolution",
      "warning bleed",
      "warning empty",
      "warning hairline",
      "warning picture",
      "warning tiny",
    ]);
  });

  it("has no complaints about the starter documents, and their contents lists are right", async () => {
    for (const t of templates) {
      const doc = t.make();
      await ensureFonts(doc);
      expect(preflight(doc), t.name).toEqual([]);
      expect(withToc(doc), t.name).toBe(doc);
    }
  });
});

describe("table of contents", () => {
  it("is made from headings and updated in place", async () => {
    const doc = newDoc({}, 2);
    text(doc, 1, [para("Bread", "heading"), para("Words"), para("Rye", "subheading")]);
    await ensureFonts(doc);
    loadDoc(doc, "Test", null);
    insertToc();
    const story = () => {
      const frame = get().doc.pages[0].items.find((i) => i.name === "Contents");
      return get().doc.stories[frame?.type === "text" ? frame.story : ""];
    };
    expect(storyText(story())).toBe("Contents\nBread\t2\nRye\t2");
    const other = Object.values(get().doc.stories).find((s) => s !== story()) as Story;
    const paras = [...other.paras, para("Cake", "heading")];
    const now = get().doc;
    loadDoc({ ...now, stories: { ...now.stories, [other.id]: { ...other, paras } } }, "Test", null);
    updateToc();
    expect(storyText(story())).toBe("Contents\nBread\t2\nRye\t2\nCake\t2");
    expect(get().past).toHaveLength(1);
  });
});

describe("text import", () => {
  it("reads Markdown", () => {
    const got = parseText(
      "a.md",
      "# Title\n\nOne *two*\nthree **four** [five](https://a.example) file_name_x [bad](javascript:x)\n\n## Part\n- a\n  - b\n1. c\n",
    );
    expect(got.map((p) => [p.style, paraText(p)])).toEqual([
      ["title", "Title"],
      ["body", "One two three four five file_name_x bad"],
      ["heading", "Part"],
      ["body", "a"],
      ["body", "b"],
      ["body", "c"],
    ]);
    const looks = got[1].runs
      .filter((r) => Object.keys(r.over).length)
      .map((r) => [r.text, r.over]);
    expect(looks).toEqual([
      ["two", { italic: true }],
      ["four", { weight: 700 }],
      ["five", { link: "https://a.example", underline: true }],
    ]);
    expect(got.slice(3).map((p) => [p.over.list, p.over.left])).toEqual([
      ["bullet", 14],
      ["bullet", 28],
      ["number", 14],
    ]);
  });
  it("joins lines that were wrapped by hand, and only those", () => {
    const line = "These words were wrapped at some width by hand and go on";
    expect(parseText("a.txt", `${line}\r\n${line}\r\n\r\n${line}\r\n${line}`)).toHaveLength(2);
    expect(parseText("a.txt", "Milk\nEggs\n\nFlour")).toHaveLength(3);
    expect(parseText("a.txt", "")).toHaveLength(1);
  });
});

it("reads JPEG headers and refuses what a PDF cannot hold", () => {
  expect(readJpeg(JPEG)).toMatchObject({ w: 40, h: 30, channels: 1, orientation: 1 });
  const lossless = JPEG.slice();
  lossless[3] = 0xc3;
  expect(readJpeg(lossless)).toBeNull();
  expect(readJpeg(JPEG.slice(0, 9))).toBeNull();
  // Cut off before its end.
  expect(readJpeg(JPEG.slice(0, -1))).toBeNull();
});

it("notes the resolution in a PNG", () => {
  const out = withDpi(new Uint8Array(45), 300);
  expect(String.fromCharCode(...out.slice(37, 41))).toBe("pHYs");
  expect(new DataView(out.buffer).getUint32(41)).toBe(11811);
});
