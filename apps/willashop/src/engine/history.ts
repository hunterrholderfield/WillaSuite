import { type Canvas, ctxOf } from "./canvas";
import type { DocState } from "./types";

/** A rectangle of pixels changed in place on a canvas both states share. */
export interface Patch {
  canvas: Canvas;
  x: number;
  y: number;
  before: ImageData;
  after: ImageData;
}
export interface Entry {
  label: string;
  before: DocState;
  after: DocState;
  patches: Patch[];
  key?: string;
  at: number;
}
export interface History {
  past: readonly Entry[];
  future: readonly Entry[];
}

const MAX_ENTRIES = 200;
const MAX_BYTES = 1.5e9;
const MERGE_WINDOW = 1200;

function entryBytes(e: Entry, seen: Set<unknown>): number {
  let total = 0;
  const count = (c: Canvas | undefined) => {
    if (c && !seen.has(c)) {
      seen.add(c);
      total += c.width * c.height * 4;
    }
  };
  for (const p of e.patches) total += p.before.data.length * 2;
  for (const s of [e.before, e.after]) {
    count(s.selection?.canvas);
    for (const l of s.layers) {
      if (l.kind === "raster") count(l.canvas);
      count(l.mask?.canvas);
    }
  }
  return total;
}

/**
 * Adds a step. Steps with the same key that arrive close together become one, so dragging a slider
 * is a single undo. `pinned` is the last saved step, which must stay as it is.
 */
export function push(h: History, e: Entry, pinned?: Entry | null): History {
  const last = h.past.at(-1);
  if (
    last &&
    e.key &&
    last.key === e.key &&
    last !== pinned &&
    !e.patches.length &&
    !h.future.length &&
    e.at - last.at < MERGE_WINDOW
  ) {
    return { past: [...h.past.slice(0, -1), { ...last, after: e.after, at: e.at }], future: [] };
  }
  const all = [...h.past, e].slice(-MAX_ENTRIES),
    seen = new Set<unknown>();
  let bytes = 0,
    keep = all.length;
  while (keep > 0) {
    bytes += entryBytes(all[keep - 1], seen);
    if (bytes > MAX_BYTES && all.length - keep >= 3) break;
    keep--;
  }
  return { past: all.slice(keep), future: [] };
}

function restore(e: Entry, side: "before" | "after") {
  const list = side === "before" ? [...e.patches].reverse() : e.patches;
  for (const p of list) ctxOf(p.canvas).putImageData(p[side], p.x, p.y);
}

export function undo(h: History): { history: History; state: DocState; label: string } | null {
  const e = h.past.at(-1);
  if (!e) return null;
  restore(e, "before");
  return {
    history: { past: h.past.slice(0, -1), future: [e, ...h.future] },
    state: e.before,
    label: e.label,
  };
}

export function redo(h: History): { history: History; state: DocState; label: string } | null {
  const e = h.future[0];
  if (!e) return null;
  restore(e, "after");
  return {
    history: { past: [...h.past, e], future: h.future.slice(1) },
    state: e.after,
    label: e.label,
  };
}
