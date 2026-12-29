import { create } from "zustand";
import { type Canvas, createCanvas, ctxOf } from "../engine/canvas";
import type { FilterType } from "../engine/filters";
import { clamp, type Rect } from "../engine/geometry";
import {
  type Entry,
  type History,
  type Patch,
  push,
  redo as redoStep,
  undo as undoStep,
} from "../engine/history";
import type { SelectMode } from "../engine/selection";
import type { BrushOptions } from "../engine/stroke";
import { ancestors } from "../engine/tree";
import {
  type DocState,
  type Layer,
  layerBase,
  type RasterLayer,
  type ShapeKind,
} from "../engine/types";

export type Tool =
  | "move"
  | "marquee"
  | "lasso"
  | "wand"
  | "crop"
  | "picker"
  | "brush"
  | "eraser"
  | "clone"
  | "heal"
  | "retouch"
  | "bucket"
  | "gradient"
  | "text"
  | "shape"
  | "hand"
  | "zoom";
export type BrushTool = "brush" | "eraser" | "clone" | "heal" | "retouch";
export type RetouchKind = "lighten" | "darken" | "blur" | "sharpen" | "saturate" | "desaturate";

/** Screen position (CSS pixels) = document position * zoom + (x, y). */
export interface View {
  zoom: number;
  x: number;
  y: number;
}
export interface Crop {
  rect: Rect;
  angle: number;
  ratio: number | null;
}

export interface Session {
  id: string;
  name: string;
  /** Where the project was last saved. Imported images have no path, so saving never replaces them. */
  path: string | null;
  state: DocState;
  /** Shown instead of `state` while a drag or a preview is running. */
  live: DocState | null;
  history: History;
  /** The step that matches the file on disk. Undefined means the document was never saved. */
  saved: Entry | null | undefined;
  view: View;
  /** False until the viewport has fitted the document on screen. */
  placed: boolean;
  editMask: boolean;
  crop: Crop | null;
  /** Layers picked along with the active one. */
  picked: readonly string[];
  /** Groups folded shut in the layers panel. */
  closed: readonly string[];
}

export type Dialog =
  | { type: "new" }
  | { type: "imageSize" }
  | { type: "canvasSize" }
  | { type: "export" }
  | { type: "about" }
  | { type: "shortcuts" }
  | { type: "palette" }
  | { type: "filter"; filter: FilterType }
  | { type: "close"; sessionId: string }
  | { type: "quit" }
  | {
      type: "amount";
      title: string;
      label: string;
      value: number;
      max: number;
      run: (n: number) => void;
    };

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

export interface Options {
  selectMode: SelectMode;
  marquee: "rect" | "ellipse";
  lasso: "free" | "polygon";
  tolerance: number;
  contiguous: boolean;
  sampleAll: boolean;
  autoSelect: boolean;
  retouch: RetouchKind;
  gradient: "linear" | "radial";
  gradientTo: "background" | "transparent";
  gradientReverse: boolean;
  shape: ShapeKind;
  shapeFill: boolean;
  shapeStroke: number;
  shapeRadius: number;
  shapeSides: number;
  font: string;
  fontSize: number;
}

export interface EditorStore {
  sessions: Session[];
  activeId: string | null;
  tool: Tool;
  fg: string;
  bg: string;
  swatches: string[];
  brushes: Record<BrushTool, BrushOptions>;
  options: Options;
  dialog: Dialog | null;
  toasts: Toast[];
  busy: string | null;
  editingText: string | null;
  viewport: { w: number; h: number };
}

const brush = (o: Partial<BrushOptions> = {}): BrushOptions => ({
  size: 40,
  hardness: 0.7,
  opacity: 1,
  flow: 1,
  smoothing: 0.2,
  pressureSize: true,
  pressureOpacity: false,
  ...o,
});

