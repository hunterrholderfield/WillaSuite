import { create } from "zustand";
import { tracksOf } from "../../core/edit";
import { clipEnd, sequenceLength } from "../../core/time";
import type { Sequence, TrackKind } from "../../core/types";
import { activeSequence, get, set, useStore } from "../../state/store";
import type { MenuItem } from "../controls";
import type { Hit } from "./hit";

/** What the timeline shows besides the document: sizes, the drag in progress, menus. */
export interface View {
  /** Size of the area with the clips, in px. */
  width: number;
  height: number;
  layout: Layout;
  /** The sequence as it will be when the current drag ends. */
  preview: Sequence | null;
  /** Clips drawn as being dragged. */
  landing: string[];
  snapAt: number | null;
  /** Readout beside the pointer, in window px. */
  tip: { x: number; y: number; text: string; detail?: string } | null;
  /** In content px, so that it grows while the view scrolls. */
  marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  hover: Hit | null;
  /** Clips that a click would cut, and where. */
  cutting: { frame: number; ids: string[] } | null;
  /** The clip or cut that an effect or transition would land on. */
  dropOn: { clip: string } | { trackId: string; frame: number } | null;
  menu: { x: number; y: number; items: (MenuItem | null)[] } | null;
  prompt: { x: number; y: number; label: string; value: string; save: (v: string) => void } | null;
}

export interface Row {
  id: string;
  kind: TrackKind;
  index: number;
  top: number;
  height: number;
}
export interface Layout {
  rows: Row[];
  /** Height of the empty space above the first row, which takes clips for a new track. */
  above: number;
  /** Where the video tracks end and the audio tracks start. */
  middle: number;
  height: number;
}

/** Space for a new track above and below the others. */
const ZONE = 19;
export const DIVIDER = 4;

export function layoutOf(seq: Sequence, viewHeight: number, base: Sequence = seq): Layout {
  const known = new Set(tracksOf(base).map((t) => t.id));
  // A track that a drag is about to make takes the empty space, so that nothing jumps.
  const tall = (t: { id: string; height: number }) => (known.has(t.id) ? t.height : ZONE);
  const total = tracksOf(base).reduce((n, t) => n + t.height, 0) + DIVIDER + 2 * ZONE;
  const made = seq.video.filter((t) => !known.has(t.id)).length * ZONE;
  const above = Math.max(0, ZONE + Math.floor(Math.max(0, viewHeight - total) / 2) - made);
  const rows: Row[] = [];
  let y = above;
  const add = (kind: TrackKind, index: number) => {
    const t = seq[kind][index];
    rows.push({ id: t.id, kind, index, top: y, height: tall(t) });
    y += tall(t);
  };
  for (let i = seq.video.length - 1; i >= 0; i--) add("video", i);
  const middle = y;
  y += DIVIDER;
  for (let i = 0; i < seq.audio.length; i++) add("audio", i);
  return { rows, above, middle, height: Math.max(viewHeight, y + ZONE) };
}

const sameLayout = (a: Layout, b: Layout) =>
  a.height === b.height &&
  a.middle === b.middle &&
  a.rows.length === b.rows.length &&
  a.rows.every((r, i) => {
    const o = b.rows[i];
    return r.id === o.id && r.top === o.top && r.height === o.height && r.index === o.index;
  });

const sequence = () => activeSequence(get().project);

export const useView = create<View>(() => ({
  width: 0,
  height: 0,
  layout: layoutOf(sequence(), 0),
  preview: null,
  landing: [],
  snapAt: null,
  tip: null,
  marquee: null,
  hover: null,
  cutting: null,
  dropOn: null,
  menu: null,
  prompt: null,
}));
export const view = useView.getState;

/** The sequence to draw: the drag in progress, or the document. */
export const shown = () => view().preview ?? sequence();

/** Changes the view, and the layout with it when tracks or sizes change. */
export function setView(patch: Partial<View>) {
  useView.setState(patch);
  relayout();
}
function relayout() {
  const layout = layoutOf(shown(), view().height, sequence());
  if (!sameLayout(layout, view().layout)) useView.setState({ layout });
}
useStore.subscribe((s, before) => {
  if (s.project !== before.project) relayout();
});

/** Clears everything a drag shows. */
export const NOTHING = {
  preview: null,
  landing: [],
  snapAt: null,
  tip: null,
  marquee: null,
  dropOn: null,
} satisfies Partial<View>;

/* ---- Scroll and zoom ---- */

const MAX_ZOOM = 60;
export const zoomRange = (): [number, number] => {
  const length = Math.max(1, sequenceLength(sequence()));
  return [Math.min(0.5, (view().width * 0.5) / length) || 0.01, MAX_ZOOM];
};
/** Room past the last clip, so that there is always space to drop another. */
export const contentWidth = (zoom = get().zoom) =>
  sequenceLength(sequence()) * zoom + view().width * 0.6;
const clampScroll = (x: number, zoom = get().zoom) =>
  Math.max(0, Math.min(contentWidth(zoom) - view().width, x));

export function scrollTo(x: number) {
  const scrollX = Math.round(clampScroll(x));
  if (scrollX !== get().scrollX) set({ scrollX });
}

/** Zooms while the frame at `x` px from the left stays where it is. */
export function zoomTo(zoom: number, x = view().width / 2) {
  const [low, high] = zoomRange();
  const next = Math.max(low, Math.min(high, zoom));
  const frame = (get().scrollX + x) / get().zoom;
  set({ zoom: next, scrollX: Math.round(clampScroll(frame * next - x, next)) });
}

/** Zooms around the playhead when it is in view. */
export function zoomBy(factor: number) {
  const x = get().frame * get().zoom - get().scrollX;
  zoomTo(get().zoom * factor, x >= 0 && x <= view().width ? x : undefined);
}

export function zoomToFit() {
  const length = sequenceLength(sequence()) || 1800;
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view().width - 48) / length);
  set({ zoom, scrollX: 0 });
}

/** Turns the page when the playhead leaves the view. */
export function revealPlayhead() {
  const { frame, zoom, scrollX } = get();
  const { width } = view();
  const x = frame * zoom - scrollX;
  if (width && (x < 0 || x > width - 2)) scrollTo(frame * zoom - (x < 0 ? width * 0.75 : 40));
}

/* ---- Snapping ---- */

const SNAP_PX = 8;

export function snapTargets(seq: Sequence, without: Iterable<string> = [], playhead = true) {
  const skip = new Set(without);
  const all = new Set<number>([0, ...seq.markers.map((m) => m.frame)]);
  if (playhead) all.add(get().frame);
  if (seq.range.in !== null) all.add(seq.range.in);
  if (seq.range.out !== null) all.add(seq.range.out);
  for (const t of tracksOf(seq))
    for (const c of t.clips)
      if (!skip.has(c.id)) {
        all.add(c.start);
        all.add(clipEnd(c));
      }
  return [...all].sort((a, b) => a - b);
}

/** The move closest to `d` that puts one of the points on a target, when one is near. */
export function snapped(targets: number[], points: number[], d: number) {
  if (!get().snap) return { d, at: null };
  let best = { d, at: null as number | null };
  let near = SNAP_PX / get().zoom;
  for (const p of points) {
    const want = p + d;
    let low = 0;
    let high = targets.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (targets[mid] < want) low = mid + 1;
      else high = mid;
    }
    for (const t of [targets[low - 1], targets[low]]) {
      if (t === undefined || Math.abs(t - want) > near) continue;
      if (Math.abs(t - want) === near && best.at !== null) continue;
      near = Math.abs(t - want);
      best = { d: t - p, at: t };
    }
  }
  return best;
}
