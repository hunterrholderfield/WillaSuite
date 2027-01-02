/** What a font inside a PDF says about its letters: which code stands for which, and how wide they are. */
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
  PDFStream,
  StandardFontEmbedder,
} from "@cantoo/pdf-lib";
import type { Family } from "../model/types";
import { baseEncoding, fromGlyphName } from "./glyphNames";
import { type Arg, Lexer } from "./tokens";

const N = PDFName.of;
export const streamBytes = (s: PDFStream): Uint8Array =>
  s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
export const nameOf = (o: PDFObject | undefined) =>
  o instanceof PDFName ? o.decodeText() : undefined;
const numberOf = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);

const utf16 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] * 256 + b[i + 1]);
  return b.length === 1 ? String.fromCharCode(b[0]) : s;
};
const toInt = (b: Uint8Array) => b.reduce((n, x) => n * 256 + x, 0);

/** Reads the table that says which text each code stands for. Also gives the length of the codes. */
export const parseToUnicode = (bytes: Uint8Array) => {
  const map = new Map<number, string>(),
    lexer = new Lexer(bytes);
  let args: Arg[] = [],
    size = 0;
  for (const { op, args: a } of lexer.ops()) {
    args = a;
    if (op === "endcodespacerange") {
      for (const x of args) if (x instanceof Uint8Array) size = Math.max(size, x.length);
    } else if (op === "endbfchar") {
      for (let i = 0; i + 1 < args.length; i += 2) {
        const [from, to] = [args[i], args[i + 1]];
        if (from instanceof Uint8Array && to instanceof Uint8Array) map.set(toInt(from), utf16(to));
      }
    } else if (op === "endbfrange") {
      for (let i = 0; i + 2 < args.length; i += 3) {
        const [lo, hi, to] = [args[i], args[i + 1], args[i + 2]];
        if (!(lo instanceof Uint8Array) || !(hi instanceof Uint8Array)) continue;
        const a = toInt(lo),
          b = Math.min(toInt(hi), a + 65535);
        for (let c = a; c <= b; c++) {
          if (Array.isArray(to)) {
            const t = to[c - a];
            if (t instanceof Uint8Array) map.set(c, utf16(t));
          } else if (to instanceof Uint8Array) {
            const t = utf16(to);
            map.set(
              c,
              t.slice(0, -1) + String.fromCharCode((t.charCodeAt(t.length - 1) || 0) + c - a),
            );
          }
        }
      }
    }
  }
  return { map, size };
};

const STANDARD: [RegExp, string][] = [
  [/courier|mono|consol/i, "Courier"],
  [/times|serif|roman|georgia|garamond|minion/i, "Times"],
  [/symbol/i, "Symbol"],
  [/dingbats/i, "ZapfDingbats"],
];
const standardName = (name: string, bold: boolean, italic: boolean) => {
  const base = STANDARD.find(([r]) => r.test(name))?.[1] ?? "Helvetica";
  if (base === "Symbol" || base === "ZapfDingbats") return base;
  const slant = base === "Times" ? "Italic" : "Oblique";
  const style = (bold ? "Bold" : "") + (italic ? slant : "");
  return base + (style ? `-${style}` : base === "Times" ? "-Roman" : "");
};

export class FontInfo {
  readonly name: string;
  /** Bytes per code. */
  readonly bytes: 1 | 2;
  /** False when the codes cannot be told apart or measured for sure. */
  readonly known: boolean;
  readonly family: Family;
  readonly bold: boolean;
  readonly italic: boolean;
  /** Turns glyph widths into text space. 0.001 for all but Type 3 fonts. */
  readonly unit: number;
  /** Codes that appear on the page, so their letters are surely in the font. */
  readonly seen = new Set<number>();

  private readonly text: (code: number) => string | undefined;
  private readonly widths = new Map<number, number>();
  private readonly fallbackWidth: (code: number) => number;
  private readonly partial: boolean;
  private readonly listed: Map<number, string> | null;
  private codes: Map<string, number> | null = null;

