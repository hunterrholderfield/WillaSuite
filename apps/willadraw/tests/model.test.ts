import { describe, expect, it } from "vitest";
import { combine, fitCurve } from "../src/model/boolean";
import { boundsOf, frameOf, subsOf, toPath, transformNode } from "../src/model/geometry";
import { about, rotate, scale, translate } from "../src/model/matrix";
import { insertAnchor, nearestOn, parsePathData, toPathData } from "../src/model/pathData";
import { chainOf, insert, relocate, remove } from "../src/model/tree";
import {
  base,
  DEFAULT_STYLE,
  type EllipseNode,
  newDoc,
  newLayer,
  type RectNode,
} from "../src/model/types";

const rect = (x: number, y: number, w: number, h: number, radius = 0): RectNode => ({
  ...base("R"),
  type: "rect",
  m: translate(x, y),
  w,
  h,
  radius,
  style: DEFAULT_STYLE,
});
const ellipse = (x: number, y: number, w: number, h: number): EllipseNode => ({
  ...base("E"),
  type: "ellipse",
  m: translate(x, y),
  w,
  h,
  style: DEFAULT_STYLE,
});
const near = (
  b: ReturnType<typeof boundsOf>,
  x: number,
  y: number,
  w: number,
  h: number,
  digits = 1,
) => {
  expect(b!.x).toBeCloseTo(x, digits);
  expect(b!.y).toBeCloseTo(y, digits);
  expect(b!.w).toBeCloseTo(w, digits);
  expect(b!.h).toBeCloseTo(h, digits);
};
/** Area by sampling the outline, with holes counted by winding. */
const area = (d: string) =>
  Math.abs(
    parsePathData(d).reduce((sum, s) => {
      const pts: { x: number; y: number }[] = [];
      s.nodes.forEach((a, i) => {
        const b = s.nodes[(i + 1) % s.nodes.length],
          c1 = a.ho ?? a,
          c2 = b.hi ?? b;
        for (let k = 0; k < 64; k++) {
          const t = k / 64,
            u = 1 - t;
          const f = (p: "x" | "y") =>
            u ** 3 * a[p] + 3 * u * u * t * c1[p] + 3 * u * t * t * c2[p] + t ** 3 * b[p];
          pts.push({ x: f("x"), y: f("y") });
        }
      });
      return (
        sum +
        pts.reduce((t, p, i) => {
          const q = pts[(i + 1) % pts.length];
          return t + (p.x * q.y - q.x * p.y) / 2;
        }, 0)
      );
    }, 0),
  );

describe("path data", () => {
  it("reads every command, relative ones and packed numbers", () => {
    expect(toPathData(parsePathData("m10 10h20v20h-20z"))).toBe("M10 10L30 10L30 30L10 30Z");
    expect(toPathData(parsePathData("M0,0L1.5.5-2-3"))).toBe("M0 0L1.5 0.5L-2 -3");
    expect(parsePathData("M0 0C0 10 10 10 10 0S20-10 20 0")[0].nodes[1]).toMatchObject({
      smooth: true,
      ho: { x: 10, y: -10 },
    });
    expect(parsePathData("M0 0L10 0M20 20L30 30").length).toBe(2);
  });
  it("continues from the start point after closing", () => {
    expect(toPathData(parsePathData("M10 10h5v5zl-5-5"))).toBe("M10 10L15 10L15 15ZM10 10L5 5");
  });
  it("keeps what came before an error", () => {
    expect(toPathData(parsePathData("M0 0L10 10L20 oops"))).toBe("M0 0L10 10");
    expect(parsePathData("")).toEqual([]);
    expect(parsePathData("L10 10")).toEqual([]);
  });
  it("turns arcs into curves, including packed flags", () => {
    const circle = "M0 50A50 50 0 1 1 100 50A50 50 0 1 1 0 50Z";
    expect(area(circle) / (Math.PI * 2500)).toBeCloseTo(1, 2);
    expect(toPathData(parsePathData("M0 50A50 50 0 11100 50"))).toBe(
      toPathData(parsePathData("M0 50A50 50 0 1 1 100 50")),
    );
  });
  it("adds a point without moving the outline", () => {
    const s = parsePathData("M0 0C0 50 100 50 100 0Z")[0],
      t = insertAnchor(s, 0, 0.3);
    expect(t.nodes.length).toBe(3);
    expect(area(toPathData([t])) / area(toPathData([s]))).toBeCloseTo(1, 2);
    expect(nearestOn([t], { x: 50, y: 40 })!.d).toBeCloseTo(nearestOn([s], { x: 50, y: 40 })!.d, 1);
  });
});

