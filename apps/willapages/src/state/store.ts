import type { Theme } from "@willasuite/ui";
import { create } from "zustand";
import { findItem, newDoc, spreads, surfaceById } from "../model/doc";
import { storyLength } from "../model/story";
import type { Doc, Id, Rect, Run } from "../model/types";

export type Tool =
  "select" | "text" | "image" | "rect" | "ellipse" | "polygon" | "line" | "table" | "hand" | "zoom";

/** Screen pixel = (pasteboard point * z) + x or y. */
export interface View {
  x: number;
  y: number;
  z: number;
}
/** A caret, or a selection when `anchor` and `focus` differ. */
export interface TextSel {
  story: Id;
  anchor: number;
  focus: number;
  /** Look for the next typed text, set with nothing selected, such as Bold. */
  look: Partial<Run> | null;
}
export type Dialog =
  null | "new" | "setup" | "export" | "commands" | "shortcuts" | "about" | "find";

export interface State {
  doc: Doc;
  past: Doc[];
  future: Doc[];
  /** The document as it was when a drag began. While set, edits do not add undo steps. */
  gesture: Doc | null;
  /** Edits in a row with the same key count as one undo step. */
  mergeKey: string | null;
  saved: Doc;
  file: { name: string; path: string | null };

  tool: Tool;
  sel: Id[];
  /** Set while text is being edited. */
  text: TextSel | null;
  /** A picture frame whose picture, not the frame, is being moved. */
  cropping: Id | null;
  /** A text frame whose overset port was clicked and that waits for the frame to continue in. */
  threading: Id | null;
  layer: Id;
  /** The page being worked on, as a surface id. New items go there. */
  page: Id;
  /** The base page being edited, or null for the document. */
  base: Id | null;

  view: View;
  /** Size of the canvas on screen, in pixels. */
  viewport: { w: number; h: number };
  /** Goes up when a font finishes loading, so that text is laid out again. */
  fontsRev: number;
  /** Goes up when a color profile finishes loading, so that colors are worked out again. */
  colorRev: number;

  snap: boolean;
  rulers: boolean;
  /** Frame edges, margins, columns and guides. Off is a preview of the printed page. */
  guides: boolean;
  baselineGrid: boolean;
  /** Shows photos, RGB colors and the paper as they will look in print. Colors in inks always do. */
  proof: boolean;
  theme: Theme;
  dialog: Dialog;
}

const initial = newDoc();
const stored = (k: string) => {
  try {
    return localStorage.getItem(`willapages.${k}`);
  } catch {
    return null;
  }
};

export const useStore = create<State>()(() => ({
  doc: initial,
  past: [],
  future: [],
  gesture: null,
  mergeKey: null,
  saved: initial,
  file: { name: "Untitled", path: null },
  tool: "select",
  sel: [],
  text: null,
  cropping: null,
  threading: null,
  layer: initial.layers[0].id,
  page: initial.pages[0].id,
  base: null,
  view: { x: 0, y: 0, z: 1 },
  viewport: { w: 0, h: 0 },
  fontsRev: 0,
  colorRev: 0,
  snap: true,
  rulers: true,
  guides: true,
  baselineGrid: false,
  proof: false,
  theme: (["light", "dark"] as const).find((t) => t === stored("theme")) ?? "system",
  dialog: null,
}));
export const get = useStore.getState;
export const set = useStore.setState;

const LIMIT = 200;

/** Drops selections and targets that no longer exist in a document. */
const reconcile = (doc: Doc, s: State): Partial<State> => {
  const has = (id: Id | null) => !!id && !!findItem(doc, id);
  const base = s.base && doc.bases.some((b) => b.id === s.base) ? s.base : null;
  const story = s.text && doc.stories[s.text.story];
  const max = story ? storyLength(story) : 0;
  const sel = s.sel.filter(has);
  return {
    sel: sel.length === s.sel.length ? s.sel : sel,
    text:
      s.text && story
        ? s.text.anchor <= max && s.text.focus <= max
          ? s.text
          : { ...s.text, anchor: Math.min(s.text.anchor, max), focus: Math.min(s.text.focus, max) }
        : null,
    cropping: has(s.cropping) ? s.cropping : null,
    threading: has(s.threading) ? s.threading : null,
    layer: doc.layers.some((l) => l.id === s.layer)
      ? s.layer
      : doc.layers[doc.layers.length - 1].id,
    base,
    page:
      surfaceById(doc, s.page) && s.page.includes("/") === !!base
        ? s.page
        : base
          ? `${base}/right`
          : doc.pages[0].id,
  };
};

/**
 * The one way to change the document. Each call is an undo step, except inside a gesture and
 * when `merge` is the same as in the previous call.
 */
