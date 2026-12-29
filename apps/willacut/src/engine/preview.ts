import { liveLevels, onFrame, sequenceScreen, sourceScreen } from "./player";

/** Keeps a canvas showing the active sequence at the playhead, playing or stopped. Returns stop. */
export function mountSequencePreview(canvas: HTMLCanvasElement): () => void {
  return sequenceScreen.mount(canvas);
}
/** Keeps a canvas showing the file open in the clip viewer. Returns stop. */
export function mountSourcePreview(canvas: HTMLCanvasElement): () => void {
  return sourceScreen.mount(canvas);
}
/** The latest sequence frame at preview size, for scopes. Null before the first one. */
export function previewCanvas(): HTMLCanvasElement | null {
  return sequenceScreen.canvases.values().next().value ?? null;
}
/** Runs after every drawn sequence frame. Returns unsubscribe. */
export function onPreviewFrame(run: () => void): () => void {
  return onFrame(run);
}
export interface Levels {
  /** Peak level in decibels, left and right. -100 is silent. */
  master: [number, number];
  tracks: Record<string, [number, number]>;
}
export function levels(): Levels {
  const live = liveLevels();
  if (!live) return { master: [-100, -100], tracks: {} };
  const { master, ...tracks } = live.levels;
  return { master, tracks: live.viewer === "sequence" ? tracks : {} };
}
