/** The fonts that come with the app. Fetched once, when something first needs them. */
import type { PDFDocument, PDFFont } from "@cantoo/pdf-lib";
import * as fontkit from "fontkit";
import type { Family } from "../model/types";

const NAMES: Record<Family, string> = {
  sans: "LiberationSans",
  serif: "LiberationSerif",
  mono: "LiberationMono",
};
export const FAMILY_LABEL: Record<Family, string> = {
  sans: "Liberation Sans",
  serif: "Liberation Serif",
  mono: "Liberation Mono",
};
export const fontFile = (family: Family, bold: boolean, italic: boolean) =>
  `${NAMES[family]}-${bold ? (italic ? "BoldItalic" : "Bold") : italic ? "Italic" : "Regular"}`;

type Load = (path: string) => Promise<Uint8Array>;
let load: Load = async (path) => {
  const r = await fetch(`/${path}`);
  if (!r.ok) throw new Error(`Missing ${path}`);
  return new Uint8Array(await r.arrayBuffer());
};
/** Tests read the files from disk. */
export const setLoader = (l: Load) => {
  load = l;
};
const files = new Map<string, Promise<Uint8Array>>();
export const fileBytes = (path: string) => {
  let p = files.get(path);
  if (!p) {
    p = load(path);
    p.catch(() => files.delete(path));
    files.set(path, p);
  }
  return p;
};

export interface Face {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  layout(
    text: string,
    features?: Record<string, boolean>,
  ): {
    glyphs: { id: number; path: { toSVG(): string; commands: unknown[] }; advanceWidth: number }[];
    positions: { xAdvance: number; xOffset: number; yOffset: number }[];
  };
  hasGlyphForCodePoint(c: number): boolean;
  glyphForCodePoint(c: number): { advanceWidth: number };
}
const faces = new Map<string, Face>();
const create = (bytes: Uint8Array) =>
  (fontkit as unknown as { create(b: Uint8Array): Face }).create(bytes);
/** Loads a font so that `face` can be used without waiting. */
export const loadFace = async (path: string) => {
  let f = faces.get(path);
  if (!f) {
    f = create(await fileBytes(path));
    faces.set(path, f);
  }
  return f;
};
export const facePath = (file: string) => `fonts/${file}.ttf`;
export const ALL_FILES = (["sans", "serif", "mono"] as Family[]).flatMap((f) =>
  [false, true].flatMap((b) => [false, true].map((i) => fontFile(f, b, i))),
);
/** Every text font, for measuring and for checking which letters they have. */
export const loadTextFaces = () => Promise.all(ALL_FILES.map((f) => loadFace(facePath(f))));
export const textFace = (family: Family, bold: boolean, italic: boolean) => {
  const f = faces.get(facePath(fontFile(family, bold, italic)));
  if (!f) throw new Error("The fonts are not loaded yet.");
  return f;
};
/** Width of one character for a size of 1. */
export const charWidth = (face: Face, ch: string) =>
  face.glyphForCodePoint(ch.codePointAt(0) ?? 32).advanceWidth / face.unitsPerEm;
export const hasChar = (face: Face, ch: string) =>
  face.hasGlyphForCodePoint(ch.codePointAt(0) ?? 0);

/** Puts the app's fonts into a document, each one once and only with the letters it needs. */
export class FontBook {
  private readonly fonts = new Map<string, PDFFont>();
  constructor(readonly pdf: PDFDocument) {
    pdf.registerFontkit(fontkit as unknown as Parameters<PDFDocument["registerFontkit"]>[0]);
  }
  async get(family: Family, bold: boolean, italic: boolean): Promise<PDFFont> {
    const file = fontFile(family, bold, italic);
    let f = this.fonts.get(file);
    if (!f) {
      f = await this.pdf.embedFont(await fileBytes(facePath(file)), {
        subset: true,
        features: { liga: false, kern: false, clig: false },
      });
      this.fonts.set(file, f);
    }
    return f;
  }
}
