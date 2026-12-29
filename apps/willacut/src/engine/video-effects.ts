import type { EffectDef, ParamDef } from "../core/effects";

const number = (
  key: string,
  label: string,
  value: number,
  min: number,
  max: number,
  unit = "",
  step = 1,
): ParamDef => ({ key, label, type: "number", default: value, min, max, step, unit });

const percent = (key: string, label: string, value: number, min = 0, max = 100) =>
  number(key, label, value, min, max, "%");

const color = (key: string, label: string, value: string): ParamDef => ({
  key,
  label,
  type: "color",
  default: value,
});

/** The first option is the default. */
const choice = (key: string, label: string, options: [string, string][]): ParamDef => ({
  key,
  label,
  type: "choice",
  default: options[0][0],
  options,
});

const edges = choice("edges", "Edges", [
  ["solid", "Keep solid"],
  ["soft", "Let them soften"],
]);

const wheel = (key: string, label: string): ParamDef[] => [
  number(key, label, 0, -100, 100),
  number(`${key}R`, `${label} red`, 0, -100, 100),
  number(`${key}G`, `${label} green`, 0, -100, 100),
  number(`${key}B`, `${label} blue`, 0, -100, 100),
];

/** The shaders are in effect-shaders.ts, under the same ids. */
export const VIDEO_EFFECTS: EffectDef[] = [
  {
    id: "color",
    label: "Color correction",
    group: "Color",
    hint: "Fixes exposure, contrast, white balance and color strength.",
    params: [
      number("exposure", "Exposure", 0, -5, 5, "stops", 0.05),
      number("contrast", "Contrast", 0, -100, 100),
      number("highlights", "Highlights", 0, -100, 100),
      number("shadows", "Shadows", 0, -100, 100),
      number("temperature", "Temperature", 0, -100, 100),
      number("tint", "Tint", 0, -100, 100),
      number("saturation", "Saturation", 0, -100, 100),
      number("vibrance", "Vibrance", 0, -100, 100),
    ],
  },
  {
    id: "wheels",
    label: "Color wheels",
    group: "Color",
    hint: "Colors the dark, middle and bright parts separately.",
    params: [...wheel("lift", "Lift"), ...wheel("gamma", "Gamma"), ...wheel("gain", "Gain")],
  },
  {
    id: "curve",
    label: "Tone curve",
    group: "Color",
    hint: "Bends brightness with five points, from black to white.",
    params: [
      percent("blacks", "Blacks", 0),
      percent("darks", "Darks", 25),
      percent("mids", "Mids", 50),
      percent("lights", "Lights", 75),
      percent("whites", "Whites", 100),
    ],
  },
  {
    id: "lut",
    label: "LUT",
    group: "Color",
    hint: "Applies a color look from a .cube file.",
    params: [
      { key: "lut", label: "Look", type: "lut", default: "" },
      percent("strength", "Strength", 100),
    ],
  },
  {
    id: "bw",
    label: "Black and white",
    group: "Color",
    hint: "Removes color, with control over how bright each color becomes.",
    params: [
      percent("strength", "Strength", 100),
      percent("red", "Reds", 30, -100, 200),
      percent("green", "Greens", 59, -100, 200),
      percent("blue", "Blues", 11, -100, 200),
    ],
  },
  {
    id: "duotone",
    label: "Duotone",
    group: "Color",
    hint: "Replaces dark and bright tones with two colors.",
    params: [
      color("dark", "Dark tones", "#2B1638"),
      color("light", "Bright tones", "#FFD9A0"),
      percent("strength", "Strength", 100),
    ],
  },
  {
    id: "hue",
    label: "Hue shift",
    group: "Color",
    hint: "Turns every color around the color circle.",
    params: [number("angle", "Angle", 0, -180, 180, "°")],
  },
  {
    id: "invert",
    label: "Invert",
    group: "Color",
    hint: "Swaps every color for its opposite, like a film negative.",
    params: [percent("strength", "Strength", 100)],
  },
  {
    id: "blur",
    label: "Blur",
    group: "Blur and sharpen",
    hint: "Softens the whole clip evenly.",
    params: [number("radius", "Radius", 20, 0, 300, "px"), edges],
  },
  {
    id: "motionblur",
    label: "Directional blur",
    group: "Blur and sharpen",
    hint: "Smears the clip along one direction.",
    params: [
      number("length", "Length", 60, 0, 500, "px"),
      number("angle", "Angle", 0, -180, 180, "°"),
      edges,
    ],
  },
  {
    id: "sharpen",
    label: "Sharpen",
    group: "Blur and sharpen",
    hint: "Makes edges and fine detail crisper.",
    params: [
      percent("amount", "Amount", 60, 0, 300),
      number("radius", "Radius", 2, 0.5, 20, "px", 0.5),
    ],
  },
  {
    id: "denoise",
    label: "Reduce noise",
    group: "Blur and sharpen",
    hint: "Smooths speckles while keeping edges.",
    params: [percent("strength", "Strength", 40)],
  },
  {
    id: "chroma",
    label: "Chroma key",
    group: "Key",
    hint: "Makes a green or blue screen see-through.",
    params: [
      color("key", "Screen color", "#00B140"),
      percent("tolerance", "Tolerance", 50),
      percent("softness", "Edge softness", 40),
      percent("spill", "Remove color spill", 80),
      choice("view", "Show", [
        ["result", "Result"],
        ["matte", "Matte"],
      ]),
    ],
  },
  {
    id: "luma",
    label: "Luma key",
    group: "Key",
    hint: "Makes dark or bright parts see-through.",
    params: [
      choice("remove", "Remove", [
        ["dark", "Dark parts"],
        ["bright", "Bright parts"],
      ]),
      percent("threshold", "Threshold", 20),
      percent("softness", "Edge softness", 15),
    ],
  },
  {
    id: "vignette",
    label: "Vignette",
    group: "Stylize",
    hint: "Darkens or brightens the corners.",
    params: [
      percent("amount", "Amount", 50, -100, 100),
      percent("size", "Size", 50),
      percent("softness", "Softness", 60),
      percent("roundness", "Roundness", 0),
    ],
  },
  {
    id: "grain",
    label: "Film grain",
    group: "Stylize",
    hint: "Adds moving grain like photographic film.",
    params: [
      percent("amount", "Amount", 20),
      number("size", "Size", 2, 1, 12, "px", 0.5),
      percent("color", "Color", 0),
    ],
  },
  {
    id: "glow",
    label: "Glow",
    group: "Stylize",
    hint: "Lets bright parts bleed light around them.",
    params: [
      percent("amount", "Amount", 40, 0, 200),
      number("radius", "Radius", 60, 1, 300, "px"),
      percent("threshold", "Threshold", 60),
    ],
  },
  {
    id: "pixelate",
    label: "Pixelate",
    group: "Stylize",
    hint: "Turns the picture into large square blocks.",
    params: [number("size", "Block size", 24, 1, 300, "px")],
  },
  {
    id: "posterize",
    label: "Posterize",
    group: "Stylize",
    hint: "Reduces the picture to a few flat tones.",
    params: [number("levels", "Levels", 5, 2, 32)],
  },
  {
    id: "split",
    label: "Color split",
    group: "Stylize",
    hint: "Pulls the red and blue parts away from each other.",
    params: [
      number("amount", "Distance", 10, 0, 200, "px"),
      number("angle", "Angle", 0, -180, 180, "°"),
    ],
  },
  {
    id: "corners",
    label: "Rounded corners",
    group: "Stylize",
    hint: "Rounds the corners of the clip.",
    params: [number("radius", "Radius", 48, 0, 1000, "px")],
  },
  {
    id: "shadow",
    label: "Drop shadow",
    group: "Stylize",
    hint: "Casts a soft shadow behind the clip.",
    params: [
      color("color", "Color", "#000000"),
      percent("opacity", "Opacity", 60),
      number("distance", "Distance", 16, 0, 300, "px"),
      number("angle", "Angle", 90, -180, 180, "°"),
      number("softness", "Softness", 30, 0, 300, "px"),
    ],
  },
  {
    id: "censor",
    label: "Censor",
    group: "Stylize",
    hint: "Hides one part of the picture, such as a face or a number plate.",
    params: [
      choice("style", "Cover with", [
        ["mosaic", "Mosaic"],
        ["bar", "Solid color"],
      ]),
      choice("shape", "Shape", [
        ["box", "Box"],
        ["oval", "Oval"],
      ]),
      percent("x", "Center across", 50),
      percent("y", "Center down", 50),
      percent("width", "Width", 30),
      percent("height", "Height", 30),
      number("size", "Block size", 40, 2, 300, "px"),
      color("color", "Color", "#000000"),
    ],
  },
  {
    id: "mirror",
    label: "Mirror",
    group: "Distort",
    hint: "Reflects one half of the picture onto the other.",
    params: [
      choice("from", "Keep", [
        ["left", "Left half"],
        ["right", "Right half"],
        ["top", "Top half"],
        ["bottom", "Bottom half"],
      ]),
    ],
  },
  {
    id: "flip",
    label: "Flip",
    group: "Distort",
    hint: "Turns the picture over.",
    params: [
      choice("direction", "Direction", [
        ["horizontal", "Left to right"],
        ["vertical", "Upside down"],
        ["both", "Both"],
      ]),
    ],
  },
  {
    id: "lens",
    label: "Lens distortion",
    group: "Distort",
    hint: "Adds or removes the bulge of a wide lens.",
    params: [number("amount", "Bulge", 30, -100, 100), percent("zoom", "Zoom", 100, 50, 200)],
  },
];
