/** Helpers that keep the starter documents short to write. */
import {
  baseItems,
  DEFAULT_STYLES,
  DEFAULT_SWATCHES,
  fillFrame,
  LAYER_COLORS,
  newDoc,
  newId,
  newImage,
  newLine,
  newShape,
  newTable,
  newText,
  sideOf,
} from "../../model/doc";
import { toRgb } from "../../model/style";
import type {
  Asset,
  CharProps,
  Color,
  Doc,
  Id,
  Item,
  Paint,
  Para,
  ParaProps,
  ParaStyle,
  Run,
  Setup,
  Swatch,
  TableItem,
  TextItem,
  Wrap,
} from "../../model/types";
import { BLACK, BODY, PAPER } from "../../model/types";
import { cloneItems } from "../../state/actions";

export type Box = [x: number, y: number, w: number, h: number];
const box = ([x, y, w, h]: Box) => ({ x, y, w, h });

export const c = (swatch: Id, tint = 100): Paint => ({ swatch, tint });

const rgb = (hex: string): Color => ({
  space: "rgb",
  r: Number.parseInt(hex.slice(1, 3), 16),
  g: Number.parseInt(hex.slice(3, 5), 16),
  b: Number.parseInt(hex.slice(5, 7), 16),
});
type Inks = [c: number, m: number, y: number, k: number];
export interface Palette {
  swatches: Swatch[];
  /**
   * The colors the drawings were made in, and what a drawing has to use to mean the swatch: the
   * plain RGB of its inks. That way both print, and show, exactly the same.
   */
  drawn: Map<string, string>;
}
/**
 * Swatches from the colors of the illustrations. `inks` were worked out to look like that on
 * coated paper in Europe, with as few inks as will do. Without them a color is for screens.
 */
