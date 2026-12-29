import { luma, parseHex } from "./color";

export type CurvePoint = [number, number];
export type ParamValue = number | string | boolean | CurvePoint[];
export type Params = Record<string, ParamValue>;

export interface ParamSpec {
  key: string;
  label: string;
  kind: "range" | "color" | "toggle" | "choice" | "curve";
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  choices?: { value: string; label: string }[];
  /** Paints the slider track, to hint what each end does. */
  track?: string;
}

export type AdjustmentType =
  | "light"
  | "levels"
  | "curves"
  | "exposure"
  | "whiteBalance"
  | "vibrance"
  | "hueSat"
  | "colorBalance"
  | "mono"
  | "tint"
  | "duotone"
  | "invert"
  | "posterize"
  | "threshold";

export interface AdjustmentDef {
  label: string;
  specs: ParamSpec[];
  defaults: Params;
  /** Returns a function that edits straight-alpha RGBA bytes in place. */
  compile: (p: Params) => (data: Uint8ClampedArray) => void;
}

const num = (p: Params, k: string): number => (typeof p[k] === "number" ? (p[k] as number) : 0);
const range = (
  key: string,
  label: string,
  min: number,
  max: number,
  step = 1,
  extra: Partial<ParamSpec> = {},
): ParamSpec => ({ key, label, kind: "range", min, max, step, ...extra });

function lut(f: (v: number) => number): Uint8ClampedArray {
  const t = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) t[i] = f(i / 255) * 255;
  return t;
}

function applyLuts(r: Uint8ClampedArray, g = r, b = r) {
  return (d: Uint8ClampedArray) => {
    for (let i = 0; i < d.length; i += 4) {
      d[i] = r[d[i]];
      d[i + 1] = g[d[i + 1]];
      d[i + 2] = b[d[i + 2]];
    }
  };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Monotone cubic interpolation, so a curve never overshoots its control points. */
export function curveLut(points: CurvePoint[]): Uint8ClampedArray {
  const p = [...points]
    .sort((a, b) => a[0] - b[0])
    .filter((q, i, all) => i === 0 || q[0] > all[i - 1][0]);
  if (!p.length) return lut((v) => v);
  if (p.length === 1) return lut(() => p[0][1]);
  const n = p.length;
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) slope.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  const m: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i++)
    m.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2);
  m.push(slope[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slope[i],
      b = m[i + 1] / slope[i],
      s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * slope[i];
      m[i + 1] = t * b * slope[i];
    }
  }
  return lut((v) => {
    if (v <= p[0][0]) return p[0][1];
    if (v >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (v > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0],
      t = (v - p[i][0]) / h,
      t2 = t * t,
      t3 = t2 * t;
    return clamp01(
      (2 * t3 - 3 * t2 + 1) * p[i][1] +
        (t3 - 2 * t2 + t) * h * m[i] +
        (-2 * t3 + 3 * t2) * p[i + 1][1] +
        (t3 - t2) * h * m[i + 1],
    );
  });
}

const LINE: CurvePoint[] = [
  [0, 0],
  [1, 1],
];
const points = (p: Params, k: string): CurvePoint[] =>
  Array.isArray(p[k]) ? (p[k] as CurvePoint[]) : LINE;

