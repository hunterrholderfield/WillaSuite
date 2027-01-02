/** Changes what a page draws: takes letters out, and adds things on top. */
import {
  PDFDict,
  type PDFDocument,
  type PDFFont,
  type PDFImage,
  PDFName,
  type PDFPage,
  PDFRef,
} from "@cantoo/pdf-lib";
import type { Matrix } from "../model/types";
import { type Glyph, pageBytes, type Stream } from "./content";
import { ascii, join, num, type Op, type Patch, parseOps, patch } from "./tokens";

const N = PDFName.of;
export const matrixText = (m: readonly number[]) => m.map(num).join(" ");
export const colorText = (hex: string, stroke = false) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `${[n >> 16, (n >> 8) & 255, n & 255].map((v) => num(v / 255)).join(" ")} ${stroke ? "RG" : "rg"}`;
};

/** Resources of their own, so that other pages that share them stay as they are. */
export class Resources {
  readonly dict: PDFDict;
  private readonly names = new Map<unknown, string>();
  constructor(pdf: PDFDocument, from?: PDFDict) {
    this.dict = from ? from.clone() : pdf.context.obj({});
  }
  name(kind: "Font" | "XObject" | "ExtGState", object: PDFRef | PDFDict): string {
    const key = object instanceof PDFRef ? `${kind}${object.tag}` : object;
    const known = this.names.get(key);
    if (known) return known;
    const old = this.dict.lookup(N(kind));
    const group =
      old instanceof PDFDict && this.names.has(kind)
        ? old
        : old instanceof PDFDict
          ? old.clone()
          : this.dict.context.obj({});
    this.names.set(kind, "");
    let i = 1;
    while (group.has(N(`Willa${i}`))) i++;
    const name = `Willa${i}`;
    group.set(N(name), object);
    this.dict.set(N(kind), group);
    this.names.set(key, name);
    return name;
  }
}

/** Collects drawing instructions together with the fonts and pictures they use. */
export class Pen {
  readonly parts: string[] = [];
  constructor(
    readonly pdf: PDFDocument,
    readonly resources: Resources,
  ) {}
  write(...s: string[]) {
    this.parts.push(...s);
  }
  font(f: PDFFont | PDFRef | PDFDict) {
    return `/${this.resources.name("Font", f instanceof PDFRef || f instanceof PDFDict ? f : f.ref)}`;
  }
  image(i: PDFImage | PDFRef) {
    return `/${this.resources.name("XObject", i instanceof PDFRef ? i : i.ref)}`;
  }
  private readonly states = new Map<string, PDFRef>();
  state(opacity: number, blend?: string) {
    const key = `${opacity}/${blend}`;
    let ref = this.states.get(key);
    if (!ref) {
      ref = this.pdf.context.register(
        this.pdf.context.obj({
          Type: "ExtGState",
          ca: opacity,
          CA: opacity,
          ...(blend && { BM: blend }),
        }),
      );
      this.states.set(key, ref);
    }
    return `/${this.resources.name("ExtGState", ref)} gs`;
  }
  get text() {
    return this.parts.join("\n");
  }
}

/** Instructions that leave out some letters but keep the others exactly where they were. */
export const withoutGlyphs = (all: Glyph[], removed: Set<Glyph>) => {
  const byOp = new Map<Op, Glyph[]>(),
    touched = new Set<Op>();
  for (const g of all) {
    const list = byOp.get(g.op);
    if (list) list.push(g);
    else byOp.set(g.op, [g]);
    if (removed.has(g)) touched.add(g.op);
  }
  const out = new Map<Stream, Patch[]>();
  for (const op of touched) {
    const glyphs = byOp.get(op) ?? [],
      { font, stream } = glyphs[0].style;
    let array = "",
      k = 0;
    const parts = op.op === "TJ" && Array.isArray(op.args[0]) ? op.args[0] : op.args.slice(-1);
    for (const part of parts) {
      if (typeof part === "number") array += `${num(part)} `;
      else if (part instanceof Uint8Array)
        for (const code of font.split(part)) {
          const g = glyphs[k++];
          array += g && removed.has(g) ? `${num(-g.moved)} ` : `<${font.hex(code)}> `;
        }
    }
    const before =
      op.op === '"'
        ? `${num(Number(op.args[0]))} Tw ${num(Number(op.args[1]))} Tc T* `
        : op.op === "'"
          ? "T* "
          : "";
    const list = out.get(stream) ?? [];
    list.push({ start: op.start, end: op.end, text: `${before}[${array}] TJ` });
    out.set(stream, list);
  }
  return out;
};

/** Puts patched instructions back, making a copy of every form on the way up to the page. */
export const applyPatches = (
  pdf: PDFDocument,
  streams: Stream[],
  patches: Map<Stream, Patch[]>,
  resources: Resources,
): Uint8Array => {
  const own = new Map<Stream, Resources>([[streams[0], resources]]);
  const resourcesOf = (s: Stream) => {
    let r = own.get(s);
    if (!r) {
      r = new Resources(pdf, s.resources);
      own.set(s, r);
    }
    return r;
  };
  // Inner forms come after the stream that draws them, so going backwards handles them first.
  for (const s of [...streams].reverse()) {
    const list = patches.get(s);
    if (!list?.length || !s.parent) continue;
    const { form, stream, op } = s.parent;
    const dict = form.dict.clone();
    for (const k of ["Length", "Filter", "DecodeParms", "PieceInfo"]) dict.delete(N(k));
    dict.set(N("Resources"), resourcesOf(s).dict);
    const copy = pdf.context.flateStream(patch(s.bytes, list));
    for (const [k, v] of dict.entries()) copy.dict.set(k, v);
    const name = resourcesOf(stream).name("XObject", pdf.context.register(copy));
    const up = patches.get(stream) ?? [];
    up.push({ start: op.start, end: op.end, text: `/${name} Do` });
    patches.set(stream, up);
  }
  return patch(streams[0].bytes, patches.get(streams[0]) ?? []);
};

/** How many saved states a page leaves open, and how many it closes without opening. */
const balance = (bytes: Uint8Array) => {
  let depth = 0,
    low = 0;
  for (const { op } of parseOps(bytes)) {
    if (op === "q") depth++;
    else if (op === "Q") low = Math.min(low, --depth);
  }
  return { before: -low, after: depth - low };
};

/** Gives a page new instructions: what it had, closed off, and then something on top. */
export const setContent = (page: PDFPage, base: Uint8Array, top: string, resources: Resources) => {
  const { before, after } = balance(base);
  const bytes = join([
    ascii(`${"q ".repeat(before + 1)}\n`),
    base,
    ascii(`\n${"Q ".repeat(after + 1)}\n`),
    ascii(top),
  ]);
  page.node.set(N("Contents"), page.doc.context.register(page.doc.context.flateStream(bytes)));
  page.node.set(N("Resources"), resources.dict);
};
export const pageResources = (page: PDFPage) => new Resources(page.doc, page.node.Resources());

/** Draws on top of a page, leaving what is there alone. */
export const drawOnTop = (page: PDFPage, draw: (pen: Pen) => void) => {
  const resources = pageResources(page),
    pen = new Pen(page.doc, resources);
  draw(pen);
  if (pen.parts.length) setContent(page, pageBytes(page), pen.text, resources);
};
export const placed = (m: Matrix, body: string) => `q ${matrixText(m)} cm ${body} Q`;
