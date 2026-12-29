import type { LayerKind, PropDef } from "./types";

const n = (key: string, label: string, def: number, o: Partial<PropDef> = {}): PropDef => ({
  key,
  label,
  type: "number",
  default: def,
  step: 1,
  ...o,
});
const v = (
  key: string,
  label: string,
  def: [number, number],
  o: Partial<PropDef> = {},
): PropDef => ({ key, label, type: "vec2", default: def, step: 1, ...o });
const c = (key: string, label: string, def: string): PropDef => ({
  key,
  label,
  type: "color",
  default: def,
});
const pct = { min: 0, max: 100, unit: "%" };

export const TRANSFORM: PropDef[] = [
  v("position", "Position", [0, 0], { unit: "px" }),
  v("scale", "Scale", [100, 100], { unit: "%" }),
  n("rotation", "Rotation", 0, { unit: "°" }),
  n("opacity", "Opacity", 100, pct),
  v("anchor", "Pivot", [0, 0], { unit: "px" }),
];

const SHAPE: PropDef[] = [
  v("size", "Size", [300, 300], { min: 0, unit: "px" }),
  n("corner", "Corner radius", 0, { min: 0, unit: "px" }),
  n("sides", "Points", 5, { min: 3, max: 64 }),
  n("inner", "Inner radius", 50, { min: 0, max: 200, unit: "%" }),
  { key: "path", label: "Path", type: "path", default: [0] },
  c("fill", "Fill", "#f2b04c"),
  c("fill2", "Second fill", "#e0624a"),
  n("gradientAngle", "Fill angle", 90, { unit: "°" }),
  c("stroke", "Line", "#fff6e4"),
  n("strokeWidth", "Line width", 0, { min: 0, max: 500, unit: "px" }),
  n("trimStart", "Draw from", 0, pct),
  n("trimEnd", "Draw to", 100, pct),
  n("trimOffset", "Draw offset", 0, { unit: "%" }),
  n("copies", "Copies", 1, { min: 1, max: 200 }),
  v("copyShift", "Copy offset", [120, 0], { unit: "px" }),
  n("copyTurn", "Copy rotation", 0, { unit: "°" }),
  n("copyScale", "Copy scale", 100, { min: 0, max: 200, unit: "%" }),
  n("copyFade", "Last copy opacity", 100, pct),
];

const TEXT: PropDef[] = [
  { key: "text", label: "Text", type: "text", default: "Text" },
  n("fontSize", "Size", 120, { min: 1, max: 2000, unit: "px" }),
  n("tracking", "Letter spacing", 0, { unit: "px" }),
  n("leading", "Line height", 115, { min: 10, max: 400, unit: "%" }),
  c("fill", "Fill", "#fff6e4"),
  c("stroke", "Line", "#12302b"),
  n("strokeWidth", "Line width", 0, { min: 0, max: 200, unit: "px" }),
  n("reveal", "Reveal", 100, pct),
  n("revealSpread", "Reveal overlap", 25, pct),
  n("revealAmount", "Reveal strength", 100, { min: 0, max: 500, unit: "%" }),
];

const VOLUME = n("volume", "Volume", 100, { min: 0, max: 200, unit: "%" });

export const CONTENT: Record<LayerKind, PropDef[]> = {
  shape: SHAPE,
  text: TEXT,
  solid: [v("size", "Size", [1920, 1080], { min: 0, unit: "px" }), c("fill", "Color", "#1e5a4d")],
  image: [],
  video: [VOLUME],
  audio: [VOLUME],
  scene: [VOLUME],
  rig: [],
  filter: [],
};

export const MASK_PROPS: PropDef[] = [
  { key: "path", label: "Shape", type: "path", default: [0] },
  n("feather", "Feather", 0, { min: 0, max: 300, unit: "px" }),
  n("opacity", "Opacity", 100, pct),
];

export const layerDefs = (kind: LayerKind): PropDef[] =>
  kind === "audio"
    ? CONTENT.audio
    : [...(kind === "filter" ? [TRANSFORM[3]] : TRANSFORM), ...CONTENT[kind]];

/** Content props that do nothing for the current settings, so the inspector can leave them out. */
export function isPropRelevant(
  kind: LayerKind,
  opts: Record<string, unknown>,
  key: string,
): boolean {
  if (kind !== "shape") return true;
  const s = opts.shape;
  switch (key) {
    case "size":
      return s !== "path";
    case "corner":
      return s === "rect";
    case "sides":
      return s === "polygon" || s === "star";
    case "inner":
      return s === "star";
    case "path":
      return s === "path";
    case "fill":
      return opts.fillMode !== "none";
    case "fill2":
      return opts.fillMode === "linear" || opts.fillMode === "radial";
    case "gradientAngle":
      return opts.fillMode === "linear";
    default:
      return true;
  }
}

export const BLENDS: [string, string][] = [
  ["source-over", "Normal"],
  ["lighter", "Add"],
  ["screen", "Screen"],
  ["lighten", "Lighten"],
  ["color-dodge", "Color dodge"],
  ["multiply", "Multiply"],
  ["darken", "Darken"],
  ["color-burn", "Color burn"],
  ["overlay", "Overlay"],
  ["soft-light", "Soft light"],
  ["hard-light", "Hard light"],
  ["difference", "Difference"],
  ["exclusion", "Exclusion"],
  ["hue", "Hue"],
  ["saturation", "Saturation"],
  ["color", "Color"],
  ["luminosity", "Luminosity"],
];

/** Fonts that ship with the app, so projects look the same on every machine. */
export const FONTS = [
  "Bricolage Grotesque",
  "Instrument Sans",
  "Playfair Display",
  "Bebas Neue",
  "Lobster",
  "Permanent Marker",
  "Spline Sans Mono",
];

export const KIND_LABEL: Record<LayerKind, string> = {
  shape: "Shape",
  text: "Text",
  solid: "Backdrop",
  image: "Image",
  video: "Video",
  audio: "Audio",
  scene: "Nested scene",
  rig: "Rig",
  filter: "Filter layer",
};
