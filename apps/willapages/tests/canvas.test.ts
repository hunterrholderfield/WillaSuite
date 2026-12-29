import { describe, expect, it } from "vitest";
import {
  type Frame,
  frameAround,
  framePoint,
  lineBetween,
  refit,
  resizeFrame,
  steps45,
} from "../src/canvas/frame";
import { touches } from "../src/canvas/hit";
import { rulerStep } from "../src/canvas/Rulers";
import { nearest } from "../src/canvas/snap";
import { movement } from "../src/canvas/TextInput";
import { newDoc, newLine, newShape } from "../src/model/doc";
import { drawList, flatOutline, lineParts } from "../src/render/outline";

const at = (p: { x: number; y: number }) => [p.x, p.y].map((v) => +v.toFixed(6));

describe("resizing", () => {
  const f: Frame = { x: 100, y: 50, w: 80, h: 40, rot: 30 };
  it("keeps the opposite handle of a turned frame in place and follows the pointer", () => {
    const to = { x: 260, y: 190 };
    const next = resizeFrame(f, [1, 1], to);
    expect(at(framePoint(next, [0, 0]))).toEqual(at(framePoint(f, [0, 0])));
    expect(at(framePoint(next, [1, 1]))).toEqual(at(to));
  });
  it("changes one direction with a side handle", () => {
    const next = resizeFrame(f, [1, 0.5], { x: 300, y: 300 });
    expect(next.h).toBe(40);
    expect(at(framePoint(next, [0, 0.5]))).toEqual(at(framePoint(f, [0, 0.5])));
  });
  it("holds proportions and the center", () => {
    const next = resizeFrame(f, [0, 0], { x: 20, y: 10 }, { keep: true, center: true });
    expect(next.w / next.h).toBeCloseTo(2);
    expect(at(framePoint(next, [0.5, 0.5]))).toEqual([140, 70]);
  });
  it("goes on past the other side", () => {
    const next = resizeFrame({ ...f, rot: 0 }, [1, 1], { x: 60, y: 20 });
    expect(next).toMatchObject({ x: 60, y: 20, w: 40, h: 30 });
  });
  it("scales several items along with their frame", () => {
    const items = [0, 100].map((x) => newShape("l", { x, y: 0, w: 50, h: 20 }));
    items[1].rot = 90;
    const from = frameAround(items) as Frame;
    const to = { ...from, w: from.w * 2 };
    const [a, b] = items.map((i) => refit(i, from, to, false));
    expect([a.w, a.h]).toEqual([100, 20]);
    // Turned a quarter, its height is what runs along the page.
    expect(b.w).toBeCloseTo(50);
    expect(b.h).toBeCloseTo(40);
  });
});

it("draws lines between points in steps", () => {
  const b = steps45({ x: 0, y: 0 }, { x: 100, y: 90 });
  expect(b.x).toBeCloseTo(b.y);
  const f = lineBetween({ x: 10, y: 10 }, { x: 10, y: 60 });
  expect(f).toMatchObject({ w: 50, h: 0, rot: 90 });
  expect(at(framePoint(f, [1, 0]))).toEqual([10, 60]);
});

it("touches hollow shapes only at the edge, and what is turned where it shows", () => {
  const s = newShape("l", { x: 0, y: 0, w: 100, h: 20 });
  expect(touches(s, { x: 50, y: 10 }, 2)).toBe(true);
  expect(touches({ ...s, fill: null }, { x: 50, y: 10 }, 2)).toBe(false);
  expect(touches({ ...s, fill: null }, { x: 50, y: 1 }, 2)).toBe(true);
  expect(touches({ ...s, rot: 90 }, { x: 50, y: 55 }, 2)).toBe(true);
  expect(touches({ ...s, rot: 90 }, { x: 5, y: 10 }, 2)).toBe(false);
  const e = newShape("l", { x: 0, y: 0, w: 100, h: 100 }, "ellipse");
  expect(touches(e, { x: 4, y: 4 }, 2)).toBe(false);
});

it("snaps to the closest target within reach", () => {
  const t = [10, 21, 40].map((pos) => ({ pos, from: 0, to: 1 }));
  expect(nearest([18, 38.5], t, 4)).toBe(1.5);
  expect(nearest([30], t, 4)).toBeNull();
});

it("shows ruler numbers with room between them", () => {
  for (const unit of ["mm", "in", "pt"] as const)
    for (const z of [0.05, 0.3, 1, 2.7, 40]) {
      const points = rulerStep(unit, z).step * { mm: 72 / 25.4, in: 72, pt: 1 }[unit];
      expect(points * z).toBeGreaterThanOrEqual(55.9);
      expect(points * z).toBeLessThan(160);
    }
});

it("moves the caret by the keys of each system", () => {
  const key = (k: string, m = {}) => ({
    key: k,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    ...m,
  });
  expect(movement(key("ArrowLeft", { altKey: true }), true)).toBe("wordLeft");
  expect(movement(key("ArrowLeft", { ctrlKey: true }), false)).toBe("wordLeft");
  expect(movement(key("ArrowDown", { metaKey: true }), true)).toBe("end");
  expect(movement(key("Home", { ctrlKey: true }), false)).toBe("start");
  expect(movement(key("Home"), false)).toBe("lineStart");
  expect(movement(key("b", { ctrlKey: true }), false)).toBeNull();
});

describe("what a page draws", () => {
  it("puts base items first, keeps layer order and includes the facing page", () => {
    const doc = newDoc({ facing: true }, 3);
    const top = { ...doc.layers[0], id: "top" };
    doc.layers.push(top);
    const l = doc.layers[0].id,
      box = { x: 10, y: 10, w: 20, h: 20 };
    const base = newShape("top", box),
      above = newShape("top", box),
      below = newShape(l, box);
    const across = newShape(l, { ...box, x: doc.setup.w - 5 });
    doc.bases[0].right = [base];
    doc.pages[2].items = [above, below];
    doc.pages[1].items = [across, newShape(l, box)];
    const list = drawList(doc, doc.pages[2].id);
    expect(list.map((d) => d.item)).toEqual([base, across, below, above]);
    expect(list[1].x).toBe(-doc.setup.w);
  });
  it("shortens a line under its arrow and closes round outlines", () => {
    const line = newLine("l", { x: 0, y: 0, w: 100, h: 0 });
    line.end = "arrow";
    const p = lineParts(line);
    expect(p.from).toBe(0);
    expect(p.to).toBeLessThan(100);
    expect(p.ends).toHaveLength(1);
    const o = flatOutline(newShape("l", { x: 0, y: 0, w: 10, h: 10 }, "ellipse"));
    expect(at(o[0])).toEqual(at(o[o.length - 1]));
  });
});
