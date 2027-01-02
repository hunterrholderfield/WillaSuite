import type { Theme } from "@willasuite/ui";
import { create } from "zustand";
import type { Doc, Family, Mark, Page } from "../model/types";

export type Mode = "read" | "markup" | "edit" | "sign" | "pages";
export type Tool =
  | "select"
  | "hand"
  | "highlight"
  | "underline"
  | "strike"
  | "note"
  | "ink"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "stamp"
  | "content"
  | "text"
  | "redact"
  | "place"
  | "field-text"
  | "field-check"
  | "field-choice";
export type Panel = "pages" | "outline" | "comments" | "search" | "signatures";
export type Zoom = number | "width" | "page";
export type Dialog =
  | "signature"
  | "initials"
  | "seal"
  | "export"
  | "details"
  | "password"
  | "print"
  | "shortcuts"
  | "about"
  | null;

/** What the next click puts on the page: a signature, a tick or a picture. */
export type Placing =
  | {
      kind: "drawing";
      d: string;
      vw: number;
      vh: number;
      stroke: number;
      color: string;
      label: string;
      height: number;
      stay: boolean;
    }
  | { kind: "picture"; asset: string; w: number; h: number; label: string }
  | { kind: "date" };

export interface Prefs {
  author: string;
  colors: {
    highlight: string;
    underline: string;
    strike: string;
    note: string;
    ink: string;
    shape: string;
    stamp: string;
    text: string;
  };
  inkWidth: number;
  shapeWidth: number;
  fill: string | null;
  stamp: string;
  family: Family;
  size: number;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
}
/** A part of the page's own text or a picture on it that is being changed. */
export interface ContentPick {
  page: string;
  kind: "block" | "image";
  id: number;
}
export interface State {
  doc: Doc;
  past: Doc[];
  future: Doc[];
  /** What is in the file. */
  saved: Doc;
  /** The document right after opening. Unchanged, the file can be written back as it is. */
  opened: Doc | null;
  file: { name: string; path: string | null };
  /** The page that most of the window shows. */
  page: string;
  sel: string | null;
  pick: ContentPick | null;
  /** The text box or paragraph with the caret in it. */
  typing: string | null;
  picked: string[];
  mode: Mode;
  tool: Tool;
  placing: Placing | null;
  zoom: Zoom;
  /** The zoom in use, in pixels per point. */
  scale: number;
  panel: Panel | null;
  dialog: Dialog;
  busy: string | null;
  /** The file is too damaged to write changes into. */
  readOnly: boolean;
  theme: Theme;
  prefs: Prefs;
}

export const emptyDoc = (): Doc => ({
  pages: [],
  main: null,
  fields: {},
  info: { title: "", author: "", subject: "", keywords: "" },
  lock: "",
});
const first = emptyDoc();
const PREFS = "willapdf.prefs",
  THEME = "willapdf.theme";
const DEFAULTS: Prefs = {
  author: "",
  colors: {
    highlight: "#ffd84d",
    underline: "#2f9468",
    strike: "#d4372c",
    note: "#ffb52e",
    ink: "#3a45b8",
    shape: "#d4372c",
    stamp: "#2f9468",
    text: "#1d1c22",
  },
  inkWidth: 2,
  shapeWidth: 2,
  fill: null,
  stamp: "APPROVED",
  family: "sans",
  size: 12,
  bold: false,
  italic: false,
  align: "left",
};
const stored = <T extends object>(key: string, or: T): T => {
  try {
    return { ...or, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return or;
  }
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be off. Then the setting lasts until the window closes.
  }
};
const theme = (): Theme => {
  const t = globalThis.localStorage?.getItem(THEME);
  return t === "light" || t === "dark" ? t : "system";
};

export const useStore = create<State>(() => ({
  doc: first,
  past: [],
  future: [],
  saved: first,
  opened: null,
  file: { name: "Untitled", path: null },
  page: "",
  sel: null,
  pick: null,
  typing: null,
  picked: [],
  mode: "read",
  tool: "select",
  placing: null,
  zoom: "width",
  scale: 1,
  panel: "pages",
  dialog: null,
  busy: null,
  readOnly: false,
  theme: theme(),
  prefs: stored(PREFS, DEFAULTS),
}));
export const get = useStore.getState;
export const set = useStore.setState;
export const isDirty = (s: State = get()) => s.doc !== s.saved;
export const setTheme = (t: Theme) => {
  set({ theme: t });
  keep(THEME, t);
};
export const setPrefs = (p: Partial<Prefs>) => {
  const prefs = { ...get().prefs, ...p };
  set({ prefs });
  keep(PREFS, JSON.stringify(prefs));
};

