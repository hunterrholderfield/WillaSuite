/** Color profiles for tests: the ones that come with the app, and small ones in every format. */
import { readFile } from "node:fs/promises";
import { profileSource } from "../src/color/profiles";

/** Lets tests use the color profiles, which the app fetches, from disk. */
export const useDiskProfiles = () => {
  profileSource.read = async (file) => new Uint8Array(await readFile(`public/profiles/${file}`));
};

const WHITE = [0.9642, 1, 0.8249];
const TO_XYZ = [
  [0.436, 0.3851, 0.1431],
  [0.2225, 0.7169, 0.0606],
  [0.0139, 0.0971, 0.7141],
];
const TO_RGB = [
  [3.1339, -1.6169, -0.4906],
  [-0.9788, 1.9161, 0.0335],
  [0.0719, -0.229, 1.4052],
];
const by = (m: number[][], v: number[]) => m.map((r) => r.reduce((a, x, i) => a + x * v[i], 0));
const unit = (v: number) => Math.min(1, Math.max(0, v));
/** Made-up inks that each take away one part of the light. XYZ. */
const mixed = ([c, m, y, k]: number[]) =>
  by(
    TO_XYZ,
    [c, m, y].map((v) => ((1 - 0.95 * v) * (1 - 0.94 * k)) ** 1.8 + 0.002),
  );
const separated = (xyz: number[]) => {
  const cmy = by(TO_RGB, xyz).map((v) => unit(1 - unit(v) ** (1 / 1.8)));
  const k = Math.min(...cmy) ** 2;
  return [...cmy.map((v) => unit((v - k * 0.7) / (1 - k * 0.7))), k];
};
const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 / 116) * t + 16 / 116);
const g = (t: number) => (t > 6 / 29 ? t ** 3 : ((t - 16 / 116) * 27 * 116) / 24389);

