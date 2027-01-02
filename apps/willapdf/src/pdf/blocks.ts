/** Finds lines and paragraphs among the letters of a page, and sets them again when their text changes. */
import { bounds, corners } from "../model/geometry";
import type { BlockEdit, Family, Point, Rect } from "../model/types";
import { type Content, type Glyph, glyphRect, type Style } from "./content";

/** One character of a paragraph. Spaces are often only gaps in the file, so they may have no glyph. */
export interface Char {
  ch: string;
  glyph: Glyph | null;
  style: Style;
  /** Distance to the start of the next character, as in the file. */
  advance: number;
  /** A hyphen that splits a word at the end of a line. Dropped when the word fits. */
  soft: boolean;
  /** Height above the line, for small raised letters. */
  rise: number;
}
export interface Line {
  chars: Char[];
  /** Letters that only repeat another one, a way to fake bold. */
  doubles: Glyph[];
  /** Along and across the direction of the text. */
  u0: number;
  u1: number;
  v: number;
  size: number;
}
export type Align = "left" | "center" | "right" | "justify";
export interface Block {
  /** The number of its first letter, which stays the same as long as the file does. */
  id: number;
  lines: Line[];
  /** Direction of the text, and of the way up. */
  dir: Point;
  up: Point;
  size: number;
  leading: number;
  align: Align;
  /** How far lines may reach. */
  limit: number;
  rect: Rect;
  /** False for right-to-left text and for fonts whose letters cannot be read. */
  editable: boolean;
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const isSpace = (ch: string) => ch === " " || ch === "\u00a0" || ch === "\t";

interface Placed {
  g: Glyph;
  u0: number;
  u1: number;
  v: number;
}

const makeLine = (run: Placed[], doubles: Glyph[]): Line => {
  const v = median(run.map((p) => p.v));
  const size = Math.max(...run.map((p) => p.g.size));
  const chars: Char[] = [];
  run.forEach((p, i) => {
    const next = run[i + 1];
    const style = p.g.style;
    const gap = next ? next.u0 - p.u1 : 0;
    const space =
      next &&
      !isSpace(p.g.ch) &&
      !isSpace(next.g.ch) &&
      gap > Math.min(p.g.size, next.g.size) * 0.17;
    chars.push({
      ch: p.g.ch,
      glyph: p.g,
      style,
      advance: !next ? p.u1 - p.u0 : space ? p.u1 - p.u0 : next.u0 - p.u0,
      soft: false,
      rise: p.v - v,
    });
    if (space)
      chars.push({ ch: " ", glyph: null, style, advance: gap, soft: false, rise: p.v - v });
  });
  while (chars.length > 1 && isSpace(chars[chars.length - 1].ch)) chars.pop();
  const lastGlyph = chars[chars.length - 1].glyph;
  const end = run.find((p) => p.g === lastGlyph) ?? run[run.length - 1];
  return { chars, doubles, u0: run[0].u0, u1: end.u1, v, size };
};
const median = (n: number[]) => [...n].sort((a, b) => a - b)[n.length >> 1];
const close = (a: number, b: number, by: number) => Math.abs(a - b) <= by;

/** Width of the first word, to see if it would have fitted on the line before. */
const firstWord = (l: Line) => {
  let w = 0;
  for (const c of l.chars) {
    if (isSpace(c.ch)) break;
    w += c.advance;
  }
  return w;
};
const mainStyle = (l: Line) => {
  const n = new Map<string, number>();
  for (const c of l.chars) {
    const k = `${c.style.font.name}/${c.style.color}`;
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1])[0][0];
};
const LIST = /^(?:[•◦▪‣·–—-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s/;
const lineText = (l: Line) => l.chars.map((c) => c.ch).join("");

/** `view` is the visible part of the page, which text should not run out of. */
export const findBlocks = (content: Content, view: Rect): Block[] => {
  const groups = new Map<string, Glyph[]>();
  for (const g of content.glyphs) {
    if (g.style.mode === 3 || g.style.mode === 7 || g.size < 0.5) continue;
    const { m } = g.style,
      len = Math.hypot(m[0], m[1]);
    if (!len) continue;
    const key = `${Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI)}/${m[0] * m[3] - m[1] * m[2] > 0}`;
    const list = groups.get(key);
    if (list) list.push(g);
    else groups.set(key, [g]);
  }
  const blocks: Block[] = [];
  for (const glyphs of groups.values()) {
    const { m } = glyphs[0].style,
      len = Math.hypot(m[0], m[1]),
      tall = Math.hypot(m[2], m[3]) || 1;
    const dir: Point = [m[0] / len, m[1] / len],
      up: Point = [m[2] / tall, m[3] / tall];
    // Across is measured square to the text, whichever way slanted letters lean.
    const side: Point = m[0] * m[3] - m[1] * m[2] > 0 ? [-dir[1], dir[0]] : [dir[1], -dir[0]];
    const along = (p: Point) => p[0] * dir[0] + p[1] * dir[1];
    const across = (p: Point) => p[0] * side[0] + p[1] * side[1];
    const placed = glyphs
      .map((g) => ({ g, u0: along(g.at), u1: along(g.end), v: across(g.at) }))
      .sort((a, b) => b.v - a.v || a.u0 - b.u0);

    // Letters on about the same baseline, then split where a wide gap shows another column.
    const rows: Placed[][] = [];
    for (const p of placed) {
      const row = rows.findLast(
        (r) =>
          close(r[0].v, p.v, Math.min(r[0].g.size, p.g.size) * 0.12) ||
          (close(r[0].v, p.v, Math.max(r[0].g.size, p.g.size) * 0.4) &&
            Math.min(r[0].g.size, p.g.size) < Math.max(r[0].g.size, p.g.size) * 0.8 &&
            r.some((q) => close(q.u1, p.u0, p.g.size * 0.4) || close(q.u0, p.u1, p.g.size * 0.4))),
      );
      if (row && rows.length - rows.indexOf(row) < 6) row.push(p);
      else rows.push([p]);
    }
    const lines: Line[] = [];
    for (const row of rows) {
      row.sort((a, b) => a.u0 - b.u0 || a.g.i - b.g.i);
      let run: Placed[] = [],
        doubles: Glyph[] = [];
      const flush = () => {
        while (run.length && isSpace(run[0].g.ch)) run.shift();
        if (run.length) lines.push(makeLine(run, doubles));
        run = [];
        doubles = [];
      };
      for (const p of row) {
        const before = run[run.length - 1];
        // The same letter drawn twice in one place is a way to fake bold.
        if (before && before.g.ch === p.g.ch && close(before.u0, p.u0, p.g.size * 0.08)) {
          doubles.push(p.g);
          continue;
        }
        if (before && p.u0 - before.u1 > Math.max(before.g.size, p.g.size) * 1.1) flush();
        run.push(p);
      }
      flush();
    }

    lines.sort((a, b) => b.v - a.v || a.u0 - b.u0);
    const edge = Math.max(...corners(view).map(along)) - Math.min(view.w, view.h) * 0.04;
    const open: Line[][] = [];
    for (const l of lines) {
      let home: Line[] | undefined;
      for (const b of open) {
        const last = b[b.length - 1],
          gap = last.v - l.v;
        if (gap < l.size * 0.75 || gap > l.size * 2.1) continue;
        if (!close(last.size, l.size, l.size * 0.08)) continue;
        if (
          Math.min(last.u1, l.u1) - Math.max(last.u0, l.u0) <
          Math.min(last.u1 - last.u0, l.u1 - l.u0) * 0.5
        )
          continue;
        if (b.length > 1 && !close(gap, b[b.length - 2].v - last.v, l.size * 0.2)) continue;
        if (mainStyle(last) !== mainStyle(l)) continue;
        if (LIST.test(lineText(l))) continue;
        // Short lines under each other are more often a column of a table than a paragraph.
        const short = last.u1 - last.u0 < l.size * 8;
        const left =
          !short &&
          (close(last.u0, l.u0, l.size * 0.6) ||
            (b.length === 1 && last.u0 - l.u0 > 0 && last.u0 - l.u0 < l.size * 4));
        if (short && l.u1 - l.u0 < l.size * 5) continue;
        const list = b.length === 1 && LIST.test(lineText(last)) && l.u0 > last.u0;
        const right = close(last.u1, l.u1, l.size * 0.4),
          middle = close(last.u0 + last.u1, l.u0 + l.u1, l.size * 0.6);
        if (!left && !right && !middle && !list) continue;
        // A new indent, or room left for the next word, means the paragraph ended.
        if (b.length > 1 && l.u0 - last.u0 > l.size * 0.6 && !middle && !right) continue;
        const width = Math.max(l.u1, limitOf(b, lines, l.size, 0));
        if (!middle && last.u1 + l.size * 0.3 + firstWord(l) < width - l.size * 0.5) continue;
        home = b;
        break;
      }
      if (home) home.push(l);
      else open.push([l]);
    }

    for (const b of open) {
      const all = b.flatMap((l) => l.chars),
        ids = all.flatMap((c) => (c.glyph ? [c.glyph.i] : []));
      b.forEach((l, i) => {
        const last = l.chars[l.chars.length - 1];
        const next = b[i + 1]?.chars[0];
        last.soft =
          l.chars.length > 2 &&
          /[-\u00ad\u2010]/.test(last.ch) &&
          !!next &&
          /\p{Ll}/u.test(next.ch);
      });
      const size = median(b.map((l) => l.size));
      const t = all.map((c) => c.ch).join("");
      const unknown = all.filter((c) => c.ch === "\ufffd").length;
      blocks.push({
        id: Math.min(...ids),
        lines: b,
        dir,
        up,
        size,
        leading: b.length > 1 ? (b[0].v - b[b.length - 1].v) / (b.length - 1) : size * 1.2,
        align: alignOf(b, size),
        limit: limitOf(b, lines, size, edge),
        rect: bounds(
          all.flatMap((c) => {
            if (!c.glyph) return [];
            const r = glyphRect(c.glyph);
            return [
              [r.x, r.y],
              [r.x + r.w, r.y + r.h],
            ] as Point[];
          }),
        ),
        editable:
          unknown < all.length * 0.3 && !RTL.test(t) && all.every((c) => c.style.font.known),
      });
    }
  }
  // One line does not show how far apart lines are, so it takes after its neighbors of the same size.
  const tall = blocks.filter((b) => b.lines.length > 1);
  for (const b of blocks) {
    const like = tall.filter((t) => close(t.size, b.size, b.size * 0.05));
    if (b.lines.length === 1 && like.length) b.leading = median(like.map((t) => t.leading));
  }
  return blocks.filter((b) => b.lines.some((l) => l.chars.some((c) => !isSpace(c.ch))));
};

/** Other lines that start at about the same place show how wide the column is. */
const limitOf = (b: Line[], lines: Line[], size: number, edge: number) => {
  const own = Math.max(...b.map((l) => l.u1)),
    left = Math.min(...b.map((l) => l.u0));
  if (b.length === 1 && edge) return Math.max(own, edge);
  if (b.length > 2) return own;
  return Math.max(
    own,
    ...lines
      .filter((l) => close(l.u0, left, size * 4) && close(l.v, b[0].v, size * 14))
      .map((l) => l.u1),
  );
};

const alignOf = (b: Line[], size: number): Align => {
  if (b.length < 2) return "left";
  const same = (f: (l: Line) => number, lines: Line[], by: number) =>
    lines.every((l) => close(f(l), f(lines[0]), by));
  const left = same((l) => l.u0, b.slice(1), size * 0.3),
    right = same((l) => l.u1, b.slice(0, -1), size * 0.15);
  if (left && right && b.length > 2) return "justify";
  if (same((l) => l.u0, b, size * 0.3)) return "left";
  if (same((l) => l.u0 + l.u1, b, size * 0.6)) return "center";
  if (same((l) => l.u1, b, size * 0.3)) return "right";
  return "left";
};

/** The paragraph as one run of characters. Lines are joined with a space, or not at a split word. */
export const blockChars = (b: Block) => {
  const chars: Char[] = [],
    starts: number[] = [];
  b.lines.forEach((l, i) => {
    starts.push(chars.length);
    chars.push(...l.chars);
    const last = l.chars[l.chars.length - 1];
    if (i < b.lines.length - 1 && !last.soft && !isSpace(last.ch))
      chars.push({ ch: " ", glyph: null, style: last.style, advance: -1, soft: false, rise: 0 });
  });
  return { chars, starts };
};
export const blockText = (b: Block) =>
  blockChars(b)
    .chars.map((c) => c.ch)
    .join("");

/** How new text looks: the style of a letter nearby, or a different choice by the person. */
export interface Look {
  style: Style;
  /** Times the size in the file. */
  scale: number;
  color?: string;
  family?: Family;
  bold?: boolean;
  italic?: boolean;
  /** Written in one of the app's fonts, because the one in the file lacks a letter. */
  standIn?: boolean;
}
export interface SetChar {
  ch: string;
  glyph: Glyph | null;
  look: Look;
  advance: number;
  rise: number;
}
export interface SetLine {
  at: Point;
  chars: SetChar[];
}
export interface Setting {
  removed: Glyph[];
  lines: SetLine[];
}
/** Width of a letter on the page. */
export type Measure = (ch: string, look: Look) => number;
/** Whether the font in the file can write a letter. */
const canWrite = (ch: string, style: Style) => isSpace(ch) || style.font.encode(ch) !== undefined;

export const hasLook = (e: BlockEdit) =>
  e.size !== undefined ||
  e.color !== undefined ||
  e.family !== undefined ||
  e.bold !== undefined ||
  e.italic !== undefined;

const sameChars = (a: string, b: string) => a === b || (isSpace(a) && isSpace(b));

/**
 * Sets a changed paragraph. Lines before the change stay as they are in the file, and so do the
 * lines after it once the words fall back into place.
 */
export const setBlock = (b: Block, edit: BlockEdit, measure: Measure): Setting => {
  const { chars: old, starts } = blockChars(b);
  const text = [...(edit.text ?? old.map((c) => c.ch).join(""))];
  const oldText = old.map((c) => c.ch);
  const glyphsOf = (lines: Line[]) =>
    lines.flatMap((l) => [...l.chars.flatMap((c) => (c.glyph ? [c.glyph] : [])), ...l.doubles]);
  const all = glyphsOf(b.lines);
  const restyled = hasLook(edit),
    moved = !!(edit.dx || edit.dy);
  const scale = edit.size ? edit.size / b.size : 1;
  const look = (style: Style): Look => ({
    style,
    scale,
    color: edit.color,
    family: edit.family,
    bold: edit.bold,
    italic: edit.italic,
  });
  // A character of the file can stand for two letters, such as "fi".
  const flat = oldText.flatMap((t, i) => [...t].map((ch) => ({ ch, i })));
  let head = 0;
  while (head < flat.length && head < text.length && sameChars(flat[head].ch, text[head])) head++;
  let tail = 0;
  while (
    tail < flat.length - head &&
    tail < text.length - head &&
    sameChars(flat[flat.length - 1 - tail].ch, text[text.length - 1 - tail])
  )
    tail++;
  const whole = (at: number) => at <= 0 || at >= flat.length || flat[at].i !== flat[at - 1].i;
  while (!whole(head)) head--;
  while (!whole(flat.length - tail)) tail--;
  const headChars = head ? flat[head - 1].i + 1 : 0,
    tailFrom = tail ? flat[flat.length - tail].i : old.length;
  const fresh = text.slice(head, text.length - tail);
  if (!fresh.length && headChars === tailFrom && !restyled && !moved)
    return { removed: [], lines: [] };
  if (!text.join("").trim()) return { removed: all, lines: [] };

  const near =
    old[headChars]?.ch && !isSpace(old[headChars].ch) && headChars < tailFrom
      ? old[headChars]
      : (old[headChars - 1] ?? old[headChars]);
  interface Item extends SetChar {
    from: number;
    soft: boolean;
    natural: number;
  }
  const item = (c: Char, from: number): Item => {
    const l = look(c.style);
    const natural = measure(c.ch, l);
    const keep = !restyled && c.advance >= 0 && !(b.align === "justify" && isSpace(c.ch));
    return {
      ch: c.ch,
      glyph: c.glyph,
      look: l,
      advance: keep ? c.advance : natural,
      from,
      soft: c.soft,
      natural,
      rise: c.rise * scale,
    };
  };
  const items: Item[] = [
    ...old.slice(0, headChars).map((c, i) => item(c, i)),
    ...fresh.map((ch) => {
      const l = look(near.style),
        natural = ch === "\n" ? 0 : measure(ch, l);
      return {
        ch,
        glyph: null,
        look: l,
        advance: natural,
        from: -1,
        soft: false,
        natural,
        rise: near.rise * scale,
      };
    }),
    ...old.slice(tailFrom).map((c, i) => item(c, tailFrom + i)),
  ];
  // A missing letter moves its whole word to a similar font, so that the word looks the same throughout.
  for (let i = 0; i < items.length; i++) {
    if (items[i].glyph || items[i].ch === "\n" || canWrite(items[i].ch, items[i].look.style))
      continue;
    const inWord = (k: number) => items[k] && !isSpace(items[k].ch) && items[k].ch !== "\n";
    let a = i,
      z = i;
    while (inWord(a - 1)) a--;
    while (inWord(z + 1)) z++;
    for (let k = a; k <= z; k++) {
      const l = { ...items[k].look, standIn: true };
      const natural = measure(items[k].ch, l);
      items[k] = { ...items[k], look: l, natural, advance: natural };
    }
    i = z;
  }
  // The last letter of a line has no kerning of its own, so its distance is its width.
  const n = b.lines.length;
  let line =
    restyled || moved
      ? 0
      : Math.max(
          0,
          starts.findLastIndex((s) => s <= Math.max(0, headChars - 1)),
        );
  let at = starts[line];
  // A shorter word may now fit at the end of the line above.
  if (line > 0 && items.slice(at).findIndex((c) => isSpace(c.ch)) + at > headChars - 1) line--;
  at = starts[line];

  const leading = b.leading * scale;
  const u1 = Math.max(...b.lines.map((l) => l.u1)),
    u0 = Math.min(...b.lines.map((l) => l.u0));
  const ragged = b.align === "left";
  const width = (ragged ? b.limit : u1) - u0 + b.size * 0.05;
  const bodyLeft = n > 1 ? median(b.lines.slice(1).map((l) => l.u0)) : b.lines[0].u0;
  const first = b.lines[0].chars[0].glyph as Glyph;
  const side: Point = [
    first.at[0] - b.dir[0] * b.lines[0].u0,
    first.at[1] - b.dir[1] * b.lines[0].u0,
  ];
  const down: Point = (() => {
    const s: Point = [-b.dir[1], b.dir[0]];
    return s[0] * b.up[0] + s[1] * b.up[1] > 0 ? [-s[0], -s[1]] : s;
  })();
  const place = (u: number, lineNumber: number): Point => {
    const drop =
      scale === 1 && lineNumber < n
        ? b.lines[0].v - b.lines[lineNumber].v
        : scale === 1
          ? b.lines[0].v - b.lines[n - 1].v + leading * (lineNumber - n + 1)
          : leading * lineNumber;
    return [
      side[0] + b.dir[0] * u + down[0] * drop + (edit.dx ?? 0),
      side[1] + b.dir[1] * u + down[1] * drop + (edit.dy ?? 0),
    ];
  };

  const lines: SetLine[] = [];
  const firstLine = line;
  let stop = n;
  while (at < items.length) {
    const left = line === 0 ? b.lines[0].u0 : bodyLeft;
    const room = width - (ragged || b.align === "justify" ? left - u0 : 0);
    let used = 0,
      end = at,
      fit = -1,
      next = -1,
      forced = false;
    for (; end < items.length; end++) {
      const c = items[end];
      if (c.ch === "\n") {
        fit = end;
        next = end + 1;
        forced = true;
        break;
      }
      if (isSpace(c.ch)) {
        fit = end;
        next = end + 1;
      } else if (
        used + c.natural > room &&
        (fit > at || (used > 0 && c.glyph !== items[at].glyph))
      ) {
        if (fit <= at) {
          fit = end;
          next = end;
        }
        break;
      }
      // A hyphen that only split a word is dropped inside a line.
      if (c.soft && !isSpace(c.ch)) {
        if (used + c.natural <= room) {
          const word = wordWidth(items, end + 1);
          if (used + word > room) {
            fit = end + 1;
            next = end + 1;
            break;
          }
        }
        continue;
      }
      used += c.advance;
    }
    if (end >= items.length) {
      fit = items.length;
      next = items.length;
      forced = true;
    }
    const row = items
      .slice(at, fit)
      .filter((c, i, a) => !(c.soft && i < a.length - 1))
      .map((c) => ({ ...c }));
    while (row.length && isSpace(row[row.length - 1].ch)) row.pop();
    const total = row.reduce((w, c, i) => w + (i === row.length - 1 ? c.natural : c.advance), 0);
    let u = left;
    if (b.align === "center") u = (u0 + u1) / 2 - total / 2;
    else if (b.align === "right") u = u1 - total;
    else if (b.align === "justify" && !forced) {
      const gaps = row.filter((c) => isSpace(c.ch));
      const extra = (u1 - left - total) / (gaps.length || 1);
      if (extra > 0 || extra > -b.size * 0.1) for (const c of gaps) c.advance += extra;
    }
    if (row.length) lines.push({ at: place(u, line), chars: row });
    line++;
    at = next;
    while (!forced && at < items.length && isSpace(items[at].ch)) at++;
    // From here on the file already has the same words in the same places.
    const same = items[at]?.from;
    if (
      !restyled &&
      !moved &&
      line < n &&
      same !== undefined &&
      same === starts[line] &&
      at >= headChars + fresh.length
    ) {
      stop = line;
      break;
    }
  }
  const removed = glyphsOf(b.lines.slice(firstLine, stop));
  return { removed, lines };
};
const wordWidth = (items: { ch: string; advance: number }[], from: number) => {
  let w = 0;
  for (let i = from; i < items.length && !isSpace(items[i].ch) && items[i].ch !== "\n"; i++)
    w += items[i].advance;
  return w;
};
