import { uid } from "../core/factory";
import type { Lut } from "../core/types";

/** Larger cubes are resampled to this, which keeps project files small. */
const MAX_SIZE = 65;
/** One-dimensional tables become a cube of this size. */
const FROM_1D = 33;

/** A row of the table. The last two groups are empty when the row is too short. */
const COLOR = /^([-+.\d]\S*)(?:\s+(\S+))?(?:\s+(\S+))?/;

type Rgb = [number, number, number];

/** Reads a .cube file. Throws an Error with a message for the person. */
export function parseCube(text: string, name: string): Lut {
  const fail = (what: string): never => {
    throw new Error(`"${name}" could not be read. ${what}`);
  };
  let size = 0;
  let cube = true;
  let title = "";
  let min: Rgb = [0, 0, 0];
  let max: Rgb = [1, 1, 1];
  const values: number[] = [];

  text
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\r|\n/)
    .forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.startsWith("#")) return;
      // Large files have hundreds of thousands of these lines, so one match does all the work.
      const row = COLOR.exec(line);
      if (row) {
        const r = Number(row[1]);
        const g = Number(row[2]);
        const b = Number(row[3]);
        // The sum is finite only when all three are.
        if (!Number.isFinite(r + g + b)) fail(`Line ${i + 1} should have 3 numbers.`);
        values.push(r, g, b);
        return;
      }
      const [word, ...rest] = line.split(/\s+/);
      const numbers = (from: string[], count: number) => {
        const list = from.slice(0, count).map(Number);
        if (list.length < count || !list.every(Number.isFinite))
          fail(`Line ${i + 1} should have ${count === 1 ? "a number" : `${count} numbers`}.`);
        return list;
      };
      switch (word.toUpperCase()) {
        case "TITLE":
          title = line
            .slice(5)
            .trim()
            .replace(/^"(.*)"$/, "$1")
            .trim();
          break;
        case "LUT_3D_SIZE":
        case "LUT_1D_SIZE": {
          if (size) fail("It sets its size twice, and only files with one table are supported.");
          cube = word.toUpperCase() === "LUT_3D_SIZE";
          const most = cube ? 256 : 65536;
          size = numbers(rest, 1)[0];
          if (!Number.isInteger(size) || size < 2 || size > most)
            fail(`Its size has to be a whole number from 2 to ${most}.`);
          break;
        }
        case "DOMAIN_MIN":
          min = numbers(rest, 3) as Rgb;
          break;
        case "DOMAIN_MAX":
          max = numbers(rest, 3) as Rgb;
          break;
        // Another way to write the domain, the same for all three colors.
        case "LUT_3D_INPUT_RANGE":
        case "LUT_1D_INPUT_RANGE": {
          const [low, high] = numbers(rest, 2);
          min = [low, low, low];
          max = [high, high, high];
          break;
        }
        // Other words are allowed by the format and change nothing here.
      }
    });

  if (!size) fail("It has no LUT_3D_SIZE or LUT_1D_SIZE line, so it may not be a .cube file.");
  if (min.some((v, i) => v >= max[i])) fail("Its DOMAIN_MIN has to be below its DOMAIN_MAX.");
  const rows = cube ? size ** 3 : size;
  if (values.length !== rows * 3)
    fail(`It should have ${rows} rows of colors but has ${values.length / 3}.`);

  const plain = min.every((v) => v === 0) && max.every((v) => v === 1);
  let out = size;
  let data: ArrayLike<number> = values;
  if (!cube || !plain || size > MAX_SIZE) {
    out = cube ? Math.min(size, MAX_SIZE) : FROM_1D;
    data = resample(values, size, cube, min, max, out);
  }
  return {
    id: uid(),
    name: title || name.replace(/\.cube$/i, ""),
    size: out,
    data: toBase64(toBytes(data)),
  };
}

/** Reads the table at every point of an even cube that covers 0 to 1. */
function resample(
  values: number[],
  size: number,
  cube: boolean,
  min: Rgb,
  max: Rgb,
  out: number,
): Float64Array {
  const data = new Float64Array(out ** 3 * 3);
  const spot = (axis: number, i: number): [number, number] => {
    const v = (i / (out - 1) - min[axis]) / (max[axis] - min[axis]);
    const at = Math.min(1, Math.max(0, v)) * (size - 1);
    const low = Math.min(size - 2, Math.floor(at));
    return [low, at - low];
  };
  const axes = [0, 1, 2].map((axis) => Array.from({ length: out }, (_, i) => spot(axis, i)));
  const [reds, greens, blues] = axes;
  let to = 0;
  const add = (index: number, weight: number) => {
    // A point past the last one has no weight, and no value to read.
    if (!weight) return;
    for (let c = 0; c < 3; c++) data[to + c] += values[index * 3 + c] * weight;
  };
  for (const [b, bk] of blues)
    for (const [g, gk] of greens)
      for (const [r, rk] of reds) {
        if (cube) {
          const at = (b * size + g) * size + r;
          const up = at + size;
          const deep = at + size * size;
          const far = deep + size;
          add(at, (1 - rk) * (1 - gk) * (1 - bk));
          add(at + 1, rk * (1 - gk) * (1 - bk));
          add(up, (1 - rk) * gk * (1 - bk));
          add(up + 1, rk * gk * (1 - bk));
          add(deep, (1 - rk) * (1 - gk) * bk);
          add(deep + 1, rk * (1 - gk) * bk);
          add(far, (1 - rk) * gk * bk);
          add(far + 1, rk * gk * bk);
        } else {
          data[to] = values[r * 3] * (1 - rk) + values[(r + 1) * 3] * rk;
          data[to + 1] = values[g * 3 + 1] * (1 - gk) + values[(g + 1) * 3 + 1] * gk;
          data[to + 2] = values[b * 3 + 2] * (1 - bk) + values[(b + 1) * 3 + 2] * bk;
        }
        to += 3;
      }
  return data;
}

function toBytes(data: ArrayLike<number>): Uint8Array {
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = Math.round(Math.min(1, Math.max(0, data[i])) * 255);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function lutBytes(lut: Lut): Uint8Array {
  const text = atob(lut.data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
