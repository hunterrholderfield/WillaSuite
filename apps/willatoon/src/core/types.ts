/** `#rrggbb`, `#rrggbbaa`, or `swatch:<id>`, which follows that color in the project's palette. */
export type Paint = string;
/** a, b, c, d, e, f as the canvas uses them. */
export type Matrix = [number, number, number, number, number, number];
export type Point = [number, number];

/** A line with its own width at every point. It stays a line, so it can be bent and recolored. */
export interface Stroke {
  id: string;
  kind: "stroke";
  /** x, y and width, over and over. */
  pts: number[];
  paint: Paint;
  /** Joins the points with straight lines instead of a smooth curve. */
  sharp?: boolean;
}

/** A filled outline. Rings inside other rings are holes. */
export interface Area {
  id: string;
  kind: "area";
  /** x and y, over and over, for each ring. */
  rings: number[][];
  paint: Paint;
}

export interface Picture {
  id: string;
  kind: "picture";
  asset: string;
  width: number;
  height: number;
  m: Matrix;
}

export type Shape = Stroke | Area | Picture;

/** One sheet of paper. Several cells may show the same drawing. */
export interface Drawing {
  id: string;
  shapes: Shape[];
}

/** Moves a whole drawing without changing it. The pivot is the point that stays put. */
export interface Pose {
  x: number;
  y: number;
  /** Degrees. */
  rot: number;
  sx: number;
  sy: number;
  /** 0 to 1. */
  alpha: number;
  px: number;
  py: number;
}

export type Ease = "linear" | "in" | "out" | "inout" | "bounce";

export interface Tween {
  /** `move` changes the pose, `morph` also bends this drawing into the next one. */
  kind: "move" | "morph";
  ease: Ease;
  /** Frames each in-between is held for. */
  step: number;
}

/** Shows a drawing from frame `at` until the next cell starts. */
export interface Cell {
  id: string;
  at: number;
  /** Null shows nothing. */
  drawing: string | null;
  pose: Pose;
  tween: Tween | null;
}

export interface Track {
  id: string;
  cells: Cell[];
}

export interface Layer extends Track {
  name: string;
  visible: boolean;
  locked: boolean;
  alpha: number;
  /** Shows this layer only where the layer below it has paint. */
  clip: boolean;
}

/** The camera's pose places its frame on the stage, so a scale of 0.5 is a zoom of 200%. */
export interface Camera extends Track {
  on: boolean;
}

export interface Sound {
  id: string;
  name: string;
  asset: string;
  start: number;
  gain: number;
  muted: boolean;
}

export interface Asset {
  id: string;
  name: string;
  type: "image" | "sound";
  mime: string;
}

export interface Swatch {
  id: string;
  color: string;
}

export interface Project {
  app: "willatoon";
  version: 1;
  name: string;
  width: number;
  height: number;
  fps: number;
  background: string;
  /** In frames. */
  length: number;
  /** First frame and one past the last frame of the loop, or null for everything. */
  range: [number, number] | null;
  /** Top layer first. */
  layers: Layer[];
  camera: Camera | null;
  sounds: Sound[];
  drawings: Record<string, Drawing>;
  swatches: Swatch[];
  assets: Asset[];
}
