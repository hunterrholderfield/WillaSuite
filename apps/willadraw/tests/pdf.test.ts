import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { PDFDocument, PDFName, type PDFRawStream } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { beforeAll, describe, expect, it } from "vitest";
import { exportPdf, type PdfPage } from "../src/io/pdf";
import { spreadColor } from "../src/io/pdfImages";
import { fontFiles } from "../src/io/pdfText";
import { translate } from "../src/model/matrix";
import {
  base,
  type Doc,
  type GroupNode,
  NONE,
  type Node,
  newDoc,
  type Paint,
  type RectNode,
  type Style,
  solid,
  type TextNode,
} from "../src/model/types";

beforeAll(() => {
  fontFiles.read = async (family) =>
    family === "Inter"
      ? {
          bytes: new Uint8Array(await readFile("../willapages/public/fonts/Inter-Regular.ttf")),
          postscript: "Inter-Regular",
          weight: 400,
          italic: false,
        }
      : null;
});

const PLAIN: Style = {
  fill: solid("#ff0000"),
  stroke: NONE,
  strokeWidth: 2,
  cap: "butt",
  join: "miter",
  dash: [],
};
const rect = (style: Partial<Style> = {}, more: Partial<RectNode> = {}): RectNode => ({
  ...base("Box"),
  type: "rect",
  m: translate(10, 10),
  w: 40,
  h: 20,
  radius: 0,
  style: { ...PLAIN, ...style },
  ...more,
});
const text = (value: string, more: Partial<TextNode> = {}): TextNode => ({
  ...base("Text"),
  type: "text",
  m: translate(10, 10),
  text: value,
  font: "Inter",
  size: 12,
  weight: 400,
  italic: false,
  align: "left",
  leading: 1.2,
  tracking: 0,
  style: PLAIN,
  ...more,
});
const group = (children: Node[], more: Partial<GroupNode> = {}): GroupNode => ({
  ...base("Group"),
  type: "group",
  clip: false,
  children,
  ...more,
});
const gradient = (from: number, to: number): Paint => ({
  type: "linear",
  from: { x: 0, y: 0 },
  to: { x: 1, y: 0 },
  stops: [
    { offset: 0, color: "#ff0000", alpha: from },
    { offset: 1, color: "#0000ff", alpha: to },
  ],
});

const unpack = (s: PDFRawStream) =>
  new TextDecoder().decode(s.dict.has(PDFName.of("Filter")) ? inflateSync(s.contents) : s.contents);
const run = async (children: Node[], pages?: PdfPage[]) => {
  const doc: Doc = newDoc(200, 100);
  doc.layers[0].children = children;
  const { bytes, pictured } = await exportPdf(
    doc,
    pages ?? [{ name: "One", box: doc.artboards[0], background: null }],
    "Drawing (1)",
  );
  const file = await PDFDocument.load(bytes, { updateMetadata: false });
  const contents = file
    .getPages()
    .map((p) => unpack(p.node.lookup(PDFName.of("Contents")) as PDFRawStream));
  // Everything outside of the pages' own contents, to look for masks and blend modes.
  const objects = file.context.enumerateIndirectObjects().map(([, o]) => String(o));
  return { bytes, file, page: contents[0], contents, objects: objects.join("\n"), pictured };
};

