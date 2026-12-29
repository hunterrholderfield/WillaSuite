/** Which ticks a time axis shows. No DOM, so grids and snapping use the same steps. */
import type { Project } from "../../model/types";
import type { Zoom } from "../../state/store";
import { barsAndBeats, beatLength, clock, type TimeFormat } from "./format";

export interface Tick {
  /** In samples; not always a whole number. */
  at: number;
  /** CSS px from the left edge. */
  x: number;
  major: boolean;
  /** Empty on minor ticks. */
  label: string;
}
interface Step {
  /** Between major ticks, in samples. */
  size: number;
  /** Minor ticks per major tick. */
  split: number;
  label: (at: number) => string;
}

function* steps(p: Project, format: TimeFormat): Generator<Step> {
  if (format === "beats") {
    const beat = beatLength(p),
      bar = beat * p.tempo.beats;
    for (const [size, decimals] of [
      [1 / 256, 4],
      [1 / 64, 4],
      [1 / 16, 4],
      [1 / 4, 2],
      [1, 0],
    ])
      yield { size: beat * size, split: 4, label: (at) => barsAndBeats(at, p, decimals) };
    for (let n = 1; ; n *= 2)
      yield {
        size: bar * n,
        split: n === 1 ? p.tempo.beats : n === 2 ? 2 : 4,
        label: (at) => String(Math.round(at / bar) + 1),
      };
  }
  const decimal = (k: number) => [
    { n: 10 ** k, split: 10 },
    { n: 2 * 10 ** k, split: 4 },
    { n: 5 * 10 ** k, split: 5 },
  ];
  if (format === "samples") {
    const label = (at: number) => Math.round(at).toLocaleString("en-US");
    for (let k = 0; ; k++)
      for (const { n, split } of decimal(k)) yield { size: n, split: k ? split : n, label };
  }
  for (let k = -5; k < 1; k++)
    for (const { n, split } of decimal(k))
      yield { size: n * p.rate, split, label: (at) => clock(at / p.rate, Math.max(0, -k)) };
  const label = (at: number) => clock(at / p.rate, 0);
  for (const [n, split] of [
    [10, 10],
    [15, 3],
    [30, 6],
    [60, 6],
    [120, 4],
    [300, 5],
    [600, 10],
    [900, 3],
    [1800, 6],
  ])
    yield { size: n * p.rate, split, label };
  for (let h = 1; ; h *= 2) yield { size: h * 3600 * p.rate, split: 4, label };
}

const stepFor = (p: Project, format: TimeFormat, per: number, px: number): Step => {
  for (const s of steps(p, format)) {
    // Leaves room for the text, at about 6.5 px a character.
    if (s.size / per >= Math.max(px, s.label(s.size * 999).length * 6.5 + 18)) return s;
  }
  throw new Error("the steps never end");
};

/** The spacing of grid lines that are at least `px` apart, in samples. */
export const gridStep = (p: Project, format: TimeFormat, per: number, px = 24): number => {
  const { size, split } = stepFor(p, format, per, 72);
  return size / split / per >= px ? size / split : size;
};

export const ticks = (p: Project, format: TimeFormat, zoom: Zoom, width: number): Tick[] => {
  const { size, split, label } = stepFor(p, format, zoom.per, 72),
    minor = size / split,
    out: Tick[] = [],
    // One extra major step to the left, so that its label can run into view.
    first = Math.max(0, (Math.floor(zoom.from / size) - 1) * split),
    last = Math.ceil((zoom.from + width * zoom.per) / minor);
  for (let i = first; i <= last; i++) {
    const at = i * minor,
      major = i % split === 0;
    out.push({ at, x: (at - zoom.from) / zoom.per, major, label: major ? label(at) : "" });
  }
  return out;
};
