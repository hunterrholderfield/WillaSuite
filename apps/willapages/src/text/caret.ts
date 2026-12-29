/** Places in laid out text: from a character to a point and back, and moving between them. */
import { locate, paraLength, paraStart, paraText } from "../model/story";
import type { Doc, Id, Story } from "../model/types";
import type { FrameLayout, Line, StoryLayout } from "./types";

const flat = new WeakMap<StoryLayout, { line: Line; frame: FrameLayout }[]>();
const linesOf = (layout: StoryLayout) => {
  let all = flat.get(layout);
  if (!all) {
    all = layout.frames.flatMap((frame) => frame.lines.map((line) => ({ line, frame })));
    flat.set(layout, all);
  }
  return all;
};
/** Index of the line that shows a place, or -1 when it is in text that does not fit. */
const lineAt = (layout: StoryLayout, at: number): number => {
  const all = linesOf(layout);
  let lo = 0,
    hi = all.length - 1,
    found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid].line.start <= at) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return -1;
  const { line } = all[found];
  return at < line.next || at === line.end ? (hidden(layout, at) ? -1 : found) : -1;
};
/** The first character that does not fit has no caret, even where the line before it ends. */
const hidden = (layout: StoryLayout, at: number) => layout.overset !== null && at >= layout.overset;

const xAt = (line: Line, at: number) =>
  line.xs[Math.max(0, Math.min(line.xs.length - 1, at - line.start))];

export const caretAt = (
  layout: StoryLayout,
  at: number,
): { key: string; x: number; top: number; bottom: number } | null => {
  const i = lineAt(layout, at);
  if (i < 0) return null;
  const { line, frame } = linesOf(layout)[i];
  return { key: frame.key, x: xAt(line, at), top: line.top, bottom: line.bottom };
};

/* ---------- characters and words ---------- */

const graphemes =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;
/** Places in a text where a caret can stand, so that letters stay with their accents. */
const stops = (text: string): number[] => {
  const out = [0];
  if (graphemes) for (const g of graphemes.segment(text)) out.push(g.index + g.segment.length);
  else for (const ch of text) out.push(out[out.length - 1] + ch.length);
  return out;
};
/** Accents, joiners, emoji and scripts that build letters from several characters. */
const JOINS =
  /[\p{M}\p{Cs}\p{Cf}\u1100-\u11FF]|[^\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}]/u;
