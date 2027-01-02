/** Takes everything under a black box out of a page, so that nothing is left to find behind it. */
import { PDFDict, PDFName, type PDFPage } from "@cantoo/pdf-lib";
import { contains, grow, overlaps } from "../model/geometry";
import type { Rect } from "../model/types";
import { type Glyph, glyphRect, readContent, type Stream } from "./content";
import { annotKind, annotRect, dropWidgets, filterAnnots } from "./forms";
import { Dict, Name, num, type Patch } from "./tokens";
import { applyPatches, pageResources, Resources, setContent, withoutGlyphs } from "./writer";

const N = PDFName.of;
const SECRET = ["ActualText", "Alt", "E"];
const boxes = (rects: Rect[]) =>
  rects.map((r) => `q 0 g ${[r.x, r.y, r.w, r.h].map(num).join(" ")} re f Q`).join("\n");

/**
 * Removes letters and shapes under the boxes. Returns false when something there cannot be taken
 * apart, such as half of a photo. Then the page has to become a picture.
 */
export const redactContent = (page: PDFPage, rects: Rect[]): boolean => {
  const c = readContent(page);
  const hit = (r: Rect) => rects.some((b) => overlaps(r, b));
  const inside = (r: Rect) => rects.some((b) => contains(b, r, 0.5));
  if (c.unknownFonts || c.shades.length) return false;
  const patches = new Map<Stream, Patch[]>();
  const add = (s: Stream, p: Patch) => {
    const list = patches.get(s);
    if (list) list.push(p);
    else patches.set(s, [p]);
  };
  for (const i of c.images) {
    if (!hit(i.rect)) continue;
    if (!inside(i.rect)) return false;
    add(i.stream, { start: i.op.start, end: i.op.end, text: "" });
  }
  for (const p of c.paths) {
    if (!hit(grow(p.rect, 0.1))) continue;
    if (inside(p.rect)) {
      if (p.clip) return false;
      add(p.stream, { start: p.start, end: p.end, text: "" });
    } else if (!p.plain) return false;
  }
  const removed = new Set<Glyph>();
  for (const g of c.glyphs) {
    const r = glyphRect(g);
    // A little less than the letter, so that the line below is not touched.
    if (hit({ x: r.x + r.w * 0.08, y: r.y + r.h * 0.12, w: r.w * 0.84, h: r.h * 0.76 }))
      removed.add(g);
  }
  for (const [s, list] of withoutGlyphs(c.glyphs, removed)) for (const p of list) add(s, p);
  // Pages can repeat their words in tags for screen readers.
  for (const { stream, op } of c.tagged) {
    const props = op.args[1];
    let secret = false;
    if (props instanceof Dict) secret = SECRET.some((k) => props.map.has(k));
    else if (props instanceof Name) {
      const group = stream.resources?.lookup(N("Properties"));
      const d = group instanceof PDFDict ? group.lookup(N(props.name)) : undefined;
      secret = d instanceof PDFDict && SECRET.some((k) => d.has(N(k)));
    }
    if (secret)
      add(stream, { start: op.start, end: op.end, text: op.op === "BDC" ? "/Span BMC" : "" });
  }
  const resources = pageResources(page);
  const base = applyPatches(page.doc, c.streams, patches, resources);
  const properties = resources.dict.lookup(N("Properties"));
  if (properties instanceof PDFDict) {
    const clean = properties.clone();
    for (const [k, v] of clean.entries()) {
      const d = page.doc.context.lookup(v);
      if (d instanceof PDFDict && SECRET.some((s) => d.has(N(s)))) clean.delete(k);
    }
    resources.dict.set(N("Properties"), clean);
  }
  setContent(page, base, boxes(rects), resources);
  return true;
};

/** Comments, links and form answers that touch a box go with it. */
export const redactAnnots = (page: PDFPage, rects: Rect[]) => {
  const gone = filterAnnots(page, (d) => {
    const r = annotRect(d);
    return !r || !rects.some((b) => overlaps(r, b));
  });
  // Notes that belong to a comment that is gone.
  filterAnnots(page, (d) => {
    const parent = d.lookup(N("Parent")) ?? d.lookup(N("IRT"));
    return !(parent instanceof PDFDict && gone.includes(parent));
  });
  dropWidgets(
    page.doc,
    gone.filter((d) => annotKind(d) === "Widget"),
  );
  for (const k of ["Thumb", "PieceInfo", "Metadata"]) page.node.delete(N(k));
};

/** Replaces all content of a page with a picture of it, and draws the boxes over that. */
export const becomePicture = async (page: PDFPage, jpeg: Uint8Array, view: Rect, rects: Rect[]) => {
  const image = await page.doc.embedJpg(jpeg);
  const resources = new Resources(page.doc);
  const name = resources.name("XObject", image.ref);
  setContent(
    page,
    new Uint8Array(),
    `q ${num(view.w)} 0 0 ${num(view.h)} ${num(view.x)} ${num(view.y)} cm /${name} Do Q\n${boxes(rects)}`,
    resources,
  );
};
