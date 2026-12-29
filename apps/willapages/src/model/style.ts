import { screenRgb } from "../color/manage";
import type {
  CharProps,
  CharStyle,
  Color,
  Doc,
  Id,
  Paint,
  Para,
  ParaProps,
  ParaStyle,
  Run,
} from "./types";
import { BLACK } from "./types";

export const DEFAULT_CHAR: CharProps = {
  family: "Source Serif 4",
  weight: 400,
  italic: false,
  size: 10,
  leading: 14,
  tracking: 0,
  shift: 0,
  color: { swatch: BLACK, tint: 100 },
  underline: false,
  strike: false,
  caps: "none",
  position: "normal",
  ligatures: true,
  link: null,
};
export const DEFAULT_PARA: ParaProps = {
  align: "left",
  before: 0,
  after: 0,
  left: 0,
  right: 0,
  first: 0,
  hyphenate: true,
  dropLines: 0,
  dropChars: 1,
  list: "none",
  bullet: "•",
  tabs: [],
  grid: false,
  together: false,
  withNext: false,
  ruleAbove: null,
  ruleBelow: null,
};

/** A style and what it is based on, furthest ancestor first. Loops in damaged files are cut. */
const chain = <T extends ParaStyle | CharStyle>(all: T[], id: Id | null): T[] => {
  const out: T[] = [];
  let at = all.find((s) => s.id === id);
  while (at && !out.includes(at)) {
    out.unshift(at);
    const next: Id | null = at.basedOn;
    at = all.find((s) => s.id === next);
  }
  return out;
};
/** Whether basing `id` on `on` would make a loop. */
export const wouldLoop = (all: (ParaStyle | CharStyle)[], id: Id, on: Id) =>
  chain(all, on).some((s) => s.id === id);

const paraCache = new WeakMap<ParaStyle[], Map<Id, { char: CharProps; para: ParaProps }>>();
/** All properties of a paragraph style, with inherited ones filled in. */
export const styleProps = (doc: Doc, id: Id): { char: CharProps; para: ParaProps } => {
  let map = paraCache.get(doc.paraStyles);
  if (!map) {
    map = new Map();
    paraCache.set(doc.paraStyles, map);
  }
  let hit = map.get(id);
  if (!hit) {
    const list = chain(doc.paraStyles, id);
    hit = {
      char: Object.assign({}, DEFAULT_CHAR, ...list.map((s) => s.char)),
      para: Object.assign({}, DEFAULT_PARA, ...list.map((s) => s.para)),
    };
    map.set(id, hit);
  }
  return hit;
};
export const paraProps = (doc: Doc, p: Para): ParaProps => ({
  ...styleProps(doc, p.style).para,
  ...p.over,
});
export const charProps = (doc: Doc, p: Para, r: Run): CharProps =>
  Object.assign(
    {},
    styleProps(doc, p.style).char,
    ...chain(doc.charStyles, r.style).map((s) => s.char),
    r.over,
  );
export const leadingOf = (c: CharProps) => (c.leading === "auto" ? c.size * 1.2 : c.leading);

/* ---------- color ---------- */

/** Plain conversion, without a color profile. `color/manage.ts` has what is shown and printed. */
export const toRgb = (c: Color): [number, number, number] => {
  if (c.space === "rgb") return [c.r, c.g, c.b];
  const f = (v: number) => Math.round(255 * (1 - v / 100) * (1 - c.k / 100));
  return [f(c.c), f(c.m), f(c.y)];
};
export const toCmyk = (c: Color): [number, number, number, number] => {
  if (c.space === "cmyk") return [c.c, c.m, c.y, c.k];
  const r = c.r / 255,
    g = c.g / 255,
    b = c.b / 255,
    k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 100];
  return [(1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k].map((v) =>
    Math.round(v * 100),
  ) as [number, number, number, number];
};
export const swatchOf = (doc: Doc, id: Id) => doc.swatches.find((s) => s.id === id);
/** CSS color of a swatch at a tint, as it is shown on screen. A swatch that is gone shows as black. */
export const cssPaint = (doc: Doc, paint: Paint, proof = false): string => {
  const color = swatchOf(doc, paint.swatch)?.color ?? { space: "cmyk", c: 0, m: 0, y: 0, k: 100 };
  return `rgb(${screenRgb(doc, color, paint.tint, { proof }).join(" ")})`;
};