const step = (text: string, o: number, dir: -1 | 1): number => {
  const near = text.slice(Math.max(0, o - 1), o + 2);
  if (!JOINS.test(near)) return Math.max(0, Math.min(text.length, o + dir));
  const all = stops(text);
  if (dir > 0) return all.find((s) => s > o) ?? text.length;
  return all.findLast((s) => s < o) ?? 0;
};
const kind = (ch: string) => (/[\p{L}\p{N}\p{M}_]/u.test(ch) ? 1 : /\s/.test(ch) ? 0 : 2);
const kindAt = (text: string, i: number) => {
  // An apostrophe or soft hyphen inside a word belongs to it.
  if (
    /['\u2019\u00AD]/.test(text[i] ?? "") &&
    kind(text[i - 1] ?? " ") === 1 &&
    kind(text[i + 1] ?? " ") === 1
  )
    return 1;
  const code = text.codePointAt(i) ?? 32;
  if (code >= 0xdc00 && code <= 0xdfff && i > 0)
    return kind(String.fromCodePoint(text.codePointAt(i - 1) as number));
  return kind(String.fromCodePoint(code));
};

export const wordAt = (story: Story, at: number): [number, number] => {
  const { p, o } = locate(story, at),
    text = paraText(story.paras[p]),
    base = paraStart(story, p);
  if (!text) return [base, base];
  let i = Math.min(o, text.length - 1);
  // Between a word and what follows it, the word is meant.
  if (i > 0 && kindAt(text, i) !== 1 && kindAt(text, i - 1) === 1) i--;
  const k = kindAt(text, i);
  let a = i,
    b = i + 1;
  while (a > 0 && kindAt(text, a - 1) === k) a--;
  while (b < text.length && kindAt(text, b) === k) b++;
  return [base + a, base + b];
};
export const paraAt = (story: Story, at: number): [number, number] => {
  const { p } = locate(story, at),
    start = paraStart(story, p);
  return [start, start + paraLength(story.paras[p])];
};

/* ---------- points ---------- */

/** The place in a line nearest to a horizontal position. */
const nearestIn = (line: Line, x: number): number => {
  const { xs } = line;
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
  return line.start + best;
};
const beyond = (v: number, a: number, b: number) => (v < a ? a - v : v > b ? v - b : 0);

export const hitTest = (layout: StoryLayout, key: string, x: number, y: number): number => {
  const frame = layout.frames.find((f) => f.key === key);
  if (!frame?.lines.length) {
    // An empty frame stands for the end of the text before it, or the start of the story.
    const index = layout.frames.findIndex((f) => f.key === key);
    for (let i = index - 1; i >= 0; i--) {
      const last = layout.frames[i].lines.at(-1);
      if (last) return last.end;
    }
    return 0;
  }
  let column = frame.lines[0].column,
    low = Number.POSITIVE_INFINITY;
  for (const line of frame.lines) {
    const c = frame.columns[line.column];
    const d = beyond(x, c.x, c.x + c.w);
    if (d < low) {
      low = d;
      column = line.column;
    }
  }
  let best = frame.lines[0],
    dy = Number.POSITIVE_INFINITY,
    dx = Number.POSITIVE_INFINITY;
  for (const line of frame.lines) {
    if (line.column !== column) continue;
    const v = beyond(y, line.top, line.bottom),
      h = beyond(x, line.x, line.x + line.w);
    if (v < dy - 0.01 || (v < dy + 0.01 && h < dx)) {
      dy = v;
      dx = h;
      best = line;
    }
  }
  return nearestIn(best, x);
};

export const selectionRects = (
  layout: StoryLayout,
  from: number,
  to: number,
): { key: string; x: number; y: number; w: number; h: number }[] => {
  const a = Math.min(from, to),
    b = Math.max(from, to);
  const out: { key: string; x: number; y: number; w: number; h: number }[] = [];
  if (a === b) return out;
  for (const { line, frame } of linesOf(layout)) {
    if (line.next <= a || line.start >= b) continue;
    const x = xAt(line, a);
    // The end of a paragraph shows as a bit of extra width, so that empty ones can be seen.
    const ends = line.next > line.end && line.next <= b && a <= line.end;
    const w = xAt(line, b) - x + (ends ? (line.bottom - line.top) * 0.25 : 0);
    if (w > 0) out.push({ key: frame.key, x, y: line.top, w, h: line.bottom - line.top });
  }
  return out;
};

/* ---------- moving ---------- */

type How =
  | "left"
  | "right"
  | "up"
  | "down"
  | "wordLeft"
  | "wordRight"
  | "lineStart"
  | "lineEnd"
  | "start"
  | "end";

/**
 * Moves a caret. `goalX` is the horizontal position that up and down try to keep, measured from
 * the left of the column. Pass back what the last call returned.
 */
export const moveCaret = (
  doc: Doc,
  layout: StoryLayout,
  at: number,
  how: How,
  goalX?: number,
): { at: number; goalX?: number } => {
  const story = doc.stories[layout.story as Id];
  if (!story) return { at: 0 };
  const { p, o } = locate(story, at),
    base = at - o,
    text = paraText(story.paras[p]),
    more = p < story.paras.length - 1;
  const end = () => paraStart(story, story.paras.length) - 1;
  const all = linesOf(layout);

  switch (how) {
    case "start":
      return { at: 0 };
    case "end":
      return { at: end() };
    case "left":
      return { at: o > 0 ? base + step(text, o, -1) : Math.max(0, at - 1) };
    case "right":
      return { at: o < text.length ? base + step(text, o, 1) : more ? at + 1 : at };
    case "wordLeft": {
      if (!o) return { at: Math.max(0, at - 1) };
      let i = o;
      while (i > 0 && kindAt(text, i - 1) === 0) i--;
      const k = i > 0 ? kindAt(text, i - 1) : 0;
      while (i > 0 && k && kindAt(text, i - 1) === k) i--;
      return { at: base + i };
    }
    case "wordRight": {
      if (o >= text.length) return { at: more ? at + 1 : at };
      let i = o;
      const k = kindAt(text, i);
      while (i < text.length && k && kindAt(text, i) === k) i++;
      while (i < text.length && kindAt(text, i) === 0) i++;
      return { at: base + i };
    }
  }

  const i = lineAt(layout, at);
  if (i < 0) {
    // In text that does not fit there are no lines to move by, only the way back up.
    const last = all.at(-1);
    if (how === "up" && last)
      return { at: nearestIn(last.line, last.line.x + (goalX ?? 0)), goalX };
    if (how === "lineStart") return { at: base };
    if (how === "lineEnd") return { at: base + text.length };
    return { at, goalX };
  }
  const { line, frame } = all[i];
  if (how === "lineStart") return { at: line.start };
  if (how === "lineEnd") {
    // Where a word runs on in the next line, its end belongs to that line. Stop before it.
    if (line.end === line.next || hidden(layout, line.end))
      return { at: Math.max(line.start, base + step(text, line.end - base, -1)) };
    return { at: line.end };
  }

  const left = frame.columns[line.column]?.x ?? 0;
  const goal = goalX ?? xAt(line, at) - left;
  const sameRow = (a: number, b: number) =>
    all[a].frame === all[b].frame &&
    all[a].line.column === all[b].line.column &&
    Math.abs(all[a].line.y - all[b].line.y) < 0.01;
  const dir = how === "up" ? -1 : 1;
  let j = i + dir;
  while (j >= 0 && j < all.length && sameRow(i, j)) j += dir;
  if (j < 0) return { at: 0, goalX: goal };
  if (j >= all.length) return { at: layout.overset === null ? end() : at, goalX: goal };
  // Around a picture a row has several lines. Take the one closest to the goal.
  let best = j,
    low = Number.POSITIVE_INFINITY;
  const x = goal + (all[j].frame.columns[all[j].line.column]?.x ?? 0);
  for (let k = j; k >= 0 && k < all.length && sameRow(j, k); k += dir) {
    const d = beyond(x, all[k].line.x, all[k].line.x + all[k].line.w);
    if (d < low) {
      low = d;
      best = k;
    }
  }
  const to = all[best].line;
  let next = nearestIn(to, x);
  // The end of a line that a word runs over would show on the line after it.
  if (next === to.next && next > to.start) next--;
  if (hidden(layout, next)) next = Math.max(to.start, next - 1);
  return { at: next, goalX: goal };
};
