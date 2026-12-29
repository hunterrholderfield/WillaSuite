/**
 * Reads the ICC color profile of a printing process and converts between its inks and sRGB.
 * Everything is relative colorimetric with black point compensation, and follows LittleCMS closely
 * enough that other programs get the same inks.
 */

export type Inks = [c: number, m: number, y: number, k: number];
export type Rgb = [r: number, g: number, b: number];
/** Relative to the paper, which is 100, 0, 0. */
export type Lab = [l: number, a: number, b: number];

export interface Profile {
  /** The description inside the profile. */
  name: string;
  /** The whole file, for embedding it or handing it to a worker. */
  bytes: Uint8Array;
  /** Inks are 0 to 1 here. */
  toLab(inks: Inks): Lab;
  fromLab(lab: Lab): Inks;
  /** Lightness of the darkest black, 0 to 100. */
  blackPoint: number;
  /** The unprinted paper as XYZ under D50 light, where a perfect white is 0.9642, 1, 0.8249. */
  paper: [number, number, number];
}

const D50 = [0.9642, 1, 0.8249] as const;
const DAMAGED = "This color profile is damaged and cannot be read.";
const clamp = (v: number, max = 1) => (v > 0 ? Math.min(v, max) : 0);

/* ---------- reading the file ---------- */

/** One step of a conversion. Changes the first three or four values in place. */
type Stage = (v: Float64Array) => void;
type Curve = (x: number) => number;

/** A curve from evenly spaced samples of 0 to 1. */
const sampled =
  (t: Float64Array): Curve =>
  (x) => {
    const at = clamp(x) * (t.length - 1),
      i = Math.min(at | 0, t.length - 2);
    return t[i] + (t[i + 1] - t[i]) * (at - i);
  };
const curves =
  (list: Curve[]): Stage =>
  (v) => {
    for (let i = 0; i < list.length; i++) v[i] = list[i](v[i]);
  };
/** Three rows of three factors, then what is added to each row. */
const matrix =
  (m: number[]): Stage =>
  (v) => {
    const [x, y, z] = v;
    for (let i = 0; i < 3; i++)
      v[i] = m[i * 3] * x + m[i * 3 + 1] * y + m[i * 3 + 2] * z + m[9 + i];
  };

/**
 * A grid of colors with three or four inputs. Between grid points it uses tetrahedra, or with
 * `linear` all eight corners, which suits Lab input because gray does not run along a diagonal.
 */
const grid = (dims: number[], outs: number, data: Float64Array, linear: boolean): Stage => {
  const n = dims.length,
    steps = dims.map((_, i) => dims.slice(i + 1).reduce((a, b) => a * b, outs)),
    [s1, s2, s3] = steps.slice(-3),
    f = new Float64Array(n),
    result = new Float64Array(4);
  const add = (at: number, weight: number) => {
    if (weight) for (let o = 0; o < outs; o++) result[o] += data[at + o] * weight;
  };
  const cube = (at: number, weight: number) => {
    const x = f[n - 3],
      y = f[n - 2],
      z = f[n - 1];
    if (linear) {
      for (let i = 0; i < 8; i++)
        add(
          at + (i & 4 ? s1 : 0) + (i & 2 ? s2 : 0) + (i & 1 ? s3 : 0),
          weight * (i & 4 ? x : 1 - x) * (i & 2 ? y : 1 - y) * (i & 1 ? z : 1 - z),
        );
      return;
    }
    // From the low corner to the high one, along the axis with the largest fraction first.
    const big = Math.max(x, y, z),
      small = Math.min(x, y, z),
      mid = x + y + z - big - small,
      first = x === big ? s1 : y === big ? s2 : s3,
      last = z === small ? s3 : y === small ? s2 : s1;
    add(at, weight * (1 - big));
    add(at + first, weight * (big - mid));
    add(at + s1 + s2 + s3 - last, weight * (mid - small));
    add(at + s1 + s2 + s3, weight * small);
  };
  return (v) => {
    let at = 0;
    for (let i = 0; i < n; i++) {
      const p = clamp(v[i]) * (dims[i] - 1),
        cell = Math.min(p | 0, dims[i] - 2);
      f[i] = p - cell;
      at += cell * steps[i];
    }
    result.fill(0);
    if (n === 4) {
      cube(at, 1 - f[0]);
      if (f[0]) cube(at + steps[0], f[0]);
    } else cube(at, 1);
    for (let o = 0; o < outs; o++) v[o] = result[o];
  };
};

