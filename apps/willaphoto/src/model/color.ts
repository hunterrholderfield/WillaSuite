/** Color math. Photos are edited in linear Rec. 2020. */

/** Three rows of three. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];
export type Rgb = [number, number, number];

export const mul = (a: Mat3, b: Mat3): Mat3 => {
  const out = [] as unknown as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      out[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[j + 3] + a[i * 3 + 2] * b[j + 6];
  return out;
};

export const apply = (m: Mat3, v: Rgb): Rgb => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];

export const invert = (m: Mat3): Mat3 => {
  const [a, b, c, d, e, f, g, h, i] = m,
    A = e * i - f * h,
    B = f * g - d * i,
    C = d * h - e * g,
    det = a * A + b * B + c * C;
  return [
    A / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    C / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
};

export const identity: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const diag = (v: Rgb): Mat3 => [v[0], 0, 0, 0, v[1], 0, 0, 0, v[2]];

const srgbToXyz: Mat3 = [
  0.4123908, 0.3575843, 0.1804808, 0.212639, 0.7151687, 0.0721923, 0.0193308, 0.1191948, 0.9505322,
];
const p3ToXyz: Mat3 = [
  0.4865709, 0.2656677, 0.1982173, 0.2289746, 0.6917385, 0.0792869, 0, 0.0451134, 1.0439444,
];
const workToXyz: Mat3 = [
  0.636958, 0.1446169, 0.1688809, 0.2627002, 0.6779981, 0.0593017, 0, 0.0280727, 1.0609851,
];
const xyzToWork = invert(workToXyz);

export const srgbToWork = mul(xyzToWork, srgbToXyz);
export const workToSrgb = invert(srgbToWork);
export const workToP3 = mul(invert(p3ToXyz), workToXyz);
export const luma: Rgb = [0.2627002, 0.6779981, 0.0593017];

/** To the cone responses that OKLab starts from. */
const srgbToLms: Mat3 = [
  0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451, 0.1073969566, 0.0883024619,
  0.2817188376, 0.6299787005,
];
export const workToLms = mul(srgbToLms, workToSrgb);
export const lmsToWork = invert(workToLms);
export const lmsToLab: Mat3 = [
  0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371,
  0.7827717662, -0.808675766,
];
export const labToLms = invert(lmsToLab);

export const toLab = (work: Rgb): Rgb =>
  apply(lmsToLab, apply(workToLms, work).map(Math.cbrt) as Rgb);

export const encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/* ---------- white balance ---------- */

/** The color of light at a temperature, with a brightness of 1. */
const light = (kelvin: number): Rgb => {
  const t = Math.min(25000, Math.max(1667, kelvin)),
    k = 1000 / t,
    x =
      t < 4000
        ? -0.2661239 * k ** 3 - 0.234358 * k ** 2 + 0.8776956 * k + 0.17991
        : -3.0258469 * k ** 3 + 2.1070379 * k ** 2 + 0.2226347 * k + 0.24039,
    y =
      t < 2222
        ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
        : t < 4000
          ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
          : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  return [x / y, 1, (1 - x - y) / y];
};

const xyzToCone: Mat3 = [
  0.401288, 0.650173, -0.051461, -0.250268, 1.204414, 0.045854, -0.002079, 0.048952, 0.953127,
];
const coneToXyz = invert(xyzToCone);

/** What a photo without a known temperature counts as. */
const DAYLIGHT = 5500;
const MIRED_PER_STEP = 1.3;

/** The temperature that a warmth setting stands for. */
export const kelvinAt = (asShot: number, temp: number) => {
  const mired = 1e6 / (asShot || DAYLIGHT) - temp * MIRED_PER_STEP;
  return Math.round(1e6 / Math.min(600, Math.max(40, mired)) / 50) * 50;
};

/** The warmth setting that gives a temperature. */
export const tempFor = (asShot: number, kelvin: number) => {
  const temp = (1e6 / (asShot || DAYLIGHT) - 1e6 / kelvin) / MIRED_PER_STEP;
  return Math.round(Math.min(100, Math.max(-100, temp)));
};

export const whiteBalance = (asShot: number, temp: number, tint: number): Mat3 => {
  if (!temp && !tint) return identity;
  const from = asShot || DAYLIGHT,
    mired = Math.min(600, Math.max(40, 1e6 / from - temp * MIRED_PER_STEP)),
    a = apply(xyzToCone, light(1e6 / mired)),
    b = apply(xyzToCone, light(from)),
    cat = mul(coneToXyz, mul(diag([b[0] / a[0], b[1] / a[1], b[2] / a[2]]), xyzToCone)),
    m = mul(xyzToWork, mul(cat, workToXyz)),
    g = 2 ** (-tint / 200),
    shift: Rgb = [g ** -0.5, g, g ** -0.5],
    out = mul(diag(shift), m),
    gray = apply(out, [1, 1, 1]),
    keep = 1 / (gray[0] * luma[0] + gray[1] * luma[1] + gray[2] * luma[2]);
  return out.map((v) => v * keep) as Mat3;
};

/** Finds the warmth and tint that turn a color gray. */
export const neutralize = (asShot: number, color: Rgb): { temp: number; tint: number } => {
  const off = (temp: number, tint: number) => {
    const [r, g, b] = apply(whiteBalance(asShot, temp, tint), color).map((v) =>
      Math.log2(Math.max(v, 1e-5)),
    );
    return (r - g) ** 2 + (b - g) ** 2;
  };
  let best = { temp: 0, tint: 0 },
    least = off(0, 0);
  for (let step = 32; step >= 1; step /= 2) {
    for (let again = true; again; ) {
      again = false;
      const { temp, tint } = best;
      for (const [dx, dy] of [
        [step, 0],
        [-step, 0],
        [0, step],
        [0, -step],
      ]) {
        const x = temp + dx,
          y = tint + dy;
        if (Math.abs(x) > 100 || Math.abs(y) > 100) continue;
        const d = off(x, y);
        if (d < least - 1e-9) {
          least = d;
          best = { temp: x, tint: y };
          again = true;
        }
      }
    }
  }
  return best;
};

/* ---------- the eight colors of the mixer ---------- */

/** Hues in OKLab degrees. `show` is only for the interface. */
export const bands = [
  { name: "Red", hue: 25, show: "#e5484d" },
  { name: "Orange", hue: 58, show: "#f08c2e" },
  { name: "Yellow", hue: 100, show: "#e3c51f" },
  { name: "Green", hue: 142, show: "#3fa63f" },
  { name: "Aqua", hue: 195, show: "#1fb5b5" },
  { name: "Blue", hue: 255, show: "#3f7fe0" },
  { name: "Purple", hue: 303, show: "#8b5bd6" },
  { name: "Magenta", hue: 345, show: "#d64fa8" },
] as const;

/** How much each band counts for a hue. Neighbors blend into each other. */
export const bandWeights = (hue: number): number[] => {
  const out = bands.map(() => 0);
  for (let i = 0; i < 8; i++) {
    const a = bands[i].hue,
      b = i === 7 ? bands[0].hue + 360 : bands[i + 1].hue,
      h = hue < bands[0].hue ? hue + 360 : hue;
    if (h < a || h >= b) continue;
    const t = (h - a) / (b - a),
      s = t * t * (3 - 2 * t);
    out[i] = 1 - s;
    out[(i + 1) % 8] = s;
  }
  return out;
};

export const hueOf = ([, a, b]: Rgb) => ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
