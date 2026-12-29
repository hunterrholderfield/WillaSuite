/** Turns words into glyphs. All lengths here are in ems, so one result serves every size. */
import type { Face } from "./types";

export interface ShapedGlyph {
  id: number;
  x: number;
  /** Up is positive. */
  y: number;
  /** Where in the word its first character is. */
  at: number;
  text: string;
}
export interface Shaped {
  glyphs: ShapedGlyph[];
  /** Left of each character, and the end of the last. Ligatures are split evenly. */
  xs: number[];
  w: number;
}

/** How many UTF-16 units of `text` from `i` on a glyph with these code points stands for. */
const covered = (text: string, i: number, codes: number[]): number => {
  let at = i;
  for (const code of codes) {
    const have = text.codePointAt(at);
    if (have === undefined) break;
    if (have === code) {
      at += code > 0xffff ? 2 : 1;
      continue;
    }
    // Fontkit may have joined a letter and its accents into one character.
    const whole = String.fromCodePoint(code);
    let n = 0;
    for (let j = at + 1; j <= Math.min(text.length, at + 5); j++)
      if (text.slice(at, j).normalize("NFC") === whole) n = j - at;
    at += n || (have > 0xffff ? 2 : 1);
  }
  return at - i;
};

const shapeNow = (face: Face, text: string, ligatures: boolean): Shaped => {
  const { glyphs, positions } = face.font.layout(
    text,
    ligatures ? undefined : { liga: false, clig: false, calt: false },
  );
  const em = face.unitsPerEm;
  const out: ShapedGlyph[] = [];
  const xs = new Array<number>(text.length + 1).fill(0);
  let x = 0,
    at = 0;
  for (let g = 0; g < glyphs.length; g++) {
    const pos = positions[g],
      w = pos.xAdvance / em;
    const last = g === glyphs.length - 1;
    // What is left over belongs to the last glyph, so that every character has a place.
    const n = last ? text.length - at : covered(text, at, glyphs[g].codePoints ?? []);
    out.push({
      id: glyphs[g].id,
      x: x + pos.xOffset / em,
      y: pos.yOffset / em,
      at: Math.min(at, text.length - 1),
      text: text.slice(at, at + n),
    });
    for (let k = 0; k < n; k++) xs[at + k] = x + (w * k) / n;
    x += w;
    at += n;
  }
  for (let k = at; k <= text.length; k++) xs[k] = x;
  return { glyphs: out, xs, w: x };
};

const EMPTY: Shaped = { glyphs: [], xs: [0], w: 0 };
const caches = new WeakMap<Face, [Map<string, Shaped>, Map<string, Shaped>]>();
export const shape = (face: Face, text: string, ligatures: boolean): Shaped => {
  if (!text) return EMPTY;
  let both = caches.get(face);
  if (!both) {
    both = [new Map(), new Map()];
    caches.set(face, both);
  }
  const cache = both[ligatures ? 1 : 0];
  let hit = cache.get(text);
  if (!hit) {
    try {
      hit = shapeNow(face, text, ligatures);
    } catch {
      // A damaged font table must not take the whole page down.
      const xs = Array.from({ length: text.length + 1 }, (_, i) => i * 0.5);
      hit = { glyphs: [], xs, w: text.length * 0.5 };
    }
    if (cache.size > 40000) cache.clear();
    cache.set(text, hit);
  }
  return hit;
};

const covers = new WeakMap<Face, Map<number, boolean>>();
export const hasGlyph = (face: Face, code: number): boolean => {
  let map = covers.get(face);
  if (!map) {
    map = new Map();
    covers.set(face, map);
  }
  let hit = map.get(code);
  if (hit === undefined) {
    hit = face.font.hasGlyphForCodePoint(code);
    map.set(code, hit);
  }
  return hit;
};

export interface Metrics {
  /** Height of a "d" and depth of a "p", which look like the top and bottom of a line of text. */
  asc: number;
  desc: number;
  cap: number;
  x: number;
}
interface Boxed {
  bbox?: { minX: number; minY: number; maxX: number; maxY: number };
}
export const glyphBox = (face: Face, char: string) => {
  try {
    const box = (face.font.layout(char).glyphs[0] as unknown as Boxed | undefined)?.bbox;
    if (box && Number.isFinite(box.minX) && Number.isFinite(box.maxX)) return box;
  } catch {
    /* no outline */
  }
  return null;
};
const metricsCache = new WeakMap<Face, Metrics>();
export const metrics = (face: Face): Metrics => {
  let m = metricsCache.get(face);
  if (!m) {
    const em = face.unitsPerEm;
    const ok = (v: number | undefined, or: number) =>
      v && Number.isFinite(v) && v > 0 && v < em * 3 ? v / em : or;
    const cap = ok(face.font.capHeight, ok(glyphBox(face, "H")?.maxY, 0.68));
    m = {
      cap,
      asc: ok(glyphBox(face, "d")?.maxY, cap * 1.06),
      desc: ok(-(glyphBox(face, "p")?.minY ?? 0), 0.22),
      x: ok(face.font.xHeight, 0.47),
    };
    metricsCache.set(face, m);
  }
  return m;
};
