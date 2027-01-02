/** Arranging pages. */
import { normalTurn } from "../model/geometry";
import type { Page } from "../model/types";
import { edit, get, pageById, set, toast } from "./store";

/** The pages that a page command is about: the picked ones, or the one in view. */
export const targets = (): string[] => {
  const { picked, page, doc } = get();
  const chosen = doc.pages.filter((p) => picked.includes(p.id)).map((p) => p.id);
  return chosen.length ? chosen : page ? [page] : [];
};
export const turnPages = (by: number, ids = targets()) =>
  edit((d) => ({
    ...d,
    pages: d.pages.map((p) => (ids.includes(p.id) ? { ...p, turn: normalTurn(p.turn + by) } : p)),
  }));
export const deletePages = (ids = targets()) => {
  const { doc, page } = get();
  if (ids.length >= doc.pages.length) {
    toast("A document needs at least one page.", true);
    return;
  }
  const at = doc.pages.findIndex((p) => ids.includes(p.id));
  edit((d) => ({ ...d, pages: d.pages.filter((p) => !ids.includes(p.id)) }));
  const { pages } = get().doc;
  set({
    picked: [],
    sel: null,
    pick: null,
    page: ids.includes(page) ? pages[Math.min(at, pages.length - 1)].id : page,
  });
};
export const duplicatePages = (ids = targets()) => {
  const made: string[] = [];
  edit((d) => ({
    ...d,
    pages: d.pages.flatMap((p) => {
      if (!ids.includes(p.id)) return [p];
      const copy: Page = {
        ...p,
        id: crypto.randomUUID(),
        marks: p.marks.map((m) => ({ ...m, id: crypto.randomUUID() })),
      };
      made.push(copy.id);
      return [p, copy];
    }),
  }));
  set({ picked: made });
};
/** Puts pages before the one at `at`, counted in the order on screen. */
export const movePages = (ids: string[], at: number) =>
  edit((d) => {
    const moving = d.pages.filter((p) => ids.includes(p.id)),
      before = d.pages.slice(0, at).filter((p) => !ids.includes(p.id)),
      after = d.pages.slice(at).filter((p) => !ids.includes(p.id));
    const pages = [...before, ...moving, ...after];
    return pages.every((p, i) => p === d.pages[i]) ? d : { ...d, pages };
  });
/** Where new pages go: after the last of the pages that are picked. */
export const insertAt = () => {
  const { doc } = get(),
    ids = targets();
  return doc.pages.findLastIndex((p) => ids.includes(p.id)) + 1;
};
export const insertPages = (pages: Page[], at = insertAt()) => {
  if (!pages.length) return;
  edit((d) => ({ ...d, pages: [...d.pages.slice(0, at), ...pages, ...d.pages.slice(at)] }));
  set({ picked: pages.map((p) => p.id) });
};
export const A4 = { w: 595.28, h: 841.89 };
export const blankPage = (w: number, h: number): Page => ({
  id: crypto.randomUUID(),
  src: null,
  index: 0,
  view: { x: 0, y: 0, w, h },
  turn: 0,
  marks: [],
  blocks: {},
  images: {},
  gone: [],
});
/** An empty page of the same size as the one before it. */
export const insertBlank = () => {
  const near = pageById(targets().at(-1) ?? "");
  const side = near ? near.turn % 180 !== 0 : false;
  insertPages([
    near
      ? blankPage(side ? near.view.h : near.view.w, side ? near.view.w : near.view.h)
      : blankPage(A4.w, A4.h),
  ]);
};
