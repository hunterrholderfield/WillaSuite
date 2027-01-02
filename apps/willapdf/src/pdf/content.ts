/** Follows the drawing instructions of a page and notes where every letter, picture and shape lands. */
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  type PDFPage,
  PDFRef,
  PDFStream,
} from "@cantoo/pdf-lib";
import { apply, bounds, IDENTITY, mapRect, mul } from "../model/geometry";
import type { Matrix, Point, Rect } from "../model/types";
import { type FontInfo, fontInfo, nameOf, streamBytes } from "./fonts";
import { type Arg, join, Name, type Op, parseOps } from "./tokens";

const N = PDFName.of;

/** One set of instructions: the page's own, or those of a form drawn on it. */
export interface Stream {
  id: number;
  bytes: Uint8Array;
  ops: Op[];
  resources: PDFDict | undefined;
  /** For a form: where it is drawn, and the object itself. */
  parent: { stream: Stream; op: Op; form: PDFStream } | null;
}
export interface Style {
  font: FontInfo;
  /** The reference, or the dictionary when it is written in place. */
  fontObject: PDFRef | PDFDict;
  /** As written in the file, before any scaling by the text matrix. */
  size: number;
  spacing: number;
  wordSpacing: number;
  stretch: number;
  rise: number;
  mode: number;
  /** The instructions that set the color, to repeat as they are. */
  paint: string;
  /** For showing the color, when it is a simple one. */
  color: string | null;
  opacity: number;
  /** Text space to page, without the position. */
  m: [number, number, number, number];
  stream: Stream;
}
export interface Glyph {
  i: number;
  ch: string;
  code: number;
  /** Start of the letter on its baseline. */
  at: Point;
  /** Where the next letter starts, without extra spacing. */
  end: Point;
  /** Height of the letters on the page. */
  size: number;
  /** How far the text position moved, in thousandths of the size. */
  moved: number;
  style: Style;
  op: Op;
}
export interface ImageObject {
  i: number;
  stream: Stream;
  op: Op;
  /** From the unit square to the page. */
  m: Matrix;
  rect: Rect;
  /** The picture itself. Null when it is written into the page. */
  ref: PDFRef | null;
  opacity: number;
  /** What the picture can show in. Null for the whole page. */
  clip: Rect | null;
  /** Earlier places in the page's own stream with a wider clip, nearest first. */
  outside: { at: number; ctm: Matrix; clip: Rect | null }[];
}
export interface PathObject {
  rect: Rect;
  /** Only straight lines along the axes, such as boxes and rules. */
  plain: boolean;
  stream: Stream;
  start: number;
  end: number;
  clip: boolean;
}
export interface Content {
  streams: Stream[];
  glyphs: Glyph[];
  images: ImageObject[];
  paths: PathObject[];
  /** Color blends. */
  shades: Rect[];
  /** Instructions that name hidden text, as used by screen readers. */
  tagged: { stream: Stream; op: Op }[];
  unknownFonts: boolean;
}

interface State {
  ctm: Matrix;
  font: FontInfo | null;
  fontObject: PDFRef | PDFDict | null;
  size: number;
  spacing: number;
  wordSpacing: number;
  stretch: number;
  leading: number;
  rise: number;
  mode: number;
  paint: string;
  space: string;
  color: string | null;
  opacity: number;
  clip: Rect | null;
}
const NOWHERE: Rect = { x: 0, y: 0, w: -1, h: -1 };
const both = (a: Rect | null, b: Rect): Rect => {
  if (!a) return b;
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
};

const hex2 = (n: number) =>
  Math.round(Math.min(1, Math.max(0, n)) * 255)
    .toString(16)
    .padStart(2, "0");
const rgb = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
const BLACK = "#000000";
const text = (b: Uint8Array) => {
  let s = "";
  for (const c of b) s += String.fromCharCode(c);
  return s;
};

