/** Turns selected words into marks. */
import { apply, invert, pageToView } from "../model/geometry";
import type { Markup, Page, Point } from "../model/types";
import { addMark, editPage, fresh, get, pageById } from "../state/store";

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}
const textRects = (layer: Element, range: Range): Box[] => {
  const out: Box[] = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!range.intersectsNode(n)) continue;
    const part = document.createRange();
    part.selectNodeContents(n);
    if (n === range.startContainer) part.setStart(n, range.startOffset);
    if (n === range.endContainer) part.setEnd(n, range.endOffset);
    if (part.collapsed || !part.toString().trim()) continue;
    for (const r of part.getClientRects())
      if (r.width > 0.5) out.push({ l: r.left, t: r.top, r: r.right, b: r.bottom });
  }
  return out;
};
/** One box per line of text. */
export const mergeLines = (boxes: Box[], upright: boolean): Box[] => {
  const out: Box[] = [];
  for (const b of boxes) {
    const last = out.find((o) => {
      const [a0, a1, b0, b1] = upright ? [o.t, o.b, b.t, b.b] : [o.l, o.r, b.l, b.r];
      const [c0, c1, d0, d1] = upright ? [o.l, o.r, b.l, b.r] : [o.t, o.b, b.t, b.b];
      const size = Math.min(a1 - a0, b1 - b0);
      return (
        Math.min(a1, b1) - Math.max(a0, b0) > size * 0.5 &&
        Math.max(c0, d0) - Math.min(c1, d1) < size * 1.5
      );
    });
    if (last) {
      last.l = Math.min(last.l, b.l);
      last.t = Math.min(last.t, b.t);
      last.r = Math.max(last.r, b.r);
      last.b = Math.max(last.b, b.b);
    } else out.push({ ...b });
  }
  return out;
};
export const rangeBoxes = (layer: Element, range: Range, turned: boolean) =>
  mergeLines(textRects(layer, range), !turned);

export interface Selected {
  page: Page;
  quads: Markup["quads"];
  quote: string;
  /** On the screen, for placing the small bar. */
  box: DOMRect;
}
export const selectedText = (): Selected[] => {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return [];
  const range = sel.getRangeAt(0),
    { scale } = get();
  const out: Selected[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(".sheet[data-page]")) {
    const layer = el.querySelector(".textLayer"),
      page = pageById(el.dataset.page ?? "");
    if (!layer || !page || !range.intersectsNode(layer)) continue;
    const home = el.getBoundingClientRect(),
      back = invert(pageToView(page.view, page.turn, scale));
    const boxes = rangeBoxes(layer, range, false);
    if (!boxes.length) continue;
    const at = (x: number, y: number): Point => apply(back, [x - home.left, y - home.top]);
    out.push({
      page,
      quads: boxes.map((b) => [at(b.l, b.t), at(b.r, b.t), at(b.l, b.b), at(b.r, b.b)]),
      quote: sel.toString().replace(/\s+/g, " ").trim(),
      box: new DOMRect(
        Math.min(...boxes.map((b) => b.l)),
        Math.min(...boxes.map((b) => b.t)),
        Math.max(...boxes.map((b) => b.r)) - Math.min(...boxes.map((b) => b.l)),
        Math.max(...boxes.map((b) => b.b)) - Math.min(...boxes.map((b) => b.t)),
      ),
    });
  }
  return out;
};
export const markSelection = (kind: Markup["kind"]): boolean => {
  const parts = selectedText(),
    { prefs } = get();
  if (!parts.length) return false;
  for (const s of parts) {
    const mark: Markup = {
      ...fresh(),
      kind,
      quads: s.quads,
      quote: s.quote,
      color: prefs.colors[kind],
      author: prefs.author,
      note: "",
    };
    addMark(s.page.id, mark, false);
  }
  window.getSelection()?.removeAllRanges();
  return true;
};
/** Blacks out the selected words. */
export const redactSelection = (): boolean => {
  const parts = selectedText();
  for (const s of parts)
    editPage(s.page.id, (p) => ({
      ...p,
      marks: [
        ...p.marks,
        ...s.quads.map((q) => {
          const xs = q.map((c) => c[0]),
            ys = q.map((c) => c[1]);
          const [x, y] = [Math.min(...xs), Math.min(...ys)];
          return {
            ...fresh(),
            kind: "redact" as const,
            rect: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y },
          };
        }),
      ],
    }));
  if (parts.length) window.getSelection()?.removeAllRanges();
  return parts.length > 0;
};
