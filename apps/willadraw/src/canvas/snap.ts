import { boundsOf } from "../model/geometry";
import type { Box, Doc, Node, Pt } from "../model/types";
import type { SnapLine } from "../state/store";
import { get } from "../state/store";

export interface Targets {
  x: number[];
  y: number[];
}

/** Edges and centers that a drag can line up with, leaving out what is being dragged. */
export const snapTargets = (doc: Doc, exclude: string[] = []): Targets => {
  const s = get(),
    t: Targets = { x: [], y: [] };
  for (const g of doc.guides) t[g.axis].push(g.pos);
  if (!s.snap) return t;
  const skip = new Set(exclude);
  const add = (b: Box | null) => {
    if (!b) return;
    t.x.push(b.x, b.x + b.w / 2, b.x + b.w);
    t.y.push(b.y, b.y + b.h / 2, b.y + b.h);
  };
  doc.artboards.forEach(add);
  let budget = 400;
  const go = (list: Node[], depth: number) => {
    for (const n of list) {
      if (!n.visible || skip.has(n.id) || budget-- < 0) continue;
      if (n.type === "group" && depth < 1) go(n.children, depth + 1);
      else add(boundsOf(n));
    }
  };
  go(doc.layers, 0);
  return t;
};

const nearest = (values: number[], list: number[], tol: number) => {
  let best: { d: number; pos: number } | null = null;
  for (const v of values)
    for (const pos of list) {
      const d = pos - v;
      if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, pos };
    }
  return best;
};
const axis = (values: number[], list: number[]) => {
  const s = get(),
    tol = 6 / s.view.z,
    hit = nearest(values, list, tol);
  if (hit || !s.grid || !s.snap) return hit;
  // Without a closer target, the first value goes to the grid.
  const pos = Math.round(values[0] / s.gridSize) * s.gridSize;
  return { d: pos - values[0], pos: null };
};

export const snapBox = (b: Box, t: Targets): { dx: number; dy: number; lines: SnapLine[] } => {
  const x = axis([b.x, b.x + b.w / 2, b.x + b.w], t.x),
    y = axis([b.y, b.y + b.h / 2, b.y + b.h], t.y);
  return { dx: x?.d ?? 0, dy: y?.d ?? 0, lines: lines(x?.pos, y?.pos) };
};
export const snapPoint = (p: Pt, t: Targets): Pt => {
  const x = axis([p.x], t.x),
    y = axis([p.y], t.y);
  pending = lines(x?.pos, y?.pos);
  return { x: p.x + (x?.d ?? 0), y: p.y + (y?.d ?? 0) };
};
const lines = (x?: number | null, y?: number | null): SnapLine[] => [
  ...(x != null ? [{ axis: "x" as const, pos: x }] : []),
  ...(y != null ? [{ axis: "y" as const, pos: y }] : []),
];
let pending: SnapLine[] = [];
/** The lines from the last snapPoint call. */
export const takeLines = () => {
  const p = pending;
  pending = [];
  return p;
};
