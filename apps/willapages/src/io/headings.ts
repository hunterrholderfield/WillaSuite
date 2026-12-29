import { containers, surfaceById } from "../model/doc";
import { paraStart } from "../model/story";
import type { Doc, Id, Para } from "../model/types";
import { CH } from "../model/types";
import { layoutStory } from "../text/layout";

export interface Heading {
  story: Id;
  text: string;
  level: number;
  /** Page id. */
  page: Id;
  /** Top of its first line on the page. */
  y: number;
}

const SPECIAL = new RegExp(`[${CH.line}${CH.column}${CH.frame}\\s]+`, "g");
/** The words of a paragraph in one line, without breaks and page number marks. */
export const plainText = (p: Para) =>
  p.runs
    .map((r) => r.text)
    .join("")
    .replace(new RegExp(`[${CH.pageNumber}${CH.pageCount}]`, "g"), "")
    .replace(SPECIAL, " ")
    .trim();

/** Paragraphs whose style has a level, in reading order. Those that do not fit on a page are left out. */
export const headings = (doc: Doc): Heading[] => {
  const level = new Map(doc.paraStyles.map((s) => [s.id, s.level]));
  const pageAt = new Map(doc.pages.map((p, i) => [p.id, i]));
  const found: (Heading & { index: number; x: number; first: number })[] = [];
  for (const story of Object.values(doc.stories)) {
    if (!story.paras.some((p) => level.get(p.style))) continue;
    const boxes = new Map(containers(doc, story.id).map((c) => [c.key, c]));
    const layout = layoutStory(doc, story.id);
    /** Headings of one story on one page stay together, placed by the first of them. */
    const firstOn = new Map<Id, number>();
    story.paras.forEach((p, i) => {
      const l = level.get(p.style),
        text = plainText(p);
      if (!l || !text) return;
      const start = paraStart(story, i);
      for (const f of layout.frames) {
        const line = f.lines.find((n) => n.para === i && n.start >= start);
        const box = boxes.get(f.key);
        if (!line || !box) continue;
        const index = pageAt.get(box.surface);
        const item = box.item;
        const hidden = item.hidden || doc.layers.find((y) => y.id === item.layer)?.hidden;
        if (index === undefined || hidden || !surfaceById(doc, box.surface)) return;
        const y = item.y + line.top;
        if (!firstOn.has(box.surface)) firstOn.set(box.surface, y);
        found.push({
          story: story.id,
          text,
          level: l,
          page: box.surface,
          y,
          index,
          x: item.x,
          first: firstOn.get(box.surface) as number,
        });
        return;
      }
    });
  }
  return found
    .map((h, i) => ({ h, i }))
    .sort((a, b) => a.h.index - b.h.index || a.h.first - b.h.first || a.h.x - b.h.x || a.i - b.i)
    .map(({ h: { story, text, level, page, y } }) => ({ story, text, level, page, y }));
};
