import type { Edits, LocalAmounts, Mask, Photo, Point, Wheel } from "./types";

const line: Point[] = [
  [0, 0],
  [1, 1],
];
const wheel: Wheel = { hue: 0, sat: 0, lum: 0 };
const eight = [0, 0, 0, 0, 0, 0, 0, 0];

const plain: Edits = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  texture: 0,
  clarity: 0,
  dehaze: 0,
  temp: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  mono: false,
  curves: { all: line, red: line, green: line, blue: line },
  bandHue: eight,
  bandSat: eight,
  bandLum: eight,
  gradeShadows: wheel,
  gradeMids: wheel,
  gradeHighlights: wheel,
  gradeAll: wheel,
  gradeBalance: 0,
  sharpen: 0,
  sharpenRadius: 1,
  sharpenEdges: 0,
  noise: 0,
  noiseColor: 0,
  vignette: 0,
  vignetteSize: 50,
  vignetteFeather: 50,
  grain: 0,
  grainSize: 25,
  turns: 0,
  flipX: false,
  flipY: false,
  angle: 0,
  vertical: 0,
  horizontal: 0,
  distortion: 0,
  fringeRed: 0,
  fringeBlue: 0,
  lensShade: 0,
  crop: null,
  ratio: 0,
  heals: [],
  masks: [],
};

/** Cameras sharpen and clean their JPEG files, but not RAW files. */
const rawStart: Edits = { ...plain, sharpen: 35, sharpenEdges: 15, noiseColor: 25 };

export const startOf = (raw: boolean): Edits => (raw ? rawStart : plain);

export const fullEdits = (photo: Pick<Photo, "raw" | "edits">): Edits => ({
  ...startOf(photo.raw),
  ...photo.edits,
});

export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>,
    keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => same(x[k], y[k]));
};

/** Keeps only what differs from the starting point. Null when nothing does. */
export const trim = (edits: Partial<Edits>, raw: boolean): Partial<Edits> | null => {
  const start = startOf(raw),
    left = Object.entries(edits).filter(([k, v]) => !same(v, start[k as keyof Edits]));
  return left.length ? (Object.fromEntries(left) as Partial<Edits>) : null;
};

export const noAmounts: LocalAmounts = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temp: 0,
  tint: 0,
  saturation: 0,
  texture: 0,
  clarity: 0,
  dehaze: 0,
};

/** Masks use one slot each on the graphics card. */
export const MAX_MASKS = 8;
export const MAX_HEALS = 48;

export const nextId = (all: { id: number }[]) => all.reduce((n, x) => Math.max(n, x.id), 0) + 1;

export const newMask = (masks: Mask[], shape: Mask["shape"]): Mask => {
  const id = nextId(masks),
    word = { brush: "Brush", linear: "Fade", radial: "Oval" }[shape.kind],
    n = masks.filter((m) => m.shape.kind === shape.kind).length + 1;
  return {
    id,
    name: n > 1 ? `${word} ${n}` : word,
    on: true,
    invert: false,
    shape,
    strokes: [],
    range: { kind: "none" },
    amounts: { ...noAmounts },
  };
};

/** The parts of an edit people can copy, in the order of the panels. */
export const parts = {
  light: {
    label: "Light",
    keys: ["exposure", "contrast", "highlights", "shadows", "whites", "blacks"],
  },
  presence: { label: "Texture, clarity and haze", keys: ["texture", "clarity", "dehaze"] },
  white: { label: "White balance", keys: ["temp", "tint"] },
  color: {
    label: "Color and black and white",
    keys: ["vibrance", "saturation", "mono", "bandHue", "bandSat", "bandLum"],
  },
  curves: { label: "Curves", keys: ["curves"] },
  grade: {
    label: "Color grading",
    keys: ["gradeShadows", "gradeMids", "gradeHighlights", "gradeAll", "gradeBalance"],
  },
  detail: {
    label: "Sharpening and noise",
    keys: ["sharpen", "sharpenRadius", "sharpenEdges", "noise", "noiseColor"],
  },
  effects: {
    label: "Vignette and grain",
    keys: ["vignette", "vignetteSize", "vignetteFeather", "grain", "grainSize"],
  },
  lens: {
    label: "Lens corrections",
    keys: ["distortion", "fringeRed", "fringeBlue", "lensShade"],
  },
  crop: {
    label: "Crop, rotation and perspective",
    keys: ["turns", "flipX", "flipY", "angle", "vertical", "horizontal", "crop", "ratio"],
  },
  masks: { label: "Masks", keys: ["masks"] },
  heals: { label: "Spot repairs", keys: ["heals"] },
} satisfies Record<string, { label: string; keys: (keyof Edits)[] }>;

export type Part = keyof typeof parts;
export const allParts = Object.keys(parts) as Part[];
/** Crops and repairs rarely fit another photo. */
export const usualParts = allParts.filter((p) => p !== "crop" && p !== "masks" && p !== "heals");

export const pick = (edits: Edits, chosen: Part[]): Partial<Edits> =>
  Object.fromEntries(
    chosen.flatMap((p) => parts[p].keys).map((k) => [k, edits[k as keyof Edits]]),
  ) as Partial<Edits>;

/** Plain words for the undo list. */
export const names: Partial<Record<keyof Edits, string>> = {
  exposure: "Exposure",
  contrast: "Contrast",
  highlights: "Highlights",
  shadows: "Shadows",
  whites: "Whites",
  blacks: "Blacks",
  texture: "Texture",
  clarity: "Clarity",
  dehaze: "Haze",
  temp: "Warmth",
  tint: "Tint",
  vibrance: "Vibrance",
  saturation: "Saturation",
  mono: "Black and white",
  curves: "Curves",
  bandHue: "Color mix",
  bandSat: "Color mix",
  bandLum: "Color mix",
  gradeShadows: "Color grading",
  gradeMids: "Color grading",
  gradeHighlights: "Color grading",
  gradeAll: "Color grading",
  gradeBalance: "Color grading",
  sharpen: "Sharpening",
  sharpenRadius: "Sharpening",
  sharpenEdges: "Sharpening",
  noise: "Noise reduction",
  noiseColor: "Noise reduction",
  vignette: "Vignette",
  vignetteSize: "Vignette",
  vignetteFeather: "Vignette",
  grain: "Grain",
  grainSize: "Grain",
  turns: "Rotate",
  flipX: "Flip",
  flipY: "Flip",
  angle: "Straighten",
  vertical: "Perspective",
  horizontal: "Perspective",
  distortion: "Lens",
  fringeRed: "Lens",
  fringeBlue: "Lens",
  lensShade: "Lens",
  crop: "Crop",
  ratio: "Crop",
  heals: "Repair",
  masks: "Mask",
};