type Say = (text: string, bad?: boolean) => void;
let say: Say = () => {};
/** Shows a short message. App.tsx connects it to the shared toasts. */
export const toast: Say = (text, bad) => say(text, bad);
export const connectToast = (fn: Say) => {
  say = fn;
};

const LIMIT = 200;
let lastTag = "",
  lastTime = 0;
/** Every change goes through here. Changes with the same tag right after each other are one undo step. */
export const edit = (fn: (d: Doc) => Doc, tag = "") => {
  const s = get();
  if (s.readOnly) {
    toast("This file is damaged, so it can be read but not changed.", true);
    return;
  }
  const doc = fn(s.doc);
  if (doc === s.doc) return;
  const now = Date.now(),
    merge = tag && tag === lastTag && now - lastTime < 1500 && s.past.length > 0;
  lastTag = tag;
  lastTime = now;
  set({ doc, past: merge ? s.past : [...s.past.slice(-LIMIT), s.doc], future: [] });
};
/** So that the next change is an undo step of its own. */
export const endStep = () => {
  lastTag = "";
};
const travel = (doc: Doc, past: Doc[], future: Doc[]) => {
  const s = get();
  endStep();
  const marks = new Set(doc.pages.flatMap((p) => p.marks.map((m) => m.id)));
  set({
    doc,
    past,
    future,
    sel: s.sel && marks.has(s.sel) ? s.sel : null,
    typing: null,
    pick: null,
    picked: s.picked.filter((id) => doc.pages.some((p) => p.id === id)),
    page: doc.pages.some((p) => p.id === s.page) ? s.page : (doc.pages[0]?.id ?? ""),
  });
};
export const undo = () => {
  const { past, doc, future } = get();
  if (past.length) travel(past[past.length - 1], past.slice(0, -1), [doc, ...future]);
};
export const redo = () => {
  const { past, doc, future } = get();
  if (future.length) travel(future[0], [...past, doc], future.slice(1));
};

export const pageById = (id: string, d: Doc = get().doc) => d.pages.find((p) => p.id === id);
export const editPage = (id: string, fn: (p: Page) => Page, tag?: string) =>
  edit((d) => {
    let changed = false;
    const pages = d.pages.map((p) => {
      if (p.id !== id) return p;
      const next = fn(p);
      changed ||= next !== p;
      return next;
    });
    return changed ? { ...d, pages } : d;
  }, tag);
export const findMark = (
  id: string | null,
  d: Doc = get().doc,
): { page: Page; mark: Mark } | null => {
  if (!id) return null;
  for (const page of d.pages) {
    const mark = page.marks.find((m) => m.id === id);
    if (mark) return { page, mark };
  }
  return null;
};
export const changeMark = <M extends Mark>(id: string, change: Partial<M>, tag?: string) => {
  const hit = findMark(id);
  if (!hit) return;
  editPage(
    hit.page.id,
    (p) => ({
      ...p,
      marks: p.marks.map((m) =>
        m.id === id ? ({ ...m, ...change, changed: Date.now() } as Mark) : m,
      ),
    }),
    tag,
  );
};
export const addMark = (page: string, mark: Mark, select = true) => {
  editPage(page, (p) => ({ ...p, marks: [...p.marks, mark] }));
  if (select) set({ sel: mark.id });
};
export const removeMark = (id: string) => {
  const hit = findMark(id);
  if (!hit) return;
  editPage(hit.page.id, (p) => ({ ...p, marks: p.marks.filter((m) => m.id !== id) }));
  if (get().sel === id) set({ sel: null, typing: null });
};
export const fresh = () => ({ id: crypto.randomUUID(), made: Date.now(), changed: Date.now() });

const MODE_TOOL: Record<Mode, Tool> = {
  read: "select",
  markup: "highlight",
  edit: "content",
  sign: "select",
  pages: "select",
};
export const setMode = (mode: Mode) =>
  set({ mode, tool: MODE_TOOL[mode], sel: null, pick: null, typing: null, placing: null });
export const setTool = (tool: Tool) =>
  set({ tool, sel: null, pick: null, typing: null, placing: null });