export const edit = (
  fn: (doc: Doc) => Doc,
  also: Partial<State> = {},
  merge: string | null = null,
) => {
  const s = get(),
    doc = fn(s.doc);
  if (doc === s.doc) {
    if (Object.keys(also).length) set(also);
    return;
  }
  const joined = !!merge && merge === s.mergeKey && s.past.length > 0;
  set({
    ...also,
    doc,
    ...reconcile(doc, { ...s, ...also }),
    mergeKey: merge,
    ...(s.gesture ? {} : { past: joined ? s.past : [...s.past, s.doc].slice(-LIMIT), future: [] }),
  });
};
/** Ends a row of merged edits, for example when the caret is moved. */
export const breakMerge = () => {
  if (get().mergeKey) set({ mergeKey: null });
};
export const beginGesture = () => {
  if (!get().gesture) set({ gesture: get().doc, mergeKey: null });
};
export const endGesture = () => {
  const { gesture, doc, past } = get();
  if (!gesture) return;
  set(
    gesture === doc
      ? { gesture: null }
      : { gesture: null, past: [...past, gesture].slice(-LIMIT), future: [] },
  );
};
export const cancelGesture = () => {
  const s = get();
  if (s.gesture) set({ doc: s.gesture, gesture: null, ...reconcile(s.gesture, s) });
};
export const undo = () => {
  const s = get();
  if (s.gesture) return cancelGesture();
  const doc = s.past.at(-1);
  if (doc)
    set({
      doc,
      past: s.past.slice(0, -1),
      future: [s.doc, ...s.future],
      mergeKey: null,
      ...reconcile(doc, s),
    });
};
export const redo = () => {
  const s = get(),
    doc = s.future[0];
  if (doc && !s.gesture)
    set({
      doc,
      past: [...s.past, s.doc],
      future: s.future.slice(1),
      mergeKey: null,
      ...reconcile(doc, s),
    });
};

export const loadDoc = (doc: Doc, name: string, path: string | null, dirty = false) => {
  set({
    doc,
    saved: dirty ? newDoc() : doc,
    file: { name, path },
    past: [],
    future: [],
    gesture: null,
    mergeKey: null,
    sel: [],
    text: null,
    cropping: null,
    threading: null,
    layer: doc.layers[doc.layers.length - 1].id,
    page: doc.pages[0].id,
    base: null,
    tool: "select",
  });
  zoomToFit();
};
export const isDirty = (s: State = get()) => s.doc !== s.saved;

/* ---------- selection ---------- */

/** Selects items, and the rest of their groups. */
export const select = (ids: Id[]) => {
  const { doc } = get();
  const groups = new Set(ids.map((id) => findItem(doc, id)?.group).filter(Boolean));
  let all = [...new Set(ids)];
  if (groups.size)
    for (const p of [
      ...doc.pages.map((q) => q.items),
      ...doc.bases.flatMap((b) => [b.left, b.right]),
    ])
      for (const i of p)
        if (i.group && groups.has(i.group) && !all.includes(i.id)) all = [...all, i.id];
  set({ sel: all, text: null, cropping: null, mergeKey: null });
};
export const setCaret = (story: Id, anchor: number, focus = anchor) =>
  set({ text: { story, anchor, focus, look: null }, cropping: null, mergeKey: null });
export const setTool = (tool: Tool) =>
  set({ tool, cropping: null, threading: null, ...(tool === "text" ? {} : { text: null }) });

/* ---------- view ---------- */

export const MIN_ZOOM = 0.05,
  MAX_ZOOM = 40;
export const zoomTo = (z: number, at?: { x: number; y: number }) => {
  const { view, viewport } = get();
  const p = at ?? { x: viewport.w / 2, y: viewport.h / 2 };
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)),
    f = next / view.z;
  set({ view: { z: next, x: p.x - (p.x - view.x) * f, y: p.y - (p.y - view.y) * f } });
};
export const showRect = (r: Rect, pad = 40) => {
  const { viewport: v } = get();
  if (!v.w || !v.h) return;
  const z = Math.min(
    MAX_ZOOM,
    Math.max(MIN_ZOOM, Math.min((v.w - pad * 2) / r.w, (v.h - pad * 2) / r.h)),
  );
  set({ view: { z, x: v.w / 2 - (r.x + r.w / 2) * z, y: v.h / 2 - (r.y + r.h / 2) * z } });
};
/** Fits the spread of the current page in the window. */
export const zoomToFit = () => {
  const s = get();
  const all = spreads(s.doc, s.base);
  showRect(all.find((x) => x.pages.some((p) => p.id === s.page)) ?? all[0]);
};
/** Makes a page current and brings its spread into view, without changing the zoom. */
export const goToPage = (id: Id) => {
  const s = get();
  const base = id.includes("/") ? id.split("/")[0] : null;
  const spread = spreads(s.doc, base).find((x) => x.pages.some((p) => p.id === id));
  if (!spread) return;
  set({
    page: id,
    base,
    ...(base === s.base ? {} : { sel: [], text: null, cropping: null, threading: null }),
    view: {
      z: s.view.z,
      x: s.viewport.w / 2 - (spread.x + spread.w / 2) * s.view.z,
      y:
        spread.h * s.view.z + 40 < s.viewport.h
          ? s.viewport.h / 2 - (spread.y + spread.h / 2) * s.view.z
          : 30 - spread.y * s.view.z,
    },
  });
};

/* ---------- messages and settings ---------- */

type Say = (text: string, bad?: boolean) => void;
let say: Say = () => {};
/** Shows a short message. App.tsx connects it to the shared toasts. */
export const toast: Say = (text, bad) => say(text, bad);
export const connectToast = (fn: Say) => {
  say = fn;
};
export const setTheme = (theme: Theme) => {
  set({ theme });
  try {
    localStorage.setItem("willapages.theme", theme);
  } catch {
    /* storage is off */
  }
};