export const useEditor = create<EditorStore>(() => ({
  sessions: [],
  activeId: null,
  tool: "move",
  fg: "#1c1c1c",
  bg: "#ffffff",
  swatches: [
    "#1c1c1c",
    "#ffffff",
    "#d99a4e",
    "#c8442f",
    "#e8b83a",
    "#4f8a4c",
    "#2f7f95",
    "#34508c",
    "#7a4a88",
    "#8b5a3c",
  ],
  brushes: {
    brush: brush(),
    eraser: brush(),
    clone: brush({ hardness: 0.4 }),
    heal: brush({ size: 30, hardness: 0.6 }),
    retouch: brush({ size: 80, hardness: 0, opacity: 0.4, flow: 0.5 }),
  },
  options: {
    selectMode: "replace",
    marquee: "rect",
    lasso: "free",
    tolerance: 24,
    contiguous: true,
    sampleAll: true,
    autoSelect: true,
    retouch: "lighten",
    gradient: "linear",
    gradientTo: "background",
    gradientReverse: false,
    shape: "rect",
    shapeFill: true,
    shapeStroke: 0,
    shapeRadius: 0,
    shapeSides: 5,
    font: "Sans serif",
    fontSize: 72,
  },
  dialog: null,
  toasts: [],
  busy: null,
  editingText: null,
  viewport: { w: 1000, h: 700 },
}));

export const get = useEditor.getState;
export const set = useEditor.setState;

export const session = (): Session | null => {
  const s = get();
  return s.sessions.find((x) => x.id === s.activeId) ?? null;
};
export const useSession = <T>(pick: (s: Session) => T): T | null =>
  useEditor((s) => {
    const x = s.sessions.find((y) => y.id === s.activeId);
    return x ? pick(x) : null;
  });
export const activeLayer = (d: DocState): Layer | null =>
  d.layers.find((l) => l.id === d.activeId) ?? null;
export const isDirty = (s: Session): boolean => (s.history.past.at(-1) ?? null) !== s.saved;

export function patchSession(
  patch: Partial<Session> | ((s: Session) => Partial<Session>),
  id = get().activeId,
) {
  set((st) => ({
    sessions: st.sessions.map((s) =>
      s.id === id ? { ...s, ...(typeof patch === "function" ? patch(s) : patch) } : s,
    ),
  }));
}
export const setOption = <K extends keyof Options>(k: K, v: Options[K]) =>
  set((s) => ({ options: { ...s.options, [k]: v } }));
export const setBrush = (t: BrushTool, patch: Partial<BrushOptions>) =>
  set((s) => ({ brushes: { ...s.brushes, [t]: { ...s.brushes[t], ...patch } } }));

// Redraw requests. The viewport listens; null means everything changed.
type Listener = (area: Rect | null) => void;
const listeners = new Set<Listener>();
export const onInvalidate = (fn: Listener) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const invalidate = (area: Rect | null) => listeners.forEach((fn) => fn(area));

/** Shows a temporary state. Pass `area` when only that part of the document looks different. */
export function setLive(live: DocState | null, area: Rect | null = null) {
  patchSession({ live });
  invalidate(area);
}

let toastId = 0;
export function toast(text: string, action?: Toast["action"]) {
  const id = toastId++;
  set((s) => ({
    toasts: [...s.toasts.filter((t) => t.text !== text).slice(-2), { id, text, action }],
  }));
  setTimeout(() => dismissToast(id), action ? 8000 : 4500);
}
export const dismissToast = (id: number) =>
  set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

export function commit(
  label: string,
  next: Partial<DocState>,
  opts: { key?: string; patches?: Patch[]; at?: number } = {},
) {
  const s = session();
  if (!s) return;
  const after = { ...s.state, ...next };
  const entry: Entry = {
    label,
    before: s.state,
    after,
    patches: opts.patches ?? [],
    key: opts.key,
    at: opts.at ?? Date.now(),
  };
  const layer = activeLayer(after);
  patchSession({
    state: after,
    live: null,
    history: push(s.history, entry, s.saved),
    editMask: s.editMask && !!layer?.mask,
    picked: after.activeId === s.state.activeId ? s.picked : [],
  });
  invalidate(null);
}

/** Changes what is selected without adding an undo step. Opens the groups around the layer. */
export function setActiveLayer(id: string | null, editMask = false) {
  patchSession((s) => {
    const layer = s.state.layers.find((l) => l.id === id),
      around = layer ? ancestors(s.state.layers, layer).map((g) => g.id) : [];
    return {
      state: { ...s.state, activeId: id },
      editMask,
      picked: [],
      closed: s.closed.filter((c) => !around.includes(c)),
    };
  });
}

