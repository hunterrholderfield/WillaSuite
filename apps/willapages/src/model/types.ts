/** Everything a WillaPages document holds. All lengths are points, 72 to an inch, unless noted. */

export type Id = string;
export interface Pt {
  x: number;
  y: number;
}
export interface Rect extends Pt {
  w: number;
  h: number;
}
export interface Sides {
  t: number;
  r: number;
  b: number;
  l: number;
}

/* ---------- color ---------- */

/** rgb channels are 0 to 255, cmyk channels 0 to 100. */
export type Color =
  | { space: "rgb"; r: number; g: number; b: number }
  | { space: "cmyk"; c: number; m: number; y: number; k: number };
export interface Swatch {
  id: Id;
  name: string;
  color: Color;
  /** Printed with its own ink. `color` is then how it looks on screen. */
  spot: boolean;
}
/** A swatch at a strength of 0 to 100. */
export interface Paint {
  swatch: Id;
  tint: number;
}

/* ---------- text ---------- */

/** Characters with a meaning inside a run's text. Paragraph ends are not characters. */
export const CH = {
  line: "\u2028",
  pageNumber: "\uE000",
  pageCount: "\uE001",
  column: "\uE002",
  frame: "\uE003",
} as const;

export interface CharProps {
  family: string;
  /** 100 to 900 */
  weight: number;
  italic: boolean;
  size: number;
  /** Baseline to baseline. `auto` is 1.2 times the size. */
  leading: number | "auto";
  /** Thousandths of an em added after each character. */
  tracking: number;
  /** Up is positive. */
  shift: number;
  color: Paint;
  underline: boolean;
  strike: boolean;
  caps: "none" | "all" | "small";
  position: "normal" | "super" | "sub";
  ligatures: boolean;
  /** A web address or `mailto:`. Clickable in an exported PDF. */
  link: string | null;
}

export interface Tab {
  pos: number;
  align: "left" | "center" | "right" | "decimal";
  /** Repeated to fill the gap, such as ".". Empty for none. */
  leader: string;
}
export interface Rule {
  width: number;
  color: Paint;
  /** From the baseline of the first line up, or of the last line down. */
  offset: number;
}
export interface ParaProps {
  /** `justify` keeps the last line to the left. `force` stretches it too. */
  align: "left" | "center" | "right" | "justify" | "force";
  before: number;
  after: number;
  left: number;
  right: number;
  /** First line only. May be negative for a hanging indent. */
  first: number;
  hyphenate: boolean;
  /** Lines a drop cap is tall. 0 or 1 for none. */
  dropLines: number;
  dropChars: number;
  list: "none" | "bullet" | "number";
  bullet: string;
  tabs: Tab[];
  /** Snap baselines to the document's baseline grid. */
  grid: boolean;
  /** Keep all lines together in one column. */
  together: boolean;
  /** Keep the last line with the start of the next paragraph. */
  withNext: boolean;
  ruleAbove: Rule | null;
  ruleBelow: Rule | null;
}

export interface ParaStyle {
  id: Id;
  name: string;
  basedOn: Id | null;
  char: Partial<CharProps>;
  para: Partial<ParaProps>;
  /** Heading depth for the table of contents and PDF bookmarks. 0 for body text. */
  level: number;
}
export interface CharStyle {
  id: Id;
  name: string;
  basedOn: Id | null;
  char: Partial<CharProps>;
}

export interface Run {
  text: string;
  style: Id | null;
  over: Partial<CharProps>;
}
export interface Para {
  style: Id;
  over: Partial<ParaProps>;
  /** Never empty. An empty paragraph has one run with empty text, which keeps its look. */
  runs: Run[];
}
/**
 * One flow of text. Places in it are single numbers: UTF-16 units from the start, where the end
 * of each paragraph but the last also counts as one.
 */
export interface Story {
  id: Id;
  paras: Para[];
  /** The text frames it flows through, in order. Empty for the text of a table cell. */
  frames: Id[];
}

/* ---------- items ---------- */

export interface Stroke {
  paint: Paint;
  width: number;
  dash: "solid" | "dashed" | "dotted";
}
export interface Wrap {
  /** How text in other frames avoids this item. `jump` leaves the full width of the column empty. */
  mode: "none" | "box" | "shape" | "jump";
  offset: Sides;
}
export interface Shadow {
  paint: Paint;
  x: number;
  y: number;
  blur: number;
  opacity: number;
}