describe("PDF export", () => {
  it("makes a page of the board's size, with 96 units to the inch", async () => {
    const { file } = await run([rect()]);
    expect(file.getPages().map((p) => p.getSize())).toEqual([{ width: 150, height: 75 }]);
    expect(file.getTitle()).toBe("Drawing (1)");
  });

  it("puts each board on its own page, with its own part of the drawing", async () => {
    const { contents } = await run(
      [rect(), rect({ fill: solid("#00ff00") }, { m: translate(310, 10) })],
      [
        { name: "One", box: { x: 0, y: 0, w: 200, h: 100 }, background: "#0000ff" },
        { name: "Two", box: { x: 300, y: 0, w: 200, h: 100 }, background: null },
      ],
    );
    expect(contents[0]).toContain("0 0 1 rg\n0 0 200 100 re f");
    expect(contents[0]).toContain("1 0 0 rg");
    expect(contents[0]).not.toContain("0 1 0 rg");
    expect(contents[1]).toContain("0 1 0 rg");
    expect(contents[1]).not.toContain("1 0 0 rg");
  });

  it("tells readers the unit of pages that are too large", async () => {
    const { file } = await run(
      [],
      [{ name: "Wall", box: { x: 0, y: 0, w: 40000, h: 100 }, background: null }],
    );
    expect(file.getPage(0).getWidth()).toBe(10000);
    expect(String(file.getPage(0).node.get(PDFName.of("UserUnit")))).toBe("3");
  });

  it("writes a plain fill and stroke as one object", async () => {
    const { page } = await run([
      rect({ stroke: solid("#000000"), cap: "round", join: "bevel", dash: [4, 2] }),
    ]);
    expect(page).toContain("2 w 1 J 2 j 4 M\n[4 2] 0 d");
    expect(page).toMatch(/\nB\n/);
    expect((await run([rect({ stroke: solid("#000000"), dash: [0, 0] })])).page).not.toContain(
      " d\n",
    );
  });

  it("lets a see-through shape cover its own stroke, not show it", async () => {
    const both = await run([rect({ stroke: solid("#000000") }, { opacity: 0.5 })]);
    expect(both.page).toMatch(/gs\n\/Fm\d+ Do/);
    // With a fill alone there is nothing to put together first.
    expect((await run([rect({}, { opacity: 0.5 })])).page).not.toContain("Do");
  });

  it("uses a mask only for gradients that fade", async () => {
    expect((await run([rect({ fill: gradient(1, 1) })])).objects).not.toContain("/SMask");
    const fading = (await run([rect({ fill: gradient(1, 0) })])).objects;
    expect(fading).toContain("/S /Luminosity");
  });

  it("keeps blending inside a clip group away from what is below", async () => {
    const mixed = rect({}, { blend: "color-dodge" });
    const { page, objects } = await run([rect(), group([rect(), mixed], { clip: true })]);
    expect(objects).toContain("/BM /ColorDodge");
    expect(page).toMatch(/W n\n\/Fm\d+ Do/);
    expect((await run([group([mixed])])).page).not.toContain("Do");
  });

  it("leaves out hidden objects and everything outside a selection", async () => {
    const picked = rect({ fill: solid("#00ff00") });
    const { page } = await run(
      [rect(), group([rect({ fill: solid("#0000ff") }), picked])],
      [
        {
          name: "Selection",
          box: { x: 0, y: 0, w: 99, h: 99 },
          background: null,
          only: new Set([picked.id]),
        },
      ],
    );
    expect(page.match(/ rg/g)).toHaveLength(1);
    expect((await run([rect({}, { visible: false })])).page).not.toContain(" rg");
  });

  it("keeps text as text", async () => {
    const { bytes, pictured } = await run([
      text("Wave office\nTo you", { style: { ...PLAIN, stroke: solid("#000000") } }),
    ]);
    expect(pictured).toEqual([]);
    const reader = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
    const { items } = await (await reader.getPage(1)).getTextContent();
    const words = items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("");
    expect(words).toBe("Wave office\nTo you");
  });

  it("draws a line without length as a dot", async () => {
    const at = { x: 50, y: 50, hi: null, ho: null, smooth: false };
    const dot: Node = {
      ...base("Dot"),
      type: "path",
      subs: [{ closed: false, nodes: [at, at] }],
      rule: "nonzero",
      rot: 0,
      style: { ...PLAIN, fill: NONE, stroke: solid("#000000"), cap: "round" },
    };
    expect((await run([dot])).page).toContain("49.995 50 m\n50.005 50 l");
  });

  it("writes small numbers without an exponent", async () => {
    const { page } = await run([text("Hi", { m: [1, 2e-7, -2e-7, 1, 10, 10] })]);
    expect(page).toContain("1 0.0000002 -0.0000002 1 10 10 cm");
  });

  it("takes drawings with very many objects", async () => {
    const { page } = await run(Array.from({ length: 30000 }, () => rect()));
    expect(page.match(/\nf\n/g)).toHaveLength(30000);
  });

  it("paints nothing where the canvas shows nothing", async () => {
    const red = solid("#ff0000");
    expect((await run([rect({}, { h: 0 })])).page).not.toContain(" rg");
    expect((await run([rect({ stroke: red, strokeWidth: 1e-6, fill: NONE })])).page).not.toContain(
      "RG",
    );
    expect((await run([rect({ stroke: red, fill: NONE }, { w: 0, h: 0 })])).page).not.toContain(
      " l",
    );
    expect((await run([group([rect({}, { h: 0 }), rect()], { clip: true })])).page).not.toContain(
      " rg",
    );
  });

  it("makes a page around a thin line large enough for readers", async () => {
    const { file } = await run(
      [],
      [{ name: "Line", box: { x: 0, y: 0, w: 100, h: 0 }, background: null }],
    );
    expect(file.getPage(0).getSize()).toEqual({ width: 75, height: 3 });
  });

  it("gives clear pixels the color beside them", () => {
    const row = (...reds: number[]) => reds.flatMap((v) => [v, 0, 0]);
    const color = new Uint8Array([...row(0, 0, 0, 0), ...row(0, 9, 0, 5), ...row(0, 0, 0, 0)]);
    spreadColor(color, new Uint8Array([0, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0]), 4, 3);
    const reds = [...color].filter((_, i) => i % 3 === 0);
    expect(reds).toEqual([9, 9, 5, 5, 9, 9, 5, 5, 9, 9, 5, 5]);
  });
});