/** Adds a layer to the picked ones, or takes it out again. */
export function togglePicked(id: string) {
  patchSession((s) => {
    const { activeId } = s.state;
    if (!activeId) return { state: { ...s.state, activeId: id } };
    if (id !== activeId)
      return {
        picked: s.picked.includes(id) ? s.picked.filter((p) => p !== id) : [...s.picked, id],
      };
    // The active layer stepped out, so another picked one takes its place.
    const [next, ...picked] = s.picked;
    return next ? { state: { ...s.state, activeId: next }, picked, editMask: false } : {};
  });
}
export const setPicked = (picked: readonly string[]) => patchSession({ picked });

export const toggleClosed = (id: string) =>
  patchSession((s) => ({
    closed: s.closed.includes(id) ? s.closed.filter((c) => c !== id) : [...s.closed, id],
  }));

function travel(step: typeof undoStep, count = 1) {
  const s = session();
  if (!s || get().busy) return;
  let { history, state } = s;
  for (let i = 0; i < count; i++) {
    const r = step(history);
    if (!r) break;
    history = r.history;
    state = r.state;
  }
  if (history === s.history) return;
  const layer = activeLayer(state);
  set({ editingText: null });
  patchSession({
    history,
    state,
    live: null,
    crop: null,
    editMask: s.editMask && !!layer?.mask,
    picked: [],
  });
  invalidate(null);
}
export const undo = (n?: number) => travel(undoStep, n);
export const redo = (n?: number) => travel(redoStep, n);

export function addSession(name: string, state: DocState, extra: Partial<Session> = {}) {
  const id = `s${toastId++}`;
  const s: Session = {
    id,
    name,
    path: null,
    state,
    live: null,
    history: { past: [], future: [] },
    saved: null,
    view: { zoom: 1, x: 0, y: 0 },
    placed: false,
    editMask: false,
    crop: null,
    picked: [],
    closed: [],
    ...extra,
  };
  set((st) => ({ sessions: [...st.sessions, s], activeId: id, editingText: null, dialog: null }));
  invalidate(null);
}

export function activate(id: string) {
  if (id === get().activeId) return;
  patchSession({ live: null, crop: null });
  set({ activeId: id, editingText: null });
  invalidate(null);
}

export function closeSession(id: string) {
  set((st) => {
    const i = st.sessions.findIndex((s) => s.id === id),
      sessions = st.sessions.filter((s) => s.id !== id);
    return {
      sessions,
      activeId:
        st.activeId === id ? (sessions[Math.min(i, sessions.length - 1)]?.id ?? null) : st.activeId,
      editingText: null,
      dialog: null,
    };
  });
  invalidate(null);
}

export function rasterFrom(canvas: Canvas, name: string, x = 0, y = 0): RasterLayer {
  return {
    ...layerBase(name),
    kind: "raster",
    canvas,
    matrix: [1, 0, 0, 1, Math.round(x), Math.round(y)],
  };
}

export function newDocument(
  name: string,
  width: number,
  height: number,
  background: string | null,
) {
  const canvas = createCanvas(width, height);
  if (background) {
    const c = ctxOf(canvas);
    c.fillStyle = background;
    c.fillRect(0, 0, width, height);
  }
  const layer = rasterFrom(canvas, background ? "Background" : "Layer 1");
  addSession(name, { width, height, layers: [layer], activeId: layer.id, selection: null });
}

// View.
export const MIN_ZOOM = 0.02,
  MAX_ZOOM = 32;
export function zoomTo(zoom: number, at?: { x: number; y: number }) {
  const { viewport: v } = get(),
    p = at ?? { x: v.w / 2, y: v.h / 2 };
  patchSession((s) => {
    const z = clamp(zoom, MIN_ZOOM, MAX_ZOOM),
      k = z / s.view.zoom;
    return { view: { zoom: z, x: p.x - (p.x - s.view.x) * k, y: p.y - (p.y - s.view.y) * k } };
  });
  invalidate(null);
}
export function panBy(dx: number, dy: number) {
  patchSession((s) => ({ view: { ...s.view, x: s.view.x + dx, y: s.view.y + dy } }));
  invalidate(null);
}
export function fitView(max = MAX_ZOOM) {
  const { viewport: v } = get();
  patchSession((s) => {
    const { width: w, height: h } = s.state,
      zoom = clamp(Math.min((v.w - 64) / w, (v.h - 64) / h), MIN_ZOOM, max);
    return { view: { zoom, x: (v.w - w * zoom) / 2, y: (v.h - h * zoom) / 2 }, placed: true };
  });
  invalidate(null);
}
