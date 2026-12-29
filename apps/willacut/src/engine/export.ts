import type { Project, Sequence } from "../core/types";

export type Format = "mp4" | "webm" | "mov" | "wav" | "png";
export interface FormatDef {
  id: Format;
  label: string;
  hint: string;
  ext: string;
  mime: string;
}
export const FORMATS: FormatDef[] = [];

export interface ExportSettings {
  format: Format;
  /** Output height in px. The width follows the sequence's shape. */
  height: number;
  quality: "small" | "good" | "best";
  /** Frames: first, and one past the last. For `png`, only the first is used. */
  from: number;
  to: number;
  captions: boolean;
}
/** Null when this computer can make the format, otherwise a sentence saying why not. */
export async function whyNot(_seq: Sequence, _s: ExportSettings): Promise<string | null> {
  return null;
}
/** A rough size in bytes, for display. */
export function estimateSize(_seq: Sequence, _s: ExportSettings): number {
  return 0;
}
/** Writes the file at a path from `pickSavePath`. Resolves with warnings for the person. */
export async function exportSequence(
  _project: Project,
  _seq: Sequence,
  _s: ExportSettings,
  _path: string,
  _onProgress: (done: number, total: number) => void,
  _signal: AbortSignal,
): Promise<string[]> {
  throw new Error("not built");
}