interface File {
  view: DataView;
  /** Where each tag is. */
  tags: Map<string, number>;
}
const text = (view: DataView, at: number, n: number) => {
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(view.getUint8(at + i));
  return s;
};
/** Samples of one or two bytes, as 0 to 1. Checks the size first, so damaged files stay cheap. */
const samples = (view: DataView, at: number, n: number, bytes: number) => {
  if (at + n * bytes > view.byteLength) throw new Error(DAMAGED);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++)
    out[i] = bytes === 1 ? view.getUint8(at + i) / 255 : view.getUint16(at + i * 2) / 65535;
  return out;
};
const gridData = (view: DataView, at: number, dims: number[], outs: number, bytes: number) => {
  if (dims.some((d) => d < 2)) throw new Error(DAMAGED);
  return samples(
    view,
    at,
    dims.reduce((a, b) => a * b, outs),
    bytes,
  );
};
const fixed = (view: DataView, at: number) => view.getInt32(at) / 65536;

/** The older table types, mft1 and mft2. */
const readTable = (view: DataView, at: number, wide: boolean, ins: number, xyz: boolean) => {
  const outs = view.getUint8(at + 9),
    points = view.getUint8(at + 10),
    bytes = wide ? 2 : 1,
    inSize = wide ? view.getUint16(at + 48) : 256,
    outSize = wide ? view.getUint16(at + 50) : 256;
  if (view.getUint8(at + 8) !== ins || outs !== 7 - ins || inSize < 2 || outSize < 2)
    throw new Error(DAMAGED);
  const stages: Stage[] = [];
  // The matrix only counts for XYZ input.
  if (ins === 3 && xyz)
    stages.push(
      matrix([...Array.from({ length: 9 }, (_, i) => fixed(view, at + 12 + i * 4)), 0, 0, 0]),
    );
  let p = at + (wide ? 52 : 48);
  const read = (count: number, size: number) =>
    curves(
      Array.from({ length: count }, () => {
        const t = samples(view, p, size, bytes);
        p += size * bytes;
        return sampled(t);
      }),
    );
  stages.push(read(ins, inSize));
  const dims = Array<number>(ins).fill(points),
    data = gridData(view, p, dims, outs, bytes);
  p += data.length * bytes;
  stages.push(grid(dims, outs, data, ins === 3 && !xyz), read(outs, outSize));
  return stages;
};

/** A curve on its own, and how many bytes it takes. */
const readCurve = (view: DataView, at: number): [Curve, number] => {
  const type = text(view, at, 4);
  if (type === "curv") {
    const n = view.getUint32(at + 8);
    if (n === 0) return [(x) => x, 12];
    if (n === 1) {
      const gamma = view.getUint16(at + 12) / 256;
      return [(x) => clamp(x) ** gamma, 14];
    }
    return [sampled(samples(view, at + 12, n, 2)), 12 + n * 2];
  }
  if (type !== "para") throw new Error(DAMAGED);
  const kind = view.getUint16(at + 8),
    count = [1, 3, 4, 5, 7][kind];
  if (!count) throw new Error(DAMAGED);
  const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: count }, (_, i) =>
    fixed(view, at + 12 + i * 4),
  );
  const pow = (x: number) => Math.max(0, a * x + b) ** g;
  const forms: Curve[] = [
    (x) => clamp(x) ** g,
    (x) => (a * x + b >= 0 ? pow(x) : 0),
    (x) => (a * x + b >= 0 ? pow(x) + c : c),
    (x) => (x >= d ? pow(x) : c * x),
    (x) => (x >= d ? pow(x) + e : c * x + f),
  ];
  return [(x) => clamp(forms[kind](clamp(x))), 12 + count * 4];
};

