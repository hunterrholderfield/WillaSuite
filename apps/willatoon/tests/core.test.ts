import { expect, test } from "vitest";
import { flood } from "../src/core/fill";
import {
  apply,
  bend,
  bounds,
  erase,
  inRing,
  invert,
  movePivot,
  mul,
  poseMatrix,
  ringArea,
  simplify,
  strokeRings,
} from "../src/core/geom";
import {
  addDrawing,
  makeArea,
  makeCell,
  makeProject,
  makeStroke,
  restPose,
} from "../src/core/make";
import {
  addKey,
  copyCells,
  endOf,
  insertDrawing,
  pasteCells,
  removeCells,
  reorder,
  repeatToEnd,
  reverse,
  setHold,
  slide,
  tidy,
} from "../src/core/timeline";
import { morph, viewAt } from "../src/core/tween";
import type { Area, Project, Stroke, Track } from "../src/core/types";

const near = (a: number[], b: number[]) => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => {
    expect(v).toBeCloseTo(b[i], 4);
  });
};

/** A project whose layer shows drawings 1, 2, 3... starting on the given frames. 0 is a gap. */
function strip(length: number, ...cells: [at: number, n: number][]): [Project, Track] {
  const p = makeProject();
  p.length = length;
  p.drawings = {};
  const ids: string[] = [];
  for (let i = 0; i < 9; i++) ids.push(addDrawing(p).id);
  p.layers[0].cells = cells.map(([at, n]) => makeCell(at, n ? ids[n - 1] : null));
  return [p, p.layers[0]];
}
const show = (p: Project, t: Track) =>
  t.cells.map((c) => [c.at, c.drawing ? Object.keys(p.drawings).indexOf(c.drawing) + 1 : 0]);
const pick = (t: Track, ...at: number[]) => new Set(at.map((i) => t.cells[i].id));

test("poses invert, and moving the pivot keeps the drawing where it is", () => {
  const pose = { ...restPose(10, 20), x: 5, y: -3, rot: 30, sx: 2, sy: 0.5 };
  const m = poseMatrix(pose);
  near(mul(m, invert(m)), [1, 0, 0, 1, 0, 0]);
  near(apply(m, 10, 20), [15, 17]);
  near(poseMatrix(movePivot(pose, 90, -40)), m);
});

test("every ring of a stroke winds the same way, even around hairpins", () => {
  const rings = strokeRings({ pts: [0, 0, 20, 100, 0, 30, 5, 4, 20, 100, 60, 8, 20, 90, 20] });
  expect(rings.length).toBeGreaterThan(1);
  for (const r of rings) expect(ringArea(r)).toBeLessThan(0);
  expect(strokeRings({ pts: [5, 5, 10] })).toHaveLength(1);
});

test("simplify keeps changes in width", () => {
  const pts = [0, 0, 4, 50, 0, 30, 100, 0, 4];
  expect(simplify(pts, 3, 1)).toHaveLength(9);
  expect(simplify([0, 0, 4, 50, 0, 4, 100, 0, 4], 3, 1)).toHaveLength(6);
});

test("the eraser splits what it crosses and leaves the rest alone", () => {
  const line = makeStroke([0, 50, 10, 100, 50, 10], "#000000");
  const far = makeStroke([0, 500, 10, 100, 500, 10], "#000000");
  const box = makeArea([[20, 0, 80, 0, 80, 40, 20, 40]], "#ff0000");
  const out = erase([line, far, box], makeStroke([50, 20, 20, 50, 100, 20], "#000000"));
  expect(out).toHaveLength(4);
  expect(out).toContain(far);
  const halves = out.slice(0, 2) as Area[];
  expect(bounds(halves[0])[2] <= 41 || bounds(halves[0])[0] >= 59).toBe(true);
  // A hole stays a hole.
  const [ring] = erase(
    [makeArea([[0, 0, 100, 0, 100, 100, 0, 100]], "#000000")],
    makeStroke([50, 50, 20], "#000000"),
  ) as Area[];
  expect(ring.rings).toHaveLength(2);
  expect(erase([line], makeStroke([-20, 50, 90, 120, 50, 90], "#000000"))).toHaveLength(0);
});

test("bending moves only what is near", () => {
  const line = makeStroke([0, 0, 4, 400, 0, 4], "#000000", true);
  const bent = bend(line, 200, 0, 0, 50, 80) as Stroke;
  expect(bounds(bent)[3]).toBeGreaterThan(40);
  expect(bent.pts.slice(0, 2)).toEqual([0, 0]);
  expect(bend(line, 200, 900, 0, 50, 80)).toBe(line);
});

