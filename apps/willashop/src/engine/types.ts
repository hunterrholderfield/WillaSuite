import type { AdjustmentType, Params } from "./adjustments";
import type { Canvas } from "./canvas";
import type { Matrix, Rect } from "./geometry";

export const BLEND_MODES = [
  ["normal", "Normal"],
  ["multiply", "Multiply"],
  ["darken", "Darken"],
  ["color-burn", "Color burn"],
  ["screen", "Screen"],
  ["lighten", "Lighten"],
  ["color-dodge", "Color dodge"],
  ["add", "Add"],
  ["overlay", "Overlay"],
  ["soft-light", "Soft light"],
  ["hard-light", "Hard light"],
  ["difference", "Difference"],
  ["exclusion", "Exclusion"],
  ["hue", "Hue"],
  ["saturation", "Saturation"],
  ["color", "Color"],
  ["luminosity", "Luminosity"],
] as const;
export type BlendMode = (typeof BLEND_MODES)[number][0];

export const compositeOp = (b: BlendMode): GlobalCompositeOperation =>
  b === "normal" ? "source-over" : b === "add" ? "lighter" : b;

/**
 * A layer mask. Alpha is how much is hidden, so an empty canvas reveals everything.
 * `hideOutside` says what happens beyond the edges of the canvas.
 */
export interface Mask {
  canvas: Canvas;
  matrix: Matrix;
  enabled: boolean;
  hideOutside: boolean;
}

export interface LayerStyle {
  shadow?: { color: string; opacity: number; angle: number; distance: number; blur: number };
  glow?: { color: string; opacity: number; blur: number };
  outline?: { color: string; opacity: number; width: number };
  overlay?: { color: string; opacity: number };
}

interface LayerBase {
  id: string;
  name: string;
  /** The group this layer is in. See tree.ts for how the list is ordered. */
  parent: string | null;
  visible: boolean;
  /** 0 to 1. */
  opacity: number;
  blend: BlendMode;
  locked: boolean;
  lockAlpha: boolean;
  /** Shows only where the layer below has pixels. */
  clipped: boolean;
  mask: Mask | null;
  style: LayerStyle;
}

export interface RasterLayer extends LayerBase {
  kind: "raster";
  canvas: Canvas;
  matrix: Matrix;
}

export interface TextProps {
  text: string;
  font: string;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  lineHeight: number;
  spacing: number;
}
export interface TextLayer extends LayerBase {
  kind: "text";
  text: TextProps;
  matrix: Matrix;
}

export type ShapeKind = "rect" | "ellipse" | "polygon" | "star" | "line";
export interface ShapeProps {
  shape: ShapeKind;
  w: number;
  h: number;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  radius: number;
  sides: number;
}
export interface ShapeLayer extends LayerBase {
  kind: "shape";
  shape: ShapeProps;
  matrix: Matrix;
}

export interface AdjustmentLayer extends LayerBase {
  kind: "adjustment";
  adjustment: AdjustmentType;
  params: Params;
}

export interface GroupLayer extends LayerBase {
  kind: "group";
  /** Lets the layers inside blend with what is below the group. `blend` is ignored while this is on. */
  through: boolean;
}

export type Layer = RasterLayer | TextLayer | ShapeLayer | AdjustmentLayer | GroupLayer;
/** Layers that draw something of their own. */
export type ContentLayer = Exclude<Layer, AdjustmentLayer | GroupLayer>;

/** Selected area. Alpha is coverage. The canvas is document sized and never edited in place. */
export interface Selection {
  canvas: Canvas;
  bounds: Rect;
}

/** Everything undo can restore. Treat as immutable. Layers run from bottom to top. */
export interface DocState {
  width: number;
  height: number;
  layers: readonly Layer[];
  activeId: string | null;
  selection: Selection | null;
}

let counter = 0;
export const newId = (): string => `${Date.now().toString(36)}-${(counter++).toString(36)}`;

export function layerBase(name: string): LayerBase {
  return {
    id: newId(),
    name,
    parent: null,
    visible: true,
    opacity: 1,
    blend: "normal",
    locked: false,
    lockAlpha: false,
    clipped: false,
    mask: null,
    style: {},
  };
}
