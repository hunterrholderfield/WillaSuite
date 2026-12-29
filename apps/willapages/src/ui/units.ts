/** Lengths as people type them: "12mm", "1in", "3p6", "210/2", "10 + 5mm". Inside, all are points. */
import { MM } from "../model/doc";
import type { Unit } from "../model/types";

const POINTS: Record<string, number> = {
  mm: MM,
  cm: MM * 10,
  in: 72,
  '"': 72,
  pt: 1,
  p: 12,
  pc: 12,
  px: 0.75,
};
export const toUnit = (points: number, unit: Unit) => points / POINTS[unit];
export const fromUnit = (value: number, unit: Unit) => value * POINTS[unit];
export const STEP: Record<Unit, number> = { mm: 1, in: 0.1, pt: 1 };
export const UNITS: [Unit, string][] = [
  ["mm", "Millimeters"],
  ["in", "Inches"],
  ["pt", "Points"],
];

/** A number, and whether a unit was typed with it. */
interface Value {
  n: number;
  length: boolean;
}
/**
 * Works out a typed sum. With a unit the result is points, and plain numbers count in that unit.
 * Without one it is a plain number. Null when it makes no sense.
 */
export const evaluate = (text: string, unit: Unit | null): number | null => {
  const tokens = text
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1.$2")
    .replace(/[×]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[−–]/g, "-")
    .match(/\d+(?:\.\d*)?|\.\d+|[a-z]+|\S/g);
  if (!tokens) return null;
  let at = 0;
  const per = unit ? POINTS[unit] : 1;
  const asLength = (v: Value) => (v.length ? v.n : v.n * per);

  const atom = (): Value => {
    const t = tokens[at++];
    if (t === "-" || t === "+") {
      const v = atom();
      return { ...v, n: t === "-" ? -v.n : v.n };
    }
    if (t === "(") {
      const v = sum();
      if (tokens[at++] !== ")") throw 0;
      return v;
    }
    const n = Number(t);
    if (t === undefined || Number.isNaN(n)) throw 0;
    const u = tokens[at];
    if (u === "%" || u === "°") {
      at++;
      return { n, length: false };
    }
    if (u === undefined || !(u in POINTS)) return { n, length: false };
    if (!unit) throw 0;
    at++;
    // Picas may be followed by points, as in 3p6.
    if (u === "p" && /^[\d.]+$/.test(tokens[at] ?? ""))
      return { n: n * 12 + Number(tokens[at++]), length: true };
    return { n: n * POINTS[u], length: true };
  };
  const product = (): Value => {
    let v = atom();
    while (tokens[at] === "*" || tokens[at] === "/") {
      const times = tokens[at++] === "*",
        w = atom();
      if (w.length && (v.length || !times)) throw 0;
      v = { n: times ? v.n * w.n : v.n / w.n, length: v.length || w.length };
    }
    return v;
  };
  const sum = (): Value => {
    let v = product();
    while (tokens[at] === "+" || tokens[at] === "-") {
      const sign = tokens[at++] === "+" ? 1 : -1,
        w = product();
      v =
        v.length || w.length
          ? { n: asLength(v) + sign * asLength(w), length: true }
          : { n: v.n + sign * w.n, length: false };
    }
    return v;
  };
  try {
    const v = sum();
    if (at < tokens.length) return null;
    const n = unit ? asLength(v) : v.n;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
};

/** A length for reading, without trailing zeros. */
export const show = (points: number, unit: Unit | null) =>
  String(+(unit ? toUnit(points, unit) : points).toFixed(unit === "in" ? 3 : 2) || 0);
export const sizeLabel = (w: number, h: number, unit: Unit) =>
  `${show(w, unit)} × ${show(h, unit)} ${unit}`;
