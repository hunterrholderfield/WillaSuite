/** Sets one line: places its glyphs, spreads its spaces, lines up its tabs. */
import type { Paint, Tab } from "../model/types";
import type { Look, Piece, Prep } from "./prepare";
import { glyphBox, metrics, type Shaped, shape } from "./shape";
import type { Face, GlyphRun, LinkArea, TextRule } from "./types";

/** A line with 0, 0 at the left end of its baseline. */
export interface Composed {
  runs: GlyphRun[];
  xs: number[];
  /** Underlines and strikethroughs. */
  rules: TextRule[];
  links: { x: number; w: number; url: string }[];
  leading: number;
  asc: number;
  desc: number;
  size: number;
  /** Right end of the last character that is not a space at the end of a paragraph. */
  ink: number;
  /** Where it was last put, so that lines that stay in place keep their objects. */
  at: { x: number; y: number; runs: GlyphRun[]; xs: number[] } | null;
}
export interface LineSpec {
  s: number;
  end: number;
  trim: number;
  hyphen: boolean;
  /** Width there is. */
  width: number;
  /** Distance from the left of the column, which tabs are measured from. */
  from: number;
  /** The last line before a paragraph end or forced break. */
  last: boolean;
}

const samePaint = (a: Paint, b: Paint) => a === b || (a.swatch === b.swatch && a.tint === b.tint);
const put = (
  runs: GlyphRun[],
  face: Face,
  size: number,
  paint: Paint,
  id: number,
  x: number,
  y: number,
  text: string,
) => {
  const run = runs[runs.length - 1];
  const glyph = { id, x, y, text };
  if (run && run.face === face && run.size === size && samePaint(run.paint, paint))
    run.glyphs.push(glyph);
  else runs.push({ face, size, paint, glyphs: [glyph] });
};

/* ---------- tabs ---------- */

interface Stop {
  pos: number;
  align: Tab["align"];
  leader: string;
}
const EVERY = 36;
const nextStop = (p: Prep, x: number): Stop => {
  const { tabs, left } = p.props;
  let best: Stop | null = null;
  for (const t of tabs) if (t.pos > x + 0.01 && (!best || t.pos < best.pos)) best = t;
  // The left indent works as a tab, for bullets typed by hand.
  if (left > x + 0.01 && (!best || left < best.pos))
    best = { pos: left, align: "left", leader: "" };
  return best ?? { pos: (Math.floor((x + 0.01) / EVERY) + 1) * EVERY, align: "left", leader: "" };
};
/** Where text after a tab starts. `w` is its width and `point` that of what is before a decimal. */
const settle = (stop: Stop, x: number, right: number, w: number, point: number) => {
  const pos = stop.align === "left" ? stop.pos : Math.min(stop.pos, right);
  const back = { left: 0, right: w, center: w / 2, decimal: point }[stop.align] ?? 0;
  return Math.max(x, pos - back);
};
/** The character that a decimal tab lines up. */
const pointIn = (text: string, s: number, e: number) => {
  for (let i = e - 1; i > s; i--) if (/[.,]/.test(text[i]) && /\d/.test(text[i - 1])) return i;
  return e;
};

/** Where a line with tabs ends, from the left of the column. */
export const tabbedEnd = (p: Prep, s: number, e: number, from: number, right: number): number => {
  let x = from,
    i = s,
    stop: Stop | null = null;
  const segment = (to: number) => {
    const w = p.w[to] - p.w[i];
    if (stop) {
      const point = stop.align === "decimal" ? p.w[pointIn(p.text, i, to)] - p.w[i] : 0;
      x = settle(stop, x, right, w, point);
    }
    x += w;
  };
  for (let t = p.text.indexOf("\t", s); t >= 0 && t < e; t = p.text.indexOf("\t", t + 1)) {
    segment(t);
    stop = nextStop(p, x);
    i = t + 1;
  }
  segment(e);
  return x;
};