/** The newer types: mAB from inks to color, mBA back. Same parts, opposite order. */
const readParts = (view: DataView, at: number, ins: number, xyz: boolean) => {
  const outs = 7 - ins;
  if (view.getUint8(at + 8) !== ins || view.getUint8(at + 9) !== outs) throw new Error(DAMAGED);
  const part = (i: number) => view.getUint32(at + 12 + i * 4);
  const read = (offset: number, count: number): Stage[] => {
    if (!offset) return [];
    let p = at + offset;
    return [
      curves(
        Array.from({ length: count }, () => {
          const [curve, size] = readCurve(view, p);
          p += (size + 3) & ~3;
          return curve;
        }),
      ),
    ];
  };
  const [b, m, mid, table, a] = [0, 1, 2, 3, 4].map(part);
  // Without a grid there is no way from three values to four.
  if (!table) throw new Error(DAMAGED);
  const dims = Array.from({ length: ins }, (_, i) => view.getUint8(at + table + i)),
    bytes = view.getUint8(at + table + 16);
  if (bytes !== 1 && bytes !== 2) throw new Error(DAMAGED);
  const list = [
    read(a, 4),
    [grid(dims, outs, gridData(view, at + table + 20, dims, outs, bytes), ins === 3 && !xyz)],
    read(mid, 3),
    m ? [matrix(Array.from({ length: 12 }, (_, i) => fixed(view, at + m + i * 4)))] : [],
    read(b, 3),
  ];
  return (ins === 4 ? list : list.reverse()).flat();
};

/** How the values of a table stand for color. */
type Code = "lab2" | "lab4" | "xyz";
const readStages = (
  { view, tags }: File,
  names: string[],
  ins: number,
  xyz: boolean,
): { run: Stage; code: Code } => {
  const at = names.map((n) => tags.get(n)).find(Boolean);
  if (!at) throw new Error("This color profile has no tables for converting colors to inks.");
  const type = text(view, at, 4);
  let stages: Stage[];
  if (type === "mft1" || type === "mft2") stages = readTable(view, at, type === "mft2", ins, xyz);
  else if (type === (ins === 4 ? "mAB " : "mBA ")) stages = readParts(view, at, ins, xyz);
  else throw new Error(DAMAGED);
  return {
    run: (v) => {
      for (const s of stages) s(v);
    },
    code: xyz ? "xyz" : type === "mft2" ? "lab2" : "lab4",
  };
};

const readName = ({ view, tags }: File) => {
  const at = tags.get("desc");
  if (!at) return "";
  const type = text(view, at, 4);
  let name = "";
  if (type === "desc") name = text(view, at + 12, Math.min(view.getUint32(at + 8), 400));
  else if (type === "mluc") {
    const n = Math.min(view.getUint32(at + 8), 200);
    let pick = at + 16;
    for (let i = n - 1; i >= 0; i--)
      if (text(view, at + 16 + i * 12, 2) === "en") pick = at + 16 + i * 12;
    const size = Math.min(view.getUint32(pick + 4), 800),
      from = at + view.getUint32(pick + 8);
    for (let i = 0; i + 1 < size; i += 2) name += String.fromCharCode(view.getUint16(from + i));
  }
  return name
    .replace(/\0.*$/s, "")
    .replace(/\p{Cc}+/gu, " ")
    .trim();
};

/* ---------- Lab and sRGB ---------- */

const root = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 / 116) * t + 16 / 116);
const cube = (t: number) => (t > 6 / 29 ? t * t * t : (t - 16 / 116) * ((116 * 27) / 24389));
type Three = [number, number, number];
const xyzToLab = ([x, y, z]: Three): Lab => {
  const fy = root(y);
  return [116 * fy - 16, 500 * (root(x / D50[0]) - fy), 200 * (fy - root(z / D50[2]))];
};
const labToXyz = ([l, a, b]: Lab): Three => {
  const fy = (l + 16) / 116;
  return [cube(fy + a / 500) * D50[0], cube(fy), cube(fy - b / 200) * D50[2]];
};

