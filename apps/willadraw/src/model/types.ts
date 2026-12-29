export type Matrix = [number, number, number, number, number, number];
export interface Pt {
  x: number;
  y: number;
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GradientStop {
  offset: number;
  color: string;
  alpha: number;
}
/** Gradient points are relative to the object's bounding box, 0 to 1 on each axis. */
export interface Gradient {
  type: "linear" | "radial";
  from: Pt;
  to: Pt;
  stops: GradientStop[];
}
export type Paint = { type: "none" } | { type: "solid"; color: string; alpha: number } | Gradient;

export type Cap = "butt" | "round" | "square";
export type Join = "miter" | "round" | "bevel";
export interface Style {
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  cap: Cap;
  join: Join;
  dash: number[];
}

/** A path anchor. `hi` and `ho` are the incoming and outgoing handles in document space. */
export interface Anchor {
  x: number;
  y: number;
  hi: Pt | null;
  ho: Pt | null;
  smooth: boolean;
}
export interface Sub {
  closed: boolean;
  nodes: Anchor[];
}

export const BLEND_MODES = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;
export type Blend = (typeof BLEND_MODES)[number];

interface Base {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blend: Blend;
}
/** Groups carry no transform: transforms are applied to the leaves, which live in document space. */
export interface GroupNode extends Base {
  type: "group";
  children: Node[];
  /** When set, the first child clips the others. */
  clip: boolean;
}
export interface PathNode extends Base {
  type: "path";
  subs: Sub[];
  rule: "nonzero" | "evenodd";
  /** Degrees. Only orients the selection box; the anchors are already rotated. */
  rot: number;
  style: Style;
}
interface Boxed extends Base {
  m: Matrix;
  w: number;
  h: number;
}
export interface RectNode extends Boxed {
  type: "rect";
  radius: number;
  style: Style;
}
export interface EllipseNode extends Boxed {
  type: "ellipse";
  style: Style;
}
export interface StarNode extends Boxed {
  type: "star";
  points: number;
  /** Inner radius as a share of the outer one. 1 draws a plain polygon. */
  inner: number;
  style: Style;
}
export interface TextNode extends Base {
  type: "text";
  m: Matrix;
  text: string;
  font: string;
  size: number;
  weight: number;
  italic: boolean;
  align: "left" | "center" | "right";
  leading: number;
  tracking: number;
  style: Style;
}
export interface ImageNode extends Boxed {
  type: "image";
  href: string;
}

export type Leaf = PathNode | RectNode | EllipseNode | StarNode | TextNode | ImageNode;
export type ShapeNode = PathNode | RectNode | EllipseNode | StarNode;
export type StyledNode = ShapeNode | TextNode;
export type Node = GroupNode | Leaf;

export interface Artboard {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string | null;
}
export interface Guide {
  id: string;
  axis: "x" | "y";
  pos: number;
}
export interface Doc {
  version: 1;
  layers: GroupNode[];
  artboards: Artboard[];
  guides: Guide[];
  swatches: string[];
}

export const isShape = (n: Node): n is ShapeNode =>
  n.type === "path" || n.type === "rect" || n.type === "ellipse" || n.type === "star";
export const isStyled = (n: Node): n is StyledNode => isShape(n) || n.type === "text";

let counter = 0;
export const newId = () =>
  `n${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const NONE: Paint = { type: "none" };
export const solid = (color: string, alpha = 1): Paint => ({ type: "solid", color, alpha });
export const DEFAULT_STYLE: Style = {
  fill: solid("#f2b45c"),
  stroke: solid("#23303a"),
  strokeWidth: 2,
  cap: "round",
  join: "round",
  dash: [],
};
export const DEFAULT_SWATCHES = [
  "#ffffff",
  "#c9d1d3",
  "#7d8a90",
  "#23303a",
  "#000000",
  "#fbe3b9",
  "#f2b45c",
  "#c97a2b",
  "#7a4419",
  "#e4574c",
  "#f28f9f",
  "#8e5bb5",
  "#4a6fd0",
  "#58b7e6",
  "#1fae8f",
  "#7fc75a",
];

export const base = (name: string): Base => ({
  id: newId(),
  name,
  visible: true,
  locked: false,
  opacity: 1,
  blend: "normal",
});
export const newLayer = (name: string, children: Node[] = []): GroupNode => ({
  ...base(name),
  type: "group",
  clip: false,
  children,
});
export const newDoc = (w = 1200, h = 800): Doc => ({
  version: 1,
  layers: [newLayer("Layer 1")],
  artboards: [{ id: newId(), name: "Board 1", x: 0, y: 0, w, h, color: "#ffffff" }],
  guides: [],
  swatches: [...DEFAULT_SWATCHES],
});
