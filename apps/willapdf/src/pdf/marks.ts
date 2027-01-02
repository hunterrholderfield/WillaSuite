/** Writes what was added in WillaPDF into a page: comments as annotations, the rest as page content. */
import {
  degrees,
  PDFArray,
  type PDFDocument,
  PDFHexString,
  PDFName,
  type PDFPage,
  PDFString,
} from "@cantoo/pdf-lib";
import { bounds, boxMatrix, boxRect, grow } from "../model/geometry";
import { arrowHead, NOTE_LINES, NOTE_PATH, NOTE_SIZE, smooth, stampSize } from "../model/look";
import { BASE, LINE, textWidth, wrapText } from "../model/text";
import type { Box, CommentMark, Mark, Point, Rect } from "../model/types";
import { type FontBook, textFace } from "./fontFiles";
import { num } from "./tokens";
import { colorText, drawOnTop, type Pen, Pen as PenClass, placed, Resources } from "./writer";

export interface Asset {
  bytes: Uint8Array;
  type: "png" | "jpg";
}
/** Our own copy of a comment, kept inside the annotation so that it opens again exactly as it was. */
export const KEY = PDFName.of("WillaMark");

const xy = (p: Point) => `${num(p[0])} ${num(p[1])}`;
/** SVG path data, with absolute M, L, H, V, C, Q and Z only, as PDF instructions. */
export const pathText = (d: string, flip: number): string => {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const out: string[] = [];
  let i = 0,
    op = "",
    x = 0,
    y = 0,
    sx = 0,
    sy = 0;
  const n = () => Number(tokens[i++]);
  const at = (a: number, b: number) => `${num(a)} ${num(flip - b)}`;
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) op = tokens[i++];
    if (op === "M") {
      x = sx = n();
      y = sy = n();
      out.push(`${at(x, y)} m`);
      op = "L";
    } else if (op === "L" || op === "H" || op === "V") {
      if (op !== "V") x = n();
      if (op !== "H") y = n();
      out.push(`${at(x, y)} l`);
    } else if (op === "C") {
      const [a, b, c, e] = [n(), n(), n(), n()];
      x = n();
      y = n();
      out.push(`${at(a, b)} ${at(c, e)} ${at(x, y)} c`);
    } else if (op === "Q") {
      const [a, b] = [n(), n()],
        [px, py] = [x, y];
      x = n();
      y = n();
      const c1 = at(px + (2 / 3) * (a - px), py + (2 / 3) * (b - py)),
        c2 = at(x + (2 / 3) * (a - x), y + (2 / 3) * (b - y));
      out.push(`${c1} ${c2} ${at(x, y)} c`);
    } else if (op === "Z" || op === "z") {
      out.push("h");
      x = sx;
      y = sy;
    } else throw new Error(`Unknown path instruction ${op}`);
  }
  return out.join(" ");
};
const ellipsePath = (r: Rect) => {
  const k = 0.5523,
    [cx, cy, a, b] = [r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2];
  const c = (...p: number[]) => `${p.map(num).join(" ")} c`;
  return [
    `${num(cx + a)} ${num(cy)} m`,
    c(cx + a, cy + b * k, cx + a * k, cy + b, cx, cy + b),
    c(cx - a * k, cy + b, cx - a, cy + b * k, cx - a, cy),
    c(cx - a, cy - b * k, cx - a * k, cy - b, cx, cy - b),
    c(cx + a * k, cy - b, cx + a, cy - b * k, cx + a, cy),
    "h",
  ].join(" ");
};
const strokePath = (points: Point[]) => {
  if (points.length === 1) return `${xy(points[0])} m ${xy(points[0])} l`;
  const { start, curves } = smooth(points);
  return [`${xy(start)} m`, ...curves.map((c) => `${c.map(xy).join(" ")} c`)].join(" ");
};
const roundRect = (w: number, h: number, r: number, inset: number) => {
  const [a, b, c, d] = [inset, inset, w - inset, h - inset],
    k = r * 0.4477;
  return `${num(a + r)} ${num(b)} m ${num(c - r)} ${num(b)} l ${[c - k, b, c, b + k, c, b + r].map(num).join(" ")} c ${num(c)} ${num(d - r)} l ${[c, d - k, c - k, d, c - r, d].map(num).join(" ")} c ${num(a + r)} ${num(d)} l ${[a + k, d, a, d - k, a, d - r].map(num).join(" ")} c ${num(a)} ${num(b + r)} l ${[a, b + k, a + k, b, a + r, b].map(num).join(" ")} c h`;
};

/* ---------- comments ---------- */

const SUBTYPE: Record<CommentMark["kind"], string> = {
  highlight: "Highlight",
  underline: "Underline",
  strike: "StrikeOut",
  note: "Text",
  ink: "Ink",
  rect: "Square",
  ellipse: "Circle",
  line: "Line",
  arrow: "Line",
  stamp: "Stamp",
};
const noteBox = (at: Point, turn: number): Box => ({
  cx: at[0],
  cy: at[1],
  w: NOTE_SIZE,
  h: NOTE_SIZE,
  turn,
});
export const commentRect = (m: CommentMark): Rect => {
  if ("quads" in m) return grow(bounds(m.quads.flat()), 1);
  if (m.kind === "note") return boxRect(noteBox(m.at, m.turn));
  if (m.kind === "ink") return grow(bounds(m.strokes.flat()), m.width);
  if (m.kind === "stamp") return boxRect(m.box);
  return grow(bounds([m.from, m.to, ...(m.kind === "arrow" ? arrowHead(m) : [])]), m.width);
};

