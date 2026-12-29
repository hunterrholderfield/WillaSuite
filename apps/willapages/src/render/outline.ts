/** The geometry of items as plain numbers, so that the screen, PNG and PDF draw the same shapes. */
import { baseItems, baseOfSurface, cellBox, neighbors, surfaceById } from "../model/doc";
import { itemBounds, overlaps, polygonPoints } from "../model/geometry";
import type { Doc, Id, Item, LineItem, Paint, Pt, Rect, Stroke, TableItem } from "../model/types";

/** One step of an outline, in item coordinates. */
export type Seg =
  ["M" | "L", number, number] | ["C", number, number, number, number, number, number] | ["Z"];

/** How far the handles of a curve reach for a quarter circle. */
const K = 0.5522847498;

const roundRect = (w: number, h: number, radius: number): Seg[] => {
  const r = Math.min(Math.max(0, radius), w / 2, h / 2);
  if (!r) return [["M", 0, 0], ["L", w, 0], ["L", w, h], ["L", 0, h], ["Z"]];
  const c = r * (1 - K);
  return [
    ["M", r, 0],
    ["L", w - r, 0],
    ["C", w - c, 0, w, c, w, r],
    ["L", w, h - r],
    ["C", w, h - c, w - c, h, w - r, h],
    ["L", r, h],
    ["C", c, h, 0, h - c, 0, h - r],
    ["L", 0, r],
    ["C", 0, c, c, 0, r, 0],
    ["Z"],
  ];
};
const ellipse = (w: number, h: number): Seg[] => {
  const x = w / 2,
    y = h / 2,
    kx = x * K,
    ky = y * K;
  return [
    ["M", x, 0],
    ["C", x + kx, 0, w, y - ky, w, y],
    ["C", w, y + ky, x + kx, h, x, h],
    ["C", x - kx, h, 0, y + ky, 0, y],
    ["C", 0, y - ky, x - kx, 0, x, 0],
    ["Z"],
  ];
};
const polygon = (points: Pt[]): Seg[] => [
  ...points.map((p, i): Seg => [i ? "L" : "M", p.x, p.y]),
  ["Z"],
];

/** The edge of an item: what is filled, stroked and what a picture is cropped by. */
export const outlineOf = (item: Item): Seg[] => {
  const { w, h } = item;
  if (item.type === "line")
    return [
      ["M", 0, 0],
      ["L", w, 0],
    ];
  if ((item.type === "shape" || item.type === "image") && item.shape === "ellipse")
    return ellipse(w, h);
  if (item.type === "shape" && item.shape === "polygon")
    return polygon(polygonPoints(w, h, item.sides));
  return roundRect(w, h, item.type === "table" ? 0 : item.radius);
};
export const toSvgPath = (segs: Seg[]) => segs.map((s) => s.join(" ")).join(" ");

const flats = new WeakMap<Item, Pt[]>();
/** The outline as short straight pieces, for hit testing. */
export const flatOutline = (item: Item): Pt[] => {
  let out = flats.get(item);
  if (out) return out;
  out = [];
  for (const s of outlineOf(item)) {
    if (s[0] === "Z") out.push(out[0]);
    else if (s[0] === "C") {
      const a = out[out.length - 1];
      for (let i = 1; i <= 12; i++) {
        const t = i / 12,
          u = 1 - t;
        const at = (p: number, q: number, r: number, e: number) =>
          u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * e;
        out.push({ x: at(a.x, s[1], s[3], s[5]), y: at(a.y, s[2], s[4], s[6]) });
      }
    } else out.push({ x: s[1], y: s[2] });
  }
  flats.set(item, out);
  return out;
};

/** Dash lengths in points. Dots are round caps on dashes without length. */
export const dashOf = (s: Stroke): { dash: number[]; round: boolean } =>
  s.dash === "dashed"
    ? { dash: [s.width * 4, s.width * 3], round: false }
    : s.dash === "dotted"
      ? { dash: [0, s.width * 2], round: true }
      : { dash: [], round: false };