  constructor(readonly dict: PDFDict) {
    const get = (d: PDFDict, k: string) => d.lookup(N(k));
    const subtype = nameOf(get(dict, "Subtype"));
    const raw = nameOf(get(dict, "BaseFont")) ?? nameOf(get(dict, "Name")) ?? "Font";
    const composite = subtype === "Type0";
    const kids = get(dict, "DescendantFonts");
    const inner =
      composite && kids instanceof PDFArray ? (kids.lookup(0) as PDFDict | undefined) : dict;
    const desc = inner instanceof PDFDict ? get(inner, "FontDescriptor") : undefined;
    const flags = desc instanceof PDFDict ? (numberOf(get(desc, "Flags")) ?? 0) : 0;
    const embedded =
      desc instanceof PDFDict &&
      ["FontFile", "FontFile2", "FontFile3"].some((k) => get(desc, k) instanceof PDFStream);

    this.name = raw.replace(/^[A-Z]{6}\+/, "");
    this.partial = embedded && raw !== this.name;
    this.bold = /bold|black|heavy|semibd|demi/i.test(this.name) || (flags & 0x40000) !== 0;
    this.italic = /italic|oblique|slanted/i.test(this.name) || (flags & 0x40) !== 0;
    const sans = /sans|arial|helvet|calibri|verdana|inter|roboto|gothic/i.test(this.name);
    this.family =
      flags & 1 || /courier|mono|consol/i.test(this.name)
        ? "mono"
        : !sans &&
            (flags & 2 ||
              /times|serif|roman|georgia|garamond|minion|cambria|palat|book|^CM/i.test(this.name))
          ? "serif"
          : "sans";

    const tu = get(dict, "ToUnicode");
    let listed: Map<number, string> | null = null;
    if (tu instanceof PDFStream) {
      try {
        listed = parseToUnicode(streamBytes(tu)).map;
      } catch {
        listed = null;
      }
    }
    this.listed = listed?.size ? listed : null;

    if (composite) {
      const encoding = nameOf(get(dict, "Encoding"));
      this.bytes = 2;
      this.unit = 0.001;
      this.known = encoding === "Identity-H" && inner instanceof PDFDict;
      const missing = inner instanceof PDFDict ? (numberOf(get(inner, "DW")) ?? 1000) : 1000;
      this.fallbackWidth = () => missing;
      const w = inner instanceof PDFDict ? get(inner, "W") : undefined;
      if (w instanceof PDFArray) this.readWidths(w);
      this.text = (c) => this.listed?.get(c);
      return;
    }

    this.bytes = 1;
    const encoding = get(dict, "Encoding");
    const symbolic = (flags & 4) !== 0;
    const named =
      nameOf(encoding) ??
      (encoding instanceof PDFDict ? nameOf(get(encoding, "BaseEncoding")) : undefined);
    // Without an encoding, the codes of an embedded symbol font mean whatever the font says.
    const guess = named || !(symbolic && embedded);
    const table: (string | undefined)[] = guess ? baseEncoding(named) : [];
    const diff = encoding instanceof PDFDict ? get(encoding, "Differences") : undefined;
    if (diff instanceof PDFArray) {
      let code = 0;
      for (let i = 0; i < diff.size(); i++) {
        const v = diff.lookup(i);
        if (v instanceof PDFNumber) code = v.asNumber();
        else if (v instanceof PDFName) table[code++] = fromGlyphName(v.decodeText());
      }
    }
    this.text = (c) => this.listed?.get(c) ?? table[c];

    const first = numberOf(get(dict, "FirstChar")) ?? 0;
    const list = get(dict, "Widths");
    if (list instanceof PDFArray)
      for (let i = 0; i < list.size(); i++) {
        const w = numberOf(list.lookup(i));
        if (w !== undefined) this.widths.set(first + i, w);
      }
    const missing = desc instanceof PDFDict ? (numberOf(get(desc, "MissingWidth")) ?? 0) : 0;
    if (subtype === "Type3") {
      const m = get(dict, "FontMatrix");
      this.unit = m instanceof PDFArray ? (numberOf(m.lookup(0)) ?? 0.001) : 0.001;
    } else this.unit = 0.001;
    this.known = true;
    if (list instanceof PDFArray) this.fallbackWidth = () => missing;
    else {
      const standard = StandardFontEmbedder.for(
        standardName(this.name, this.bold, this.italic) as unknown as Parameters<
          typeof StandardFontEmbedder.for
        >[0],
      ) as unknown as { widthOfTextAtSize(t: string, s: number): number };
      this.fallbackWidth = (c) => {
        try {
          return standard.widthOfTextAtSize(this.text(c) ?? " ", 1000);
        } catch {
          return 500;
        }
      };
    }
  }

  private readWidths(w: PDFArray) {
    let i = 0;
    while (i < w.size()) {
      const a = numberOf(w.lookup(i)) ?? 0,
        b = w.lookup(i + 1);
      if (b instanceof PDFArray) {
        for (let k = 0; k < b.size(); k++) this.widths.set(a + k, numberOf(b.lookup(k)) ?? 0);
        i += 2;
      } else {
        const end = Math.min(numberOf(b) ?? a, a + 65535),
          v = numberOf(w.lookup(i + 2)) ?? 0;
        for (let c = a; c <= end; c++) this.widths.set(c, v);
        i += 3;
      }
    }
  }

  /** The codes in a string from the page. */
  split(s: Uint8Array): number[] {
    if (this.bytes === 1) return [...s];
    const out: number[] = [];
    for (let i = 0; i < s.length; i += 2) out.push(s[i] * 256 + (s[i + 1] ?? 0));
    return out;
  }
  decode(code: number): string {
    return this.text(code) ?? "\ufffd";
  }
  /** Width in text space for a size of 1. */
  width(code: number): number {
    return (this.widths.get(code) ?? this.fallbackWidth(code)) * this.unit;
  }
  /** The code for a letter, if the font surely has it. */
  encode(ch: string): number | undefined {
    if (!this.codes) {
      const codes = new Map<string, number>();
      const add = (c: number) => {
        const t = this.text(c);
        if (t && !codes.has(t)) codes.set(t, c);
      };
      for (const c of this.seen) add(c);
      if (this.listed) {
        for (const c of this.listed.keys()) if (this.width(c) > 0) add(c);
      } else if (this.bytes === 1 && !this.partial)
        for (let c = 32; c < 256; c++) if (this.width(c) > 0) add(c);
      this.codes = codes;
    }
    return this.codes.get(ch);
  }
  hex(code: number) {
    return code.toString(16).padStart(this.bytes * 2, "0");
  }
}

const cache = new WeakMap<PDFDict, FontInfo>();
/** Fonts are read once per document copy. `seen` grows as more pages are looked at. */
export const fontInfo = (dict: PDFDict): FontInfo => {
  let f = cache.get(dict);
  if (!f) {
    f = new FontInfo(dict);
    cache.set(dict, f);
  }
  return f;
};