export const pageBytes = (page: PDFPage): Uint8Array => {
  const c = page.node.Contents();
  const parts: Uint8Array[] = [];
  const add = (s: unknown) => {
    if (!(s instanceof PDFStream)) return;
    try {
      parts.push(streamBytes(s), Uint8Array.of(10));
    } catch {
      // A damaged part is left out, as readers do.
    }
  };
  if (c instanceof PDFArray) for (let i = 0; i < c.size(); i++) add(c.lookup(i));
  else add(c);
  return join(parts);
};
const matrixOf = (a: unknown): Matrix => {
  if (!(a instanceof PDFArray) || a.size() < 6) return IDENTITY;
  return Array.from({ length: 6 }, (_, i) => {
    const n = a.lookup(i);
    return n instanceof PDFNumber ? n.asNumber() : 0;
  }) as Matrix;
};

const MAX_DEPTH = 12;

export const readContent = (page: PDFPage): Content => {
  const out: Content = {
    streams: [],
    glyphs: [],
    images: [],
    paths: [],
    shades: [],
    tagged: [],
    unknownFonts: false,
  };
  const start: State = {
    ctm: IDENTITY,
    font: null,
    fontObject: null,
    size: 0,
    spacing: 0,
    wordSpacing: 0,
    stretch: 1,
    leading: 0,
    rise: 0,
    mode: 0,
    paint: "0 g",
    space: "",
    color: BLACK,
    opacity: 1,
    clip: null,
  };
  const resources = page.node.Resources();

  const walk = (
    bytes: Uint8Array,
    res: PDFDict | undefined,
    parent: Stream["parent"],
    from: State,
    depth: number,
  ) => {
    const stream: Stream = {
      id: out.streams.length,
      bytes,
      ops: parseOps(bytes),
      resources: res,
      parent,
    };
    out.streams.push(stream);
    let s: State = { ...from };
    const stack: { s: State; at: number }[] = [];
    let tm: Matrix = IDENTITY,
      tlm: Matrix = IDENTITY,
      style: Style | null = null;
    let points: Point[] = [],
      last: Point = [0, 0],
      plain = true,
      pathStart = -1,
      clip = false;
    const lookup = (kind: string, name: string) => {
      const group = res?.lookup(N(kind));
      return group instanceof PDFDict ? group.get(N(name)) : undefined;
    };
    const nums = (op: Op) => op.args.filter((a): a is number => typeof a === "number");

    const show = (op: Op, parts: Arg[]) => {
      const { font } = s;
      if (!font || !s.fontObject) return;
      if (!font.known) out.unknownFonts = true;
      for (const part of parts) {
        if (typeof part === "number") {
          tm = mul([1, 0, 0, 1, (-part / 1000) * s.size * s.stretch, 0], tm);
          continue;
        }
        if (!(part instanceof Uint8Array)) continue;
        for (const code of font.split(part)) {
          font.seen.add(code);
          const full = mul(tm, s.ctm);
          const m: Style["m"] = [full[0], full[1], full[2], full[3]];
          if (
            !style ||
            style.m.some((v, i) => Math.abs(v - m[i]) > 1e-6) ||
            style.font !== font ||
            style.size !== s.size ||
            style.paint !== s.paint ||
            style.spacing !== s.spacing ||
            style.wordSpacing !== s.wordSpacing ||
            style.stretch !== s.stretch ||
            style.rise !== s.rise ||
            style.opacity !== s.opacity ||
            style.mode !== s.mode
          )
            style = {
              font,
              fontObject: s.fontObject,
              size: s.size,
              spacing: s.spacing,
              wordSpacing: s.wordSpacing,
              stretch: s.stretch,
              rise: s.rise,
              mode: s.mode,
              paint: s.paint,
              color: s.color,
              opacity: s.opacity,
              m,
              stream,
            };
          const w = font.width(code) * s.size;
          const step =
            (w + s.spacing + (code === 32 && font.bytes === 1 ? s.wordSpacing : 0)) * s.stretch;
          out.glyphs.push({
            i: out.glyphs.length,
            ch: font.decode(code),
            code,
            at: apply(full, [0, s.rise]),
            end: apply(full, [w * s.stretch, s.rise]),
            size: Math.abs(s.size) * Math.hypot(full[2], full[3]),
            moved: s.size && s.stretch ? (step / (s.size * s.stretch)) * 1000 : 0,
            style,
            op,
          });
          tm = mul([1, 0, 0, 1, step, 0], tm);
        }
      }
    };
    const nextLine = (x: number, y: number) => {
      tlm = mul([1, 0, 0, 1, x, y], tlm);
      tm = tlm;
    };
    const point = (x: number, y: number, straight: boolean) => {
      if (straight && points.length && Math.abs(x - last[0]) > 0.01 && Math.abs(y - last[1]) > 0.01)
        plain = false;
      if (!straight) plain = false;
      last = [x, y];
      points.push(apply(s.ctm, last));
    };
    const paint = (op: Op, visible: boolean) => {
      if (visible && points.length)
        out.paths.push({
          rect: bounds(points),
          plain,
          stream,
          start: pathStart,
          end: op.end,
          clip,
        });
      // A clip of another shape counts as no room at all, because its box promises too much.
      if (clip && points.length) s.clip = both(s.clip, plain ? bounds(points) : NOWHERE);
      points = [];
      plain = true;
      clip = false;
      pathStart = -1;
    };

    for (const op of stream.ops) {
      const a = nums(op);
      switch (op.op) {
        case "q":
          stack.push({ s, at: op.start });
          s = { ...s };
          break;
        case "Q":
          s = stack.pop()?.s ?? s;
          break;
        case "cm":
          if (a.length >= 6) s.ctm = mul(a as unknown as Matrix, s.ctm);
          break;
        case "BT":
          tm = tlm = IDENTITY;
          break;
        case "Tf": {
          const name = op.args.find((x): x is Name => x instanceof Name);
          const ref = name && lookup("Font", name.name);
          const dict = ref instanceof PDFRef ? page.doc.context.lookup(ref) : ref;
          s.size = a[0] ?? 0;
          if (dict instanceof PDFDict) {
            s.font = fontInfo(dict);
            s.fontObject = ref instanceof PDFRef ? ref : dict;
          } else {
            s.font = null;
            out.unknownFonts = true;
          }
          break;
        }
        case "Tc":
          s.spacing = a[0] ?? 0;
          break;
        case "Tw":
          s.wordSpacing = a[0] ?? 0;
          break;
        case "Tz":
          s.stretch = (a[0] ?? 100) / 100;
          break;
        case "TL":
          s.leading = a[0] ?? 0;
          break;
        case "Ts":
          s.rise = a[0] ?? 0;
          break;
        case "Tr":
          s.mode = a[0] ?? 0;
          break;
        case "gs": {
          const name = op.args[0];
          const ref = name instanceof Name ? lookup("ExtGState", name.name) : undefined;
          const d = ref instanceof PDFRef ? page.doc.context.lookup(ref) : ref;
          const ca = d instanceof PDFDict ? d.lookup(N("ca")) : undefined;
          if (ca instanceof PDFNumber) s.opacity = ca.asNumber();
          break;
        }
        case "Td":
          nextLine(a[0] ?? 0, a[1] ?? 0);
          break;
        case "TD":
          s.leading = -(a[1] ?? 0);
          nextLine(a[0] ?? 0, a[1] ?? 0);
          break;
        case "Tm":
          if (a.length >= 6) tm = tlm = a.slice(0, 6) as Matrix;
          break;
        case "T*":
          nextLine(0, -s.leading);
          break;
        case "Tj":
          show(op, op.args);
          break;
        case "TJ":
          show(op, Array.isArray(op.args[0]) ? op.args[0] : []);
          break;
        case '"':
          s.wordSpacing = a[0] ?? 0;
          s.spacing = a[1] ?? 0;
          nextLine(0, -s.leading);
          show(op, op.args.slice(-1));
          break;
        case "'":
          nextLine(0, -s.leading);
          show(op, op.args);
          break;
        case "g":
          s.paint = text(bytes.subarray(op.start, op.end));
          s.color = rgb(a[0] ?? 0, a[0] ?? 0, a[0] ?? 0);
          break;
        case "rg":
          s.paint = text(bytes.subarray(op.start, op.end));
          s.color = rgb(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0);
          break;
        case "k": {
          const k = 1 - (a[3] ?? 0);
          s.paint = text(bytes.subarray(op.start, op.end));
          s.color = rgb((1 - (a[0] ?? 0)) * k, (1 - (a[1] ?? 0)) * k, (1 - (a[2] ?? 0)) * k);
          break;
        }
        case "cs":
          s.space = s.paint = text(bytes.subarray(op.start, op.end));
          s.color = BLACK;
          break;
        case "sc":
        case "scn":
          s.paint = `${s.space} ${text(bytes.subarray(op.start, op.end))}`;
          s.color =
            a.length === 3 ? rgb(a[0], a[1], a[2]) : a.length === 1 ? rgb(a[0], a[0], a[0]) : null;
          break;
        case "m":
        case "l":
          if (pathStart < 0) pathStart = op.start;
          if (op.op === "m") last = [a[0], a[1]];
          if (op.op === "m" && points.length) points.push(apply(s.ctm, last));
          else point(a[0], a[1], true);
          break;
        case "c":
        case "v":
        case "y":
          if (pathStart < 0) pathStart = op.start;
          for (let i = 0; i + 1 < a.length; i += 2) point(a[i], a[i + 1], false);
          break;
        case "re": {
          if (pathStart < 0) pathStart = op.start;
          const [x, y, w, h] = a;
          for (const p of [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
          ] as Point[])
            points.push(apply(s.ctm, p));
          last = [x, y];
          break;
        }
        case "W":
        case "W*":
          clip = true;
          break;
        case "n":
          paint(op, false);
          break;
        case "S":
        case "s":
        case "f":
        case "F":
        case "f*":
        case "B":
        case "B*":
        case "b":
        case "b*":
          paint(op, true);
          break;
        case "sh":
          out.shades.push(mapRect(s.ctm, { x: -1e5, y: -1e5, w: 2e5, h: 2e5 }));
          break;
        case "BDC":
        case "DP":
          out.tagged.push({ stream, op });
          break;
        case "BI":
        case "Do": {
          const inline = op.op === "BI";
          const name = op.args[0];
          const ref = name instanceof Name ? lookup("XObject", name.name) : undefined;
          const x = ref instanceof PDFRef ? page.doc.context.lookup(ref) : ref;
          const kind = x instanceof PDFStream ? nameOf(x.dict.lookup(N("Subtype"))) : undefined;
          if (inline || kind === "Image")
            out.images.push({
              i: out.images.length,
              stream,
              op,
              m: s.ctm,
              rect: mapRect(s.ctm, { x: 0, y: 0, w: 1, h: 1 }),
              ref: ref instanceof PDFRef ? ref : null,
              opacity: s.opacity,
              clip: s.clip,
              outside: parent
                ? []
                : stack.map((x) => ({ at: x.at, ctm: x.s.ctm, clip: x.s.clip })).reverse(),
            });
          else if (kind === "Form" && x instanceof PDFStream && depth < MAX_DEPTH) {
            const inner = x.dict.lookup(N("Resources"));
            let data: Uint8Array;
            try {
              data = streamBytes(x);
            } catch {
              break;
            }
            walk(
              data,
              inner instanceof PDFDict ? inner : res,
              { stream, op, form: x },
              { ...s, ctm: mul(matrixOf(x.dict.lookup(N("Matrix"))), s.ctm) },
              depth + 1,
            );
          }
          break;
        }
      }
    }
  };
  walk(pageBytes(page), resources, null, start, 0);
  return out;
};

/** The space a letter takes up, a little generous below and above. */
export const glyphRect = (g: Glyph): Rect => {
  const [a, b] = [g.at, g.end];
  const { m } = g.style,
    len = Math.hypot(m[2], m[3]) || 1,
    up: Point = [(m[2] / len) * g.size, (m[3] / len) * g.size];
  const at = (p: Point, k: number): Point => [p[0] + up[0] * k, p[1] + up[1] * k];
  return bounds([at(a, -0.22), at(b, -0.22), at(a, 0.78), at(b, 0.78)]);
};