export const ADJUSTMENTS: Record<AdjustmentType, AdjustmentDef> = {
  light: {
    label: "Light and contrast",
    specs: [
      range("brightness", "Brightness", -100, 100),
      range("contrast", "Contrast", -100, 100),
      range("highlights", "Highlights", -100, 100),
      range("shadows", "Shadows", -100, 100),
    ],
    defaults: { brightness: 0, contrast: 0, highlights: 0, shadows: 0 },
    compile: (p) => {
      const gamma = 2 ** (-num(p, "brightness") / 100);
      const c = num(p, "contrast") / 100,
        hi = num(p, "highlights") / 100,
        lo = num(p, "shadows") / 100;
      const slope = c >= 0 ? 1 + c * 2 : 1 + c;
      return applyLuts(
        lut((v) => {
          let o = v ** gamma;
          o = (o - 0.5) * slope + 0.5;
          o = clamp01(o);
          o += hi * 0.45 * o * o * (1 - o) * 2;
          o += lo * 0.45 * o * (1 - o) * (1 - o) * 2;
          return o;
        }),
      );
    },
  },
  levels: {
    label: "Levels",
    specs: [
      range("black", "Black point", 0, 254),
      range("gamma", "Midtones", 0.1, 5, 0.01),
      range("white", "White point", 1, 255),
      range("outBlack", "Darkest output", 0, 255),
      range("outWhite", "Lightest output", 0, 255),
    ],
    defaults: { black: 0, gamma: 1, white: 255, outBlack: 0, outWhite: 255 },
    compile: (p) => {
      const b = num(p, "black") / 255,
        w = Math.max(b + 1 / 255, num(p, "white") / 255);
      const ob = num(p, "outBlack") / 255,
        ow = num(p, "outWhite") / 255,
        g = 1 / Math.max(0.01, num(p, "gamma"));
      return applyLuts(lut((v) => ob + clamp01((v - b) / (w - b)) ** g * (ow - ob)));
    },
  },
  curves: {
    label: "Curves",
    specs: [{ key: "curve", label: "Curve", kind: "curve" }],
    defaults: { rgb: LINE, red: LINE, green: LINE, blue: LINE },
    compile: (p) => {
      const all = curveLut(points(p, "rgb"));
      const chan = (k: string) => {
        const c = curveLut(points(p, k));
        return all.map((v) => c[v]);
      };
      return applyLuts(chan("red"), chan("green"), chan("blue"));
    },
  },
  exposure: {
    label: "Exposure",
    specs: [
      range("stops", "Exposure", -5, 5, 0.05, { unit: "EV" }),
      range("offset", "Offset", -0.5, 0.5, 0.005),
      range("gamma", "Gamma", 0.1, 4, 0.01),
    ],
    defaults: { stops: 0, offset: 0, gamma: 1 },
    compile: (p) => {
      const k = 2 ** num(p, "stops"),
        off = num(p, "offset"),
        g = 1 / Math.max(0.01, num(p, "gamma"));
      const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const toS = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
      return applyLuts(lut((v) => toS(clamp01(toLin(v) * k + off) ** g)));
    },
  },
  whiteBalance: {
    label: "White balance",
    specs: [
      range("temperature", "Temperature", -100, 100, 1, {
        track: "linear-gradient(90deg,#4f8fe0,#c9c9c9,#eda23c)",
      }),
      range("tint", "Tint", -100, 100, 1, {
        track: "linear-gradient(90deg,#4faf5c,#c9c9c9,#cc55b4)",
      }),
    ],
    defaults: { temperature: 0, tint: 0 },
    compile: (p) => {
      const t = num(p, "temperature") / 100,
        m = num(p, "tint") / 100;
      const kr = 1 + t * 0.3 + m * 0.1,
        kg = 1 - m * 0.2,
        kb = 1 - t * 0.3 + m * 0.1;
      const n = luma(kr, kg, kb);
      return applyLuts(
        lut((v) => (v * kr) / n),
        lut((v) => (v * kg) / n),
        lut((v) => (v * kb) / n),
      );
    },
  },
  vibrance: {
    label: "Vibrance",
    specs: [range("vibrance", "Vibrance", -100, 100), range("saturation", "Saturation", -100, 100)],
    defaults: { vibrance: 0, saturation: 0 },
    compile: (p) => {
      const vib = num(p, "vibrance") / 100,
        sat = 1 + num(p, "saturation") / 100;
      return (d) => {
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i],
            g = d[i + 1],
            b = d[i + 2];
          const max = r > g ? (r > b ? r : b) : g > b ? g : b,
            min = r < g ? (r < b ? r : b) : g < b ? g : b;
          const k = sat * (1 + vib * (1 - (max - min) / 255));
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          d[i] = l + (r - l) * k;
          d[i + 1] = l + (g - l) * k;
          d[i + 2] = l + (b - l) * k;
        }
      };
    },
  },
  hueSat: {
    label: "Hue and saturation",
    specs: [
      range("hue", "Hue", -180, 180, 1, {
        unit: "°",
        track: "linear-gradient(90deg,#4dd,#44d,#d4d,#d44,#dd4,#4d4,#4dd)",
      }),
      range("saturation", "Saturation", -100, 100),
      range("lightness", "Lightness", -100, 100),
      { key: "colorize", label: "Colorize", kind: "toggle" },
    ],
    defaults: { hue: 0, saturation: 0, lightness: 0, colorize: false },
    compile: (p) => {
      const dh = num(p, "hue") / 360,
        ds = num(p, "saturation") / 100,
        dl = num(p, "lightness") / 100,
        colorize = p.colorize === true;
      const chan = (m1: number, m2: number, h: number) => {
        h = h < 0 ? h + 1 : h > 1 ? h - 1 : h;
        return h < 1 / 6
          ? m1 + (m2 - m1) * h * 6
          : h < 0.5
            ? m2
            : h < 2 / 3
              ? m1 + (m2 - m1) * (2 / 3 - h) * 6
              : m1;
      };
      return (d) => {
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i] / 255,
            g = d[i + 1] / 255,
            b = d[i + 2] / 255;
          const max = Math.max(r, g, b),
            min = Math.min(r, g, b),
            c = max - min;
          let l = (max + min) / 2,
            h = 0,
            s = 0;
          if (c > 0) {
            s = l > 0.5 ? c / (2 - max - min) : c / (max + min);
            h =
              (max === r
                ? (g - b) / c + (g < b ? 6 : 0)
                : max === g
                  ? (b - r) / c + 2
                  : (r - g) / c + 4) / 6;
          }
          if (colorize) {
            h = ((dh % 1) + 1) % 1;
            s = (ds + 1) / 2;
          } else {
            h = (h + dh + 1) % 1;
            s = clamp01(ds >= 0 ? s * (1 + ds * 2) : s * (1 + ds));
          }
          l = dl >= 0 ? l + (1 - l) * dl : l * (1 + dl);
          const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s,
            m1 = 2 * l - m2;
          d[i] = chan(m1, m2, h + 1 / 3) * 255;
          d[i + 1] = chan(m1, m2, h) * 255;
          d[i + 2] = chan(m1, m2, h - 1 / 3) * 255;
        }
      };
    },
  },
  colorBalance: {
    label: "Color balance",
    specs: (["shadow", "mid", "high"] as const).flatMap((z) => {
      const name = { shadow: "Shadows", mid: "Midtones", high: "Highlights" }[z];
      return [
        range(z + "R", `${name}: cyan to red`, -100, 100, 1, {
          track: "linear-gradient(90deg,#3bb,#bbb,#d44)",
        }),
        range(z + "G", `${name}: magenta to green`, -100, 100, 1, {
          track: "linear-gradient(90deg,#c4b,#bbb,#4b4)",
        }),
        range(z + "B", `${name}: yellow to blue`, -100, 100, 1, {
          track: "linear-gradient(90deg,#cb3,#bbb,#45d)",
        }),
      ];
    }),
    defaults: {
      shadowR: 0,
      shadowG: 0,
      shadowB: 0,
      midR: 0,
      midG: 0,
      midB: 0,
      highR: 0,
      highG: 0,
      highB: 0,
    },
    compile: (p) => {
      const chan = (c: string) => {
        const s = num(p, "shadow" + c) / 100,
          m = num(p, "mid" + c) / 100,
          h = num(p, "high" + c) / 100;
        return lut(
          (v) => v + 0.3 * (s * (1 - v) * (1 - v) + m * 4 * v * (1 - v) * 0.6 + h * v * v),
        );
      };
      return applyLuts(chan("R"), chan("G"), chan("B"));
    },
  },
  mono: {
    label: "Black and white",
    specs: [
      range("red", "Reds", -100, 200, 1, { unit: "%" }),
      range("green", "Greens", -100, 200, 1, { unit: "%" }),
      range("blue", "Blues", -100, 200, 1, { unit: "%" }),
    ],
    defaults: { red: 30, green: 59, blue: 11 },
    compile: (p) => {
      const r = num(p, "red") / 100,
        g = num(p, "green") / 100,
        b = num(p, "blue") / 100;
      return (d) => {
        for (let i = 0; i < d.length; i += 4)
          d[i] = d[i + 1] = d[i + 2] = d[i] * r + d[i + 1] * g + d[i + 2] * b;
      };
    },
  },
  tint: {
    label: "Color filter",
    specs: [
      { key: "color", label: "Color", kind: "color" },
      range("density", "Density", 0, 100, 1, { unit: "%" }),
    ],
    defaults: { color: "#e8a13a", density: 25 },
    compile: (p) => {
      const c = parseHex(String(p.color)) ?? { r: 255, g: 255, b: 255 },
        k = num(p, "density") / 100;
      const l = Math.max(1, luma(c.r, c.g, c.b));
      return (d) => {
        for (let i = 0; i < d.length; i += 4) {
          const y = luma(d[i], d[i + 1], d[i + 2]);
          const r = d[i] * (1 - k + (k * c.r) / 255),
            g = d[i + 1] * (1 - k + (k * c.g) / 255),
            b = d[i + 2] * (1 - k + (k * c.b) / 255);
          const f = y / Math.max(1, luma(r, g, b));
          const gain = Math.min(f, 1 + k * (255 / l));
          d[i] = r * gain;
          d[i + 1] = g * gain;
          d[i + 2] = b * gain;
        }
      };
    },
  },
  duotone: {
    label: "Gradient map",
    specs: [
      { key: "dark", label: "Shadows", kind: "color" },
      { key: "light", label: "Highlights", kind: "color" },
    ],
    defaults: { dark: "#1d2b53", light: "#ffd9a0" },
    compile: (p) => {
      const a = parseHex(String(p.dark)) ?? { r: 0, g: 0, b: 0 },
        b = parseHex(String(p.light)) ?? { r: 255, g: 255, b: 255 };
      return (d) => {
        for (let i = 0; i < d.length; i += 4) {
          const t = luma(d[i], d[i + 1], d[i + 2]) / 255;
          d[i] = a.r + (b.r - a.r) * t;
          d[i + 1] = a.g + (b.g - a.g) * t;
          d[i + 2] = a.b + (b.b - a.b) * t;
        }
      };
    },
  },
  invert: { label: "Invert", specs: [], defaults: {}, compile: () => applyLuts(lut((v) => 1 - v)) },
  posterize: {
    label: "Posterize",
    specs: [range("levels", "Levels", 2, 32)],
    defaults: { levels: 6 },
    compile: (p) => {
      const n = Math.max(2, Math.round(num(p, "levels"))) - 1;
      return applyLuts(lut((v) => Math.round(v * n) / n));
    },
  },
  threshold: {
    label: "Threshold",
    specs: [range("level", "Level", 1, 255)],
    defaults: { level: 128 },
    compile: (p) => {
      const t = num(p, "level");
      return (d) => {
        for (let i = 0; i < d.length; i += 4)
          d[i] = d[i + 1] = d[i + 2] = Math.round(luma(d[i], d[i + 1], d[i + 2])) >= t ? 255 : 0;
      };
    },
  },
};

export const ADJUSTMENT_TYPES = Object.keys(ADJUSTMENTS) as AdjustmentType[];