interface ItemBase {
  id: Id;
  /** Empty for a name made from the content. */
  name: string;
  layer: Id;
  /** Box before turning, relative to the top left of the page. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees clockwise around the center of the box. */
  rot: number;
  /** Items that share a group id are selected and moved together. */
  group: Id | null;
  locked: boolean;
  hidden: boolean;
  /** 0 to 100 */
  opacity: number;
  fill: Paint | null;
  stroke: Stroke | null;
  /** Corner radius. */
  radius: number;
  wrap: Wrap;
  shadow: Shadow | null;
}
export interface TextItem extends ItemBase {
  type: "text";
  story: Id;
  columns: number;
  gutter: number;
  inset: Sides;
  valign: "top" | "middle" | "bottom" | "spread";
}
export interface ImageItem extends ItemBase {
  type: "image";
  shape: "rect" | "ellipse";
  asset: Id | null;
  /** Top left of the picture inside the frame, and points per pixel. */
  content: { x: number; y: number; scale: number };
}
export interface ShapeItem extends ItemBase {
  type: "shape";
  shape: "rect" | "ellipse" | "polygon";
  /** Polygons only. */
  sides: number;
}
/** Runs from the middle of the left side to the middle of the right side of its box. `h` is 0. */
export interface LineItem extends ItemBase {
  type: "line";
  start: "none" | "arrow" | "dot";
  end: "none" | "arrow" | "dot";
}
export interface Cell {
  story: Id;
  fill: Paint | null;
}
/** `w` and `h` always equal the sums of `cols` and `rows`. */
export interface TableItem extends ItemBase {
  type: "table";
  cols: number[];
  rows: number[];
  /** cells[row][column] */
  cells: Cell[][];
  inset: number;
  border: Stroke | null;
  /** Rows at the top drawn with `headerFill`. */
  headerRows: number;
  headerFill: Paint | null;
  /** Every second body row. */
  stripe: Paint | null;
}
export type Item = TextItem | ImageItem | ShapeItem | LineItem | TableItem;
export type ItemType = Item["type"];

/* ---------- document ---------- */

export interface Layer {
  id: Id;
  name: string;
  color: string;
  hidden: boolean;
  locked: boolean;
}
export interface Guide {
  axis: "x" | "y";
  pos: number;
}
/** What repeats behind the pages that use it. Documents without facing pages use only `right`. */
export interface BasePage {
  id: Id;
  name: string;
  left: Item[];
  right: Item[];
}
export interface Section {
  /** Number of the first page in the section. */
  start: number;
  format: "1" | "i" | "I" | "a" | "A";
}
export interface Page {
  id: Id;
  /** Bottom to top within each layer. */
  items: Item[];
  base: Id | null;
  /** Base items replaced by a copy on this page. */
  detached: Id[];
  guides: Guide[];
  /** Starts new page numbers here. */
  section: Section | null;
}
export interface Asset {
  id: Id;
  name: string;
  /** image/png, image/jpeg, image/webp, image/gif or image/svg+xml */
  mime: string;
  /** data: URL */
  data: string;
  /** Pixels */
  w: number;
  h: number;
}
export interface Setup {
  w: number;
  h: number;
  facing: boolean;
  margins: { top: number; bottom: number; inside: number; outside: number };
  columns: number;
  gutter: number;
  bleed: number;
  baseline: { start: number; step: number };
  unit: Unit;
  /** Hyphenation language. */
  language: string;
  /** How the document will be printed, or null for one that is only seen on screens. */
  profile: ProfileId | null;
}
/** One of the profiles that come with the app, or the one the document carries itself. */
export type ProfileId =
  "coated-eu" | "uncoated-eu" | "coated-us" | "magazine-us" | "news" | "custom";
/** A color profile from a print shop, kept in the document so that it looks the same everywhere. */
export interface CustomProfile {
  name: string;
  /** Base64 of the .icc file. */
  data: string;
}
export type Unit = "mm" | "in" | "pt";

export interface Doc {
  version: 1;
  setup: Setup;
  pages: Page[];
  bases: BasePage[];
  /** Bottom to top. */
  layers: Layer[];
  stories: Record<Id, Story>;
  assets: Record<Id, Asset>;
  swatches: Swatch[];
  paraStyles: ParaStyle[];
  charStyles: CharStyle[];
  customProfile: CustomProfile | null;
}

export const BLACK = "black";
export const PAPER = "paper";
export const BODY = "body";
