import { produce, setAutoFreeze } from "immer";
import { create } from "zustand";
import { makeProject } from "../core/make";
import type { Camera, Layer, Paint, Project, Sound } from "../core/types";
import type { Onion } from "../engine/render";

// Drawings hold long lists of points, and freezing every number in them is slow.
setAutoFreeze(false);

export type Tool =
  | "select"
  | "pose"
  | "brush"
  | "eraser"
  | "fill"
  | "bend"
  | "line"
  | "rect"
  | "ellipse"
  | "pick"
  | "hand";
export type Dialog = null | "welcome" | "settings" | "export" | "help";

export interface Brush {
  size: number;
  /** 0 to 1: how much the line trails behind the pen to even out a shaky hand. */
  smooth: number;
  /** Pen pressure changes the width. */
  pressure: boolean;
  /** 0 to 1: how much both ends thin out. */
  taper: number;
  behind: boolean;
}

/** Settings that belong to the person and not to a project. They are kept between visits. */
export interface Prefs {
  brush: Brush;
  eraser: number;
  bend: number;
  gap: number;
  fillSees: "layer" | "all";
  lineSize: number;
  shapeFill: boolean;
  shapeLine: boolean;
  hold: number;
  onion: Onion;
  loop: boolean;
}

export interface State extends Prefs {
  project: Project;
  /** The project as last saved or opened. The document is unsaved when this differs. */
  saved: Project;
  filePath: string | null;
  past: Project[];
  future: Project[];

  frame: number;
  playing: boolean;
  /** The layer, camera or sound that is being worked on. */
  active: string;
  cells: string[];
  shapes: string[];

  tool: Tool;
  paint: Paint;
  /** Show the stage through the camera instead of from above. */
  lookThrough: boolean;
  dialog: Dialog;
  notice: { text: string; bad: boolean; id: number } | null;
}

export const DEFAULTS: Prefs = {
  brush: { size: 12, smooth: 0.4, pressure: true, taper: 0.3, behind: false },
  eraser: 40,
  bend: 120,
  gap: 20,
  fillSees: "all",
  lineSize: 10,
  shapeFill: false,
  shapeLine: true,
  hold: 2,
  onion: { on: true, before: 2, after: 1, strength: 0.4, tint: true },
  loop: true,
};

const PREFS = "willatoon-prefs";
function loadPrefs(): Prefs {
  try {
    const kept = JSON.parse(localStorage.getItem(PREFS) ?? "{}");
    const out = { ...DEFAULTS } as Record<string, unknown>;
    for (const [k, v] of Object.entries(DEFAULTS)) {
      const own = kept[k];
      if (typeof own !== typeof v || own === null) continue;
      out[k] = typeof v === "object" ? { ...v, ...own } : own;
    }
    return out as unknown as Prefs;
  } catch {
    return DEFAULTS;
  }
}

const first = makeProject();

export const useStore = create<State>(() => ({
  ...loadPrefs(),
  project: first,
  saved: first,
  filePath: null,
  past: [],
  future: [],
  frame: 0,
  playing: false,
  active: first.layers[0].id,
  cells: [],
  shapes: [],
  tool: "brush",
  paint: `swatch:${first.swatches[0].id}`,
  lookThrough: false,
  dialog: "welcome",
  notice: null,
}));

export const get = useStore.getState;
export const set = useStore.setState;

/** Changes settings and remembers them. */
export function setPrefs(p: Partial<Prefs>) {
  set(p);
  const s = get();
  const kept = Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, s[k as keyof Prefs]]));
  try {
    localStorage.setItem(PREFS, JSON.stringify(kept));
  } catch {
    // Without storage the settings last until the app closes.
  }
}

/** Only the select tool works on chosen shapes, so the others let go of them. */
export const setTool = (tool: Tool) => set(tool === "select" ? { tool } : { tool, shapes: [] });

export const layerOf = (p: Project, id: string): Layer | undefined =>
  p.layers.find((l) => l.id === id);
/** The layer or camera with this id. Sounds have no cells. */
export const trackOf = (p: Project, id: string): Layer | Camera | undefined =>
  layerOf(p, id) ?? (p.camera?.id === id ? p.camera : undefined);
export const soundOf = (p: Project, id: string): Sound | undefined =>
  p.sounds.find((s) => s.id === id);

let noticeId = 0;
export function notify(text: string, bad = false) {
  set({ notice: { text, bad, id: ++noticeId } });
}

/* ---- Editing with undo ---- */

const HISTORY = 200;
let gesture: string | null = null;

/**
 * Changes the project and records one undo step. Calls that share a `merge` name become a single
 * step until `endGesture`, so that a drag undoes in one go.
 */
export function edit(recipe: (p: Project) => void, merge?: string) {
  const s = get();
  const next = produce(s.project, (d) => {
    recipe(d);
  });
  if (next === s.project) return;
  const merged = merge !== undefined && merge === gesture;
  gesture = merge ?? null;
  set({
    project: next,
    past: merged ? s.past : [...s.past.slice(-HISTORY + 1), s.project],
    future: [],
  });
}

export function endGesture() {
  gesture = null;
}

/** Drops references to things that no longer exist after the project changes underneath them. */
function settle(project: Project): Partial<State> {
  const s = get();
  const exists = trackOf(project, s.active) ?? soundOf(project, s.active);
  const active = exists ? s.active : project.layers[0].id;
  const cells = new Set(trackOf(project, active)?.cells.map((c) => c.id));
  return {
    project,
    active,
    cells: s.cells.filter((id) => cells.has(id)),
    shapes: [],
    frame: Math.min(s.frame, project.length - 1),
    paint: known(project, s.paint),
  };
}

const known = (p: Project, paint: Paint): Paint =>
  !paint.startsWith("swatch:") || p.swatches.some((s) => `swatch:${s.id}` === paint)
    ? paint
    : p.swatches[0]
      ? `swatch:${p.swatches[0].id}`
      : "#26222b";

export function undo() {
  const { past, project, future } = get();
  if (!past.length) return;
  endGesture();
  set({ ...settle(past[past.length - 1]), past: past.slice(0, -1), future: [project, ...future] });
}

export function redo() {
  const { past, project, future } = get();
  if (!future.length) return;
  endGesture();
  set({ ...settle(future[0]), past: [...past, project], future: future.slice(1) });
}

export function loadProject(project: Project, filePath: string | null, unsaved = false) {
  endGesture();
  set({
    project,
    saved: unsaved ? { ...project } : project,
    filePath,
    past: [],
    future: [],
    frame: 0,
    playing: false,
    active: project.layers[0].id,
    cells: [],
    shapes: [],
    paint: known(project, get().paint),
    lookThrough: false,
    dialog: null,
  });
}

/** Keeps the frame inside the animation after an edit made it shorter. */
export const clampFrame = () => {
  const { frame, project } = get();
  if (frame >= project.length) set({ frame: project.length - 1 });
};
