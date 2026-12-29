import paper from "paper/dist/paper-core";
import { subsOf } from "./geometry";
import { corner, isSmooth, toPathData } from "./pathData";
import type { PathNode, Pt, ShapeNode, Sub } from "./types";
import { newId } from "./types";

let ready = false;
const setup = () => {
  if (ready) return;
  paper.setup(new paper.Size(1, 1));
  paper.settings.insertItems = false;
  ready = true;
};

const toPaper = (n: ShapeNode): paper.PathItem => {
  setup();
  // Open outlines are closed first, because areas are what gets combined.
  const item = new paper.CompoundPath(toPathData(subsOf(n).map((s) => ({ ...s, closed: true }))));
  item.fillRule = n.type === "path" ? n.rule : "nonzero";
  return item;
};
const fromPath = (p: paper.Path): Sub => ({
  closed: p.closed,
  nodes: p.segments.map((s) => {
    const h = (v: paper.Point): Pt | null =>
      v.length < 1e-6 ? null : { x: s.point.x + v.x, y: s.point.y + v.y };
    const a = { x: s.point.x, y: s.point.y, hi: h(s.handleIn), ho: h(s.handleOut), smooth: false };
    return { ...a, smooth: isSmooth(a) };
  }),
});
const fromPaper = (item: paper.PathItem): Sub[] => {
  const paths =
    item instanceof paper.CompoundPath ? (item.children as paper.Path[]) : [item as paper.Path];
  return paths.map(fromPath).filter((s) => s.nodes.length > 1);
};

// Both kinds of path item have an area, but the typings only list it on Path.
const areaOf = (item: paper.PathItem) => (item as paper.Path).area;

export type BoolOp = "unite" | "subtract" | "intersect" | "exclude" | "divide";
export const BOOL_NAMES: Record<BoolOp, string> = {
  unite: "Merged shape",
  subtract: "Cut shape",
  intersect: "Overlap",
  exclude: "Hollow shape",
  divide: "Piece",
};

/** Combines shapes given in paint order. "subtract" cuts every upper shape out of the lowest one. */
export const combine = (nodes: ShapeNode[], op: BoolOp): PathNode[] => {
  const make = (item: paper.PathItem, from: ShapeNode): PathNode => ({
    id: newId(),
    name: BOOL_NAMES[op],
    visible: true,
    locked: false,
    opacity: from.opacity,
    blend: from.blend,
    type: "path",
    rule: "evenodd",
    rot: 0,
    subs: fromPaper(item),
    style: from.style,
  });
  const items = nodes.map(toPaper);
  if (op === "divide") {
    // Each piece keeps the look of the topmost shape that covers it.
    let pieces: { item: paper.PathItem; from: ShapeNode }[] = [];
    items.forEach((item, i) => {
      let left = item;
      const next: typeof pieces = [];
      for (const p of pieces) {
        next.push(
          { item: p.item.subtract(item), from: p.from },
          { item: p.item.intersect(item), from: nodes[i] },
        );
        left = left.subtract(p.item);
      }
      next.push({ item: left, from: nodes[i] });
      pieces = next.filter((p) => !p.item.isEmpty() && Math.abs(areaOf(p.item)) > 1e-3);
    });
    return pieces.map((p) => make(p.item, p.from));
  }
  const result = items.slice(1).reduce((acc, it) => acc[op](it), items[0]);
  if (result.isEmpty()) return [];
  return [make(result, op === "subtract" ? nodes[0] : nodes[nodes.length - 1])].filter(
    (p) => p.subs.length,
  );
};

/** Turns a freehand stroke into a few smooth curves. */
export const fitCurve = (pts: Pt[], tolerance: number, closed: boolean): Sub => {
  if (pts.length < 3) return { closed: false, nodes: pts.map((p) => corner(p.x, p.y)) };
  setup();
  const path = new paper.Path({ segments: pts.map((p) => [p.x, p.y]), closed });
  path.simplify(tolerance);
  return fromPath(path);
};