describe("geometry", () => {
  it("measures curves exactly instead of by their handles", () => {
    near(boundsOf(ellipse(10, 20, 100, 60)), 10, 20, 100, 60, 3);
    near(
      boundsOf(transformNode(ellipse(0, 0, 100, 100), about(rotate(45), { x: 50, y: 50 }))),
      0,
      0,
      100,
      100,
    );
  });
  it("keeps corner radii when resizing", () => {
    const r = transformNode(rect(0, 0, 100, 50, 8), scale(2, 3));
    expect(r).toMatchObject({ w: 200, h: 150, radius: 8 });
  });
  it("keeps the box turned with the shape, for live shapes and paths", () => {
    const t = about(rotate(30), { x: 50, y: 25 });
    for (const n of [
      transformNode(rect(0, 0, 100, 50), t),
      transformNode(toPath(rect(0, 0, 100, 50)), t),
    ]) {
      const f = frameOf([n])!;
      expect(f.box.w).toBeCloseTo(100, 3);
      expect(f.box.h).toBeCloseTo(50, 3);
    }
  });
});

describe("combining shapes", () => {
  const a = rect(0, 0, 100, 100),
    b = rect(50, 50, 100, 100);
  const sum = (ns: ReturnType<typeof combine>) =>
    ns.reduce((t, n) => t + area(toPathData(n.subs)), 0);
  it("has the right area for each kind", () => {
    expect(sum(combine([a, b], "unite"))).toBeCloseTo(17500, 0);
    expect(sum(combine([a, b], "subtract"))).toBeCloseTo(7500, 0);
    expect(sum(combine([a, b], "intersect"))).toBeCloseTo(2500, 0);
    expect(combine([a, b], "divide").length).toBe(3);
    expect(sum(combine([a, b], "divide"))).toBeCloseTo(17500, 0);
  });
  it("cuts a hole and gives nothing when shapes do not touch", () => {
    const ring = combine([rect(0, 0, 100, 100), ellipse(25, 25, 50, 50)], "subtract");
    expect(ring[0].subs.length).toBe(2);
    expect(combine([a, rect(500, 500, 10, 10)], "intersect")).toEqual([]);
  });
  it("smooths a freehand stroke into few points", () => {
    const pts = Array.from({ length: 80 }, (_, i) => ({ x: i * 4, y: 50 * Math.sin(i / 12) }));
    const s = fitCurve(pts, 2, false);
    expect(s.nodes.length).toBeLessThan(12);
    expect(nearestOn([s], pts[40])!.d).toBeLessThan(3);
  });
});

describe("tree", () => {
  it("moves nodes, refuses to put a group in itself, and drops empty groups", () => {
    const r = rect(0, 0, 1, 1),
      g = { ...newLayer("G"), children: [r] },
      d0 = newDoc();
    const d = insert({ ...d0, layers: [d0.layers[0], newLayer("Two")] }, d0.layers[0].id, [g]);
    expect(relocate(d, [g.id], r.id, "above")).toBe(d);
    const moved = relocate(d, [r.id], d.layers[1].id, "inside");
    expect(moved.layers[1].children).toEqual([r]);
    expect(moved.layers[0].children).toEqual([]);
    expect(chainOf(d, r.id).map((n) => n.name)).toEqual(["Layer 1", "G", "R"]);
    expect(remove(d, [r.id]).layers[0].children).toEqual([]);
  });
  it("reuses cached outlines", () => {
    const r = rect(0, 0, 5, 5);
    expect(subsOf(r)).toBe(subsOf(r));
  });
});
