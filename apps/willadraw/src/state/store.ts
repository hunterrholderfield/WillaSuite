import type { Theme } from "@willasuite/ui";
import { create } from "zustand";
import { chainOf, find, remove } from "../model/tree";
import type { Doc, Pt, Style } from "../model/types";
import { DEFAULT_STYLE, newDoc } from "../model/types";

export type Tool =
  | "select"
  | "nodes"
  | "pen"
  | "pencil"
  | "line"
  | "rect"
  | "ellipse"
  | "polygon"
  | "star"
  | "text"
  | "gradient"
  | "picker"
  | "hand"
  | "zoom";
export interface View {
  x: number;
  y: number;
  z: number;
}
export interface SnapLine {
  axis: "x" | "y";
  pos: number;
}

export interface State {
  doc: Doc;
  past: Doc[];
  future: Doc[];
  /** The document as it was when the current drag began. While set, edits do not add undo steps. */
  gesture: Doc | null;
  saved: Doc;
  file: { name: string; path: string | null };

  tool: Tool;
  sel: string[];
  /** Selected anchors, as "nodeId/subIndex/anchorIndex". */
  anchors: string[];
  /** The group being edited from the inside. */
  scope: string | null;
  layer: string;
  board: string;
  editing: string | null;
  pen: { id: string; sub: number } | null;
  penHover: Pt | null;
  style: Style;
  polygonSides: number;
  starPoints: number;

  view: View;
  viewport: { w: number; h: number };
  marquee: { a: Pt; b: Pt } | null;
  snapLines: SnapLine[];
  readout: string | null;
  hover: string | null;

  snap: boolean;
  grid: boolean;
  gridSize: number;
  rulers: boolean;
  outline: boolean;
  theme: Theme;
  dialog: null | "export" | "commands" | "shortcuts" | "about" | "new";
}

const initial = newDoc();
const stored = (k: string) => {
  try {
    return localStorage.getItem(`willadraw.${k}`);
  } catch {
    return null;
  }
};

export const useStore = create<State>()(() => ({
  doc: initial,
  past: [],
  future: [],
  gesture: null,
  saved: initial,
  file: { name: "Untitled", path: null },
  tool: "select",
  sel: [],
  anchors: [],
  scope: null,
  layer: initial.layers[0].id,
  board: initial.artboards[0].id,
  editing: null,
  pen: null,
  penHover: null,
  style: DEFAULT_STYLE,
  polygonSides: 6,
  starPoints: 5,
  view: { x: 0, y: 0, z: 1 },
  viewport: { w: 0, h: 0 },
  marquee: null,
  snapLines: [],
  readout: null,
  hover: null,
  snap: true,
  grid: false,
  gridSize: 20,
  rulers: true,
  outline: false,
  theme: (["light", "dark"] as const).find((t) => t === stored("theme")) ?? "system",
  dialog: null,
}));
export const get = useStore.getState;
export const set = useStore.setState;

const LIMIT = 200;

/** Drops selections and targets that no longer exist in a document. */
const reconcile = (doc: Doc, s: State): Partial<State> => {
  const has = (id: string | null) => !!id && !!find(doc, id);
  const pen = s.pen && find(doc, s.pen.id);
  return {
    sel: s.sel.filter(has),
    anchors: s.anchors.filter((k) => has(k.split("/")[0])),
    scope: has(s.scope) ? s.scope : null,
    editing: has(s.editing) ? s.editing : null,
    layer: doc.layers.some((l) => l.id === s.layer)
      ? s.layer
      : doc.layers[doc.layers.length - 1].id,
    board: doc.artboards.some((a) => a.id === s.board) ? s.board : doc.artboards[0].id,
    pen:
      pen?.type === "path" && pen.subs[s.pen!.sub] && !pen.subs[s.pen!.sub].closed ? s.pen : null,
  };
};

/** The one way to change the document. Outside a gesture, each call is an undo step. */
export const edit = (fn: (doc: Doc) => Doc, also: Partial<State> = {}) => {
  const s = get(),
    doc = fn(s.doc);
  if (doc === s.doc) {
    if (Object.keys(also).length) set(also);
    return;
  }
  const next = { ...s, ...also };
  set({
    ...also,
    doc,
    ...reconcile(doc, next),
    ...(s.gesture ? {} : { past: [...s.past, s.doc].slice(-LIMIT), future: [] }),
  });
};
export const beginGesture = () => {
  if (!get().gesture) set({ gesture: get().doc });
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
  if (s.gesture) set({ doc: s.gesture, gesture: null, ...reconcile(s.gesture, s), editing: null });
};
export const undo = () => {
  const s = get();
  if (s.gesture) return cancelGesture();
  const doc = s.past.at(-1);
  if (doc)
    set({ doc, past: s.past.slice(0, -1), future: [s.doc, ...s.future], ...reconcile(doc, s) });
};
export const redo = () => {
  const s = get(),
    doc = s.future[0];
  if (doc && !s.gesture)
    set({ doc, past: [...s.past, s.doc], future: s.future.slice(1), ...reconcile(doc, s) });
};

export const loadDoc = (doc: Doc, name: string, path: string | null, dirty = false) =>
  set({
    doc,
    saved: dirty ? newDoc() : doc,
    file: { name, path },
    past: [],
    future: [],
    gesture: null,
    sel: [],
    anchors: [],
    scope: null,
    editing: null,
    pen: null,
    layer: doc.layers[doc.layers.length - 1].id,
    board: doc.artboards[0].id,
    tool: "select",
    hover: null,
  });
export const isDirty = (s: State = get()) => s.doc !== s.saved;

export const select = (sel: string[], anchors: string[] = []) => {
  const doc = get().doc,
    chain = sel.length ? chainOf(doc, sel[sel.length - 1]) : [];
  set({ sel, anchors, ...(chain.length ? { layer: chain[0].id } : {}) });
};
/** Opens the text editor on a node. Everything typed until it closes is one undo step. */
export const startEditing = (id: string) => {
  finishEditing();
  beginGesture();
  set({ editing: id, sel: [id], anchors: [] });
};
export const finishEditing = () => {
  const { editing, doc, gesture } = get();
  if (!editing) return;
  const n = find(doc, editing);
  if (n?.type === "text" && !n.text.trim()) {
    if (gesture && !find(gesture, editing)) return cancelGesture();
    edit((d) => remove(d, [editing]));
  }
  set({ editing: null });
  endGesture();
};
export const setTool = (tool: Tool) => {
  finishEditing();
  set({
    tool,
    pen: null,
    penHover: null,
    editing: null,
    hover: null,
    ...(tool === "nodes" ? {} : { anchors: [] }),
  });
};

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
    localStorage.setItem("willadraw.theme", theme);
  } catch {
    /* storage is off */
  }
};
