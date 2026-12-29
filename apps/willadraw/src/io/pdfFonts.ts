import type { Font } from "fontkit";
import { type PDFContext, PDFHexString, PDFName, type PDFRef } from "pdf-lib";
import { deflate, utf8 } from "./pdfStreams";

/** One font, ready to be set and written. */
export interface Face {
  /** Same for the same font, so it can key a cache. */
  id: string;
  family: string;
  weight: number;
  italic: boolean;
  /** Parsed by fontkit. Glyph outlines and subsetting come from here. */
  font: Font;
  unitsPerEm: number;
  /** Whether it may go into the PDF. If not, its glyphs have to be drawn as shapes. */
  embed: boolean;
}

/** What fontkit has beyond its own types. */
interface Tables {
  directory?: { tables: Record<string, unknown> };
}
export const tablesOf = (font: Font) => (font as unknown as Tables).directory?.tables ?? {};

interface Subset {
  /** Glyph ids by their place in the subset. */
  glyphs: number[];
  includeGlyph(id: number): number;
  encode(): Uint8Array;
}

const hex4 = (n: number) => n.toString(16).padStart(4, "0").toUpperCase();
export const utf16 = (text: string) =>
  Array.from({ length: text.length }, (_, i) => hex4(text.charCodeAt(i))).join("");
const nameSafe = (s: string) => s.replace(/[^\w-]/g, "") || "Font";

/** A font in the PDF. Characters are written as places in a subset that is made at the end. */
export class PdfFont {
  readonly ref: PDFRef;
  private readonly subset: Subset;
  private readonly codes = new Map<string, number>();
  private readonly texts: string[] = [""];

  constructor(
    readonly name: string,
    readonly face: Face,
    ctx: PDFContext,
  ) {
    this.ref = ctx.nextRef();
    this.subset = face.font.createSubset() as unknown as Subset;
  }

  /**
   * The code to write for a glyph that stands for `text`. A glyph that stands for different texts,
   * such as a space that is also a no-break space, is put in once for each, so that text copied
   * from the PDF is right without marking up the page.
   */
  code(glyph: number, text: string): number {
    const key = `${glyph}/${text}`;
    let code = this.codes.get(key);
    if (code === undefined) {
      code = this.subset.glyphs.push(glyph) - 1;
      this.codes.set(key, code);
      this.texts[code] = text;
    }
    return code;
  }
  /** Thousandths of the size. */
  width(glyph: number): number {
    return (this.face.font.getGlyph(glyph).advanceWidth * 1000) / this.face.unitsPerEm;
  }

  async write(ctx: PDFContext) {
    const { font, unitsPerEm, weight, italic } = this.face;
    const em = (n: number) => Math.round((n * 1000) / unitsPerEm);
    const widths = this.subset.glyphs.map((g) => Math.round(this.width(g) * 1000) / 1000);
    const file = this.subset.encode();
    const cff = String.fromCharCode(...file.subarray(0, 4)) !== "\0\x01\0\0" && file[0] === 1;
    // Subsets need a tag of six letters that differs between fonts of one file.
    let n = Number(this.name.slice(1)) * 7919 + file.length;
    let tag = "";
    for (let i = 0; i < 6; i++) {
      tag += String.fromCharCode(65 + (n % 26));
      n = Math.floor(n / 26) + 17;
    }
    const name = `${tag}+${nameSafe(font.postscriptName || this.face.family)}`;
    const { bbox } = font;
    const descriptor = ctx.register(
      ctx.obj({
        Type: "FontDescriptor",
        FontName: name,
        Flags: 4 | (italic ? 64 : 0),
        FontBBox: [em(bbox.minX), em(bbox.minY), em(bbox.maxX), em(bbox.maxY)],
        ItalicAngle: font.italicAngle || (italic ? -12 : 0),
        Ascent: em(font.ascent),
        Descent: em(font.descent),
        CapHeight: em(font.capHeight || font.ascent * 0.7),
        StemV: Math.round(50 + (weight / 65) ** 2),
        [cff ? "FontFile3" : "FontFile2"]: ctx.register(
          await deflate(ctx, file, cff ? { Subtype: "CIDFontType0C" } : { Length1: file.length }),
        ),
      }),
    );
    const cid = ctx.register(
      ctx.obj({
        Type: "Font",
        Subtype: cff ? "CIDFontType0" : "CIDFontType2",
        BaseFont: name,
        CIDSystemInfo: {
          Registry: PDFHexString.of("41646F6265"),
          Ordering: PDFHexString.of("4964656E74697479"),
          Supplement: 0,
        },
        FontDescriptor: descriptor,
        DW: 0,
        W: [0, widths],
        ...(cff ? {} : { CIDToGIDMap: PDFName.of("Identity") }),
      }),
    );
    ctx.assign(
      this.ref,
      ctx.obj({
        Type: "Font",
        Subtype: "Type0",
        BaseFont: name,
        Encoding: "Identity-H",
        DescendantFonts: [cid],
        ToUnicode: ctx.register(await deflate(ctx, utf8(this.unicodeMap()), {})),
      }),
    );
  }

  private unicodeMap() {
    const pairs = this.texts.flatMap((t, code) =>
      code ? `<${hex4(code)}> <${utf16(t || "\u200B")}>` : [],
    );
    const blocks: string[] = [];
    // A block may hold at most 100 lines.
    for (let i = 0; i < pairs.length; i += 100) {
      const part = pairs.slice(i, i + 100);
      blocks.push(`${part.length} beginbfchar\n${part.join("\n")}\nendbfchar`);
    }
    return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${blocks.join("\n")}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
  }
}

/** Whether a font's glyphs can and may be put into a PDF, of which only the used ones are. */
export const canEmbed = (font: Font): boolean => {
  const tables = tablesOf(font),
    rights = font["OS/2"]?.fsType;
  return (
    ("glyf" in tables || "CFF " in tables) &&
    !(rights?.noEmbedding || rights?.noSubsetting || rights?.bitmapOnly)
  );
};
