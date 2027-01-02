// @vitest-environment node
import { describe, expect, test } from "vitest";
import { findIn } from "../src/model/find";
import { apply, invert, pageToView, shownSize } from "../src/model/geometry";
import { parseRange } from "../src/model/range";

describe("page ranges", () => {
  test.each([
    ["1-3, 5", [1, 2, 3, 5]],
    ["4-", [4, 5, 6]],
    ["-2", [1, 2]],
    ["2,2,1", [1, 2]],
    ["", null],
    ["7", null],
    ["3-1", null],
    ["a", null],
  ])("%j", (text, pages) => expect(parseRange(text, 6)).toEqual(pages));
});

describe("finding words", () => {
  const found = (text: string, query: string, matchCase = false) =>
    findIn(text, query, matchCase).map(([a, b]) => text.slice(a, b));
  test("looks past case, accents and line ends", () => {
    expect(found("The Café opens.\nCAFE closes", "cafe")).toEqual(["Café", "CAFE"]);
    expect(found("The Café opens.\nCAFE closes", "CAFE", true)).toEqual(["CAFE"]);
    expect(found("at the front\ndesk", "front desk")).toEqual(["front\ndesk"]);
    expect(found("the hyphen-\nated word", "hyphenated")).toEqual(["hyphen-\nated"]);
  });
  test("takes signs as they are", () => {
    expect(found("costs $5.00 (or 5x00)", "5.00")).toEqual(["5.00"]);
    expect(found("a (b) c", "(b)")).toEqual(["(b)"]);
    expect(found("a\\b", "\\")).toEqual(["\\"]);
  });
});

describe("turned pages", () => {
  const view = { x: 10, y: 20, w: 200, h: 300 };
  test.each([0, 90, 180, 270])("%i degrees fits the screen and comes back", (turn) => {
    const m = pageToView(view, turn, 2),
      size = shownSize(view, turn);
    for (const p of [
      [10, 20],
      [210, 320],
      [60, 90],
    ] as [number, number][]) {
      const [x, y] = apply(m, p);
      expect(x).toBeGreaterThanOrEqual(-1e-6);
      expect(x).toBeLessThanOrEqual(size.w * 2 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(-1e-6);
      expect(y).toBeLessThanOrEqual(size.h * 2 + 1e-6);
      expect(apply(invert(m), [x, y])[0]).toBeCloseTo(p[0]);
    }
  });
});
