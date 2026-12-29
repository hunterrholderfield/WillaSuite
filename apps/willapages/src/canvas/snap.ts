import { columnEdges, marginBox } from "../model/doc";
import { itemBounds } from "../model/geometry";
import type { Id, Pt, Rect } from "../model/types";
import { drawList } from "../render/outline";
import { get } from "../state/store";
import { type Place, placeOf, places, px, type SnapLine, toWorld } from "./live";

export interface Target {
  pos: number;
  /** The stretch the thing to line up with covers in the other direction. */
  from: number;
  to: number;
}
export interface Targets {
  x: Target[];
  y: Target[];
}
export const NOTHING: Targets = { x: [], y: [] };
const REACH = 6;

const addPage = (t: Targets, p: Place, skip: Set<Id>, moving: boolean) => {
  const { doc, guides } = get(),
    { w, h, bleed: b } = doc.setup;
  const x = (at: number) => t.x.push({ pos: p.x + at, from: p.y, to: p.y + h });
  const y = (at: number) => t.y.push({ pos: p.y + at, from: p.x, to: p.x + w });
  for (const g of doc.pages.find((q) => q.id === p.id)?.guides ?? [])
    if (guides) (g.axis === "x" ? x : y)(g.pos);
  const m = marginBox(doc, p.id);
  for (const at of [0, w / 2, w, ...columnEdges(doc, p.id).flat()]) x(at);
  for (const at of [0, h / 2, h, m.y, m.y + m.h]) y(at);
  if (b)
    for (const at of [-b, w + b]) {
      x(at);
      y(at === -b ? at : h + b);
    }
  for (const d of drawList(doc, p.id)) {
    if (d.surface !== p.id || (moving && skip.has(d.item.id))) continue;
    const r = itemBounds(d.item);
    r.x += p.x;
    r.y += p.y;
    for (const at of [r.x, r.x + r.w / 2, r.x + r.w])
      t.x.push({ pos: at, from: r.y, to: r.y + r.h });
    for (const at of [r.y, r.y + r.h / 2, r.y + r.h])
      t.y.push({ pos: at, from: r.x, to: r.x + r.w });
  }
};
/** Everything on the visible pages that a drag can line up with, without what is dragged itself. */
export const snapTargets = (exclude: Id[] = []): Targets => {
  const { snap, doc, viewport } = get();
  if (!snap) return NOTHING;
  const t: Targets = { x: [], y: [] },
    skip = new Set(exclude);
  const a = toWorld({ x: 0, y: 0 }),
    b = toWorld({ x: viewport.w, y: viewport.h });
  for (const p of places())
    if (p.x < b.x && p.y < b.y && p.x + doc.setup.w > a.x && p.y + doc.setup.h > a.y)
      addPage(t, p, skip, true);
  return t;
};
export const placeTargets = (surface: Id): Targets => {
  const t: Targets = { x: [], y: [] };
  if (get().snap) addPage(t, placeOf(surface), new Set(), false);
  return t;
};

/** How far to move so that one of the values lands on a target. */
export const nearest = (values: number[], targets: Target[], reach: number): number | null => {
  let best: number | null = null;
  for (const v of values)
    for (const t of targets) {
      const d = t.pos - v;
      if (Math.abs(d) <= reach && (best === null || Math.abs(d) < Math.abs(best) - 1e-6)) best = d;
    }
  return best;
};
/** Lines for every edge or center that is exactly on a target now. */
export const linesFor = (r: Rect, t: Targets, xs?: number[], ys?: number[]): SnapLine[] => {
  const out: SnapLine[] = [];
  const add = (axis: "x" | "y", values: number[], from: number, to: number) => {
    for (const v of new Set(values)) {
      const on = t[axis].filter((q) => Math.abs(q.pos - v) < 0.01);
      if (on.length)
        out.push({
          axis,
          pos: v,
          from: Math.min(from, ...on.map((q) => q.from)),
          to: Math.max(to, ...on.map((q) => q.to)),
        });
    }
  };
  add("x", xs ?? [r.x, r.x + r.w / 2, r.x + r.w], r.y, r.y + r.h);
  add("y", ys ?? [r.y, r.y + r.h / 2, r.y + r.h], r.x, r.x + r.w);
  return out;
};
export const snapBox = (r: Rect, t: Targets): Pt => ({
  x: nearest([r.x, r.x + r.w / 2, r.x + r.w], t.x, px(REACH)) ?? 0,
  y: nearest([r.y, r.y + r.h / 2, r.y + r.h], t.y, px(REACH)) ?? 0,
});
export const snapPoint = (p: Pt, t: Targets): Pt => ({
  x: p.x + (nearest([p.x], t.x, px(REACH)) ?? 0),
  y: p.y + (nearest([p.y], t.y, px(REACH)) ?? 0),
});
