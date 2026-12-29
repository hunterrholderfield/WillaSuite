import { produce } from "immer";
import { create } from "zustand";
import { titleCard } from "../engine/factory";
import type { Project, Scene } from "../engine/types";

export type Tool =
  "select" | "hand" | "pivot" | "rect" | "ellipse" | "polygon" | "star" | "pen" | "text";
export type Dialog = null | "welcome" | "export" | "scene" | "help";

export interface KeyRef {
  layerId: string;
  path: string;
  keyId: string;
}

export interface State {
  project: Project;
  /** The project as last saved or opened. The document is unsaved when this differs. */
  saved: Project;
  filePath: string | null;
  past: Project[];
  future: Project[];

  frame: number;
  playing: boolean;
  loop: boolean;
  selection: string[];
  keys: KeyRef[];
  /** Property shown in the curve editor. */
  activeProp: { layerId: string; path: string } | null;
  activeMask: string | null;
  expanded: Record<string, boolean>;

  tool: Tool;
  drawAs: "layer" | "mask";
  lower: "timeline" | "curves";
  guides: boolean;
  motionPaths: boolean;
  quality: 1 | 0.5 | 0.25;
  dialog: Dialog;
  notice: { text: string; bad: boolean; id: number } | null;
  /** Bumped when something outside the document, such as a font or a file, changes the picture. */
  redraw: number;
}

const first = titleCard();

export const useStore = create<State>(() => ({
  project: first,
  saved: first,
  filePath: null,
  past: [],
  future: [],
  frame: 0,
  playing: false,
  loop: true,
  selection: [],
  keys: [],
  activeProp: null,
  activeMask: null,
  expanded: {},
  tool: "select",
  drawAs: "layer",
  lower: "timeline",
  guides: false,
  motionPaths: true,
  quality: 1,
  dialog: "welcome",
  notice: null,
  redraw: 0,
}));

export const get = useStore.getState;
export const set = useStore.setState;

export const activeScene = (p: Project): Scene =>
  p.scenes.find((s) => s.id === p.activeSceneId) ?? p.scenes[0];
export const useScene = () => useStore((s) => activeScene(s.project));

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
export function edit(recipe: (p: Project, scene: Scene) => void, merge?: string) {
  const s = get();
  const next = produce(s.project, (d) => {
    recipe(d, activeScene(d));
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
  const scene = activeScene(project);
  const s = get();
  const ids = new Set(scene.layers.map((l) => l.id));
  return {
    project,
    selection: s.selection.filter((id) => ids.has(id)),
    keys: [],
    activeProp: s.activeProp && ids.has(s.activeProp.layerId) ? s.activeProp : null,
    activeMask: scene.layers.some((l) => l.masks.some((m) => m.id === s.activeMask))
      ? s.activeMask
      : null,
    frame: Math.min(s.frame, scene.duration - 1),
  };
}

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

export function setFrame(f: number) {
  const max = activeScene(get().project).duration - 1;
  set({ frame: Math.min(max, Math.max(0, Math.round(f))) });
}

export function select(ids: string[], additive = false) {
  const cur = get().selection;
  const next = additive
    ? ids.every((i) => cur.includes(i))
      ? cur.filter((i) => !ids.includes(i))
      : [...new Set([...cur, ...ids])]
    : ids;
  set({ selection: next, keys: [], activeMask: null });
}

/** Opens a scene for editing. Not an undo step, because nothing in the document changes shape. */
export function openScene(id: string) {
  const s = get();
  if (s.project.activeSceneId === id) return;
  const project = { ...s.project, activeSceneId: id };
  set({
    project,
    saved: s.saved === s.project ? project : s.saved,
    selection: [],
    keys: [],
    activeProp: null,
    activeMask: null,
    playing: false,
    frame: Math.min(s.frame, activeScene(project).duration - 1),
  });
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
    selection: [],
    keys: [],
    activeProp: null,
    activeMask: null,
    expanded: {},
    dialog: null,
  });
}
