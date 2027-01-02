import { addDrawing, cloneShapes, makeCell, restPose, uid } from "./make";
import { poseAt } from "./tween";
import type { Cell, Drawing, Project, Track } from "./types";

/* Everything here changes the project it is given, which is a draft inside an undo step.
   Cells are always sorted by `at`, and no two start on the same frame. */

/** The cell showing on a frame, or -1 before the first one. */
export function indexAt(t: Track, frame: number): number {
  let lo = 0;
  let hi = t.cells.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t.cells[mid].at <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
export const cellAt = (t: Track, frame: number): Cell | undefined => t.cells[indexAt(t, frame)];

/** One past the last frame a cell shows on. */
export const endOf = (p: Project, t: Track, i: number) =>
  i + 1 < t.cells.length ? t.cells[i + 1].at : Math.max(p.length, t.cells[i].at + 1);

const shift = (t: Track, from: number, by: number) => {
  for (let i = from; i < t.cells.length; i++) t.cells[i].at += by;
};

/** Makes the animation long enough for every cell, keeping at least `hold` frames for the last. */
function fit(p: Project, t: Track, hold = 1) {
  const last = t.cells.at(-1);
  if (last) p.length = Math.max(p.length, last.at + (last.drawing ? hold : 0));
}

const sort = (t: Track) => t.cells.sort((a, b) => a.at - b.at);

/**
 * Starts a new drawing and returns its frame. On the first frame of a drawing the new one goes
 * after it and pushes the rest along. On a later frame of a held drawing, it starts right there.
 */
export function insertDrawing(
  p: Project,
  t: Track,
  frame: number,
  hold: number,
  make: (from: Cell | undefined) => string | null,
): number {
  const i = indexAt(t, frame);
  const from = t.cells[i];
  let at = frame;
  if (from && !(from.drawing === null && from.at === frame)) {
    if (from.at === frame) {
      const last = i === t.cells.length - 1;
      at = last ? frame + hold : t.cells[i + 1].at;
      // An empty gap after this drawing is used up before anything is pushed along.
      const gap = !last && t.cells[i + 1].drawing === null;
      if (gap) {
        const room = endOf(p, t, i + 1) - at;
        if (room <= hold) t.cells.splice(i + 1, 1);
        else t.cells[i + 1].at += hold;
        if (i + 1 < t.cells.length && room < hold) shift(t, i + 1, hold - room);
      } else if (!last) shift(t, i + 1, hold);
    }
  } else if (from) t.cells.splice(i, 1);
  const cell = makeCell(at, make(from), from ? { ...from.pose } : restPose());
  t.cells.push(cell);
  sort(t);
  fit(p, t, hold);
  return at;
}

/** Makes sure there is a drawing to draw on at this frame and returns it. */
export function drawingFor(p: Project, t: Track, frame: number): Drawing {
  const i = indexAt(t, frame);
  const cell = t.cells[i];
  if (cell?.drawing) return p.drawings[cell.drawing];
  const d = addDrawing(p);
  if (cell?.at === frame) cell.drawing = d.id;
  else {
    t.cells.push(makeCell(frame, d.id));
    sort(t);
  }
  return d;
}

/** Changes how long a cell shows for. Everything after it on the layer moves along. */
export function setHold(p: Project, t: Track, id: string, frames: number) {
  const i = t.cells.findIndex((c) => c.id === id);
  if (i < 0) return;
  const end = t.cells[i].at + Math.max(1, Math.round(frames));
  if (i === t.cells.length - 1) {
    if (end < p.length && t.cells[i].drawing) t.cells.push(makeCell(end, null));
    else p.length = Math.max(p.length, end);
    return;
  }
  const by = end - t.cells[i + 1].at;
  shift(t, i + 1, by);
  const last = t.cells.at(-1) as Cell;
  if (last.drawing === null && last.at >= p.length) {
    p.length = Math.max(p.length, last.at);
    t.cells.pop();
  } else fit(p, t);
}

/** Starts the chosen cells earlier or later, stopping at their neighbors. */
export function slide(p: Project, t: Track, ids: Set<string>, by: number): number {
  let lo = -Infinity;
  let hi = Infinity;
  t.cells.forEach((c, i) => {
    if (!ids.has(c.id)) return;
    const before = t.cells[i - 1];
    const after = t.cells[i + 1];
    if (!before) lo = Math.max(lo, 0 - c.at);
    else if (!ids.has(before.id)) lo = Math.max(lo, before.at + 1 - c.at);
    if (after && !ids.has(after.id)) hi = Math.min(hi, after.at - 1 - c.at);
  });
  const d = Math.min(hi, Math.max(lo, by));
  for (const c of t.cells) if (ids.has(c.id)) c.at += d;
  fit(p, t);
  return d;
}

/** Takes cells out and closes the gaps. */
export function removeCells(p: Project, t: Track, ids: Set<string>) {
  for (let i = t.cells.length - 1; i >= 0; i--) {
    const c = t.cells[i];
    if (!ids.has(c.id)) continue;
    const before = t.cells[i - 1];
    // A key inside a movement gives its frames back to the movement.
    const key = before && before.drawing === c.drawing && !ids.has(before.id);
    const length = endOf(p, t, i) - c.at;
    const last = i === t.cells.length - 1;
    t.cells.splice(i, 1);
    if (last && !key && before?.drawing && !ids.has(before.id)) t.cells.push(makeCell(c.at, null));
    else if (!last && !key) shift(t, i, -length);
  }
  dropSpareGaps(t);
}

/** Two empty cells in a row, or an empty one at the very start, do nothing. */
function dropSpareGaps(t: Track) {
  for (let i = t.cells.length - 1; i >= 0; i--)
    if (t.cells[i].drawing === null && (i === 0 || t.cells[i - 1].drawing === null))
      t.cells.splice(i, 1);
}

/** Adds a key at a frame, so the drawing can be somewhere else from there on. */
export function addKey(p: Project, t: Track, frame: number): Cell | null {
  const i = indexAt(t, frame);
  const c = t.cells[i];
  if (!c) return null;
  if (c.at === frame) return c;
  const key = makeCell(frame, c.drawing, poseAt(p, t, frame));
  key.tween = c.tween && { ...c.tween };
  t.cells.splice(i + 1, 0, key);
  return t.cells[i + 1];
}

/** Swaps the chosen cells with the one before (-1) or after (1). How long each is held stays. */
export function reorder(p: Project, t: Track, ids: Set<string>, dir: -1 | 1) {
  const holds = new Map(t.cells.map((c, i) => [c.id, endOf(p, t, i) - c.at]));
  const start = t.cells[0]?.at ?? 0;
  const list = [...t.cells];
  const order = dir < 0 ? list.map((_, i) => i) : list.map((_, i) => list.length - 1 - i);
  for (const i of order) {
    const j = i + dir;
    if (list[j] && ids.has(list[i].id) && !ids.has(list[j].id))
      [list[i], list[j]] = [list[j], list[i]];
  }
  let at = start;
  t.cells = list.map((c) => {
    const moved = { ...c, at };
    at += holds.get(c.id) as number;
    return moved;
  });
  dropSpareGaps(t);
}

export function reverse(p: Project, t: Track, ids: Set<string>) {
  const at = t.cells.flatMap((c, i) => (ids.has(c.id) ? [i] : []));
  const holds = t.cells.map((_, i) => endOf(p, t, i) - t.cells[i].at);
  const old = [...t.cells];
  const oldHolds = [...holds];
  at.forEach((i, k) => {
    const from = at[at.length - 1 - k];
    t.cells[i] = { ...old[from], tween: null };
    holds[i] = oldHolds[from];
  });
  let frame = old[0]?.at ?? 0;
  t.cells.forEach((c, i) => {
    c.at = frame;
    frame += holds[i];
  });
}

export interface Clip {
  cells: (Omit<Cell, "id" | "at"> & { hold: number })[];
  drawings: Record<string, Drawing>;
}

export function copyCells(p: Project, t: Track, ids: Set<string>): Clip {
  const clip: Clip = { cells: [], drawings: {} };
  t.cells.forEach((c, i) => {
    if (!ids.has(c.id)) return;
    clip.cells.push({
      drawing: c.drawing,
      pose: c.pose,
      tween: c.tween,
      hold: endOf(p, t, i) - c.at,
    });
    if (c.drawing) clip.drawings[c.drawing] = p.drawings[c.drawing];
  });
  return clip;
}

/**
 * Lays copied cells down from a frame on, over whatever is there. Linked copies show the same
 * drawings, so a change to one shows in all of them. Otherwise each drawing is copied.
 */
export function pasteCells(
  p: Project,
  t: Track,
  clip: Clip,
  frame: number,
  linked: boolean,
): string[] {
  const length = clip.cells.reduce((n, c) => n + c.hold, 0);
  const end = frame + length;
  if (!length) return [];
  // Whatever was showing at the end of the pasted stretch carries on after it.
  const i = indexAt(t, end);
  const after = t.cells[i];
  const carry = end < p.length && after?.at !== end ? (after?.drawing ?? null) : undefined;
  const pose = after?.pose;
  t.cells = t.cells.filter((c) => c.at < frame || c.at >= end);
  const made = new Map<string, string>();
  let at = frame;
  const ids: string[] = [];
  for (const c of clip.cells) {
    let drawing = c.drawing;
    if (drawing && !(linked && p.drawings[drawing])) {
      const known = made.get(drawing);
      const fresh = known ?? addDrawing(p, cloneShapes(clip.drawings[drawing].shapes)).id;
      made.set(drawing, fresh);
      drawing = fresh;
    }
    const cell: Cell = {
      id: uid(),
      at,
      drawing,
      pose: { ...c.pose },
      tween: c.tween && { ...c.tween },
    };
    t.cells.push(cell);
    ids.push(cell.id);
    at += c.hold;
  }
  if (carry !== undefined) t.cells.push(makeCell(end, carry, pose ? { ...pose } : restPose()));
  sort(t);
  dropSpareGaps(t);
  p.length = Math.max(p.length, end);
  return ids;
}

/** Repeats cells with linked copies until the end of the animation. */
export function repeatToEnd(p: Project, t: Track, ids: Set<string>) {
  const clip = copyCells(p, t, ids);
  const length = clip.cells.reduce((n, c) => n + c.hold, 0);
  const last = t.cells.findLastIndex((c) => ids.has(c.id));
  if (!length || last < 0) return;
  let at = endOf(p, t, last);
  const end = p.length;
  while (at < end) {
    pasteCells(p, t, clip, at, true);
    at += length;
  }
  t.cells = t.cells.filter((c) => c.at < end);
  p.length = end;
}

/** Numbers a layer's drawings in the order they first appear. */
export function numbers(t: Track): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of t.cells) if (c.drawing && !out.has(c.drawing)) out.set(c.drawing, out.size + 1);
  return out;
}

/** Drops drawings and files that nothing shows any more. */
export function tidy(p: Project): Project {
  const used = new Set(p.layers.flatMap((l) => l.cells.map((c) => c.drawing)));
  const drawings = Object.fromEntries(Object.entries(p.drawings).filter(([id]) => used.has(id)));
  const files = new Set<string>(p.sounds.map((s) => s.asset));
  for (const d of Object.values(drawings))
    for (const s of d.shapes) if (s.kind === "picture") files.add(s.asset);
  return { ...p, drawings, assets: p.assets.filter((a) => files.has(a.id)) };
}
