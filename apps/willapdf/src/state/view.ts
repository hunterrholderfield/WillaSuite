/** Where the window is in the document, and moving to somewhere else. */
import { apply, pageToView, shownSize } from "../model/geometry";
import type { Page, Point } from "../model/types";
import { get, pageById, set, type Zoom } from "./store";

/** Screen pixels per point at 100%. */
export const FULL = 96 / 72;
export const GAP = 18;
export const MIN_ZOOM = 0.1,
  MAX_ZOOM = 8;

interface Viewport {
  el: HTMLElement | null;
}
export const viewport: Viewport = { el: null };

export const layout = (pages: Page[], scale: number) => {
  const tops: number[] = [];
  let y = GAP,
    width = 0;
  for (const p of pages) {
    const s = shownSize(p.view, p.turn);
    tops.push(y);
    y += Math.round(s.h * scale) + GAP;
    width = Math.max(width, s.w * scale);
  }
  return { tops, height: y, width };
};
export const fitScale = (zoom: Zoom, pages: Page[], page: string, w: number, h: number): number => {
  if (typeof zoom === "number") return zoom * FULL;
  const p = pages.find((x) => x.id === page) ?? pages[0];
  if (!p) return FULL;
  const widest = Math.max(...pages.map((x) => shownSize(x.view, x.turn).w));
  const s = shownSize(p.view, p.turn);
  // Wide windows do not blow a page up beyond what is pleasant to read.
  const scale =
    zoom === "width"
      ? Math.min((w - 2 * GAP) / widest, FULL * 1.5)
      : Math.min((w - 2 * GAP) / s.w, (h - 2 * GAP) / s.h);
  return Math.max(MIN_ZOOM * FULL, scale);
};
/** Scrolls to a page, or to a place on it. */
export const goTo = (id: string, at?: Point) => {
  const { doc, scale, mode } = get(),
    i = doc.pages.findIndex((p) => p.id === id);
  if (i < 0) return;
  set(mode === "pages" ? { page: id, picked: [id] } : { page: id });
  const { el } = viewport;
  if (!el) return;
  const { tops } = layout(doc.pages, scale);
  const p = doc.pages[i];
  const y = at ? apply(pageToView(p.view, p.turn, scale), at)[1] - el.clientHeight / 3 : -GAP / 2;
  el.scrollTo({ top: tops[i] + Math.max(y, -GAP / 2) });
};
export const step = (by: number) => {
  const { doc, page } = get(),
    i = doc.pages.findIndex((p) => p.id === page),
    next = doc.pages[Math.min(doc.pages.length - 1, Math.max(0, i + by))];
  if (next) goTo(next.id);
};
export const setZoom = (zoom: Zoom) =>
  set({ zoom: typeof zoom === "number" ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) : zoom });
const STOPS = [
  0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8,
];
export const zoomStep = (by: 1 | -1) => {
  const now = get().scale / FULL;
  setZoom(
    by > 0
      ? (STOPS.find((s) => s > now * 1.01) ?? MAX_ZOOM)
      : (STOPS.findLast((s) => s < now * 0.99) ?? MIN_ZOOM),
  );
};
export const currentPage = () => pageById(get().page);