export interface Shape {
  table: "mft1" | "mft2" | "new";
  pcs: "Lab " | "XYZ ";
}
/** A small CMYK printing profile. */
export const makeProfile = ({ table, pcs }: Shape): Uint8Array => {
  const code = (xyz: number[]) => {
    if (pcs === "XYZ ") return xyz.map((v) => (v * 32768) / 65535);
    const [x, y, z] = xyz.map((v, i) => f(v / WHITE[i]));
    const lab = [116 * y - 16, 500 * (x - y) + 128, 200 * (y - z) + 128];
    return table === "mft2"
      ? [(lab[0] * 652.8) / 65535, (lab[1] * 256) / 65535, (lab[2] * 256) / 65535]
      : [lab[0] / 100, lab[1] / 255, lab[2] / 255];
  };
  const decode = (v: number[]) => {
    if (pcs === "XYZ ") return v.map((x) => (x * 65535) / 32768);
    const [l, a, b] =
      table === "mft2"
        ? [(v[0] * 65535) / 652.8, (v[1] * 65535) / 256 - 128, (v[2] * 65535) / 256 - 128]
        : [v[0] * 100, v[1] * 255 - 128, v[2] * 255 - 128];
    const y = (l + 16) / 116;
    return [g(y + a / 500), g(y), g(y - b / 200)].map((x, i) => x * WHITE[i]);
  };
  const u8 = (...v: number[]) => v.map((x) => x & 255);
  const u16 = (...v: number[]) => v.flatMap((x) => u8(x >> 8, x));
  const u32 = (...v: number[]) => v.flatMap((x) => u8(x >>> 24, x >> 16, x >> 8, x));
  const s15 = (...v: number[]) => u32(...v.map((x) => Math.round(x * 65536)));
  const sign = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const wide = table !== "mft1";
  const store = (v: number[]) =>
    v.flatMap((x) => (wide ? u16(Math.round(unit(x) * 65535)) : u8(Math.round(unit(x) * 255))));
  const nodes = (ins: number, points: number, fn: (v: number[]) => number[]) => {
    const out: number[] = [];
    for (let i = 0; i < points ** ins; i++)
      out.push(
        ...store(
          fn(
            Array.from(
              { length: ins },
              (_, d) => (Math.floor(i / points ** (ins - 1 - d)) % points) / (points - 1),
            ),
          ),
        ),
      );
    return out;
  };
  const pad = (v: number[]) => [...v, ...Array<number>((4 - (v.length % 4)) % 4).fill(0)];

  const old = (ins: number, points: number, fn: (v: number[]) => number[]) => {
    const size = wide ? 33 : 256;
    const curve = (gamma: number) =>
      Array.from({ length: size }, (_, i) => store([(i / (size - 1)) ** gamma])).flat();
    // The matrix only counts for XYZ input, and then the grid has to undo it.
    const half = ins === 3 && pcs === "XYZ ";
    return pad([
      ...sign(table),
      ...u32(0),
      ...u8(ins, 7 - ins, points, 0),
      ...s15(half ? 0.5 : 1, 0, 0, 0, 1, 0, 0, 0, 1),
      ...(wide ? u16(size, size) : []),
      ...Array.from({ length: ins }, () => curve(1.2)).flat(),
      ...nodes(ins, points, (v) => {
        const w = v.map((x) => x ** (1 / 1.2));
        if (half) w[0] *= 2;
        return fn(w).map((x) => unit(x) ** (1 / 0.9));
      }),
      ...Array.from({ length: 7 - ins }, () => curve(0.9)).flat(),
    ]);
  };
  const parts = (ins: number, points: number, fn: (v: number[]) => number[]) => {
    const forward = ins === 4;
    const gamma = (n: number) => pad([...sign("para"), ...u32(0), ...u16(0, 0), ...s15(n)]);
    const a = Array.from({ length: 4 }, () =>
      pad([...sign("curv"), ...u32(0, 1), ...u16(1.25 * 256)]),
    ).flat();
    const m = Array.from({ length: 3 }, () => gamma(0.8)).flat();
    const b = Array.from({ length: 3 }, () => [...sign("curv"), ...u32(0, 0)]).flat();
    const factors = s15(1.05, 0.05, 0, 0, 0.95, 0, 0, 0.02, 0.9, -0.03, 0.01, 0.03);
    const table = nodes(ins, points, (v) => {
      if (!forward) {
        const [p, q, r] = v.map((x) => x ** (1 / 0.8));
        const y = (q - 0.01) / 0.95;
        return fn([(p + 0.03 - 0.05 * y) / 1.05, y, (r - 0.03 - 0.02 * y) / 0.9]).map(
          (x) => unit(x) ** (1 / 1.25),
        );
      }
      const [p, q, r] = fn(v.map((x) => x ** (1 / 1.25)));
      const y = (q - 0.01) / 0.95;
      return [(p + 0.03 - 0.05 * y) / 1.05, y, (r - 0.03 - 0.02 * y) / 0.9].map(
        (x) => unit(x) ** (1 / 0.8),
      );
    });
    const grid = pad([
      ...Array.from({ length: 16 }, (_, i) => (i < ins ? points : 0)),
      ...u8(2, 0, 0, 0),
      ...table,
    ]);
    const at = [b, factors, m, grid, a].map(
      (_, i, all) => 32 + all.slice(0, i).reduce((n, x) => n + x.length, 0),
    );
    return [
      ...sign(forward ? "mAB " : "mBA "),
      ...u32(0),
      ...u8(ins, 7 - ins, 0, 0),
      ...u32(...at),
      ...b,
      ...factors,
      ...m,
      ...grid,
      ...a,
    ];
  };

  const make = table === "new" ? parts : old;
  const name = `Test ${table} ${pcs.trim()}`;
  const tags: [string, number[]][] = [
    [
      "desc",
      table === "new"
        ? pad([
            ...sign("mluc"),
            ...u32(0, 1, 12),
            ...sign("enUS"),
            ...u32(name.length * 2, 28),
            ...u16(...sign(name)),
          ])
        : pad([
            ...sign("desc"),
            ...u32(0, name.length + 1),
            ...sign(name),
            ...Array<number>(80).fill(0),
          ]),
    ],
    ["wtpt", [...sign("XYZ "), ...u32(0), ...s15(0.85, 0.88, 0.74)]],
    ["A2B0", make(4, 5, (v) => code(mixed(v)))],
    ["B2A0", make(3, 9, (v) => separated(decode(v)))],
  ];
  let at = 132 + tags.length * 12;
  const list = tags.flatMap(([id, data]) => {
    const entry = [...sign(id), ...u32(at, data.length)];
    at += data.length;
    return entry;
  });
  const bytes = Uint8Array.from([
    ...Array<number>(128).fill(0),
    ...u32(tags.length),
    ...list,
    ...tags.flatMap(([, data]) => data),
  ]);
  bytes.set(u32(bytes.length), 0);
  bytes.set([table === "new" ? 4 : 2, table === "new" ? 0x20 : 0x10], 8);
  bytes.set(sign(`prtrCMYK${pcs}`), 12);
  bytes.set(sign("acsp"), 36);
  bytes.set(s15(...WHITE), 68);
  return bytes;
};