/** White paper with a black square outline, 2 pixels thick, open at the top right by `gap`. */
function paper(gap = 0) {
  const w = 60;
  const data = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let i = 10; i < 50; i++)
    for (const d of [0, 1])
      for (const [x, y] of [
        [i, 10 + d],
        [i, 48 + d],
        [10 + d, i],
        [48 + d, i],
      ]) {
        if (y < 12 && x >= 46 - gap && x < 46) continue;
        data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
      }
  return data;
}

test("fill stays inside the lines and tucks under them", () => {
  const patch = flood(paper(), 60, 60, 30, 30, 0);
  expect(patch?.size).toBe(36 * 36);
  const [ring] = patch?.rings ?? [];
  expect(ringArea(ring)).toBeGreaterThan(38 * 38);
  expect(ringArea(ring)).toBeLessThan(40.5 * 40.5);
});

test("fill leaks through a gap unless told to close it", () => {
  expect(flood(paper(4), 60, 60, 30, 30, 0)?.size).toBeGreaterThan(2000);
  const closed = flood(paper(4), 60, 60, 30, 30, 8);
  expect(closed?.size).toBeGreaterThan(1250);
  expect(closed?.size).toBeLessThan(1330);
  // Filling the outside leaves the square as a hole.
  const outside = flood(paper(), 60, 60, 3, 3, 0);
  expect(outside?.rings).toHaveLength(2);
  expect(inRing(outside?.rings[1] ?? [], 30, 30)).toBe(true);
});

test("a new drawing goes after the current one and pushes the rest along", () => {
  const [p, t] = strip(8, [0, 1], [2, 2], [4, 3]);
  expect(insertDrawing(p, t, 0, 2, () => addDrawing(p).id)).toBe(2);
  expect(show(p, t)).toEqual([
    [0, 1],
    [2, 10],
    [4, 2],
    [6, 3],
  ]);
  expect(p.length).toBe(8);
});

test("a new drawing cuts a held one, and extends the animation at the end", () => {
  const [p, t] = strip(8, [0, 1]);
  expect(insertDrawing(p, t, 5, 2, () => addDrawing(p).id)).toBe(5);
  expect(show(p, t)).toEqual([
    [0, 1],
    [5, 10],
  ]);
  const [q, u] = strip(2, [0, 1]);
  expect(insertDrawing(q, u, 0, 2, () => addDrawing(q).id)).toBe(2);
  expect(q.length).toBe(4);
});

test("a new drawing uses up an empty gap first", () => {
  const [p, t] = strip(12, [0, 1], [2, 0], [8, 2]);
  insertDrawing(p, t, 0, 2, () => addDrawing(p).id);
  expect(show(p, t)).toEqual([
    [0, 1],
    [2, 10],
    [4, 0],
    [8, 2],
  ]);
  const [q, u] = strip(12, [0, 1], [2, 0], [3, 2]);
  insertDrawing(q, u, 0, 2, () => addDrawing(q).id);
  expect(show(q, u)).toEqual([
    [0, 1],
    [2, 10],
    [4, 2],
  ]);
  // On the gap itself, the drawing takes its place.
  const [r, v] = strip(12, [0, 1], [2, 0]);
  insertDrawing(r, v, 2, 2, () => addDrawing(r).id);
  expect(show(r, v)).toEqual([
    [0, 1],
    [2, 10],
  ]);
});

test("holding a drawing longer moves the rest along", () => {
  const [p, t] = strip(6, [0, 1], [2, 2], [4, 3]);
  setHold(p, t, t.cells[0].id, 4);
  expect(t.cells.map((c) => c.at)).toEqual([0, 4, 6]);
  expect(p.length).toBe(7);
  setHold(p, t, t.cells[2].id, 5);
  expect(p.length).toBe(11);
  setHold(p, t, t.cells[2].id, 1);
  expect(show(p, t).at(-1)).toEqual([7, 0]);
});

test("sliding stops at the neighbors", () => {
  const [p, t] = strip(12, [0, 1], [4, 2], [8, 3]);
  expect(slide(p, t, pick(t, 1), -9)).toBe(-3);
  expect(slide(p, t, pick(t, 1), 20)).toBe(6);
  expect(slide(p, t, pick(t, 0), -1)).toBe(0);
});

