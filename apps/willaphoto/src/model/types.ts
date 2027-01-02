/** A photo in the library, as the desktop side sends it. */
export interface Photo {
  id: number;
  path: string;
  /** More than 0 for an extra version of the same file. */
  version: number;
  size: number;
  /** Times are milliseconds since 1970. */
  modified: number;
  added: number;
  raw: boolean;
  width: number;
  height: number;
  /** Local time without a zone, like `2026-12-28T14:03:59`. */
  taken: string | null;
  camera: string;
  lens: string;
  iso: number | null;
  aperture: number | null;
  /** In seconds. */
  shutter: number | null;
  /** In millimeters. */
  focal: number | null;
  lat: number | null;
  lon: number | null;
  creator: string;
  copyright: string;
  title: string;
  caption: string;
  rating: number;
  keywords: string[];
  flag: -1 | 0 | 1;
  /** Index into `labels`, 0 for none. */
  label: number;
  /** Only what differs from the starting point. */
  edits: Partial<Edits> | null;
  /** When the edits last changed, 0 without edits. */
  edited: number;
  /** The `edited` value that the small picture shows. */
  thumb: number;
  missing: boolean;
}

/** What people can change about a photo. */
export type Patch = Partial<
  Pick<
    Photo,
    | "rating"
    | "flag"
    | "label"
    | "title"
    | "caption"
    | "creator"
    | "copyright"
    | "keywords"
    | "edits"
    | "edited"
  >
>;

export interface Album {
  id: number;
  name: string;
  /** A saved search. Without one, people fill the album by hand. */
  rule: Filter | null;
  photos: number[];
}

export interface Filter {
  text: string;
  /** At least this many stars. */
  rating: number;
  flag: "any" | "picked" | "unmarked" | "rejected" | "kept";
  labels: number[];
  kind: "any" | "raw" | "other";
  edited: "any" | "yes" | "no";
  camera: string;
  lens: string;
  keyword: string;
  /** Inclusive days, like `2026-12-28`. */
  from: string;
  to: string;
}

export type Point = [x: number, y: number];

export interface Curves {
  all: Point[];
  red: Point[];
  green: Point[];
  blue: Point[];
}

/** One color wheel: a hue in degrees, how strong, and lighter or darker. */
export interface Wheel {
  hue: number;
  sat: number;
  lum: number;
}

/** Positions on the photo are measured in long edges, so that circles stay round. */
export interface Heal {
  id: number;
  kind: "heal" | "clone";
  x: number;
  y: number;
  /** Where the new pixels come from. */
  fromX: number;
  fromY: number;
  radius: number;
  feather: number;
  opacity: number;
}

export interface Stroke {
  /** x, y, x, y, … */
  points: number[];
  radius: number;
  feather: number;
  flow: number;
  erase: boolean;
}

export type Shape =
  | { kind: "brush" }
  /** Full strength at the first point, none at the second. */
  | { kind: "linear"; x0: number; y0: number; x1: number; y1: number }
  | {
      kind: "radial";
      x: number;
      y: number;
      rx: number;
      ry: number;
      angle: number;
      feather: number;
    };

export type Range =
  | { kind: "none" }
  /** Brightness from 0 to 1. */
  | { kind: "light"; low: number; high: number; soft: number }
  /** A color in OKLab and how far from it still counts. */
  | { kind: "color"; a: number; b: number; reach: number };

export interface LocalAmounts {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  temp: number;
  tint: number;
  saturation: number;
  texture: number;
  clarity: number;
  dehaze: number;
}

export interface Mask {
  id: number;
  name: string;
  on: boolean;
  invert: boolean;
  shape: Shape;
  /** Painted on top of the shape. */
  strokes: Stroke[];
  range: Range;
  amounts: LocalAmounts;
}

/** Parts of the upright picture, 0 to 1. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Everything that can be done to a photo. Sliders go from -100 to 100 or 0 to 100. */
export interface Edits {
  /** In stops. */
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  texture: number;
  clarity: number;
  dehaze: number;

  temp: number;
  tint: number;
  vibrance: number;
  saturation: number;
  mono: boolean;
  curves: Curves;
  /** Eight values each, in the order of `bands`. */
  bandHue: number[];
  bandSat: number[];
  bandLum: number[];
  gradeShadows: Wheel;
  gradeMids: Wheel;
  gradeHighlights: Wheel;
  gradeAll: Wheel;
  gradeBalance: number;

  sharpen: number;
  sharpenRadius: number;
  sharpenEdges: number;
  noise: number;
  noiseColor: number;

  vignette: number;
  vignetteSize: number;
  vignetteFeather: number;
  grain: number;
  grainSize: number;

  /** Quarter turns clockwise. */
  turns: number;
  flipX: boolean;
  flipY: boolean;
  /** In degrees, clockwise. */
  angle: number;
  vertical: number;
  horizontal: number;
  distortion: number;
  fringeRed: number;
  fringeBlue: number;
  lensShade: number;
  /** Null uses as much of the picture as possible. */
  crop: Crop | null;
  /** Width by height that the crop keeps, 0 for free. */
  ratio: number;

  heals: Heal[];
  masks: Mask[];
}

export interface Preset {
  id: string;
  name: string;
  edits: Partial<Edits>;
}
