/** What the work area shows for a moment only, and where things are on it. */
import { spreads } from "../model/doc";
import { contains } from "../model/geometry";
import type { Doc, Id, Item, Pt, Rect, Unit } from "../model/types";
import { get } from "../state/store";

/** A line showing what a drag lined up with, on the pasteboard. */
export interface SnapLine {
  axis: "x" | "y";
  pos: number;
  from: number;
  to: number;
}
export const live = {
  hover: null as Id | null,
  /** For a hovered base item: the page it is seen on. */
  hoverOn: null as Id | null,
  snapLines: [] as SnapLine[],
  marquee: null as Rect | null,
  /** Size or position next to the pointer. */
  readout: null as string | null,
  pointer: { x: 0, y: 0 } as Pt,
  /** The part of the story that an input method is still composing. */
  composing: null as [number, number] | null,
};
let draw = () => {};
export const onRedraw = (fn: () => void) => {
  draw = fn;
};
/** Paints the overlay again on the next frame. */
export const redraw = () => draw();
export const setLive = (to: Partial<typeof live>) => {
  Object.assign(live, to);
  draw();
};

export const toWorld = (s: Pt): Pt => {
  const v = get().view;
  return { x: (s.x - v.x) / v.z, y: (s.y - v.y) / v.z };
};
export const toScreen = (p: Pt): Pt => {
  const v = get().view;
  return { x: p.x * v.z + v.x, y: p.y * v.z + v.y };
};
/** Pixels on screen as points. */
export const px = (n: number) => n / get().view.z;

export interface Place {
  id: Id;
  x: number;
  y: number;
}
let memo: { doc: Doc; base: Id | null; list: Place[] } | null = null;
/** Every page on the pasteboard now. */
export const places = (): Place[] => {
  const { doc, base } = get();
  if (memo?.doc !== doc || memo.base !== base)
    memo = { doc, base, list: spreads(doc, base).flatMap((s) => s.pages) };
  return memo.list;
};
export const placeOf = (surface: Id): Place =>
  places().find((p) => p.id === surface) ?? { id: surface, x: 0, y: 0 };
export const pageRect = (p: Place): Rect => {
  const { w, h } = get().doc.setup;
  return { x: p.x, y: p.y, w, h };
};
/** The page at a place on the pasteboard. */
export const pageAt = (p: Pt): Place | null =>
  places().find((q) => contains(pageRect(q), p)) ?? null;
/** The page at a place, or the nearest one on screen height when it is beside the pages. */
export const pageNear = (p: Pt): Place => {
  const far = (q: Place) => {
    const r = pageRect(q);
    return Math.hypot(
      Math.max(r.x - p.x, 0, p.x - r.x - r.w),
      Math.max(r.y - p.y, 0, p.y - r.y - r.h),
    );
  };
  return places().reduce((a, b) => (far(b) < far(a) ? b : a));
};
/** An item with its place on the pasteboard instead of on its page. */
export const onBoard = <T extends Item>(item: T, at: Pt): T => ({
  ...item,
  x: item.x + at.x,
  y: item.y + at.y,
});

export const UNIT: Record<Unit, number> = { mm: 72 / 25.4, in: 72, pt: 1 };
/** A length for reading, in the unit of the document. */
export const showLength = (points: number) => {
  const { unit } = get().doc.setup;
  const v = points / UNIT[unit];
  const text = v.toFixed(unit === "in" ? 3 : 1).replace(/\.?0+$/, "");
  return text === "-0" ? "0" : text;
};
export const showSize = (w: number, h: number) =>
  `${showLength(w)} × ${showLength(h)} ${get().doc.setup.unit}`;
