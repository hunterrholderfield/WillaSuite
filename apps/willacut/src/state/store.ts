import { produce } from "immer";
import { create } from "zustand";
import { makeProject } from "../core/factory";
import { sequenceLength } from "../core/time";
import type { Project, Sequence } from "../core/types";

/** `select` moves and trims, `cut` splits, `slip` changes which part of the file shows, `hand` pans. */
export type Tool = "select" | "cut" | "ripple" | "roll" | "slip" | "slide" | "hand";
export type Dialog = null | "welcome" | "export" | "sequence" | "speed" | "relink" | "help";
export type LeftTab = "media" | "titles" | "effects" | "transitions" | "captions";
export type RightTab = "inspector" | "mixer" | "scopes";

export interface State {
  project: Project;
  /** The project as last saved or opened. The document is unsaved when this differs. */
  saved: Project;
  filePath: string | null;
  past: Project[];
  future: Project[];

  /** Playhead, in frames of the active sequence. */
  frame: number;
  /** 0 is stopped. 1 is normal, 2 is double, -1 is backwards. */
  shuttle: number;
  loop: boolean;

  /** Ids of selected clips, on any track. */
  selection: string[];
  /** Id of the selected transition. Selecting clips clears it, and the other way round. */
  transition: string | null;
  /** Selected keyframes, by id. */
  keys: string[];
  /** Selected files in the media panel. */
  mediaSelection: string[];

  /** File open in the clip viewer, and its position in seconds. */
  sourceId: string | null;
  sourceTime: number;
  viewer: "source" | "sequence";

  tool: Tool;
  snap: boolean;
  /** Edits to one clip of a linked pair also change the other. */
  linked: boolean;
  /** Tracks that receive pasted and inserted clips. Null uses the first track of that kind. */
  targetVideo: string | null;
  targetAudio: string | null;

  /** Timeline zoom in px per frame, and scroll in px. */
  zoom: number;
  scrollX: number;

  left: LeftTab;
  right: RightTab;
  /** Preview resolution. Exports always use full. */
  quality: 1 | 0.5 | 0.25;
  safeAreas: boolean;
  dialog: Dialog;
  notice: { text: string; bad: boolean; id: number } | null;
  /** Bumped when something outside the document, such as a font or a file, changes the picture. */
  redraw: number;
  /** Ids of media whose files cannot be read. */
  offline: string[];
  /** Why, for the ones that are there but cannot be opened on this computer. */
  unreadable: Record<string, string>;
}

const first = makeProject();

export const useStore = create<State>(() => ({
  project: first,
  saved: first,
  filePath: null,
  past: [],
  future: [],
  frame: 0,
  shuttle: 0,
  loop: false,
  selection: [],
  transition: null,
  keys: [],
  mediaSelection: [],
  sourceId: null,
  sourceTime: 0,
  viewer: "sequence",
  tool: "select",
  snap: true,
  linked: true,
  targetVideo: null,
  targetAudio: null,
  zoom: 4,
  scrollX: 0,
  left: "media",
  right: "inspector",
  quality: 0.5,
  safeAreas: false,
  dialog: "welcome",
  notice: null,
  redraw: 0,
  offline: [],
  unreadable: {},
}));

export const get = useStore.getState;
export const set = useStore.setState;

export const activeSequence = (p: Project): Sequence =>
  p.sequences.find((s) => s.id === p.activeSequenceId) ?? p.sequences[0];
export const useSequence = () => useStore((s) => activeSequence(s.project));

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
export function edit(recipe: (p: Project, seq: Sequence) => void, merge?: string) {
  const s = get();
  const next = produce(s.project, (d) => {
    recipe(d, activeSequence(d));
  });
  if (next === s.project) return;
  const merged = merge !== undefined && merge === gesture;
  gesture = merge ?? null;
  set({
    project: next,
    past: merged ? s.past : [...s.past.slice(-HISTORY + 1), s.project],
    future: [],
  });
  set(settle(next));
}

export function endGesture() {
  gesture = null;
}

/** Drops references to things that no longer exist after the project changes underneath them. */
function settle(project: Project): Partial<State> {
  const seq = activeSequence(project);
  const s = get();
  const tracks = [...seq.video, ...seq.audio];
  const ids = new Set(tracks.flatMap((t) => t.clips.map((c) => c.id)));
  const selection = s.selection.filter((id) => ids.has(id));
  const hasTrack = (id: string | null) => tracks.some((t) => t.id === id);
  const media = new Set(project.media.map((m) => m.id));
  const mediaSelection = s.mediaSelection.filter((id) => media.has(id));
  return {
    project,
    // Keeping the same array when nothing changed spares needless redraws.
    selection: selection.length === s.selection.length ? s.selection : selection,
    mediaSelection:
      mediaSelection.length === s.mediaSelection.length ? s.mediaSelection : mediaSelection,
    transition: tracks.some((t) => t.transitions.some((x) => x.id === s.transition))
      ? s.transition
      : null,
    targetVideo: hasTrack(s.targetVideo) ? s.targetVideo : null,
    targetAudio: hasTrack(s.targetAudio) ? s.targetAudio : null,
    sourceId: s.sourceId && media.has(s.sourceId) ? s.sourceId : null,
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

/** Moves the playhead. It can sit one past the last frame, which is where the next clip goes. */
export function setFrame(f: number) {
  const max = sequenceLength(activeSequence(get().project));
  set({ frame: Math.min(max, Math.max(0, Math.round(f))) });
}

/** Opens a sequence for editing. Not an undo step, because nothing in the document changes. */
export function openSequence(id: string) {
  const s = get();
  if (s.project.activeSequenceId === id) return;
  endGesture();
  const project = { ...s.project, activeSequenceId: id };
  set({
    project,
    saved: s.saved === s.project ? project : s.saved,
    selection: [],
    transition: null,
    keys: [],
    shuttle: 0,
    frame: 0,
    scrollX: 0,
    targetVideo: null,
    targetAudio: null,
    viewer: "sequence",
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
    scrollX: 0,
    shuttle: 0,
    selection: [],
    transition: null,
    keys: [],
    mediaSelection: [],
    sourceId: null,
    sourceTime: 0,
    viewer: "sequence",
    targetVideo: null,
    targetAudio: null,
    offline: [],
    unreadable: {},
    dialog: null,
  });
}