/** sRGB under D50, scaled so that white is exactly D50. */
const RGB_XYZ = [
  [0.4360747, 0.3850649, 0.1430804],
  [0.2225045, 0.7168786, 0.0606169],
  [0.0139322, 0.0971045, 0.7141733],
].map((row, i) => row.map((v) => (v * D50[i]) / row.reduce((a, b) => a + b)));
const XYZ_RGB = (() => {
  const [[a, b, c], [d, e, f], [g, h, i]] = RGB_XYZ,
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    [e * i - f * h, c * h - b * i, b * f - c * e],
    [f * g - d * i, a * i - c * g, c * d - a * f],
    [d * h - e * g, b * g - a * h, a * e - b * d],
  ].map((row) => row.map((v) => v / det));
})();
const times = (m: number[][], v: Three) =>
  m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as Three;
const toLight = (v: number) => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
/** Not rounded. */
const fromLight = (x: number) => {
  const v = clamp(x);
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
};

/* ---------- the profile ---------- */

const CLASSES: Record<string, string> = {
  scnr: "a scanner or camera",
  mntr: "a screen",
  link: "converting between two fixed devices",
  abst: "color effects",
  spac: "a color space",
  nmcl: "a list of named colors",
};
const SPACES: Record<string, string> = { "RGB ": "RGB", GRAY: "gray only", "Lab ": "Lab" };

const read = (bytes: Uint8Array): Profile => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 132 || text(view, 36, 4) !== "acsp")
    throw new Error("This file is not a color profile. Choose a file that ends in .icc or .icm.");
  const kind = text(view, 12, 4),
    space = text(view, 16, 4),
    pcs = text(view, 20, 4);
  if (kind !== "prtr")
    throw new Error(
      `This color profile is for ${CLASSES[kind] ?? "something else"}, not for printing. Ask the print shop for its CMYK profile.`,
    );
  if (space !== "CMYK")
    throw new Error(
      `This color profile is for a printer that works in ${SPACES[space] ?? "other inks"}. WillaPages needs a CMYK profile.`,
    );
  if (pcs !== "Lab " && pcs !== "XYZ ") throw new Error(DAMAGED);
  const count = view.getUint32(128);
  if (count > 1000) throw new Error(DAMAGED);
  const file: File = { view, tags: new Map() };
  for (let i = 0; i < count; i++) {
    const at = 132 + i * 12;
    file.tags.set(text(view, at, 4), view.getUint32(at + 4));
  }

  const xyz = pcs === "XYZ ",
    forward = readStages(file, ["A2B1", "A2B0", "A2B2"], 4, xyz),
    back = readStages(file, ["B2A1", "B2A0", "B2A2"], 3, xyz),
    deepest = readStages(file, ["B2A0", "B2A1", "B2A2"], 3, xyz);
  const v = new Float64Array(4);
  /** XYZ is stored with 32768 for 1. */
  const XYZ_MAX = 65535 / 32768;

  const toLab = (inks: Inks): Lab => {
    for (let i = 0; i < 4; i++) v[i] = clamp(inks[i]);
    forward.run(v);
    if (forward.code === "xyz") return xyzToLab([v[0] * XYZ_MAX, v[1] * XYZ_MAX, v[2] * XYZ_MAX]);
    // mft2 counts in steps of 256, the others use the full range.
    return forward.code === "lab2"
      ? [(v[0] * 6553500) / 65280, v[1] * (65535 / 256) - 128, v[2] * (65535 / 256) - 128]
      : [v[0] * 100, v[1] * 255 - 128, v[2] * 255 - 128];
  };
  const invert = ({ run, code }: typeof back, lab: Lab): Inks => {
    if (code === "xyz") {
      const c = labToXyz(lab);
      for (let i = 0; i < 3; i++) v[i] = c[i] / XYZ_MAX;
    } else {
      const f = code === "lab2" ? 256 / 65535 : 1 / 255;
      v[0] = clamp(lab[0], 100) * (code === "lab2" ? 65280 / 6553500 : 0.01);
      v[1] = (lab[1] + 128) * f;
      v[2] = (lab[2] + 128) * f;
    }
    run(v);
    return [clamp(v[0]), clamp(v[1]), clamp(v[2]), clamp(v[3])];
  };

  const white = file.tags.get("wtpt");
  let paper: Three = [...D50];
  if (white) {
    const w = [8, 12, 16].map((o) => fixed(view, white + o)) as Three;
    if (w.every((x) => x > 0.3 && x < 1.2)) paper = w;
  }
  return {
    name: readName(file),
    bytes,
    toLab,
    fromLab: (lab) => invert(back, lab),
    // The perceptual table goes as dark as the process can, so other programs use it for this too.
    // In version 4 files its darkest input is not 0 but this lightness.
    blackPoint: clamp(toLab(invert(deepest, [bytes[8] >= 4 ? 3.1373 : 0, 0, 0]))[0], 50),
    paper,
  };
};
/** Throws an error with a message for the user when the file is no CMYK printing profile. */
export const parseProfile = (bytes: Uint8Array): Profile => {
  try {
    return read(bytes);
  } catch (e) {
    // Reading past the end of a file that was cut off.
    if (e instanceof RangeError) throw new Error(DAMAGED);
    throw e;
  }
};

