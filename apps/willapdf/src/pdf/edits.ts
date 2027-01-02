/** Applies changes to the text and pictures a page came with. */
import type { PDFFont, PDFPage } from "@cantoo/pdf-lib";
import { contains, invert, mul } from "../model/geometry";
import type { BlockEdit, Family, ImageEdit, Matrix, Rect } from "../model/types";
import { type Block, findBlocks, type Look, type Measure, type SetLine, setBlock } from "./blocks";
import { type Content, type Glyph, type ImageObject, readContent, type Stream } from "./content";
import { charWidth, type FontBook, hasChar, textFace } from "./fontFiles";
import { num, type Patch } from "./tokens";
import {
  applyPatches,
  colorText,
  matrixText,
  Pen,
  pageResources,
  setContent,
  withoutGlyphs,
} from "./writer";

const usesOwnFont = (l: Look) =>
  !l.standIn && l.family === undefined && l.bold === undefined && l.italic === undefined;
/** Which of the app's fonts stands in for the one in the file. */
export const standIn = (l: Look): { family: Family; bold: boolean; italic: boolean } => ({
  family: l.family ?? l.style.font.family,
  bold: l.bold ?? l.style.font.bold,
  italic: l.italic ?? l.style.font.italic,
});
const stretchOf = (l: Look) => l.style.stretch * Math.hypot(l.style.m[0], l.style.m[1]);

export const measure: Measure = (ch, l) => {
  const { font, size, spacing, wordSpacing } = l.style;
  const extra = spacing + (ch === " " ? wordSpacing : 0);
  const code = usesOwnFont(l) ? font.encode(ch) : undefined;
  let w: number;
  if (code !== undefined) w = font.width(code);
  else if (ch === " " && usesOwnFont(l)) w = 0.27;
  else {
    const s = standIn(l);
    w = charWidth(textFace(s.family, s.bold, s.italic), ch === "\ufffd" ? " " : ch);
  }
  return Math.abs((w * size + extra) * l.scale * stretchOf(l));
};

/** Letters that no font at hand can write, out of the ones that were typed. */
export const missingLetters = (b: Block, text: string) => {
  const { font } = b.lines[0].chars[0].style;
  const face = textFace(font.family, font.bold, font.italic);
  return [...new Set([...text])].filter(
    (ch) => ch.trim() && ch !== "\ufffd" && font.encode(ch) === undefined && !hasChar(face, ch),
  );
};
/** Whether typed letters are missing from the font in the file, so that a similar one is used. */
export const needsStandIn = (b: Block, text: string) => {
  const old = new Set(b.lines.flatMap((l) => l.chars.map((c) => c.ch)));
  const { font } = b.lines[0].chars[0].style;
  return [...text].some((ch) => ch.trim() && !old.has(ch) && font.encode(ch) === undefined);
};

const drawLine = (
  pen: Pen,
  line: SetLine,
  dir: readonly number[],
  up: readonly number[],
  root: Stream,
  fonts: Map<string, PDFFont>,
) => {
  let u = 0,
    i = 0;
  const { chars } = line;
  while (i < chars.length) {
    const first = chars[i],
      { look } = first,
      { style } = look;
    const run = [first];
    while (
      i + run.length < chars.length &&
      chars[i + run.length].look.style === style &&
      chars[i + run.length].look.standIn === look.standIn &&
      Math.abs(chars[i + run.length].rise - first.rise) < 0.05
    )
      run.push(chars[i + run.length]);
    const own = usesOwnFont(look);
    const alt = own ? null : standIn(look);
    const face = alt && textFace(alt.family, alt.bold, alt.italic);
    const altFont = alt && fonts.get(`${alt.family}${alt.bold}${alt.italic}`);
    const size = style.size * look.scale;
    const unit = (size * stretchOf(look)) / 1000;
    let array = "",
      shift = 0;
    const from = u;
    for (const c of run) {
      const blank = c.ch === " " || c.ch === "\u00a0";
      let natural = 0,
        code = "";
      if (own) {
        const n = c.glyph ? c.glyph.code : style.font.encode(c.ch);
        if (n !== undefined) {
          code = style.font.hex(n);
          natural = style.font.width(n) * 1000 * unit;
        }
      } else if (face && altFont && !(blank && !hasChar(face, " "))) {
        const ch = c.ch === "\ufffd" ? " " : c.ch.normalize("NFKC");
        code = altFont.encodeText(ch).asString();
        natural = [...ch].reduce((w, x) => w + charWidth(face, x), 0) * 1000 * unit;
      }
      if (code) {
        if (Math.abs(shift) > 1e-4) array += `${num(-shift / unit)} `;
        array += `<${code}> `;
        shift = 0;
      }
      shift += c.advance - natural;
      u += c.advance;
    }
    const at = [0, 1].map((k) => line.at[k] + dir[k] * from + up[k] * first.rise);
    // Color names inside a form mean nothing on the page itself.
    const plain = style.stream === root ? style.paint : colorText(style.color ?? "#000000");
    const color = look.color ? colorText(look.color) : plain;
    const name = pen.font(own ? style.fontObject : (altFont as PDFFont));
    pen.write(
      `q ${style.opacity < 1 ? pen.state(style.opacity) : ""} ${color} BT ${name} ${num(size)} Tf 0 Tc 0 Tw 0 Ts ${num(style.stretch * 100)} Tz ${style.mode === 2 ? 0 : style.mode} Tr ${matrixText([...style.m, ...at])} Tm [${array}] TJ ET Q`,
    );
    i += run.length;
  }
};