/** A line without the part under its arrows, and the closed shapes at its ends to fill with the stroke color. */
export const lineParts = (item: LineItem): { from: number; to: number; ends: Seg[][] } => {
  const t = item.stroke?.width ?? 0,
    long = 4 + t * 3,
    half = 2 + t * 1.5,
    r = 1.5 + t * 1.25;
  let from = 0,
    to = item.w;
  const ends: Seg[][] = [];
  const add = (kind: LineItem["start"], x: number, dir: 1 | -1) => {
    if (kind === "arrow")
      ends.push(
        polygon([
          { x, y: 0 },
          { x: x + dir * long, y: -half },
          { x: x + dir * long, y: half },
        ]),
      );
    if (kind === "dot")
      ends.push(
        ellipse(r * 2, r * 2).map((s) =>
          s.map((v, i) => (typeof v === "number" ? v + (i % 2 ? x - r : -r) : v)),
        ) as Seg[],
      );
    // A little overlap, so that no gap shows between line and arrow.
    return kind === "arrow" ? long * 0.9 : 0;
  };
  from += add(item.start, 0, 1);
  to -= add(item.end, item.w, -1);
  return { from, to: Math.max(from, to), ends };
};

export const cellFill = (t: TableItem, row: number, col: number): Paint | null =>
  t.cells[row][col].fill ??
  (row < t.headerRows ? t.headerFill : (row - t.headerRows) % 2 === 1 ? t.stripe : null);
export const tableFills = (t: TableItem): { box: Rect; paint: Paint }[] =>
  t.cells.flatMap((cells, row) =>
    cells.flatMap((_, col) => {
      const paint = cellFill(t, row, col);
      return paint ? [{ box: cellBox(t, row, col), paint }] : [];
    }),
  );
/** The grid of a table, each as x1, y1, x2, y2. */
export const tableLines = (t: TableItem): [number, number, number, number][] => {
  const out: [number, number, number, number][] = [];
  // Half a line longer, so that corners are closed.
  const e = (t.border?.width ?? 0) / 2;
  let y = 0;
  for (const h of [0, ...t.rows]) {
    y += h;
    out.push([-e, y, t.w + e, y]);
  }
  let x = 0;
  for (const w of [0, ...t.cols]) {
    x += w;
    out.push([x, 0, x, t.h]);
  }
  return out;
};

/** How far an item can paint outside its box. */
export const outset = (item: Item): number => {
  const stroke = item.type === "table" ? item.border : item.stroke;
  const s = item.shadow;
  return (
    (stroke ? stroke.width * (item.type === "line" ? 3 : 1) + (item.type === "line" ? 4 : 0) : 0) +
    (s ? Math.max(Math.abs(s.x), Math.abs(s.y)) + s.blur : 0)
  );
};
export const paintedBounds = (item: Item): Rect => {
  const b = itemBounds(item),
    o = outset(item);
  return { x: b.x - o, y: b.y - o, w: b.w + o * 2, h: b.h + o * 2 };
};

export interface Drawn {
  item: Item;
  /** The page the item is shown on. For base items that is not where they are stored. */
  surface: Id;
  /** Where that page is, seen from the page being drawn. */
  x: number;
  y: number;
  base: boolean;
}
const lists = new WeakMap<Doc, Map<Id, Drawn[]>>();
/**
 * Everything to draw for a page, bottom to top, including what reaches over from the facing page.
 * Base items come first. Each group is in layer order.
 */
export const drawList = (doc: Doc, surface: Id): Drawn[] => {
  let map = lists.get(doc);
  if (!map) {
    map = new Map();
    lists.set(doc, map);
  }
  const hit = map.get(surface);
  if (hit) return hit;
  const { w, h, bleed: b } = doc.setup;
  const area = { x: -b, y: -b, w: w + b * 2, h: h + b * 2 };
  const pages = [{ id: surface, x: 0, y: 0 }, ...neighbors(doc, surface)].sort((p, q) => p.x - q.x);
  const collect = (base: boolean) => {
    const all = pages.map((p) => {
      const page = doc.pages.find((q) => q.id === p.id);
      const items = base
        ? page && !baseOfSurface(p.id)
          ? baseItems(doc, page)
          : []
        : (surfaceById(doc, p.id)?.items ?? []);
      return { p, items };
    });
    return doc.layers.flatMap((l) =>
      l.hidden
        ? []
        : all.flatMap(({ p, items }) =>
            items.flatMap((item): Drawn[] => {
              if (item.layer !== l.id || item.hidden) return [];
              if (p.id !== surface) {
                const r = paintedBounds(item);
                if (!overlaps({ ...r, x: r.x + p.x, y: r.y + p.y }, area)) return [];
              }
              return [{ item, surface: p.id, x: p.x, y: p.y, base }];
            }),
          ),
    );
  };
  const list = [...collect(true), ...collect(false)];
  map.set(surface, list);
  return list;
};
