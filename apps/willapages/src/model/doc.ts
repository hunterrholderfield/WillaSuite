import type {
  Asset,
  BasePage,
  Doc,
  Id,
  ImageItem,
  Item,
  ItemType,
  LineItem,
  Page,
  Para,
  ParaStyle,
  Setup,
  ShapeItem,
  Story,
  Swatch,
  TableItem,
  TextItem,
} from "./types";
import { BLACK, BODY, CH, PAPER } from "./types";

let count = 0;
export const newId = (prefix = "n"): Id =>
  `${prefix}${Date.now().toString(36)}${(count++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const MM = 72 / 25.4;
export const LAYER_COLORS = ["#3b78d8", "#d8583b", "#2f9468", "#a04bc0", "#c28a12", "#138a9c"];

const cmyk = (id: string, name: string, c: number, m: number, y: number, k: number): Swatch => ({
  id,
  name,
  color: { space: "cmyk", c, m, y, k },
  spot: false,
});
export const DEFAULT_SWATCHES: Swatch[] = [
  cmyk(PAPER, "Paper", 0, 0, 0, 0),
  cmyk(BLACK, "Black", 0, 0, 0, 100),
  cmyk("ink", "Ink", 65, 35, 0, 80),
  cmyk("brick", "Brick", 30, 85, 90, 0),
  cmyk("honey", "Honey", 0, 34, 84, 0),
  cmyk("moss", "Moss", 74, 44, 90, 0),
  cmyk("lagoon", "Lagoon", 84, 36, 47, 0),
  cmyk("plum", "Plum", 43, 82, 0, 50),
  cmyk("sand", "Sand", 9, 10, 25, 0),
];
export const DEFAULT_STYLES: ParaStyle[] = [
  { id: BODY, name: "Body", basedOn: null, char: {}, para: {}, level: 0 },
  {
    id: "title",
    name: "Title",
    basedOn: BODY,
    char: { size: 36, leading: 40, weight: 700 },
    para: { after: 12, hyphenate: false },
    level: 0,
  },
  {
    id: "heading",
    name: "Heading",
    basedOn: BODY,
    char: { size: 18, leading: 22, weight: 700 },
    para: { before: 14, after: 4, hyphenate: false, withNext: true },
    level: 1,
  },
  {
    id: "subheading",
    name: "Subheading",
    basedOn: "heading",
    char: { size: 12.5, leading: 16 },
    para: { before: 10, after: 2 },
    level: 2,
  },
  {
    id: "caption",
    name: "Caption",
    basedOn: BODY,
    char: { size: 8, leading: 11 },
    para: { hyphenate: false },
    level: 0,
  },
];

export const defaultSetup = (): Setup => ({
  w: 210 * MM,
  h: 297 * MM,
  facing: false,
  margins: { top: 48, bottom: 54, inside: 48, outside: 48 },
  columns: 1,
  gutter: 14,
  bleed: 3 * MM,
  baseline: { start: 48, step: 14 },
  unit: "mm",
  language: "en-us",
  profile: "coated-eu",
});

export const newPage = (base: Id | null = null): Page => ({
  id: newId("p"),
  items: [],
  base,
  detached: [],
  guides: [],
  section: null,
});

export const newDoc = (setup: Partial<Setup> = {}, pages = 1): Doc => {
  const base: BasePage = { id: newId("b"), name: "Base A", left: [], right: [] };
  return {
    version: 1,
    setup: { ...defaultSetup(), ...setup },
    pages: Array.from({ length: Math.max(1, pages) }, () => newPage(base.id)),
    bases: [base],
    layers: [
      { id: newId("l"), name: "Layer 1", color: LAYER_COLORS[0], hidden: false, locked: false },
    ],
    stories: {},
    assets: {},
    swatches: DEFAULT_SWATCHES,
    paraStyles: DEFAULT_STYLES,
    charStyles: [],
    customProfile: null,
  };
};

/* ---------- making items ---------- */

export const para = (text = "", style: Id = BODY): Para => ({
  style,
  over: {},
  runs: [{ text, style: null, over: {} }],
});
export const newStory = (frames: Id[] = [], paras: Para[] = [para()]): Story => ({
  id: newId("s"),
  paras,
  frames,
});

const common = (layer: Id, box: { x: number; y: number; w: number; h: number }) => ({
  id: newId("i"),
  name: "",
  layer,
  ...box,
  rot: 0,
  group: null,
  locked: false,
  hidden: false,
  opacity: 100,
  fill: null,
  stroke: null,
  radius: 0,
  wrap: { mode: "none" as const, offset: { t: 0, r: 0, b: 0, l: 0 } },
  shadow: null,
});
type Box = { x: number; y: number; w: number; h: number };

/** A frame and the story it shows. Both have to be added to the document. */
export const newText = (layer: Id, box: Box, paras?: Para[]): { item: TextItem; story: Story } => {
  const base = common(layer, box);
  const story = newStory([base.id], paras);
  return {
    item: {
      ...base,
      type: "text",
      story: story.id,
      columns: 1,
      gutter: 14,
      inset: { t: 0, r: 0, b: 0, l: 0 },
      valign: "top",
    },
    story,
  };
};
export const newShape = (layer: Id, box: Box, shape: ShapeItem["shape"] = "rect"): ShapeItem => ({
  ...common(layer, box),
  type: "shape",
  shape,
  sides: 6,
  fill: { swatch: "honey", tint: 100 },
});
export const newLine = (layer: Id, box: Box): LineItem => ({
  ...common(layer, box),
  type: "line",
  stroke: { paint: { swatch: BLACK, tint: 100 }, width: 1, dash: "solid" },
  start: "none",
  end: "none",
});
export const newImage = (
  layer: Id,
  box: Box,
  asset: Asset | null = null,
  shape: ImageItem["shape"] = "rect",
): ImageItem => ({
  ...common(layer, box),
  type: "image",
  shape,
  asset: asset?.id ?? null,
  content: asset ? fillFrame(box, asset) : { x: 0, y: 0, scale: 1 },
});
export const newTable = (
  layer: Id,
  box: Box,
  rows: number,
  cols: number,
): { item: TableItem; stories: Story[] } => {
  const stories: Story[] = [];
  const cells = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => {
      const story = newStory();
      stories.push(story);
      return { story: story.id, fill: null };
    }),
  );
  return {
    item: {
      ...common(layer, box),
      type: "table",
      cols: Array(cols).fill(box.w / cols),
      rows: Array(rows).fill(box.h / rows),
      cells,
      inset: 4,
      border: { paint: { swatch: BLACK, tint: 60 }, width: 0.5, dash: "solid" },
      headerRows: 1,
      headerFill: { swatch: "sand", tint: 100 },
      stripe: null,
    },
    stories,
  };
};

/** Centers a picture so that it covers the whole frame, or fits inside it. */
export const fillFrame = (box: { w: number; h: number }, asset: Asset, fit = false) => {
  const sx = box.w / asset.w,
    sy = box.h / asset.h;
  const scale = (fit ? Math.min(sx, sy) : Math.max(sx, sy)) || 1;
  return { x: (box.w - asset.w * scale) / 2, y: (box.h - asset.h * scale) / 2, scale };
};

/** Changes an item's box and whatever has to follow it. Pictures keep their crop, scaled along. */
export const withBox = <T extends Item>(item: T, box: Partial<Box>): T => {
  const next = { ...item, ...box } as Item;
  next.w = Math.max(0, next.w);
  next.h = next.type === "line" ? 0 : Math.max(0, next.h);
  if (next.type === "table") {
    const fx = item.w ? next.w / item.w : 1,
      fy = item.h ? next.h / item.h : 1;
    next.cols = next.cols.map((c) => c * fx);
    next.rows = next.rows.map((r) => r * fy);
  }
  if (next.type === "image" && item.w && item.h && (next.w !== item.w || next.h !== item.h)) {
    // Grow evenly around the same center, by enough to keep the frame covered as it was.
    const f = Math.max(next.w / item.w, next.h / item.h);
    const c = next.content;
    next.content = {
      x: next.w / 2 + (c.x - item.w / 2) * f,
      y: next.h / 2 + (c.y - item.h / 2) * f,
      scale: c.scale * f,
    };
  }
  return next as T;
};

/* ---------- finding things ---------- */

/**
 * A place that holds items: a page, whose surface id is its page id, or one side of a base page,
 * whose surface id is "<base id>/left" or "<base id>/right".
 */
export interface Surface {
  id: Id;
  items: Item[];
}
export const surfaces = (doc: Doc): Surface[] => [
  ...doc.pages,
  ...doc.bases.flatMap((b) => [
    { id: `${b.id}/left`, items: b.left },
    { id: `${b.id}/right`, items: b.right },
  ]),
];
export const surfaceById = (doc: Doc, id: Id): Surface | undefined =>
  doc.pages.find((p) => p.id === id) ?? surfaces(doc).find((s) => s.id === id);
export const baseOfSurface = (id: Id): Id | null => (id.includes("/") ? id.split("/")[0] : null);

const indexes = new WeakMap<Doc, Map<Id, { item: Item; surface: Id }>>();
const index = (doc: Doc) => {
  let map = indexes.get(doc);
  if (!map) {
    map = new Map();
    for (const s of surfaces(doc))
      for (const item of s.items) map.set(item.id, { item, surface: s.id });
    indexes.set(doc, map);
  }
  return map;
};
export const findItem = (doc: Doc, id: Id): Item | undefined => index(doc).get(id)?.item;
export const surfaceOf = (doc: Doc, id: Id): Id | undefined => index(doc).get(id)?.surface;

/** Which side of a spread a page is on. The first page of a document with facing pages is a right page. */
export const sideOf = (doc: Doc, surface: Id): "left" | "right" => {
  if (surface.includes("/")) return surface.endsWith("/left") ? "left" : "right";
  return doc.setup.facing && doc.pages.findIndex((p) => p.id === surface) % 2 === 1
    ? "left"
    : "right";
};
/** Base items that show on a page, without the ones it has detached. */
export const baseItems = (doc: Doc, page: Page): Item[] => {
  const base = doc.bases.find((b) => b.id === page.base);
  if (!base) return [];
  return base[sideOf(doc, page.id)].filter((i) => !page.detached.includes(i.id));
};
export const layerOf = (doc: Doc, item: Item) => doc.layers.find((l) => l.id === item.layer);
/** Items in drawing order: layer by layer, bottom to top. Hidden ones are left out. */
export const inOrder = (doc: Doc, items: Item[]): Item[] =>
  doc.layers.flatMap((l) => (l.hidden ? [] : items.filter((i) => i.layer === l.id && !i.hidden)));
export const isLocked = (doc: Doc, item: Item) => item.locked || !!layerOf(doc, item)?.locked;

export const marginBox = (doc: Doc, surface: Id): Box => {
  const { w, h, margins: m, facing } = doc.setup;
  const mirrored = facing && sideOf(doc, surface) === "left";
  const left = mirrored ? m.outside : m.inside,
    right = mirrored ? m.inside : m.outside;
  return {
    x: left,
    y: m.top,
    w: Math.max(0, w - left - right),
    h: Math.max(0, h - m.top - m.bottom),
  };
};
/** Left and right edge of each column inside the margins. */
export const columnEdges = (doc: Doc, surface: Id): [number, number][] => {
  const box = marginBox(doc, surface),
    n = Math.max(1, doc.setup.columns),
    g = doc.setup.gutter,
    w = (box.w - g * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => [box.x + i * (w + g), box.x + i * (w + g) + w]);
};

/* ---------- page numbers ---------- */

const roman = (n: number) => {
  let out = "";
  for (const [v, s] of [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ] as const)
    while (n >= v) {
      out += s;
      n -= v;
    }
  return out;
};
const letters = (n: number): string =>
  n <= 0 ? "" : letters(Math.floor((n - 1) / 26)) + String.fromCharCode(97 + ((n - 1) % 26));
/** The number printed on a page. On a base page this is a placeholder. */
export const pageLabel = (doc: Doc, surface: Id): string => {
  const at = doc.pages.findIndex((p) => p.id === surface);
  if (at < 0) return "#";
  let from = at;
  while (from > 0 && !doc.pages[from].section) from--;
  const { start, format } = doc.pages[from].section ?? { start: 1, format: "1" as const };
  const n = start + at - from;
  const text = /i/i.test(format) ? roman(n) : /a/i.test(format) ? letters(n) : String(n);
  return format === "I" || format === "A" ? text.toUpperCase() : text;
};

/* ---------- spreads on the pasteboard ---------- */

export interface PlacedPage {
  /** Surface id */
  id: Id;
  x: number;
  y: number;
}
export interface Spread extends Box {
  pages: PlacedPage[];
}
/** Where pages are on the pasteboard. With `base` set, only that base page is laid out. */
export const spreads = (doc: Doc, base: Id | null = null): Spread[] => {
  const { w, h, facing, bleed } = doc.setup;
  let groups: Id[][];
  if (base) groups = [facing ? [`${base}/left`, `${base}/right`] : [`${base}/right`]];
  else if (!facing) groups = doc.pages.map((p) => [p.id]);
  else {
    groups = [];
    doc.pages.forEach((p, i) => {
      if (i % 2 === 0 && i > 0) groups[groups.length - 1].push(p.id);
      else groups.push([p.id]);
    });
  }
  return groups.map((ids, row) => {
    const y = row * (h + bleed * 2 + 60);
    const pages = ids.map((id) => ({ id, x: facing && sideOf(doc, id) === "left" ? -w : 0, y }));
    return { x: Math.min(...pages.map((p) => p.x)), y, w: pages.length * w, h, pages };
  });
};
/** Other pages of the same spread, with where they are relative to this one. */
export const neighbors = (doc: Doc, surface: Id): PlacedPage[] => {
  const spread = spreads(doc, baseOfSurface(surface)).find((s) =>
    s.pages.some((p) => p.id === surface),
  );
  const me = spread?.pages.find((p) => p.id === surface);
  if (!spread || !me) return [];
  return spread.pages
    .filter((p) => p !== me)
    .map((p) => ({ id: p.id, x: p.x - me.x, y: p.y - me.y }));
};

/* ---------- stories ---------- */

/** One area a story can fill, in the coordinates of its item before turning. */
export interface Container {
  /** The item id, or "<table id>/<row>/<column>" for a cell. */
  key: string;
  item: TextItem | TableItem;
  surface: Id;
  box: Box;
  columns: number;
  gutter: number;
  inset: { t: number; r: number; b: number; l: number };
  valign: TextItem["valign"];
}
export const cellBox = (t: TableItem, row: number, col: number): Box => {
  const sum = (a: number[], n: number) => a.slice(0, n).reduce((x, y) => x + y, 0);
  return { x: sum(t.cols, col), y: sum(t.rows, row), w: t.cols[col], h: t.rows[row] };
};
const cells = new WeakMap<Doc, Map<Id, { table: TableItem; row: number; col: number }>>();
/** The table cell a story belongs to. */
export const cellOf = (
  doc: Doc,
  story: Id,
): { table: TableItem; row: number; col: number } | null => {
  let map = cells.get(doc);
  if (!map) {
    map = new Map();
    for (const s of surfaces(doc))
      for (const table of s.items)
        if (table.type === "table")
          for (const [row, line] of table.cells.entries())
            for (const [col, c] of line.entries())
              if (!map.has(c.story)) map.set(c.story, { table, row, col });
    cells.set(doc, map);
  }
  return map.get(story) ?? null;
};
export const containers = (doc: Doc, story: Id): Container[] => {
  const s = doc.stories[story];
  if (!s) return [];
  if (s.frames.length)
    return s.frames.flatMap((id) => {
      const item = findItem(doc, id);
      if (item?.type !== "text") return [];
      const { columns, gutter, inset, valign } = item;
      const box = { x: 0, y: 0, w: item.w, h: item.h };
      return [
        { key: id, item, surface: surfaceOf(doc, id) as Id, box, columns, gutter, inset, valign },
      ];
    });
  const cell = cellOf(doc, story);
  if (!cell) return [];
  const { table, row, col } = cell;
  const i = table.inset;
  return [
    {
      key: `${table.id}/${row}/${col}`,
      item: table,
      surface: surfaceOf(doc, table.id) as Id,
      box: cellBox(table, row, col),
      columns: 1,
      gutter: 0,
      inset: { t: i, r: i, b: i, l: i },
      valign: "middle",
    },
  ];
};
/** Every story an item shows. */
export const storiesOf = (item: Item): Id[] =>
  item.type === "text"
    ? [item.story]
    : item.type === "table"
      ? item.cells.flatMap((r) => r.map((c) => c.story))
      : [];

const NAMES: Record<ItemType, string> = {
  text: "Text",
  image: "Picture",
  shape: "Shape",
  line: "Line",
  table: "Table",
};
export const itemName = (doc: Doc, item: Item): string => {
  if (item.name) return item.name;
  if (item.type === "text") {
    const words = doc.stories[item.story]?.paras
      .map((p) => p.runs.map((r) => r.text).join(""))
      .join(" ")
      .replace(new RegExp(`[${CH.line}\uE000-\uE003\\s]+`, "g"), " ")
      .trim();
    if (words) return words.length > 32 ? `${words.slice(0, 32)}…` : words;
  }
  if (item.type === "image" && item.asset) return doc.assets[item.asset]?.name ?? "Picture";
  if (item.type === "shape")
    return { rect: "Rectangle", ellipse: "Ellipse", polygon: "Polygon" }[item.shape];
  return NAMES[item.type];
};
