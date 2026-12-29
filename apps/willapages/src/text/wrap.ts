/** The space that text can fill: columns of frames, minus the items that push text aside. */
import {
  baseItems,
  type Container,
  containers,
  neighbors,
  type PlacedPage,
  pageLabel,
} from "../model/doc";
import { boundsOf, polygonPoints, toLocal, toPage } from "../model/geometry";
import type { Doc, Id, Item, Pt } from "../model/types";

/** Something text goes around. The points are corners of a convex shape. */
export interface Obstacle {
  points: Pt[];
  jump: boolean;
  top: number;
  bottom: number;
  left: number;
  right: number;
}
export interface Column {
  /** Index of the frame. */
  frame: number;
  index: number;
  x: number;
  w: number;
  top: number;
  bottom: number;
  obstacles: Obstacle[];
  /** Page number shown here. */
  label: string;
  /** Distance of the frame from the top of the page, for the baseline grid. */
  pageY: number;
}
export interface Segment {
  x: number;
  w: number;
}

/** Outline that text keeps clear of, on the item's page. */
const outline = (item: Item): Pt[] => {
  const { t, r, b, l } = item.wrap.offset;
  const w = Math.max(0, item.w + l + r),
    h = Math.max(0, item.h + t + b);
  let points: Pt[];
  const round = (item.type === "shape" || item.type === "image") && item.shape === "ellipse";
  if (item.wrap.mode === "shape" && round) points = polygonPoints(w, h, 48);
  else if (item.wrap.mode === "shape" && item.type === "shape" && item.shape === "polygon")
    points = polygonPoints(w, h, item.sides);
  else
    points = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ];
  return points.map((p) => toPage(item, { x: p.x - l, y: p.y - t }));
};

const wrapLists = new WeakMap<Item[], Item[]>();
const wrapping = (items: Item[]): Item[] => {
  let hit = wrapLists.get(items);
  if (!hit) {
    hit = items.filter((i) => i.wrap.mode !== "none" && !i.hidden);
    wrapLists.set(items, hit);
  }
  return hit;
};
interface Around {
  item: Item;
  dx: number;
  dy: number;
}
const near = new WeakMap<Doc, Map<Id, Around[]>>();
/** All items that push text aside on a surface: its own, those of its base page, and of the page beside it. */
const around = (doc: Doc, surface: Id): Around[] => {
  let map = near.get(doc);
  if (!map) {
    map = new Map();
    near.set(doc, map);
  }
  let hit = map.get(surface);
  if (!hit) {
    hit = [];
    const shown = new Set(doc.layers.filter((l) => !l.hidden).map((l) => l.id));
    const add = (at: PlacedPage) => {
      let items: Item[];
      const page = doc.pages.find((p) => p.id === at.id);
      if (page) items = [...wrapping(page.items), ...wrapping(baseItems(doc, page))];
      else {
        const [id, side] = at.id.split("/");
        const base = doc.bases.find((b) => b.id === id);
        items = base ? wrapping(side === "left" ? base.left : base.right) : [];
      }
      for (const item of items) if (shown.has(item.layer)) hit?.push({ item, dx: at.x, dy: at.y });
    };
    add({ id: surface, x: 0, y: 0 });
    if (doc.setup.facing) neighbors(doc, surface).forEach(add);
    map.set(surface, hit);
  }
  return hit;
};

/** Obstacles in the coordinates of a container. A frame's own text is not in its way, nor is a table cell's. */
const obstaclesFor = (doc: Doc, c: Container): Obstacle[] => {
  if (c.item.type !== "text") return [];
  const out: Obstacle[] = [];
  for (const { item, dx, dy } of around(doc, c.surface)) {
    if (item.id === c.item.id) continue;
    const points = outline(item).map((p) => toLocal(c.item, { x: p.x + dx, y: p.y + dy }));
    const b = boundsOf(points);
    if (b.x >= c.box.w || b.x + b.w <= 0 || b.y >= c.box.h || b.y + b.h <= 0) continue;
    if (!Number.isFinite(b.x + b.y + b.w + b.h)) continue;
    out.push({
      points,
      jump: item.wrap.mode === "jump",
      top: b.y,
      bottom: b.y + b.h,
      left: b.x,
      right: b.x + b.w,
    });
  }
  return out;
};

export interface Space {
  frames: Container[];
  columns: Column[];
  /** Same for spaces of the same form, whatever document they come from. */
  key: string;
}
export const spaceFor = (
  doc: Doc,
  story: Id,
  surface: Id | undefined,
  uses: { grid: boolean; page: boolean },
): Space => {
  const frames = containers(doc, story);
  const columns: Column[] = [];
  const keys: string[] = [];
  frames.forEach((c, frame) => {
    const obstacles = obstaclesFor(doc, c);
    const label = uses.page ? pageLabel(doc, surface ?? c.surface) : "";
    const n = Math.max(1, Math.min(100, Math.floor(c.columns) || 1));
    const { t, r, b, l } = c.inset;
    const w = (c.box.w - l - r - c.gutter * (n - 1)) / n;
    const pageY = uses.grid ? c.item.y : 0;
    keys.push(
      `${c.key}|${c.box.x},${c.box.y},${c.box.w},${c.box.h}|${n},${c.gutter}|${t},${r},${b},${l}|${c.valign}|${label}|${pageY}|${obstacles
        .map(
          (o) =>
            `${o.jump ? "j" : ""}${o.points.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(" ")}`,
        )
        .join(";")}`,
    );
    for (let index = 0; index < n; index++) {
      const x = c.box.x + l + index * (w + c.gutter);
      columns.push({
        frame,
        index,
        x,
        w,
        top: c.box.y + t,
        bottom: c.box.y + c.box.h - b,
        obstacles: obstacles.filter((o) => o.left < x + w && o.right > x),
        label,
        pageY,
      });
    }
  });
  return { frames, columns, key: keys.join("\n") };
};

/** Left and right end of the part of a convex shape between two heights. */
const extent = (o: Obstacle, top: number, bottom: number): [number, number] | null => {
  if (o.bottom <= top || o.top >= bottom) return null;
  let left = Number.POSITIVE_INFINITY,
    right = Number.NEGATIVE_INFINITY;
  const see = (x: number) => {
    if (x < left) left = x;
    if (x > right) right = x;
  };
  o.points.forEach((p, i) => {
    const q = o.points[(i + 1) % o.points.length];
    if (p.y >= top && p.y <= bottom) see(p.x);
    for (const y of [top, bottom])
      if (p.y < y !== q.y < y) see(p.x + ((q.x - p.x) * (y - p.y)) / (q.y - p.y));
  });
  return left <= right ? [left, right] : null;
};
/** Whether anything is in the way between two heights. */
export const blocked = (c: Column, top: number, bottom: number) =>
  c.obstacles.some((o) => o.top < bottom && o.bottom > top);

/** The parts of a line that are free, from left to right. */
export const segments = (
  c: Column,
  x: number,
  w: number,
  top: number,
  bottom: number,
  least: number,
): Segment[] => {
  let free: Segment[] = [{ x, w }];
  let hit = false;
  for (const o of c.obstacles) {
    const span = extent(o, top, bottom);
    if (!span) continue;
    if (o.jump) return [];
    hit = true;
    const [a, b] = span;
    free = free.flatMap((f) => {
      const end = f.x + f.w;
      if (b <= f.x || a >= end) return [f];
      return [
        { x: f.x, w: a - f.x },
        { x: b, w: end - b },
      ].filter((s) => s.w > 0);
    });
  }
  return hit ? free.filter((f) => f.w >= least) : free;
};