/* ---------- lines ---------- */

interface Cell {
  q: Piece;
  s: number;
  e: number;
  shaped: Shaped | null;
  w: number;
  x: number;
}
const firstPiece = (pieces: Piece[], s: number) => {
  let lo = 0,
    hi = pieces.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pieces[mid].e <= s) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const compose = (p: Prep, spec: LineSpec): Composed => {
  const { s, end, trim, width, from, last } = spec;
  const align = p.props.align;
  const cells: Cell[] = [];
  for (let k = firstPiece(p.pieces, s); k < p.pieces.length && p.pieces[k].s < end; k++) {
    const q = p.pieces[k],
      a = Math.max(s, q.s),
      b = Math.min(end, q.e);
    let shaped: Shaped | null = null,
      w = q.w;
    if (q.kind === "ink") {
      const whole = a === q.s && b === q.e;
      shaped = shape(q.face, whole ? q.text : q.text.slice(a - q.s, b - q.s), q.look.ligatures);
      w = shaped.w * q.size + (b - a) * q.look.track;
    } else if (q.kind === "label") shaped = shape(q.face, q.text, false);
    else if (q.kind === "space") shaped = shape(q.face, " ", false);
    cells.push({ q, s: a, e: b, shaped, w, x: 0 });
  }

  // Natural places, and where the part that may be stretched begins.
  let x = 0,
    free = 0;
  const leaders: { x: number; to: number; cell: Cell; text: string }[] = [];
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    c.x = x;
    if (c.q.kind !== "tab") {
      x += c.w;
      continue;
    }
    free = i + 1;
    let w = 0,
      point = -1;
    const stop = nextStop(p, from + x);
    let j = i + 1;
    for (; j < cells.length && cells[j].q.kind !== "tab"; j++)
      if (cells[j].s < trim) w += cells[j].w;
    if (stop.align === "decimal") {
      const to = j < cells.length ? cells[j].s : trim,
        at = pointIn(p.text, c.e, to);
      point = p.w[at] - p.w[c.e];
    }
    const to = settle(stop, from + x, from + width, w, point) - from;
    if (stop.leader) leaders.push({ x, to, cell: c, text: stop.leader });
    c.w = to - x;
    x = to;
  }

  let used = 0,
    gaps = 0,
    chars = 0;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (c.s >= trim) break;
    used = c.x + c.w;
    if (i >= free) {
      if (c.q.kind === "space") gaps += c.w;
      chars += c.e - c.s;
    }
  }
  const endLook = p.looks[p.lookAt[Math.max(s, trim - 1)]];
  const hyphen = spec.hyphen ? shape(endLook.face, "-", false) : null;
  const slack = width - used - (hyphen ? hyphen.w * endLook.size : 0);
  const even = align === "justify" || align === "force";
  let factor = 1,
    letters = 0,
    shift = 0;
  if (slack < 0) {
    if (gaps > 0) factor = Math.max(0.7, 1 + slack / gaps);
  } else if (align === "force" || (align === "justify" && (!last || slack < width * 0.015))) {
    if (gaps > 0) factor = 1 + slack / gaps;
    else if (align === "force" && chars > 1) letters = slack / (chars - 1);
  }
  if (!even && slack > 0 && !free)
    shift = align === "right" ? slack : align === "center" ? slack / 2 : 0;
  if (factor !== 1 || letters || shift) {
    let add = shift;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      c.x += add;
      if (i < free || c.s >= trim) continue;
      if (c.q.kind === "space") {
        add += c.w * (factor - 1);
        c.w *= factor;
      }
      add += letters * (c.e - c.s);
    }
  }

  const runs: GlyphRun[] = [];
  const xs = new Array<number>(end - s + 1).fill(shift);
  let leading = 0,
    asc = 0,
    desc = 0,
    size = 0;
  const count = (k: Look) => {
    leading = Math.max(leading, k.leading);
    asc = Math.max(asc, k.asc);
    desc = Math.max(desc, k.desc);
    size = Math.max(size, k.c.size);
  };
  let counted = -1;
  for (const c of cells) {
    const { q, shaped } = c,
      base = q.look.shift;
    for (let i = c.s; i < c.e; i++) {
      const k = p.lookAt[i];
      if (k !== counted) {
        counted = k;
        count(p.looks[k]);
      }
    }
    if (q.kind === "ink" && shaped) {
      const step = q.look.track + letters;
      for (const g of shaped.glyphs)
        put(
          runs,
          q.face,
          q.size,
          p.looks[p.lookAt[c.s + g.at]].c.color,
          g.id,
          c.x + g.x * q.size + g.at * step,
          -base - g.y * q.size,
          g.text,
        );
      for (let i = 0; i <= c.e - c.s; i++) xs[c.s - s + i] = c.x + shaped.xs[i] * q.size + i * step;
    } else {
      if (shaped)
        for (const g of shaped.glyphs)
          put(
            runs,
            q.face,
            q.size,
            q.look.c.color,
            g.id,
            c.x + g.x * q.size + g.at * q.look.track,
            -base,
            g.text,
          );
      for (let i = 0; i < c.e - c.s; i++)
        xs[c.s - s + i] = c.x + (q.kind === "none" ? 0 : (c.w * i) / (c.e - c.s));
      xs[c.e - s] = c.x + c.w;
    }
  }
  if (!cells.length) count(p.looks[p.lookAt[Math.min(s, p.n)]]);
  for (const l of leaders) {
    const k = l.cell.q.look,
      sh = shape(k.face, l.text, false),
      w = sh.w * k.size + l.text.length * k.track;
    if (w < 0.2) continue;
    // On a shared grid, so that dots on lines below each other line up.
    const pad = k.size * 0.25;
    let i = Math.ceil((from + l.x + pad) / w);
    for (let n = 0; n < 2000 && (i + 1) * w - from <= l.to - pad; i++, n++)
      for (const g of sh.glyphs)
        put(runs, k.face, k.size, k.c.color, g.id, i * w - from + g.x * k.size, -k.shift, g.text);
  }
  if (hyphen) {
    const at = xs[end - s];
    for (const g of hyphen.glyphs)
      put(
        runs,
        endLook.face,
        endLook.size,
        endLook.c.color,
        g.id,
        at + g.x * endLook.size,
        -endLook.shift,
        "-",
      );
  }

  // Lines under, through and links, each as one piece as long as the look stays the same.
  const rules: TextRule[] = [];
  const links: Composed["links"] = [];
  const spans = (want: (k: Look) => unknown, draw: (k: Look, a: number, b: number) => void) => {
    let i = s;
    while (i < trim) {
      const k = p.looks[p.lookAt[i]];
      let j = i + 1;
      while (j < trim) {
        const m = p.looks[p.lookAt[j]];
        if (
          m !== k &&
          !(
            want(m) === want(k) &&
            m.size === k.size &&
            m.shift === k.shift &&
            samePaint(m.c.color, k.c.color)
          )
        )
          break;
        j++;
      }
      if (want(k)) draw(k, xs[i - s], xs[j - s]);
      i = j;
    }
  };
  const bar = (y: number) => (k: Look, a: number, b: number) => {
    const h = Math.max(0.25, k.size * 0.055);
    const mid = -k.shift + (y < 0 ? y * metrics(k.face).x : y) * k.size;
    if (b > a) rules.push({ x: a, y: mid - h / 2, w: b - a, h, paint: k.c.color });
  };
  if (p.looks.some((k) => k.c.underline)) spans((k) => k.c.underline, bar(0.13));
  if (p.looks.some((k) => k.c.strike)) spans((k) => k.c.strike, bar(-0.55));
  if (p.looks.some((k) => k.c.link))
    spans(
      (k) => k.c.link,
      (k, a, b) => links.push({ x: a, w: b - a, url: k.c.link as string }),
    );

  return {
    runs,
    xs,
    rules,
    links,
    leading,
    asc,
    desc,
    size,
    ink: xs[Math.max(s, trim) - s],
    at: null,
  };
};

