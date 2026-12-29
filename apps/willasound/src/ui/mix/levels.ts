/** How values map to positions on faders, sliders, meters and automation lanes, and how they read. */
import type { ParamSpec } from "../../dsp/types";
import { clamp, MAX_DB, MIN_DB } from "../../model/types";

/** Most of a fader's travel goes to the levels that matter, from -24 dB up. */
const TAPER: [db: number, pos: number][] = [
  [MIN_DB, 0],
  [-48, 0.1],
  [-36, 0.19],
  [-24, 0.33],
  [-12, 0.54],
  [-6, 0.67],
  [0, 0.8],
  [6, 0.9],
  [MAX_DB, 1],
];
/** The marks beside faders and meters. */
export const DB_MARKS = [12, 6, 0, -6, -12, -24, -36, -48];

const along = (value: number, from: 0 | 1): number => {
  const to = from ? 0 : 1;
  for (let i = 1; i < TAPER.length; i++) {
    const a = TAPER[i - 1],
      b = TAPER[i];
    if (value <= b[from] || i === TAPER.length - 1)
      return a[to] + ((b[to] - a[to]) * (value - a[from])) / (b[from] - a[from]);
  }
  return 0;
};
export const dbToPos = (db: number) => along(clamp(db, MIN_DB, MAX_DB), 0);
export const posToDb = (pos: number) => along(clamp(pos, 0, 1), 1);

export interface Scale {
  toPos(value: number): number;
  fromPos(pos: number): number;
}
export const dbScale: Scale = { toPos: dbToPos, fromPos: posToDb };
/** The scale of a parameter: by ratio for frequencies and times, else even. */
export const scaleOf = (s: ParamSpec): Scale => {
  if (s.id === "volume" && s.min === MIN_DB) return dbScale;
  if (s.scale === "log" && s.min > 0) {
    const span = Math.log(s.max / s.min);
    return {
      toPos: (v) => Math.log(clamp(v, s.min, s.max) / s.min) / span,
      fromPos: (p) => s.min * Math.exp(clamp(p, 0, 1) * span),
    };
  }
  return {
    toPos: (v) => (clamp(v, s.min, s.max) - s.min) / (s.max - s.min),
    fromPos: (p) => s.min + clamp(p, 0, 1) * (s.max - s.min),
  };
};

/** Fits a value to the steps and range of a parameter. */
export const quantize = (s: ParamSpec, v: number): number => {
  const step = s.options ? 1 : s.step,
    q = step ? Math.round(v / step) * step : v;
  return Number(clamp(q, s.min, s.max).toPrecision(8));
};

export const formatDb = (db: number): string =>
  db <= MIN_DB ? "-∞" : `${db > 0 ? "+" : ""}${(Math.abs(db) < 0.05 ? 0 : db).toFixed(1)}`;
export const formatPan = (pan: number): string => {
  const n = Math.round(Math.abs(pan) * 100);
  return n ? `${pan < 0 ? "L" : "R"}${n}` : "C";
};

export const formatValue = (s: ParamSpec, v: number): string => {
  if (s.options) return s.options[Math.round(v)] ?? "";
  if (s.id === "pan") return formatPan(v);
  if (s.unit === "dB") return `${s.id === "volume" ? formatDb(v) : v.toFixed(1)} dB`;
  if (s.unit === "Hz")
    return v >= 1000 ? `${Number((v / 1000).toPrecision(3))} kHz` : `${Math.round(v)} Hz`;
  if (s.unit === "ms" && v >= 1000) return `${Number((v / 1000).toFixed(2))} s`;
  const text = String(Number(Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(v % 1 ? 2 : 0)));
  if (s.unit === ":1" || s.unit === "%" || s.unit === "×") return text + s.unit;
  return s.unit ? `${text} ${s.unit}` : text;
};
/** Reads a typed value: "1.2k", "-6 dB", "1.5 s" where the unit is ms, "L30". Null if it is not a number. */
export const parseValue = (s: ParamSpec, text: string): number | null => {
  const t = text.trim().toLowerCase().replace(",", ".").replace("−", "-");
  if (s.id === "pan") {
    if (t === "c" || t === "center") return 0;
    const m = /^([lr])?\s*(-?\d+(?:\.\d+)?)\s*%?\s*([lr])?$/.exec(t);
    if (!m) return null;
    return clamp((Number(m[2]) / 100) * ((m[1] ?? m[3]) === "l" ? -1 : 1), -1, 1);
  }
  if (/^-\s*(∞|inf)/.test(t)) return s.min;
  const m = /^([+-]?\d*\.?\d+)\s*(k?)\s*(ms|s)?/.exec(t);
  if (!m) return null;
  let v = Number(m[1]) * (m[2] ? 1000 : 1);
  if (s.unit === "ms" && m[3] === "s") v *= 1000;
  if (s.unit === "s" && m[3] === "ms") v /= 1000;
  return clamp(v, s.min, s.max);
};