test("removing closes the gap, but a key gives its frames back", () => {
  const [p, t] = strip(8, [0, 1], [2, 2], [5, 3]);
  removeCells(p, t, pick(t, 1));
  expect(show(p, t)).toEqual([
    [0, 1],
    [2, 3],
  ]);
  const [q, u] = strip(12, [0, 1], [4, 1], [8, 1]);
  removeCells(q, u, pick(u, 1));
  expect(u.cells.map((c) => c.at)).toEqual([0, 8]);
  removeCells(q, u, new Set(u.cells.map((c) => c.id)));
  expect(u.cells).toEqual([]);
});

test("reorder and reverse keep how long each drawing is held", () => {
  const [p, t] = strip(9, [0, 1], [1, 2], [3, 3]);
  reorder(p, t, pick(t, 1), 1);
  expect(show(p, t)).toEqual([
    [0, 1],
    [1, 3],
    [7, 2],
  ]);
  reverse(p, t, new Set(t.cells.map((c) => c.id)));
  expect(show(p, t)).toEqual([
    [0, 2],
    [2, 3],
    [8, 1],
  ]);
});

test("pasting lays cells over what is there and lets it carry on after", () => {
  const [p, t] = strip(12, [0, 1], [2, 2], [4, 3]);
  const clip = copyCells(p, t, pick(t, 0, 1));
  pasteCells(p, t, clip, 6, true);
  expect(show(p, t)).toEqual([
    [0, 1],
    [2, 2],
    [4, 3],
    [6, 1],
    [8, 2],
    [10, 3],
  ]);
  pasteCells(p, t, clip, 10, false);
  const last = show(p, t).slice(-2);
  expect(last.map(([at]) => at)).toEqual([10, 12]);
  expect(last[0][1]).toBeGreaterThan(9);
  expect(p.length).toBe(14);
});

test("a cycle repeats to the end with linked drawings", () => {
  const [p, t] = strip(9, [0, 1], [2, 2], [4, 0]);
  repeatToEnd(p, t, pick(t, 0, 1));
  expect(show(p, t)).toEqual([
    [0, 1],
    [2, 2],
    [4, 1],
    [6, 2],
    [8, 1],
  ]);
  expect(p.length).toBe(9);
});

test("a movement eases, steps, and can be split without a jump", () => {
  const [p, t] = strip(20, [0, 1], [10, 1]);
  t.cells[1].pose = { ...restPose(), x: 100, alpha: 0 };
  t.cells[0].tween = { kind: "move", ease: "linear", step: 1 };
  expect(viewAt(p, t, 5).pose.x).toBeCloseTo(50);
  expect(viewAt(p, t, 15).pose.x).toBe(100);
  t.cells[0].tween.step = 2;
  expect(viewAt(p, t, 5).pose.x).toBeCloseTo(40);
  const before = viewAt(p, t, 4).pose;
  expect(addKey(p, t, 4)?.pose).toEqual(before);
  expect(viewAt(p, t, 6).pose.x).toBeCloseTo(60);
  expect(endOf(p, t, 2)).toBe(20);
});

test("morphing meets both drawings and does not turn lines around", () => {
  const a = { id: "a", shapes: [makeStroke([0, 0, 2, 100, 0, 2], "#000000")] };
  const b = { id: "b", shapes: [makeStroke([100, 50, 6, 50, 80, 6, 0, 50, 6], "#000000")] };
  const half = morph(a, b, 0.5).shapes[0] as Stroke;
  expect(half.pts.slice(0, 3)).toEqual([0, 25, 4]);
  expect(half.pts.slice(-3)).toEqual([100, 25, 4]);
  const sq = (x: number, s: number) => [x, 0, x + s, 0, x + s, s, x, s];
  const c = { id: "c", shapes: [makeArea([sq(0, 10)], "#000000")] };
  const d = {
    id: "d",
    shapes: [makeArea([[...sq(100, 20).slice(4), ...sq(100, 20).slice(0, 4)]], "#ffffff")],
  };
  const mid = morph(c, d, 0.5).shapes[0] as Area;
  expect(Math.abs(ringArea(mid.rings[0]))).toBeCloseTo(225);
});

test("tidy drops drawings that no cell shows", () => {
  const [p] = strip(4, [0, 1], [2, 2]);
  expect(Object.keys(tidy(p).drawings)).toHaveLength(2);
});
