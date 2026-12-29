import { cellBox, inOrder, isLocked, surfaceById } from "../model/doc";
import { toLocal } from "../model/geometry";
import type { Id, Item, Pt, TableItem } from "../model/types";
import { drawList, flatOutline } from "../render/outline";
import { get } from "../state/store";
import { pageAt, placeOf, places, px } from "./live";

const inside = (poly: Pt[], p: Pt) => {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
};
const distance = (poly: Pt[], p: Pt) => {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1],
      dx = poly[i].x - a.x,
      dy = poly[i].y - a.y;
    const t = Math.max(
      0,
      Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)),
    );
    best = Math.min(best, Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y));
  }
  return best;
};
/** Whether a click at a place on the page touches an item. Shapes without a fill only count at their edge. */
export const touches = (item: Item, p: Pt, slack: number): boolean => {
  const q = toLocal(item, p),
    poly = flatOutline(item);
  const hollow = item.type === "line" || (item.type === "shape" && !item.fill);
  if (!hollow && inside(poly, q)) return true;
  return distance(poly, q) <= slack + (item.stroke?.width ?? 0) / 2;
};

export interface Hit {
  item: Item;
  surface: Id;
}
/** Items under a place on the pasteboard that can be selected, topmost first. */
export const itemsAt = (p: Pt): Hit[] => {
  const { doc } = get(),
    out: Hit[] = [];
  const first = pageAt(p);
  const look = (id: Id) => {
    const at = placeOf(id),
      local = { x: p.x - at.x, y: p.y - at.y };
    for (const item of inOrder(doc, surfaceById(doc, id)?.items ?? []).reverse())
      if (!isLocked(doc, item) && touches(item, local, px(4))) out.push({ item, surface: id });
  };
  if (first) look(first.id);
  for (const q of places()) if (q !== first) look(q.id);
  if (!first) return out;
  // On the page itself the drawing order counts, also for what reaches over from the facing page.
  const order = new Map(drawList(doc, first.id).map((d, i) => [d.item.id, i]));
  return out
    .filter((h) => order.has(h.item.id))
    .sort((a, b) => (order.get(b.item.id) ?? 0) - (order.get(a.item.id) ?? 0));
};
/** The base item shown under a place, topmost first. */
export const baseItemAt = (p: Pt): Hit | null => {
  const at = pageAt(p);
  if (!at) return null;
  const local = { x: p.x - at.x, y: p.y - at.y };
  const d = drawList(get().doc, at.id)
    .filter((q) => q.base && q.surface === at.id && touches(q.item, local, px(4)))
    .at(-1);
  return d ? { item: d.item, surface: at.id } : null;
};

/** The row and column under a place in the table's own coordinates, clamped to the table. */
export const cellAt = (t: TableItem, p: Pt): { row: number; col: number } => {
  const find = (sizes: number[], at: number) => {
    let sum = 0;
    const i = sizes.findIndex((s) => {
      sum += s;
      return at < sum;
    });
    return i < 0 ? sizes.length - 1 : i;
  };
  return { row: find(t.rows, p.y), col: find(t.cols, p.x) };
};
/** The inner border of a table near a place, to drag. */
export const tableEdgeAt = (
  t: TableItem,
  p: Pt,
  slack: number,
): { axis: "x" | "y"; index: number } | null => {
  if (p.x < -slack || p.y < -slack || p.x > t.w + slack || p.y > t.h + slack) return null;
  for (let i = 1; i < t.cols.length; i++)
    if (Math.abs(cellBox(t, 0, i).x - p.x) <= slack) return { axis: "x", index: i };
  for (let i = 1; i < t.rows.length; i++)
    if (Math.abs(cellBox(t, i, 0).y - p.y) <= slack) return { axis: "y", index: i };
  return null;
};
