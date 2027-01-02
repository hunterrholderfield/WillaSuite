/** PDF user space: points, y up, measured from the page's own origin. */
export type Point = [x: number, y: number];
export type Matrix = [number, number, number, number, number, number];
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A box that stays upright for the reader on a turned page. `turn` is how far the page was turned. */
export interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
  turn: number;
}

export type Family = "sans" | "serif" | "mono";
export interface TextLook {
  family: Family;
  bold: boolean;
  italic: boolean;
  size: number;
  color: string;
}

interface Base {
  id: string;
  /** Milliseconds since 1970. */
  made: number;
  changed: number;
}
/** Comments. They are saved as annotations, so other PDF apps show them and they stay editable. */
interface Comment extends Base {
  author: string;
  note: string;
  color: string;
}
export interface Markup extends Comment {
  kind: "highlight" | "underline" | "strike";
  /** One per line of text: top left, top right, bottom left, bottom right. */
  quads: [Point, Point, Point, Point][];
  /** The words under the mark. */
  quote: string;
}
export interface Note extends Comment {
  kind: "note";
  at: Point;
  turn: number;
}
export interface Ink extends Comment {
  kind: "ink";
  strokes: Point[][];
  width: number;
}
export interface Shape extends Comment {
  kind: "rect" | "ellipse" | "line" | "arrow";
  from: Point;
  to: Point;
  width: number;
  fill: string | null;
}
export interface Stamp extends Comment {
  kind: "stamp";
  box: Box;
  label: string;
}
/** Page content. It becomes part of the page when the file is saved. */
export interface TextBox extends Base, TextLook {
  kind: "text";
  box: Box;
  text: string;
  align: "left" | "center" | "right";
}
export interface Picture extends Base {
  kind: "picture";
  box: Box;
  asset: string;
  label: string;
}
/** A signature, initials or a tick, as outlines. */
export interface Drawing extends Base {
  kind: "drawing";
  box: Box;
  /** SVG path data inside a `vw` by `vh` box, y down. */
  d: string;
  vw: number;
  vh: number;
  color: string;
  /** Line width in path units. Filled when 0. */
  stroke: number;
  label: string;
}
export interface Redaction extends Base {
  kind: "redact";
  rect: Rect;
}
export interface Field extends Base {
  kind: "field";
  box: Box;
  type: "text" | "check" | "choice";
  name: string;
  options: string[];
  multiline: boolean;
  required: boolean;
}
export type Mark =
  Markup | Note | Ink | Shape | Stamp | TextBox | Picture | Drawing | Redaction | Field;
export type MarkKind = Mark["kind"];
export type CommentMark = Markup | Note | Ink | Shape | Stamp;

/** A change to a paragraph that the file came with. */
export interface BlockEdit {
  text?: string;
  dx?: number;
  dy?: number;
  size?: number;
  color?: string;
  family?: Family;
  bold?: boolean;
  italic?: boolean;
}
/** A change to a picture that the file came with. `to` is the place it moves to. */
export interface ImageEdit {
  gone?: boolean;
  to?: Rect;
}

export interface Page {
  id: string;
  /** The file this page came from, or null for a blank page. */
  src: string | null;
  index: number;
  /** Size before turning, without the parts that are cropped away. */
  view: Rect;
  /** Total clockwise turn: 0, 90, 180 or 270. */
  turn: number;
  marks: Mark[];
  blocks: Record<number, BlockEdit>;
  images: Record<number, ImageEdit>;
  /** Comments by others that were deleted, as object ids such as "12R". */
  gone: string[];
}
export type FieldValue = string | boolean | string[];
export interface Doc {
  pages: Page[];
  /** The file whose bookmarks, form and details are kept. */
  main: string | null;
  /** Answers in forms, by file and field name. */
  fields: Record<string, Record<string, FieldValue>>;
  info: { title: string; author: string; subject: string; keywords: string };
  /** Password that the saved file asks for. Empty for none. */
  lock: string;
}