/* ---------- conversions ---------- */

/** Black point compensation: light from no light at all up to the black of the process and back. */
const blackLight = (p: Profile) => labToXyz([p.blackPoint, 0, 0])[1];
const squeeze = (p: Profile, c: Three): Three => {
  const k = blackLight(p);
  return [0, 1, 2].map((i) => c[i] * (1 - k) + D50[i] * k) as Three;
};
const stretch = (p: Profile, c: Three): Three => {
  const k = blackLight(p);
  return [0, 1, 2].map((i) => (c[i] - D50[i] * k) / (1 - k)) as Three;
};
/** The color to print for an sRGB color, inside the range from paper to black. */
const target = (p: Profile, rgb: ArrayLike<number>) =>
  xyzToLab(squeeze(p, times(RGB_XYZ, [toLight(rgb[0]), toLight(rgb[1]), toLight(rgb[2])])));
const toInks = (p: Profile, rgb: ArrayLike<number>): Inks =>
  // White stays free of ink, even when the table of a profile is a little off there.
  rgb[0] >= 255 && rgb[1] >= 255 && rgb[2] >= 255 ? [0, 0, 0, 0] : p.fromLab(target(p, rgb));
const toScreen = (p: Profile, inks: Inks, paper = false): Rgb => {
  const c = stretch(p, labToXyz(p.toLab(inks)));
  if (paper) for (let i = 0; i < 3; i++) c[i] *= p.paper[i] / D50[i];
  else if (!inks.some((v) => v > 0)) return [255, 255, 255];
  return times(XYZ_RGB, c).map(fromLight) as Rgb;
};

/**
 * How inks of 0 to 100 look on screen. Bare paper is white, or its real tint with `paper`.
 */
export const inksToRgb = (p: Profile, inks: Inks, opts: { paper?: boolean } = {}): Rgb =>
  toScreen(p, inks.map((v) => v / 100) as Inks, opts.paper).map(Math.round) as Rgb;
/** The inks, 0 to 100, that come closest to an sRGB color. */
export const rgbToInks = (p: Profile, rgb: Rgb): Inks => toInks(p, rgb).map((v) => v * 100) as Inks;

/** Whether a color looks about the same in print. */
export const inGamut = (p: Profile, rgb: Rgb): boolean => {
  const want = target(p, rgb),
    got = p.toLab(p.fromLab(want));
  return Math.hypot(want[0] - got[0], want[1] - got[1], want[2] - got[2]) <= 5;
};

/* ---------- pixels ---------- */

const SIZE = 33;
interface Grids {
  inks?: Float32Array;
  proof?: Float32Array;
  paper?: Float32Array;
}
const grids = new WeakMap<Profile, Grids>();
/** Results for evenly spaced RGB colors, 0 to 255. Takes some tens of milliseconds to make. */
const gridOf = (p: Profile, kind: keyof Grids): Float32Array => {
  let all = grids.get(p);
  if (!all) {
    all = {};
    grids.set(p, all);
  }
  const have = all[kind];
  if (have) return have;
  const outs = kind === "inks" ? 4 : 3,
    out = new Float32Array(SIZE ** 3 * outs),
    f = 255 / (SIZE - 1);
  let o = 0;
  for (let r = 0; r < SIZE; r++)
    for (let g = 0; g < SIZE; g++)
      for (let b = 0; b < SIZE; b++) {
        const inks = toInks(p, [r * f, g * f, b * f]);
        const v = kind === "inks" ? inks.map((x) => x * 255) : toScreen(p, inks, kind === "paper");
        for (let i = 0; i < outs; i++) out[o++] = v[i];
      }
  all[kind] = out;
  return out;
};
/** For each byte, the grid point below it and how far it is to the next. */
const CELL = Uint8Array.from({ length: 256 }, (_, v) =>
  Math.min(SIZE - 2, Math.floor((v * (SIZE - 1)) / 255)),
);
const PART = Float64Array.from({ length: 256 }, (_, v) => (v * (SIZE - 1)) / 255 - CELL[v]);

