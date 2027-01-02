/** Shapes that look the same on screen and in the saved file. Points are on the page. */
import type { Point, Shape } from "./types";

/** The two back strokes of an arrow head. */
export const arrowHead = (s: Shape): [Point, Point, Point] => {
  const [x0, y0] = s.from,
    [x1, y1] = s.to,
    a = Math.atan2(y1 - y0, x1 - x0),
    len = 6 + s.width * 3;
  const back = (by: number): Point => [x1 - len * Math.cos(a + by), y1 - len * Math.sin(a + by)];
  return [back(0.45), s.to, back(-0.45)];
};
/** Smooth curve through the points of a pen stroke, as cubic curves. */
export const smooth = (p: Point[]): { start: Point; curves: [Point, Point, Point][] } => {
  const curves: [Point, Point, Point][] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i],
      b = p[i],
      c = p[i + 1],
      d = p[i + 2] ?? c;
    curves.push([
      [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6],
      [c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6],
      c,
    ]);
  }
  return { start: p[0], curves };
};
export const NOTE_SIZE = 20;
/** A speech bubble in a 20 by 20 box, y down. */
export const NOTE_PATH =
  "M4 2H16C17.700 2 19 3.300 19 5V12C19 13.700 17.700 15 16 15H10L5.500 19V15H4C2.300 15 1 13.700 1 12V5C1 3.300 2.300 2 4 2Z";
export const NOTE_LINES = "M5 6.500H15M5 10.500H12";
/** Size of the words on a stamp, for a box of this size. `width` is for a size of 1. */
export const stampSize = (w: number, h: number, width: number) =>
  Math.min(h * 0.56, (w - h * 0.5) / Math.max(width, 0.1));
