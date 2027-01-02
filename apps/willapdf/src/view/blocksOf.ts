/** The paragraphs and pictures that a page came with, for the Edit tool. */
import { bounds } from "../model/geometry";
import type { BlockEdit, Page, Point, Rect } from "../model/types";
import { type Block, blockText, findBlocks, setBlock } from "../pdf/blocks";
import { type ImageObject, readContent } from "../pdf/content";
import { measure } from "../pdf/edits";
import { source } from "./sources";

export interface PageContent {
  blocks: Block[];
  images: ImageObject[];
}
const cache = new Map<string, PageContent>();
export const contentOf = (p: Page): PageContent => {
  const lib = p.src ? source(p.src).lib : null;
  if (!p.src || !lib) return { blocks: [], images: [] };
  const key = `${p.src}/${p.index}`;
  let c = cache.get(key);
  if (!c) {
    const read = readContent(lib.getPage(p.index));
    c = { blocks: findBlocks(read, p.view).filter((b) => b.editable), images: read.images };
    if (cache.size > 40) cache.delete(cache.keys().next().value as string);
    cache.set(key, c);
  }
  return c;
};
export const textNow = (b: Block, e: BlockEdit | undefined) => e?.text ?? blockText(b);
/** Where a paragraph is after its change. Null when it was deleted. */
export const blockRect = (b: Block, e: BlockEdit | undefined): Rect | null => {
  if (!e) return b.rect;
  if (e.text !== undefined && !e.text.trim()) return null;
  const set = setBlock(b, e, measure);
  if (!set.lines.length) return b.rect;
  const gone = new Set(set.removed),
    size = e.size ?? b.size,
    points: Point[] = [];
  const add = (at: Point, w: number, s: number) => {
    for (const u of [0, w])
      for (const v of [-0.22, 0.78])
        points.push([
          at[0] + b.dir[0] * u + b.up[0] * v * s,
          at[1] + b.dir[1] * u + b.up[1] * v * s,
        ]);
  };
  for (const l of set.lines)
    add(
      l.at,
      l.chars.reduce((w, c) => w + c.advance, 0),
      size,
    );
  for (const l of b.lines) {
    const g = l.chars.find((c) => c.glyph)?.glyph;
    if (g && !gone.has(g)) add(g.at, l.u1 - l.u0, b.size);
  }
  return bounds(points);
};
export const imageRect = (p: Page, i: ImageObject): Rect | null => {
  const e = p.images[i.i];
  return e?.gone ? null : (e?.to ?? i.rect);
};
