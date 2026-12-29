/** What only the panels need to know. Nothing here belongs to the document. */
import { create } from "zustand";
import { findItem, spreads, surfaceOf } from "../model/doc";
import { itemBounds } from "../model/geometry";
import type { Id, Item, Rect } from "../model/types";
import { get, goToPage, select, set, useStore } from "../state/store";

export type Tab = "styles" | "colors" | "layers" | "checks";
export interface Issue {
  id: string;
  level: "error" | "warning";
  text: string;
  hint: string;
  surface: Id;
  item: Id | null;
}
export interface Local {
  /** The welcome screen is showing. */
  start: boolean;
  pages: boolean;
  tab: Tab;
  /** The style open for editing in the Styles tab. */
  style: { kind: "para" | "char"; id: Id } | null;
  swatch: Id | null;
  /** Pages picked in the Pages panel. */
  picked: Id[];
  /** The page to return to after editing a base page. */
  last: Id | null;
  /** Panel sections that were opened or closed by hand. */
  folds: Record<string, boolean>;
  issues: Issue[];
  /** Preset the New dialog starts with. */
  preset: string;
  characters: boolean;
}

const KEY = "willapages.panels";
const kept = (): Partial<Local> => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      ...(typeof v.pages === "boolean" ? { pages: v.pages } : {}),
      ...(v.folds && typeof v.folds === "object" ? { folds: v.folds } : {}),
    };
  } catch {
    return {};
  }
};

export const useLocal = create<Local>()(() => ({
  start: false,
  pages: window.innerWidth >= 1100,
  tab: "styles",
  style: null,
  swatch: null,
  picked: [],
  last: null,
  folds: {},
  issues: [],
  preset: "A4",
  characters: false,
  ...kept(),
}));
export const local = useLocal.getState;
export const setLocal = useLocal.setState;

useLocal.subscribe((s, old) => {
  if (s.pages === old.pages && s.folds === old.folds) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ pages: s.pages, folds: s.folds }));
  } catch {
    /* storage is off */
  }
});
useStore.subscribe((s, old) => {
  if (s.page !== old.page && !s.page.includes("/")) setLocal({ last: s.page });
});

/** Leaves base page editing, back to the page that was open before. */
export const leaveBase = () => {
  const { doc } = get(),
    { last } = local();
  goToPage(doc.pages.some((p) => p.id === last) ? (last as Id) : doc.pages[0].id);
};

/** Scrolls so that an area of a page can be seen, and leaves the view alone when it already can. */
export const showOnPage = (surface: Id, area: Rect) => {
  if (get().page !== surface) goToPage(surface);
  const s = get();
  const at = spreads(s.doc, s.base)
    .flatMap((x) => x.pages)
    .find((p) => p.id === surface);
  if (!at) return;
  const { x, y, z } = s.view,
    { w, h } = s.viewport;
  const r = { x: (at.x + area.x) * z + x, y: (at.y + area.y) * z + y };
  const seen =
    r.x >= 0 &&
    r.y >= 0 &&
    r.x + Math.min(area.w * z, w) <= w &&
    r.y + Math.min(area.h * z, h) <= h;
  if (!seen)
    set({
      view: { z, x: x + w / 2 - r.x - (area.w * z) / 2, y: y + h / 2 - r.y - (area.h * z) / 2 },
    });
};
/** Selects an item wherever it is, and brings it into view. */
export const reveal = (id: Id) => {
  const { doc } = get();
  const item: Item | undefined = findItem(doc, id),
    surface = surfaceOf(doc, id);
  if (!item || !surface) return;
  showOnPage(surface, itemBounds(item));
  select([id]);
};
