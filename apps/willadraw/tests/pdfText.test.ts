import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { canEmbed, PdfFont } from "../src/io/pdfFonts";
import { fontFiles, type SetText, setText } from "../src/io/pdfText";
import { layoutText } from "../src/model/geometry";
import { ID } from "../src/model/matrix";
import { base, DEFAULT_STYLE, type TextNode } from "../src/model/types";

const text = (s: string, more: Partial<TextNode> = {}): TextNode => ({
  ...base("Text"),
  type: "text",
  m: ID,
  text: s,
  font: "Inter",
  size: 100,
  weight: 400,
  italic: false,
  align: "left",
  leading: 1.25,
  tracking: 0,
  style: DEFAULT_STYLE,
  ...more,
});
const set = async (s: string, more?: Partial<TextNode>): Promise<SetText> => {
  const r = await setText(text(s, more));
  if (!r) throw new Error("The text was not set.");
  return r;
};
/** The width of glyphs that stand alone. */
const plain = ({ face, size }: SetText, s: string) =>
  [...s].reduce(
    (w, c) =>
      w + (face.font.glyphForCodePoint(c.codePointAt(0)!).advanceWidth * size) / face.unitsPerEm,
    0,
  );
const said = (r: SetText) => r.lines.map((l) => l.map((g) => g.text));

beforeAll(() => {
  // Like the desktop app, this answers with the closest cut there is.
  fontFiles.read = async (family, weight, italic) => {
    const bold = weight >= 600;
    for (const [cut, w, i] of [
      [
        `${bold ? "Bold" : ""}${italic ? "Italic" : bold ? "" : "Regular"}`,
        bold ? 700 : 400,
        italic,
      ],
      ["Regular", 400, false],
    ] as const) {
      const name = `${family.replaceAll(" ", "")}-${cut}`;
      const bytes = await readFile(`../willapages/public/fonts/${name}.ttf`).catch(() => null);
      if (bytes) return { bytes: new Uint8Array(bytes), postscript: name, weight: w, italic: i };
    }
    return null;
  };
});

describe("text for a PDF", () => {
  it("is kerned", async () => {
    const r = await set("AV");
    expect(said(r)).toEqual([["A", "V"]]);
    expect(r.lines[0][0].x).toBe(0);
    expect(r.lines[0][1].x).toBeLessThan(plain(r, "A") - 1);
    expect(r.face.embed).toBe(true);
  });

  it("is aligned with the space after the last letter counted", async () => {
    // These letters have no kerning between them.
    const left = await set("HHH", { tracking: 10 });
    const w = plain(left, "HHH") + 30;
    expect(left.lines[0][1].x).toBeCloseTo(plain(left, "H") + 10);
    const right = await set("HHH", { tracking: 10, align: "right" });
    expect(right.lines[0][0].x).toBeCloseTo(-w);
    const center = await set("HHH", { tracking: 10, align: "center" });
    expect(center.lines[0][0].x).toBeCloseTo(-w / 2);
  });

  it("has ligatures only when letters are not spaced", async () => {
    const font = { font: "Source Serif 4" };
    const joined = await set("office", font);
    expect(joined.lines[0].length).toBeLessThan(6);
    expect(said(joined)[0].join("")).toBe("office");
    const spaced = await set("office", { ...font, tracking: 1 });
    expect(said(spaced)[0]).toEqual([..."office"]);
  });

  it("puts each line on its baseline", async () => {
    const n = text("One\n\nTwo\tx\u0007");
    const r = (await setText(n))!,
      { baseline, step } = layoutText(n);
    expect(said(r)).toEqual([["O", "n", "e"], [], ["T", "w", "o", " ", "x"]]);
    expect(r.lines[0][0].y).toBeCloseTo(baseline);
    expect(r.lines[2][0]).toMatchObject({ x: 0, y: baseline + 2 * step });
  });

  it("joins accents to their letters", async () => {
    expect(said(await set("e\u0301"))).toEqual([["\u00e9"]]);
  });

  it("is refused when the font can't show it", async () => {
    expect(await setText(text("Hi \u6f22"))).toBeNull();
    expect(await setText(text("Hi", { font: "Not Installed" }))).toBeNull();
    // Right to left, joined scripts, loose accents and emoji.
    for (const s of ["\u05e9\u05dc\u05d5\u05dd", "\u0915\u094d\u0937", "q\u0301", "\u{1f600}"])
      expect(await setText(text(s))).toBeNull();
  });

  it("is refused when the browser would fake the cut", async () => {
    expect(
      await setText(text("Hi", { font: "Zilla Slab", weight: 700, italic: true })),
    ).not.toBeNull();
    expect(await setText(text("Hi", { font: "Caveat", italic: true }))).toBeNull();
    expect(await setText(text("Hi", { font: "Oswald", weight: 700 }))).not.toBeNull();
    const read = fontFiles.read;
    fontFiles.read = (family, _, italic) => read(family, 400, italic);
    try {
      expect(await setText(text("Hi", { font: "Jost", weight: 700 }))).toBeNull();
      // Lighter than bold, browsers show the closest cut as it is.
      expect(await setText(text("Hi", { font: "Jost", weight: 500 }))).not.toBeNull();
    } finally {
      fontFiles.read = read;
    }
  });

  it("is refused when the file is damaged", async () => {
    const read = fontFiles.read;
    fontFiles.read = async () => ({
      bytes: new Uint8Array(500),
      postscript: "",
      weight: 400,
      italic: false,
    });
    try {
      expect(await setText(text("Hi", { font: "Damaged" }))).toBeNull();
    } finally {
      fontFiles.read = read;
    }
  });

  it("uses the same face for the same font", async () => {
    expect((await set("a")).face).toBe((await set("b")).face);
  });
});

describe("fonts in a PDF", () => {
  it("are written with what each glyph stands for", async () => {
    const { PDFDocument } = await import("pdf-lib");
    const { face } = await set("a");
    const ctx = (await PDFDocument.create()).context;
    const font = new PdfFont("F1", face, ctx);
    const id = face.font.glyphForCodePoint(97).id;
    expect(font.code(id, "a")).toBe(1);
    expect(font.code(id, "b")).toBe(2);
    expect(font.code(id, "a")).toBe(1);
    await font.write(ctx);
    expect(String(ctx.lookup(font.ref))).toContain("Inter-Regular");
  });

  it("stay out when their maker forbids it", async () => {
    const { font } = (await set("a")).face;
    expect(canEmbed(font)).toBe(true);
    const fsType = { ...font["OS/2"].fsType, noEmbedding: true };
    const locked = { directory: { tables: { glyf: {} } }, "OS/2": { fsType } };
    expect(canEmbed(locked as never)).toBe(false);
  });
});
