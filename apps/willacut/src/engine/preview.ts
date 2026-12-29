/** Keeps a canvas showing the active sequence at the playhead, playing or stopped. Returns stop. */
export function mountSequencePreview(_canvas: HTMLCanvasElement): () => void {
  return () => {};
}
/** Keeps a canvas showing the file open in the clip viewer. Returns stop. */
export function mountSourcePreview(_canvas: HTMLCanvasElement): () => void {
  return () => {};
}
/** The latest sequence frame at preview size, for scopes. Null before the first one. */
export function previewCanvas(): HTMLCanvasElement | null {
  return null;
}
/** Runs after every drawn sequence frame. Returns unsubscribe. */
export function onPreviewFrame(_run: () => void): () => void {
  return () => {};
}
export interface Levels {
  /** Peak level in decibels, left and right. -100 is silent. */
  master: [number, number];
  tracks: Record<string, [number, number]>;
}
export function levels(): Levels {
  return { master: [-100, -100], tracks: {} };
}