const drawComment = async (pen: Pen, m: CommentMark, book: FontBook) => {
  if (m.kind === "highlight") {
    pen.write(pen.state(1, "Multiply"), colorText(m.color));
    for (const [tl, tr, bl, br] of m.quads)
      pen.write(`${xy(tl)} m ${xy(tr)} l ${xy(br)} l ${xy(bl)} l h f`);
  } else if (m.kind === "underline" || m.kind === "strike") {
    for (const [tl, tr, bl, br] of m.quads) {
      const h = Math.hypot(tl[0] - bl[0], tl[1] - bl[1]),
        k = m.kind === "underline" ? 0.08 : 0.42;
      const mid = (a: Point, b: Point): Point => [
        b[0] + (a[0] - b[0]) * k,
        b[1] + (a[1] - b[1]) * k,
      ];
      pen.write(
        `${colorText(m.color, true)} ${num(Math.max(0.7, h * 0.07))} w ${xy(mid(tl, bl))} m ${xy(mid(tr, br))} l S`,
      );
    }
  } else if (m.kind === "ink") {
    pen.write(`${colorText(m.color, true)} ${num(m.width)} w 1 J 1 j`);
    for (const s of m.strokes) pen.write(`${strokePath(s)} S`);
  } else if (m.kind === "note") {
    pen.write(
      placed(
        boxMatrix(noteBox(m.at, m.turn)),
        `${colorText(m.color)} 0.15 G 0.8 w 1 j ${pathText(NOTE_PATH, NOTE_SIZE)} B 1.3 w 1 J ${pathText(NOTE_LINES, NOTE_SIZE)} S`,
      ),
    );
  } else if (m.kind === "stamp") {
    const { w, h } = m.box,
      face = textFace("sans", true, false),
      width = textWidth(m.label, face, 1),
      size = stampSize(w, h, width),
      font = await book.get("sans", true, false);
    pen.write(
      placed(
        boxMatrix(m.box),
        `${colorText(m.color, true)} ${num(h * 0.06)} w ${roundRect(w, h, h * 0.18, h * 0.03)} S ${colorText(m.color)} BT ${pen.font(font)} ${num(size)} Tf ${num((w - width * size) / 2)} ${num((h - size * 0.72) / 2)} Td <${font.encodeText(m.label).asString()}> Tj ET`,
      ),
    );
  } else if ("from" in m) {
    pen.write(`${colorText(m.color, true)} ${num(m.width)} w 1 J 1 j`);
    if (m.kind === "line" || m.kind === "arrow") {
      pen.write(`${xy(m.from)} m ${xy(m.to)} l S`);
      if (m.kind === "arrow") {
        const [a, b, c] = arrowHead(m);
        pen.write(`${xy(a)} m ${xy(b)} l ${xy(c)} l S`);
      }
    } else {
      const r = bounds([m.from, m.to]);
      const path =
        m.kind === "rect" ? `${[r.x, r.y, r.w, r.h].map(num).join(" ")} re` : ellipsePath(r);
      if (m.fill) pen.write(colorText(m.fill));
      pen.write(`0 j ${path} ${m.fill ? "B" : "S"}`);
    }
  }
};

const pdfDate = (ms: number) => PDFString.fromDate(new Date(ms));
const addComment = async (page: PDFPage, m: CommentMark, book: FontBook) => {
  const { doc: pdf } = page,
    ctx = pdf.context;
  const r = commentRect(m),
    box = [r.x, r.y, r.x + r.w, r.y + r.h];
  const resources = new Resources(pdf),
    pen = new PenClass(pdf, resources);
  await drawComment(pen, m, book);
  const ap = ctx.flateStream(pen.text, {
    Type: "XObject",
    Subtype: "Form",
    BBox: box,
    Group: { S: "Transparency" },
  });
  ap.dict.set(PDFName.of("Resources"), resources.dict);
  const n = Number.parseInt(m.color.slice(1), 16);
  const dict = ctx.obj({
    Type: "Annot",
    Subtype: SUBTYPE[m.kind],
    Rect: box,
    P: page.ref,
    F: 4,
    C: [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255],
    AP: { N: ctx.register(ap) },
  });
  const set = (k: string, v: Parameters<typeof dict.set>[1]) => dict.set(PDFName.of(k), v);
  set("NM", PDFString.of(m.id));
  set("T", PDFHexString.fromText(m.author));
  set("Contents", PDFHexString.fromText(m.note));
  set("CreationDate", pdfDate(m.made));
  set("M", pdfDate(m.changed));
  if ("quads" in m) set("QuadPoints", ctx.obj(m.quads.flat(2)));
  if (m.kind === "ink") set("InkList", ctx.obj(m.strokes.map((s) => s.flat())));
  if (m.kind === "line" || m.kind === "arrow") set("L", ctx.obj([...m.from, ...m.to]));
  if (m.kind === "arrow") set("LE", ctx.obj(["None", "OpenArrow"]));
  if ("width" in m) set("BS", ctx.obj({ W: m.width }));
  if ("fill" in m && m.fill) {
    const f = Number.parseInt(m.fill.slice(1), 16);
    set("IC", ctx.obj([(f >> 16) / 255, ((f >> 8) & 255) / 255, (f & 255) / 255]));
  }
  if (m.kind === "note") set("Name", ctx.obj("Comment"));
  dict.set(KEY, PDFHexString.fromText(JSON.stringify(m)));
  addAnnot(page, ctx.register(dict));
};
/** Adds to a list of the page's own, in case the list is shared with another page. */
const addAnnot = (page: PDFPage, ref: Parameters<PDFArray["push"]>[0]) => {
  const old = page.node.Annots(),
    list = PDFArray.withContext(page.doc.context);
  if (old) for (let i = 0; i < old.size(); i++) list.push(old.get(i));
  list.push(ref);
  page.node.set(PDFName.of("Annots"), list);
};

