import type { ParamSpec, Params } from "./adjustments";
import { luma } from "./color";

export interface Pixels {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

export type FilterType =
  | "gaussian"
  | "motion"
  | "zoomBlur"
  | "sharpen"
  | "clarity"
  | "highPass"
  | "noise"
  | "median"
  | "pixelate"
  | "halftone"
  | "edges"
  | "emboss"
  | "vignette"
  | "glow"
  | "twirl";

export interface FilterDef {
  label: string;
  group: "Blur" | "Sharpen" | "Noise" | "Stylize" | "Light";
  specs: ParamSpec[];
  defaults: Params;
  /** Parameters measured in pixels. They shrink with a scaled-down preview. */
  pixelParams: string[];
  apply: (src: Pixels, p: Params, frame: Frame) => Pixels;
}

/** Where the pixels sit within the whole image, so position-based filters match in a cropped preview. */
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

const n = (p: Params, k: string) => Number(p[k]) || 0;
const px = (key: string, label: string, min: number, max: number, step = 1): ParamSpec => ({
  key,
  label,
  kind: "range",
  min,
  max,
  step,
  unit: "px",
});
const pct = (key: string, label: string, min = 0, max = 100): ParamSpec => ({
  key,
  label,
  kind: "range",
  min,
  max,
  step: 1,
  unit: "%",
});
const make = (src: Pixels): Pixels => ({
  data: new Uint8ClampedArray(src.data.length),
  width: src.width,
  height: src.height,
});

/** Box widths whose three passes approximate a Gaussian of the given sigma. */
function boxes(sigma: number): number[] {
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let lo = Math.floor(ideal);
  if (lo % 2 === 0) lo--;
  const m = Math.round((12 * sigma * sigma - 3 * lo * lo - 12 * lo - 9) / (-4 * lo - 4));
  return [0, 1, 2].map((i) => ((i < m ? lo : lo + 2) - 1) / 2);
}

function boxPass(
  src: Uint16Array,
  dst: Uint16Array,
  lines: number,
  len: number,
  lineStep: number,
  step: number,
  r: number,
) {
  const inv = 1 / (2 * r + 1);
  for (let l = 0; l < lines; l++) {
    const base = l * lineStep;
    for (let c = 0; c < 4; c++) {
      const s = base + c,
        last = s + (len - 1) * step;
      let sum = src[s] * (r + 1);
      for (let i = 1; i <= r; i++) sum += src[i < len ? s + i * step : last];
      for (let i = 0; i < len; i++) {
        dst[s + i * step] = sum * inv + 0.5;
        const add = i + r + 1,
          sub = i - r;
        sum += src[add < len ? s + add * step : last] - src[sub > 0 ? s + sub * step : s];
      }
    }
  }
}

/** Gaussian blur on premultiplied color, so transparent pixels do not bleed dark fringes. */
export function gaussianBlur(src: Pixels, sigma: number): Pixels {
  const out = make(src);
  if (sigma < 0.2) {
    out.data.set(src.data);
    return out;
  }
  const { width: w, height: h, data } = src;
  let a = new Uint16Array(data.length),
    b = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const al = data[i + 3];
    a[i] = data[i] * al;
    a[i + 1] = data[i + 1] * al;
    a[i + 2] = data[i + 2] * al;
    a[i + 3] = al * 255;
  }
  if (sigma < 1) {
    // Boxes are too coarse for tiny blurs, so use a direct three-tap kernel.
    const side = Math.exp(-1 / (2 * sigma * sigma)),
      k = 1 / (1 + 2 * side),
      s = side * k;
    for (const [step, len, lines, lineStep] of [
      [4, w, h, w * 4],
      [w * 4, h, w, 4],
    ]) {
      for (let l = 0; l < lines; l++)
        for (let i = 0; i < len; i++)
          for (let c = 0; c < 4; c++) {
            const at = l * lineStep + i * step + c;
            b[at] = a[at] * k + (a[i ? at - step : at] + a[i < len - 1 ? at + step : at]) * s + 0.5;
          }
      [a, b] = [b, a];
    }
  } else {
    for (const r of boxes(sigma)) {
      boxPass(a, b, h, w, w * 4, 4, r);
      boxPass(b, a, w, h, 4, w * 4, r);
    }
  }
  const o = out.data;
  for (let i = 0; i < o.length; i += 4) {
    const al = a[i + 3];
    if (!al) continue;
    const k = 255 / al;
    o[i] = a[i] * k;
    o[i + 1] = a[i + 1] * k;
    o[i + 2] = a[i + 2] * k;
    o[i + 3] = al / 255;
  }
  return out;
}

