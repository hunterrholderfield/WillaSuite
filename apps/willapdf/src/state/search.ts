import { create } from "zustand";
import { findIn } from "../model/find";
import type { Page } from "../model/types";
import { pageKey, viewPage } from "../view/sources";
import { get } from "./store";
import { goTo } from "./view";

export interface Hit {
  page: string;
  /** Places in the text of the page, as `pageText` joins it. */
  start: number;
  end: number;
  before: string;
  after: string;
  words: string;
}
interface Search {
  query: string;
  matchCase: boolean;
  hits: Hit[];
  at: number;
  searching: boolean;
}
export const useSearch = create<Search>(() => ({
  query: "",
  matchCase: false,
  hits: [],
  at: -1,
  searching: false,
}));

const texts = new Map<string, string>();
/** The words of a page, joined the same way as the invisible text that lies over it. */
export const pageText = async (p: Page): Promise<string> => {
  const key = pageKey(p);
  let t = texts.get(key);
  if (t === undefined) {
    const v = await viewPage(p);
    const items = v ? (await v.getTextContent()).items : [];
    t = items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("");
    texts.set(key, t);
  }
  return t;
};
let run = 0;
export const search = async (query: string, matchCase = useSearch.getState().matchCase) => {
  const mine = ++run;
  useSearch.setState({ query, matchCase, hits: [], at: -1, searching: !!query.trim() });
  if (!query.trim()) return;
  const { doc, page } = get();
  const hits: Hit[] = [];
  let shown = 0;
  for (const p of doc.pages) {
    const t = await pageText(p).catch(() => "");
    if (mine !== run) return;
    for (const [start, end] of findIn(t, query, matchCase))
      hits.push({
        page: p.id,
        start,
        end,
        before: t.slice(Math.max(0, start - 28), start).replace(/\s+/g, " "),
        words: t.slice(start, end).replace(/\s+/g, " "),
        after: t.slice(end, end + 44).replace(/\s+/g, " "),
      });
    if (Date.now() - shown > 150) {
      shown = Date.now();
      useSearch.setState({ hits: [...hits] });
    }
  }
  useSearch.setState({ hits, searching: false });
  // The first one from where the reader is.
  const from = doc.pages.findIndex((p) => p.id === page);
  const order = new Map(doc.pages.map((p, i) => [p.id, i]));
  const at = hits.findIndex((h) => (order.get(h.page) ?? 0) >= from);
  if (hits.length) goToHit(Math.max(0, at));
};
export const goToHit = (at: number) => {
  const { hits } = useSearch.getState();
  if (!hits.length) return;
  const i = (at + hits.length) % hits.length;
  useSearch.setState({ at: i });
  // The page scrolls the exact place into view once its text is there.
  const on = document.querySelector(`.sheet[data-page="${hits[i].page}"] .hit`);
  if (!on) goTo(hits[i].page);
};
export const nextHit = (by: 1 | -1) => goToHit(useSearch.getState().at + by);