export const composeLine = (p: Prep, spec: LineSpec): Composed => {
  const { s, end, trim, hyphen, width, from, last } = spec;
  const key = `${s},${end},${trim},${hyphen ? 1 : 0},${width},${p.tabs ? from : 0},${last ? 1 : 0}`;
  let hit = p.composed.get(key) as Composed | undefined;
  if (!hit) {
    // Resizing a frame makes new widths all the time. Old ones are of no use.
    if (p.composed.size > 40 + p.n / 8) p.composed.clear();
    hit = compose(p, spec);
    p.composed.set(key, hit);
  }
  return hit;
};

/* ---------- bullets and drop caps ---------- */

/** Text outside the story, such as a list number, from 0 on the baseline. */
export const composeMarker = (
  k: Look,
  text: string,
  face: Face,
): { runs: GlyphRun[]; w: number } => {
  const runs: GlyphRun[] = [];
  const sh = shape(face, text, false);
  for (const g of sh.glyphs)
    put(runs, face, k.size, k.c.color, g.id, g.x * k.size + g.at * k.track, 0, g.text);
  return { runs, w: sh.w * k.size + text.length * k.track };
};

export interface Drop {
  runs: GlyphRun[];
  /** Places of its characters, and the end, which includes the gap to the text. */
  xs: number[];
  w: number;
  /** The first place after it. */
  end: number;
}
/** Letters whose capitals reach from the top of the first line to the baseline of line `lines`. */
export const composeDrop = (p: Prep, chars: number, lines: number, pitch: number): Drop | null => {
  let end = 0;
  for (let i = 0; i < chars && end < p.n; i++)
    end += (p.text.codePointAt(end) as number) > 0xffff ? 2 : 1;
  const text = p.text.slice(0, end);
  if (!end || /[\s\u2028\uE000-\uE003]/.test(text)) return null;
  const body = p.looks[p.lookAt[Math.min(end, p.n)]];
  const runs: GlyphRun[] = [];
  const xs: number[] = [];
  let x = 0;
  for (let k = 0; k < p.pieces.length && p.pieces[k].s < end; k++) {
    const q = p.pieces[k],
      e = Math.min(end, q.e),
      cut = q.text.slice(0, e - q.s);
    const cap = metrics(q.face).cap,
      size = ((lines - 1) * pitch + metrics(body.face).cap * body.size) / cap,
      em = q.face.unitsPerEm;
    const sh = shape(q.face, cut, false);
    // The ink, not its side bearing, lines up with the text below.
    const box = k === 0 ? glyphBox(q.face, cut[0]) : null;
    if (box) x -= (box.minX / em) * size;
    for (const g of sh.glyphs)
      put(
        runs,
        q.face,
        size,
        p.looks[p.lookAt[q.s + g.at]].c.color,
        g.id,
        x + g.x * size,
        -g.y * size,
        g.text,
      );
    for (let i = q.s; i < e; i++) xs[i] = Math.max(0, x + sh.xs[i - q.s] * size);
    x += sh.w * size;
  }
  const w = x + body.size * 0.12;
  xs[end] = w;
  return { runs, xs, w, end };
};

export const placeRuns = (runs: GlyphRun[], x: number, y: number): GlyphRun[] =>
  runs.map((r) => ({
    ...r,
    glyphs: r.glyphs.map((g) => ({ id: g.id, x: g.x + x, y: g.y + y, text: g.text })),
  }));
export const placeLinks = (c: Composed, x: number, top: number, bottom: number): LinkArea[] =>
  c.links.map((l) => ({ x: x + l.x, y: top, w: l.w, h: bottom - top, url: l.url }));