/** Averages samples taken along a path that can differ for each pixel. */
function pathBlur(
  src: Pixels,
  samples: number,
  offset: (x: number, y: number, t: number) => [number, number],
): Pixels {
  const { width: w, height: h, data: s } = src,
    out = make(src),
    o = out.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let k = 0; k < samples; k++) {
        const [ox, oy] = offset(x, y, samples > 1 ? k / (samples - 1) - 0.5 : 0);
        const sx = Math.min(w - 1, Math.max(0, Math.round(ox))),
          sy = Math.min(h - 1, Math.max(0, Math.round(oy)));
        const j = (sy * w + sx) * 4,
          al = s[j + 3];
        r += s[j] * al;
        g += s[j + 1] * al;
        b += s[j + 2] * al;
        a += al;
      }
      const i = (y * w + x) * 4;
      if (a) {
        o[i] = r / a;
        o[i + 1] = g / a;
        o[i + 2] = b / a;
        o[i + 3] = a / samples;
      }
    }
  return out;
}

export function unsharp(src: Pixels, sigma: number, amount: number, threshold: number): Pixels {
  const blur = gaussianBlur(src, sigma).data,
    out = make(src),
    s = src.data,
    o = out.data;
  for (let i = 0; i < s.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = s[i + c] - blur[i + c];
      o[i + c] = Math.abs(d) >= threshold ? s[i + c] + d * amount : s[i + c];
    }
    o[i + 3] = s[i + 3];
  }
  return out;
}

/** Repeatable noise in [0, 1) from a pixel position. */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Per-channel median with a sliding histogram (Huang's method). */
function median(src: Pixels, radius: number): Pixels {
  const { width: w, height: h, data: s } = src,
    out = make(src),
    o = out.data;
  const r = Math.max(1, Math.round(radius));
  for (let c = 0; c < 3; c++)
    for (let y = 0; y < h; y++) {
      const hist = new Int32Array(256),
        y0 = Math.max(0, y - r),
        y1 = Math.min(h - 1, y + r);
      let count = 0,
        med = 0,
        below = 0;
      const column = (x: number, d: 1 | -1) => {
        for (let yy = y0; yy <= y1; yy++) {
          const v = s[(yy * w + x) * 4 + c];
          hist[v] += d;
          count += d;
          if (v < med) below += d;
        }
      };
      for (let x = 0; x < Math.min(r, w); x++) column(x, 1);
      for (let x = 0; x < w; x++) {
        if (x + r < w) column(x + r, 1);
        if (x - r - 1 >= 0) column(x - r - 1, -1);
        const half = count >> 1;
        while (below > half) below -= hist[--med];
        while (below + hist[med] <= half) below += hist[med++];
        o[(y * w + x) * 4 + c] = med;
      }
    }
  for (let i = 3; i < s.length; i += 4) o[i] = s[i];
  return out;
}

function convolveLuma(
  src: Pixels,
  f: (at: (dx: number, dy: number) => number, i: number, o: Uint8ClampedArray) => void,
): Pixels {
  const { width: w, height: h, data: s } = src,
    out = make(src),
    o = out.data,
    y8 = new Float32Array(w * h);
  for (let i = 0; i < y8.length; i++) y8[i] = luma(s[i * 4], s[i * 4 + 1], s[i * 4 + 2]);
  let x = 0,
    y = 0;
  const at = (dx: number, dy: number) =>
    y8[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))];
  for (y = 0; y < h; y++)
    for (x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      f(at, i, o);
      o[i + 3] = s[i + 3];
    }
  return out;
}

