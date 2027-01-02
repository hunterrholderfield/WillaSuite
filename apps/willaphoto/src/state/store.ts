import { create } from "zustand";
import type { Histogram } from "../engine/auto";
import type { Work } from "../host/host";
import { fullEdits, type Part, usualParts } from "../model/edits";
import { inPlace, matcher, noFilter, type Place, type Sort, sorted } from "../model/library";
import { presets } from "../model/presets";
import type { Album, Edits, Filter, Patch, Photo, Preset } from "../model/types";

export type Screen = "grid" | "one" | "compare" | "edit";
export type Tool = "adjust" | "crop" | "masks" | "heal" | "presets" | "info";

export interface Settings {
  theme: "dark" | "light" | "system";
  /** Height of the rows in the grid. */
  size: number;
  sort: Sort;
  /** Go to the next photo after a rating, flag or label. */
  advance: boolean;
  presets: Preset[];
  parts: Part[];
  /** Which folds of the side panel are open. */
  panels: Record<string, boolean>;
  exportAs: ExportAs;
  seen: boolean;
}

export interface ExportAs {
  format: "jpeg" | "png" | "tiff";
  quality: number;
  deep: boolean;
  wide: boolean;
  /** Long edge in pixels, 0 for full size. */
  edge: number;
  sharpen: "none" | "some" | "more";
  notes: "all" | "noplace" | "none";
  /** Null puts files next to the originals. */
  folder: string | null;
  subfolder: string;
  name: string;
}

export const defaults: Settings = {
  theme: "dark",
  size: 190,
  sort: { by: "taken", down: true },
  advance: false,
  presets: [],
  parts: usualParts,
  panels: { light: true, color: true },
  exportAs: {
    format: "jpeg",
    quality: 90,
    deep: false,
    wide: false,
    edge: 0,
    sharpen: "some",
    notes: "all",
    folder: null,
    subfolder: "Exported",
    name: "{name}",
  },
  seen: false,
};

export type Dialog =
  | { kind: "export"; ids: number[] }
  | { kind: "remove"; ids: number[] }
  | { kind: "album"; album: Album; add: number[] }
  | { kind: "deleteAlbum"; album: Album }
  | { kind: "forget"; path: string }
  | { kind: "copyIn" }
  | { kind: "parts"; use: "copy" | "preset" }
  | { kind: "settings" }
  | { kind: "keys" };

/** One step that can be undone. */
export interface Step {
  label: string;
  /** Steps with the same key that follow quickly become one. */
  key: string;
  time: number;
  photos: { id: number; before: Patch; after: Patch }[];
  albums: { id: number; before: number[]; after: number[] }[];
}

export interface Brush {
  /** Paints on a fade or an oval too, when it is on. */
  on: boolean;
  /** Sizes are percent of the long edge. */
  size: number;
  feather: number;
  flow: number;
  erase: boolean;
  /** Shows the mask in red even when it already does something. */
  red: boolean;
}

/** How the next repair will be. */
export interface Spot {
  kind: "heal" | "clone";
  size: number;
  feather: number;
  opacity: number;
}

/** What the big picture shows. The middle is a share of the crop. */
export interface Look {
  /** Screen pixels per photo pixel, 0 to fit. */
  zoom: number;
  x: number;
  y: number;
}

export interface State {
  ready: boolean;
  photos: Map<number, Photo>;
  albums: Album[];
  roots: string[];
  settings: Settings;

  screen: Screen;
  place: Place;
  filter: Filter;
  /** In the order people picked them. */
  selected: number[];
  current: number | null;

  tool: Tool;
  /** Edits that are being dragged and not kept yet. */
  live: { id: number; edits: Edits } | null;
  mask: number | null;
  heal: number | null;
  look: Look;
  before: "off" | "on" | "split";
  clipping: boolean;
  histogram: Histogram | null;
  /** The temperature that the camera chose for this photo, 0 when unknown. */
  kelvin: number;
  /** Picks a neutral spot with the next click. */
  picking: "white" | "range" | null;
  brush: Brush;
  spot: Spot;
  /** A look under the pointer, shown but not kept. */
  trying: Partial<Edits> | null;
  copied: { edits: Partial<Edits>; raw: boolean } | null;

  undo: Step[];
  redo: Step[];
  works: Work[];
  exporting: { done: number; total: number; stop: boolean } | null;
  dialog: Dialog | null;
  dropping: boolean;
  /** Messages for the corner of the window. */
  notes: { text: string; bad: boolean }[];
}

export const useApp = create<State>(() => ({
  ready: false,
  photos: new Map(),
  albums: [],
  roots: [],
  settings: defaults,
  screen: "grid",
  place: { kind: "all" },
  filter: noFilter,
  selected: [],
  current: null,
  tool: "adjust",
  live: null,
  mask: null,
  heal: null,
  look: { zoom: 0, x: 0.5, y: 0.5 },
  before: "off",
  clipping: false,
  histogram: null,
  kelvin: 0,
  picking: null,
  brush: { on: false, size: 8, feather: 60, flow: 60, erase: false, red: false },
  spot: { kind: "heal", size: 2, feather: 40, opacity: 100 },
  trying: null,
  copied: null,
  undo: [],
  redo: [],
  works: [],
  exporting: null,
  dialog: null,
  dropping: false,
  notes: [],
}));

export const get = useApp.getState;
export const set = useApp.setState;

export const say = (text: string, bad = false) =>
  set((s) => ({ notes: [...s.notes, { text, bad }] }));

/** Remembers the last answer, for lists that take a while to make. */
const once = <A extends unknown[], R>(make: (...a: A) => R) => {
  let last: A | null = null,
    answer: R;
  return (...a: A): R => {
    if (!last || a.some((v, i) => v !== last?.[i])) {
      answer = make(...a);
      last = a;
    }
    return answer;
  };
};

const listed = once((photos: Map<number, Photo>) => [...photos.values()]);
export const everyPhoto = (s: State) => listed(s.photos);

const shown = once(
  (photos: Map<number, Photo>, place: Place, filter: Filter, sort: Sort, albums: Album[]) =>
    sorted(inPlace(listed(photos), place, albums).filter(matcher(filter)), sort),
);
/** The photos on screen, in order. */
export const visible = (s: State) => shown(s.photos, s.place, s.filter, s.settings.sort, s.albums);

export const currentPhoto = (s: State) =>
  s.current === null ? undefined : s.photos.get(s.current);

const filled = new WeakMap<Photo, Edits>();
/** All settings of a photo, without what is being dragged. */
export const keptEdits = (p: Photo): Edits => {
  let e = filled.get(p);
  if (!e) {
    e = fullEdits(p);
    filled.set(p, e);
  }
  return e;
};

export const editsOf = (s: State, p: Photo): Edits =>
  s.live?.id === p.id ? s.live.edits : keptEdits(p);

/** What an action applies to: every picked photo in the grid, else the one on screen. */
export const targets = (s: State): number[] => {
  if (s.screen === "grid") return s.selected;
  return s.current === null ? [] : [s.current];
};

const joined = once((own: Preset[]) => [...presets, ...own]);
export const allPresets = (s: State) => joined(s.settings.presets);