/** Looks every pixel up in a grid, between its points along tetrahedra. */
const lookUp = (
  g: Float32Array,
  outs: 3 | 4,
  from: Uint8ClampedArray | Uint8Array,
  to: Uint8ClampedArray | Uint8Array,
) => {
  const s3 = outs,
    s2 = SIZE * s3,
    s1 = SIZE * s2,
    all = s1 + s2 + s3;
  let last = -1;
  for (let i = 0; i + 3 < from.length; i += 4) {
    const R = from[i],
      G = from[i + 1],
      B = from[i + 2],
      key = (R << 16) | (G << 8) | B;
    if (key === last) {
      to[i] = to[i - 4];
      to[i + 1] = to[i - 3];
      to[i + 2] = to[i - 2];
      if (outs === 4) to[i + 3] = to[i - 1];
      continue;
    }
    last = key;
    const x = PART[R],
      y = PART[G],
      z = PART[B],
      p = CELL[R] * s1 + CELL[G] * s2 + CELL[B] * s3;
    // The path from the low corner to the high one: fractions and corners in falling order.
    let a = x,
      b = y,
      c = z,
      q = p + s1,
      r = p + s1 + s2;
    if (x >= y) {
      if (y < z) {
        r = p + s1 + s3;
        c = y;
        if (x >= z) b = z;
        else {
          a = z;
          b = x;
          q = p + s3;
        }
      }
    } else if (x >= z) {
      a = y;
      b = x;
      q = p + s2;
    } else {
      c = x;
      r = p + s2 + s3;
      if (y >= z) {
        a = y;
        b = z;
        q = p + s2;
      } else {
        a = z;
        b = y;
        q = p + s3;
      }
    }
    const t = p + all,
      w0 = 1 - a,
      w1 = a - b,
      w2 = b - c;
    to[i] = g[p] * w0 + g[q] * w1 + g[r] * w2 + g[t] * c + 0.5;
    to[i + 1] = g[p + 1] * w0 + g[q + 1] * w1 + g[r + 1] * w2 + g[t + 1] * c + 0.5;
    to[i + 2] = g[p + 2] * w0 + g[q + 2] * w1 + g[r + 2] * w2 + g[t + 2] * c + 0.5;
    if (outs === 4) to[i + 3] = g[p + 3] * w0 + g[q + 3] * w1 + g[r + 3] * w2 + g[t + 3] * c + 0.5;
  }
};

/** Four ink bytes per pixel, 255 for full ink. Transparency is ignored: put pixels on white first. */
export const convertPixels = (p: Profile, rgba: Uint8ClampedArray | Uint8Array): Uint8Array => {
  const out = new Uint8Array(rgba.length);
  lookUp(gridOf(p, "inks"), 4, rgba, out);
  return out;
};
/** Changes pixels to how they will look in print, on white or with `paper` on the real paper. */
export const proofPixels = (
  p: Profile,
  rgba: Uint8ClampedArray,
  opts: { paper?: boolean } = {},
): void => {
  // A plain view, because a clamped one rounds a second time.
  const bytes = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.length);
  lookUp(gridOf(p, opts.paper ? "paper" : "proof"), 3, bytes, bytes);
};

/** The most ink, all four added up, that converting to this profile puts in one place. In percent. */
export const maxInk = (p: Profile): number => {
  const g = gridOf(p, "inks");
  let most = 0;
  for (let i = 0; i < g.length; i += 4)
    most = Math.max(most, g[i] + g[i + 1] + g[i + 2] + g[i + 3]);
  return Math.round(most / 2.55);
};
