import { simplify } from "../core/geom";

/** One reading from a pen, a mouse or a finger, on the paper. */
export interface Sample {
  x: number;
  y: number;
  /** 0 to 1. */
  force: number;
}

/** Evens out a shaky hand by letting the line trail a little behind the pen. */
export class Steady {
  private last: Sample | null = null;
  constructor(private amount: number) {}

  next(s: Sample): Sample {
    const k = 1 - this.amount * 0.9;
    const l = this.last;
    this.last = l
      ? {
          x: l.x + (s.x - l.x) * k,
          y: l.y + (s.y - l.y) * k,
          force: l.force + (s.force - l.force) * k,
        }
      : s;
    return this.last;
  }
}

/** Turns readings into the points of a stroke, thinning both ends by `taper`. */
export function inkPoints(
  samples: Sample[],
  size: number,
  taper: number,
  tolerance: number,
): number[] {
  const pts: number[] = [];
  const along: number[] = [];
  let length = 0;
  samples.forEach((s, i) => {
    if (i) length += Math.hypot(s.x - samples[i - 1].x, s.y - samples[i - 1].y);
    along.push(length);
  });
  // A dot has no ends to thin.
  const reach = length > size ? Math.min(length / 2, size * 10) * taper : 0;
  samples.forEach((s, i) => {
    const end = reach ? Math.min(1, along[i] / reach, (length - along[i]) / reach) : 1;
    pts.push(s.x, s.y, size * s.force * (0.12 + 0.88 * Math.sin((end * Math.PI) / 2)));
  });
  return simplify(pts, 3, tolerance);
}

/** Pen pressure as a width, kept above a hairline. */
export const forceOf = (e: PointerEvent, pressure: boolean) =>
  pressure && e.pointerType === "pen" ? 0.12 + 0.88 * e.pressure ** 0.8 : 1;