export const hasEdits = (p: { blocks: object; images: object }) =>
  Object.keys(p.blocks).length > 0 || Object.keys(p.images).length > 0;

/** From where the picture is to where it goes. */
export const moveRect = (from: Rect, to: Rect): Matrix => {
  const sx = to.w / (from.w || 1),
    sy = to.h / (from.h || 1);
  return [sx, 0, 0, sy, to.x - from.x * sx, to.y - from.y * sy];
};

export const applyEdits = async (
  page: PDFPage,
  edits: { blocks: Record<number, BlockEdit>; images: Record<number, ImageEdit> },
  book: FontBook,
  view: Rect,
) => {
  if (!hasEdits(edits)) return;
  const content: Content = readContent(page);
  const resources = pageResources(page),
    pen = new Pen(page.doc, resources);
  const patches = new Map<Stream, Patch[]>();
  const add = (s: Stream, p: Patch) => {
    const list = patches.get(s);
    if (list) list.push(p);
    else patches.set(s, [p]);
  };

  for (const [id, e] of Object.entries(edits.images)) {
    const img: ImageObject | undefined = content.images[Number(id)];
    if (!img) continue;
    if (e.gone) add(img.stream, { start: img.op.start, end: img.op.end, text: "" });
    else if (e.to) {
      const { to } = e,
        m = mul(img.m, moveRect(img.rect, to)),
        hasRoom = (clip: Rect | null) => !clip || contains(clip, to, 1);
      const wider =
        img.ref && !hasRoom(img.clip) ? img.outside.find((o) => hasRoom(o.clip)) : undefined;
      const draw = (at: Matrix) =>
        img.ref
          ? `q ${img.opacity < 1 ? pen.state(img.opacity) : ""} ${matrixText(at)} cm ${pen.image(img.ref)} Do Q `
          : "";
      if (!img.ref || hasRoom(img.clip)) {
        // Where it was, so that what lies on top of it stays on top.
        const local = mul(m, invert(img.m));
        add(img.stream, {
          start: img.op.start,
          end: img.op.start,
          text: `q ${matrixText(local)} cm `,
        });
        add(img.stream, { start: img.op.end, end: img.op.end, text: " Q" });
      } else {
        add(img.stream, { start: img.op.start, end: img.op.end, text: "" });
        if (wider)
          add(img.stream, {
            start: wider.at,
            end: wider.at,
            text: draw(mul(m, invert(wider.ctm))),
          });
        else pen.write(draw(m));
      }
    }
  }

  const ids = Object.keys(edits.blocks).map(Number);
  if (ids.length) {
    const blocks = new Map(findBlocks(content, view).map((b) => [b.id, b]));
    const removed = new Set<Glyph>();
    const fonts = new Map<string, PDFFont>();
    for (const id of ids) {
      const b = blocks.get(id);
      if (!b) continue;
      const set = setBlock(b, edits.blocks[id], measure);
      for (const g of set.removed) removed.add(g);
      for (const l of set.lines)
        for (const c of l.chars) {
          const s = standIn(c.look),
            key = `${s.family}${s.bold}${s.italic}`;
          if (c.glyph && usesOwnFont(c.look)) continue;
          if (!fonts.has(key)) fonts.set(key, await book.get(s.family, s.bold, s.italic));
        }
      const side = [-b.dir[1], b.dir[0]];
      const up = side[0] * b.up[0] + side[1] * b.up[1] > 0 ? side : [-side[0], -side[1]];
      for (const l of set.lines) drawLine(pen, l, b.dir, up, content.streams[0], fonts);
    }
    for (const [s, list] of withoutGlyphs(content.glyphs, removed)) for (const p of list) add(s, p);
  }
  const base = applyPatches(page.doc, content.streams, patches, resources);
  setContent(page, base, pen.text, resources);
};