export const FILTERS: Record<FilterType, FilterDef> = {
  gaussian: {
    label: "Gaussian blur",
    group: "Blur",
    pixelParams: ["radius"],
    defaults: { radius: 6 },
    specs: [px("radius", "Radius", 0, 150, 0.5)],
    apply: (s, p) => gaussianBlur(s, n(p, "radius")),
  },
  motion: {
    label: "Motion blur",
    group: "Blur",
    pixelParams: ["distance"],
    defaults: { distance: 30, angle: 0 },
    specs: [
      px("distance", "Distance", 1, 200),
      { key: "angle", label: "Angle", kind: "range", min: -90, max: 90, step: 1, unit: "°" },
    ],
    apply: (s, p) => {
      const d = n(p, "distance"),
        a = (n(p, "angle") * Math.PI) / 180,
        dx = Math.cos(a) * d,
        dy = -Math.sin(a) * d;
      return pathBlur(s, Math.max(1, Math.min(96, Math.ceil(d))), (x, y, t) => [
        x + dx * t,
        y + dy * t,
      ]);
    },
  },
  zoomBlur: {
    label: "Zoom blur",
    group: "Blur",
    pixelParams: [],
    defaults: { amount: 20 },
    specs: [pct("amount", "Amount", 1, 100)],
    apply: (s, p, f) => {
      const k = n(p, "amount") / 200,
        cx = f.width / 2 - f.x,
        cy = f.height / 2 - f.y;
      return pathBlur(s, 28, (x, y, t) => [
        x + (cx - x) * k * (t + 0.5),
        y + (cy - y) * k * (t + 0.5),
      ]);
    },
  },
  sharpen: {
    label: "Sharpen",
    group: "Sharpen",
    pixelParams: ["radius"],
    defaults: { amount: 80, radius: 1.5, threshold: 2 },
    specs: [
      pct("amount", "Amount", 0, 400),
      px("radius", "Radius", 0.3, 30, 0.1),
      { key: "threshold", label: "Threshold", kind: "range", min: 0, max: 60, step: 1 },
    ],
    apply: (s, p) => unsharp(s, n(p, "radius"), n(p, "amount") / 100, n(p, "threshold")),
  },
  clarity: {
    label: "Clarity",
    group: "Sharpen",
    pixelParams: ["radius"],
    defaults: { amount: 35, radius: 40 },
    specs: [pct("amount", "Amount", -100, 100), px("radius", "Radius", 10, 120)],
    apply: (s, p) => unsharp(s, n(p, "radius"), n(p, "amount") / 100, 0),
  },
  highPass: {
    label: "High pass",
    group: "Sharpen",
    pixelParams: ["radius"],
    defaults: { radius: 4 },
    specs: [px("radius", "Radius", 0.5, 100, 0.5)],
    apply: (s, p) => {
      const b = gaussianBlur(s, n(p, "radius")).data,
        out = make(s);
      for (let i = 0; i < b.length; i++)
        out.data[i] = i % 4 === 3 ? s.data[i] : 128 + s.data[i] - b[i];
      return out;
    },
  },
  noise: {
    label: "Add grain",
    group: "Noise",
    pixelParams: [],
    defaults: { amount: 15, mono: true },
    specs: [pct("amount", "Amount"), { key: "mono", label: "Single color", kind: "toggle" }],
    apply: (s, p, f) => {
      const k = n(p, "amount") * 1.6,
        mono = p.mono === true,
        out = make(s),
        o = out.data;
      for (let y = 0, i = 0; y < s.height; y++)
        for (let x = 0; x < s.width; x++, i += 4) {
          for (let c = 0; c < 3; c++) {
            const z = mono ? 0 : c * 2,
              X = x + Math.round(f.x),
              Y = y + Math.round(f.y);
            o[i + c] = s.data[i + c] + (hash(X, Y, z + 1) + hash(X, Y, z + 2) - 1) * k;
          }
          o[i + 3] = s.data[i + 3];
        }
      return out;
    },
  },
  median: {
    label: "Reduce noise",
    group: "Noise",
    pixelParams: ["radius"],
    defaults: { radius: 2 },
    specs: [px("radius", "Radius", 1, 20)],
    apply: (s, p) => median(s, n(p, "radius")),
  },
  pixelate: {
    label: "Pixelate",
    group: "Stylize",
    pixelParams: ["size"],
    defaults: { size: 12 },
    specs: [px("size", "Cell size", 2, 200)],
    apply: (s, p, f) => {
      const z = Math.max(1, n(p, "size")),
        { width: w, height: h, data: d } = s,
        out = make(s),
        o = out.data;
      const edge = (k: number, off: number, len: number) =>
        Math.min(len, Math.max(0, Math.round(k * z - off)));
      for (let cy = Math.floor(f.y / z); edge(cy, f.y, h) < h; cy++)
        for (let cx = Math.floor(f.x / z); edge(cx, f.x, w) < w; cx++) {
          const x0 = edge(cx, f.x, w),
            x1 = edge(cx + 1, f.x, w),
            y0 = edge(cy, f.y, h),
            y1 = edge(cy + 1, f.y, h);
          let r = 0,
            g = 0,
            b = 0,
            a = 0;
          for (let y = y0; y < y1; y++)
            for (let x = x0; x < x1; x++) {
              const i = (y * w + x) * 4,
                al = d[i + 3];
              r += d[i] * al;
              g += d[i + 1] * al;
              b += d[i + 2] * al;
              a += al;
            }
          if (!a) continue;
          const al = a / ((x1 - x0) * (y1 - y0));
          for (let y = y0; y < y1; y++)
            for (let x = x0; x < x1; x++) {
              const i = (y * w + x) * 4;
              o[i] = r / a;
              o[i + 1] = g / a;
              o[i + 2] = b / a;
              o[i + 3] = al;
            }
        }
      return out;
    },
  },
  halftone: {
    label: "Halftone",
    group: "Stylize",
    pixelParams: ["size"],
    defaults: { size: 8, angle: 30 },
    specs: [
      px("size", "Dot size", 3, 60),
      { key: "angle", label: "Angle", kind: "range", min: 0, max: 90, step: 1, unit: "°" },
    ],
    apply: (s, p, f) => {
      const z = Math.max(2, n(p, "size")),
        a = (n(p, "angle") * Math.PI) / 180,
        c = Math.cos(a),
        q = Math.sin(a);
      const soft = gaussianBlur(s, z / 3).data,
        out = make(s),
        o = out.data;
      for (let y = 0, i = 0; y < s.height; y++)
        for (let x = 0; x < s.width; x++, i += 4) {
          const X = x + f.x,
            Y = y + f.y;
          const u = (((((X * c + Y * q) / z) % 1) + 1) % 1) - 0.5,
            v = (((((Y * c - X * q) / z) % 1) + 1) % 1) - 0.5;
          const radius = Math.sqrt((1 - luma(soft[i], soft[i + 1], soft[i + 2]) / 255) / 2);
          o[i] =
            o[i + 1] =
            o[i + 2] =
              255 * Math.min(1, Math.max(0, (Math.hypot(u, v) - radius) * z + 0.5));
          o[i + 3] = s.data[i + 3];
        }
      return out;
    },
  },
  edges: {
    label: "Find edges",
    group: "Stylize",
    pixelParams: [],
    defaults: { strength: 100 },
    specs: [pct("strength", "Strength", 10, 400)],
    apply: (s, p) => {
      const k = n(p, "strength") / 100;
      return convolveLuma(s, (at, i, o) => {
        const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1);
        const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1);
        o[i] = o[i + 1] = o[i + 2] = 255 - Math.hypot(gx, gy) * k;
      });
    },
  },
  emboss: {
    label: "Emboss",
    group: "Stylize",
    pixelParams: [],
    defaults: { strength: 100 },
    specs: [pct("strength", "Strength", 10, 400)],
    apply: (s, p) => {
      const k = n(p, "strength") / 100;
      return convolveLuma(s, (at, i, o) => {
        o[i] =
          o[i + 1] =
          o[i + 2] =
            128 + (at(1, 1) + at(1, 0) + at(0, 1) - at(-1, -1) - at(-1, 0) - at(0, -1)) * k * 0.6;
      });
    },
  },
  twirl: {
    label: "Twirl",
    group: "Stylize",
    pixelParams: [],
    defaults: { angle: 90, size: 100 },
    specs: [
      { key: "angle", label: "Angle", kind: "range", min: -720, max: 720, step: 1, unit: "°" },
      pct("size", "Size", 10, 200),
    ],
    apply: (s, p, f) => {
      const A = (n(p, "angle") * Math.PI) / 180,
        R = (Math.min(f.width, f.height) / 2) * (n(p, "size") / 100),
        cx = f.width / 2 - f.x,
        cy = f.height / 2 - f.y;
      const { width: w, height: h, data: d } = s,
        out = make(s),
        o = out.data;
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i += 4) {
          const dx = x - cx,
            dy = y - cy,
            r = Math.hypot(dx, dy);
          if (r >= R) {
            for (let c = 0; c < 4; c++) o[i + c] = d[i + c];
            continue;
          }
          const t = A * (1 - r / R) ** 2,
            co = Math.cos(t),
            si = Math.sin(t);
          const X = Math.min(w - 1, Math.max(0, cx + dx * co - dy * si)),
            Y = Math.min(h - 1, Math.max(0, cy + dx * si + dy * co));
          const x0 = Math.floor(X),
            y0 = Math.floor(Y),
            fx = X - x0,
            fy = Y - y0,
            x1 = Math.min(w - 1, x0 + 1),
            y1 = Math.min(h - 1, y0 + 1);
          for (let c = 0; c < 4; c++) {
            o[i + c] =
              (d[(y0 * w + x0) * 4 + c] * (1 - fx) + d[(y0 * w + x1) * 4 + c] * fx) * (1 - fy) +
              (d[(y1 * w + x0) * 4 + c] * (1 - fx) + d[(y1 * w + x1) * 4 + c] * fx) * fy;
          }
        }
      return out;
    },
  },
  vignette: {
    label: "Vignette",
    group: "Light",
    pixelParams: [],
    defaults: { amount: 50, size: 60 },
    specs: [pct("amount", "Amount", -100, 100), pct("size", "Clear area", 0, 100)],
    apply: (s, p, f) => {
      const k = n(p, "amount") / 100,
        inner = n(p, "size") / 100,
        out = make(s),
        o = out.data,
        d = s.data;
      for (let y = 0, i = 0; y < s.height; y++)
        for (let x = 0; x < s.width; x++, i += 4) {
          const u = ((x + f.x) / f.width) * 2 - 1,
            v = ((y + f.y) / f.height) * 2 - 1;
          const t = Math.min(1, Math.max(0, (Math.hypot(u, v) - inner) / (1.42 - inner + 0.001))),
            e = t * t * (3 - 2 * t) * Math.abs(k);
          for (let c = 0; c < 3; c++)
            o[i + c] = k >= 0 ? d[i + c] * (1 - e) : d[i + c] + (255 - d[i + c]) * e;
          o[i + 3] = d[i + 3];
        }
      return out;
    },
  },
  glow: {
    label: "Soft glow",
    group: "Light",
    pixelParams: ["radius"],
    defaults: { radius: 20, amount: 40 },
    specs: [px("radius", "Radius", 1, 120), pct("amount", "Amount")],
    apply: (s, p) => {
      const b = gaussianBlur(s, n(p, "radius")).data,
        k = n(p, "amount") / 100,
        out = make(s),
        o = out.data,
        d = s.data;
      for (let i = 0; i < d.length; i++)
        o[i] = i % 4 === 3 ? d[i] : d[i] + (255 - ((255 - d[i]) * (255 - b[i])) / 255 - d[i]) * k;
      return out;
    },
  },
};

export const FILTER_TYPES = Object.keys(FILTERS) as FilterType[];

/** Runs a filter on pixels that were drawn at `factor` times their real size. */
export function runFilter(
  type: FilterType,
  src: Pixels,
  params: Params,
  frame: Frame,
  factor = 1,
): Pixels {
  const def = FILTERS[type],
    p = { ...params };
  for (const k of def.pixelParams) p[k] = n(params, k) * factor;
  return def.apply(src, p, frame);
}
