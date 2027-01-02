import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { PDFDocument } from "@cantoo/pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Doc, Page } from "../src/model/types";
import { type BuildOptions, build, type SourceFile } from "../src/pdf/build";
import { setLoader } from "../src/pdf/fontFiles";

const root = new URL("..", import.meta.url);
setLoader(async (path) => new Uint8Array(await readFile(new URL(`public/${path}`, root))));

const fromPdfjs = createRequire(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
// The canvas that pdf.js itself uses outside of a browser.
const { createCanvas } = fromPdfjs("@napi-rs/canvas") as {
  createCanvas(
    w: number,
    h: number,
  ): {
    getContext(k: "2d"): CanvasRenderingContext2D;
    toBuffer(type: "image/jpeg", quality: number): Uint8Array;
  };
};
const assets = new URL("node_modules/pdfjs-dist/", root).pathname;
export const openWithPdfjs = (bytes: Uint8Array, password?: string) =>
  pdfjs.getDocument({
    data: bytes.slice(),
    password,
    verbosity: 0,
    standardFontDataUrl: `${assets}standard_fonts/`,
    cMapUrl: `${assets}cmaps/`,
    wasmUrl: `${assets}wasm/`,
  }).promise;
export const textOf = async (bytes: Uint8Array, password?: string) => {
  const doc = await openWithPdfjs(bytes, password),
    out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    out.push(c.items.map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : "") : "")).join(""));
  }
  return out;
};
/** Color of one spot, in points from the top left. */
export const pixels = async (bytes: Uint8Array, page = 1) => {
  const p = await (await openWithPdfjs(bytes)).getPage(page),
    viewport = p.getViewport({ scale: 1 }),
    canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)),
    ctx = canvas.getContext("2d");
  await p.render({ canvas: null, canvasContext: ctx, viewport }).promise;
  return {
    canvas,
    at: (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)],
  };
};

export const page = (p: Partial<Page> = {}): Page => ({
  id: crypto.randomUUID(),
  src: "a",
  index: 0,
  view: { x: 0, y: 0, w: 400, h: 400 },
  turn: 0,
  marks: [],
  blocks: {},
  images: {},
  gone: [],
  ...p,
});
export const docOf = (pages: Page[], more: Partial<Doc> = {}): Doc => ({
  pages,
  main: "a",
  fields: {},
  info: { title: "", author: "", subject: "", keywords: "" },
  lock: "",
  ...more,
});
export const make = (
  doc: Doc,
  files: Record<string, Uint8Array | SourceFile>,
  more: Partial<BuildOptions> = {},
) =>
  build(doc, {
    source: (id) => {
      const f = files[id];
      return f instanceof Uint8Array ? { bytes: f } : f;
    },
    asset: () => undefined,
    picture: async (pdf) => (await pixels(pdf)).canvas.toBuffer("image/jpeg", 90),
    words: async (pdf) => {
      const p = await (await openWithPdfjs(pdf)).getPage(1);
      return (await p.getTextContent()).items.flatMap((i) =>
        "str" in i
          ? [
              {
                text: i.str,
                rect: { x: i.transform[4], y: i.transform[5], w: i.width, h: i.height },
              },
            ]
          : [],
      );
    },
    ...more,
  });
/** Everything in a file as text, with the packed parts opened. */
export const insides = async (bytes: Uint8Array) => {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const { streamBytes } = await import("../src/pdf/fonts");
  const { PDFStream } = await import("@cantoo/pdf-lib");
  let s = "";
  for (const [, o] of pdf.context.enumerateIndirectObjects()) {
    s += o instanceof PDFStream ? "" : `${o.toString()}\n`;
    if (o instanceof PDFStream) {
      s += `${o.dict.toString()}\n`;
      try {
        s += `${new TextDecoder("latin1").decode(streamBytes(o))}\n`;
      } catch {
        // Pictures stay packed.
      }
    }
  }
  return s;
};