/* ---------- page content ---------- */

const isComment = (m: Mark): m is CommentMark => m.kind in SUBTYPE;

export const addMarks = async (
  page: PDFPage,
  marks: Mark[],
  book: FontBook,
  assets: (id: string) => Asset | undefined,
) => {
  const { doc: pdf } = page;
  // Fonts and pictures load first, because drawing itself cannot wait.
  const jobs: ((pen: Pen) => void)[] = [];
  for (const m of marks) {
    if (m.kind === "text") {
      const font = await book.get(m.family, m.bold, m.italic),
        face = textFace(m.family, m.bold, m.italic),
        lines = wrapText(m.text, m, m.box.w);
      jobs.push((pen) => {
        const body = lines.flatMap((line, i) => {
          if (!line) return [];
          const w = textWidth(line, face, m.size);
          const x =
            m.align === "center" ? (m.box.w - w) / 2 : m.align === "right" ? m.box.w - w : 0;
          const y = m.box.h - (i * LINE + BASE) * m.size;
          return [`1 0 0 1 ${num(x)} ${num(y)} Tm <${font.encodeText(line).asString()}> Tj`];
        });
        pen.write(
          placed(
            boxMatrix(m.box),
            `${colorText(m.color)} BT ${pen.font(font)} ${num(m.size)} Tf ${body.join(" ")} ET`,
          ),
        );
      });
    } else if (m.kind === "picture") {
      const a = assets(m.asset);
      if (!a) continue;
      const image = a.type === "png" ? await pdf.embedPng(a.bytes) : await pdf.embedJpg(a.bytes);
      jobs.push((pen) =>
        pen.write(
          placed(
            boxMatrix(m.box),
            `${num(m.box.w)} 0 0 ${num(m.box.h)} 0 0 cm ${pen.image(image)} Do`,
          ),
        ),
      );
    } else if (m.kind === "drawing")
      jobs.push((pen) =>
        pen.write(
          placed(
            boxMatrix(m.box),
            `${num(m.box.w / m.vw)} 0 0 ${num(m.box.h / m.vh)} 0 0 cm ${colorText(m.color)} ${colorText(m.color, true)} ${num(m.stroke)} w 1 J 1 j ${pathText(m.d, m.vh)} ${m.stroke ? "S" : "f"}`,
          ),
        ),
      );
  }
  drawOnTop(page, (pen) => {
    for (const job of jobs) job(pen);
  });
  for (const m of marks) if (isComment(m)) await addComment(page, m, book);
};

/** New questions for the reader to fill in. They turn into real form fields. */
export const addFields = async (pdf: PDFDocument, page: PDFPage, marks: Mark[], book: FontBook) => {
  const fields = marks.filter((m) => m.kind === "field");
  if (!fields.length) return;
  const form = pdf.getForm(),
    font = await book.get("sans", false, false);
  const taken = new Set(form.getFields().map((f) => f.getName()));
  for (const m of fields) {
    const base = m.name.trim().replace(/\./g, " ") || "Field";
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base} ${i}`;
    taken.add(name);
    const [a, b] = [boxMatrix(m.box), m.box];
    const place = {
      x: a[4],
      y: a[5],
      width: b.w,
      height: b.h,
      rotate: degrees(b.turn),
      borderWidth: 0.75,
      font,
    };
    if (m.type === "check") {
      const f = form.createCheckBox(name);
      if (m.required) f.enableRequired();
      f.addToPage(page, place);
    } else if (m.type === "choice") {
      const f = form.createDropdown(name);
      f.addOptions(m.options.length ? m.options : ["Yes", "No"]);
      if (m.required) f.enableRequired();
      f.addToPage(page, place);
    } else {
      const f = form.createTextField(name);
      if (m.multiline) f.enableMultiline();
      if (m.required) f.enableRequired();
      f.addToPage(page, place);
      f.setFontSize(m.multiline ? 11 : Math.max(4, Math.min(12, b.h * 0.65)));
    }
  }
};