export const palette = (
  colors: Record<string, [name: string, hex: string, inks?: Inks]>,
): Palette => {
  const drawn = new Map<string, string>();
  const swatches = Object.entries(colors).map(([id, [name, hex, inks]]): Swatch => {
    if (!inks) return { id, name, color: rgb(hex), spot: false };
    const [c, m, y, k] = inks;
    const color: Color = { space: "cmyk", c, m, y, k };
    drawn.set(hex, hexOf(color));
    return { id, name, color, spot: false };
  });
  const always = DEFAULT_SWATCHES.filter((s) => s.id === PAPER || s.id === BLACK);
  return { swatches: [...always, ...swatches], drawn };
};
const hexOf = (c: Color) =>
  `#${toRgb(c)
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;

export const style = (
  id: Id,
  name: string,
  char: Partial<CharProps>,
  para: Partial<ParaProps> = {},
  level = 0,
  basedOn: Id | null = BODY,
): ParaStyle => ({ id, name, basedOn: id === BODY ? null : basedOn, char, para, level });

/** `*italic*` and `**bold**` inside a string. */
const runs = (text: string, over: Partial<CharProps>): Run[] =>
  text
    .split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/)
    .filter(Boolean)
    .map((t) => {
      const bold = t.startsWith("**") && t.length > 4,
        italic = !bold && /^\*[^*\s].*\*$/.test(t);
      return {
        text: bold ? t.slice(2, -2) : italic ? t.slice(1, -1) : t,
        style: null,
        over: { ...over, ...(bold ? { weight: 700 } : {}), ...(italic ? { italic: true } : {}) },
      };
    });
export const p = (
  styleId: Id,
  text: string,
  para: Partial<ParaProps> = {},
  char: Partial<CharProps> = {},
): Para => {
  const made = runs(text, char);
  return {
    style: styleId,
    over: para,
    runs: made.length ? made : [{ text: "", style: null, over: char }],
  };
};
/** One paragraph for each block between blank lines. */
export const ps = (styleId: Id, text: string): Para[] =>
  text
    .trim()
    .split(/\n\s*\n/)
    .map((t) => p(styleId, t.replace(/\s*\n\s*/g, " ")));

export interface Extra {
  back?: boolean;
  name?: string;
  rot?: number;
  opacity?: number;
  radius?: number;
  fill?: Paint | null;
  stroke?: Item["stroke"];
  wrap?: Wrap;
  shadow?: Item["shadow"];
  locked?: boolean;
}

export class Maker {
  doc: Doc;
  private readonly drawn: Palette["drawn"];
  constructor(
    setup: Partial<Setup>,
    pages: number,
    { swatches, drawn }: Palette,
    styles: ParaStyle[],
  ) {
    this.drawn = drawn;
    const doc = newDoc(setup, pages);
    const back = { ...doc.layers[0], name: "Background" };
    const top = { ...back, id: newId("l"), name: "Content", color: LAYER_COLORS[1] };
    // Styles a document always has are kept, in the look of the template.
    const own = new Set(styles.map((s) => s.id));
    this.doc = {
      ...doc,
      layers: [back, top],
      swatches,
      paraStyles: [
        ...DEFAULT_STYLES.map((s) => styles.find((o) => o.id === s.id) ?? s),
        ...styles.filter((s) => own.has(s.id) && !DEFAULT_STYLES.some((d) => d.id === s.id)),
      ],
    };
  }
  /** A page by its number from 1, or a side of the first base page. */
  on(where: number | "left" | "right"): Board {
    const [id, items] =
      typeof where === "number"
        ? [this.doc.pages[where - 1].id, this.doc.pages[where - 1].items]
        : [`${this.doc.bases[0].id}/${where}`, this.doc.bases[0][where]];
    return new Board(this.doc, id, items, this.drawn);
  }
  /** Lets the text of the first frame flow on through the others. */
  thread(first: TextItem, ...rest: TextItem[]) {
    for (const f of rest) {
      delete this.doc.stories[f.story];
      f.story = first.story;
      this.doc.stories[first.story].frames.push(f.id);
    }
  }
  /** Puts what repeats on a page above the color or picture that covers it. Call it last. */
  lift(...pages: number[]) {
    for (const n of pages) {
      const page = this.doc.pages[n - 1];
      const { items, stories } = cloneItems(this.doc, baseItems(this.doc, page));
      page.detached = baseItems(this.doc, page).map((i) => i.id);
      page.items.push(...items);
      for (const s of stories) this.doc.stories[s.id] = s;
    }
  }
  /** Pages without what repeats behind the others. */
  plain(...pages: number[]) {
    for (const n of pages) this.doc.pages[n - 1].base = null;
  }
}

export class Board {
  constructor(
    private readonly doc: Doc,
    private readonly surface: Id,
    private readonly items: Item[],
    private readonly drawn: Palette["drawn"],
  ) {}
  private put<T extends Item>(item: T, { back, ...extra }: Extra): T {
    Object.assign(item, { layer: this.doc.layers[back ? 0 : 1].id }, extra);
    this.items.push(item);
    return item;
  }
  /** Covers the page and its bleed, but does not reach over the fold. */
  full(): Box {
    const { w, h, bleed: b, facing } = this.doc.setup,
      side = sideOf(this.doc, this.surface);
    const l = facing && side === "right" ? 0 : b,
      r = facing && side === "left" ? 0 : b;
    return [0 - l, 0 - b, w + l + r, h + b * 2];
  }
  rect(b: Box, fill: Paint | null, extra: Extra = {}) {
    return this.put(newShape("", box(b)), { fill, ...extra });
  }
  ellipse(b: Box, fill: Paint | null, extra: Extra = {}) {
    return this.put(newShape("", box(b), "ellipse"), { fill, ...extra });
  }
  polygon(b: Box, sides: number, fill: Paint | null, extra: Extra = {}) {
    const item = newShape("", box(b), "polygon");
    item.sides = sides;
    return this.put(item, { fill, ...extra });
  }
  line(
    x: number,
    y: number,
    w: number,
    paint: Paint,
    width = 0.75,
    extra: Extra & { dash?: "solid" | "dashed" | "dotted" } = {},
  ) {
    const { dash = "solid", ...rest } = extra;
    return this.put(newLine("", { x, y, w, h: 0 }), { stroke: { paint, width, dash }, ...rest });
  }
  text(
    b: Box,
    paras: Para[],
    extra: Extra & Partial<Pick<TextItem, "columns" | "gutter" | "inset" | "valign">> = {},
  ) {
    const { item, story } = newText("", box(b), paras);
    this.doc.stories[story.id] = story;
    return this.put(item, extra);
  }
  image(b: Box, asset: Asset, extra: Extra & { shape?: "rect" | "ellipse"; fit?: boolean } = {}) {
    const { fit, ...rest } = extra;
    const data = asset.data.replace(/%23([0-9a-f]{6})/g, (all, hex) => {
      const to = this.drawn.get(`#${hex}`);
      return to ? `%23${to.slice(1)}` : all;
    });
    this.doc.assets[asset.id] = { ...asset, data };
    const item = newImage("", box(b), asset);
    if (fit) item.content = fillFrame(item, asset, true);
    return this.put(item, rest as Extra);
  }
  /** Rows of text. `styles` has a paragraph style for each column, the header rows use `head`. */
  table(
    b: Box,
    cols: number[],
    rows: string[][],
    styles: Id[],
    head: Id[],
    extra: Extra &
      Partial<Pick<TableItem, "inset" | "border" | "headerRows" | "headerFill" | "stripe">> = {},
  ) {
    const { item, stories } = newTable("", box(b), rows.length, cols.length);
    const total = cols.reduce((x, y) => x + y, 0);
    item.cols = cols.map((n) => (n / total) * b[2]);
    const headers = extra.headerRows ?? 1;
    stories.forEach((s, i) => {
      const row = Math.floor(i / cols.length),
        col = i % cols.length;
      s.paras = [p((row < headers ? head : styles)[col], rows[row][col])];
      this.doc.stories[s.id] = s;
    });
    return this.put(item, extra);
  }
}
