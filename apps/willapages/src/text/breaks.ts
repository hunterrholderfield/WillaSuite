/**
 * Chooses where the lines of a paragraph end by comparing all ways to set it, instead of filling
 * one line after another. The penalties follow the method of Knuth and Plass.
 */
import type { Break, Prep } from "./prepare";

/** One line, or a gap that nothing fits in when `br` is null. */
export interface Fit {
  s: number;
  br: Break | null;
}
export interface Room {
  /** Width of a line, or null when there is no room for more lines. */
  width: (line: number) => number | null;
  /** From this line on all lines are equally wide. */
  even: number;
  /** The narrowest a line can be. Words wider than this may have to be broken anywhere. */
  least: number;
}

interface Node {
  /** Index in the list of breaks, or -1 for the start. */
  at: number;
  cost: number;
  ratio: number;
  hyphen: boolean;
  prev: Node | null;
  /** The line is an empty gap. */
  gap: boolean;
}

const EPS = 0.001;
const GAP = 4e5;

/** Adds places inside words that are wider than a line. */
const withCuts = (p: Prep, a: number, list: Break[], least: number): (Break & { cut?: true })[] => {
  const out: (Break & { cut?: true })[] = [];
  let s = a;
  for (const b of list) {
    if (p.w[b.trim] - p.w[s] + b.hyphen > least)
      for (let i = s + 1; i < b.trim; i++) {
        const c = p.text.charCodeAt(i);
        if ((c >= 0xdc00 && c <= 0xdfff) || (c >= 0x300 && c <= 0x36f)) continue;
        out.push({ end: i, trim: i, next: i, hyphen: 0, penalty: 0, cut: true });
      }
    out.push(b);
    s = b.next;
  }
  return out;
};

/** The breaks of a stretch between two forced line ends. `b` is where its text ends. */
const breaksIn = (p: Prep, a: number, b: number, next: number): Break[] => {
  const list = p.breaks;
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].end <= a) lo = mid + 1;
    else hi = mid;
  }
  const out: Break[] = [];
  for (let i = lo; i < list.length && list[i].end < b && list[i].next <= b; i++) out.push(list[i]);
  let trim = b;
  while (trim > a && p.text[trim - 1] === " ") trim--;
  out.push({ end: b, trim, next, hyphen: 0, penalty: 0 });
  return out;
};

export const fitLines = (
  p: Prep,
  a: number,
  b: number,
  next: number,
  room: Room,
  justify: boolean,
): Fit[] => {
  const list = withCuts(p, a, breaksIn(p, a, b, next), room.least);
  const last = list.length - 1;
  const { w, grow, shrink } = p;
  const em = p.looks[p.lookAt[a]].c.size;

  const extend = (
    from: Node,
    W: number,
    loose: boolean,
    reach: (at: number, cost: number, ratio: number, hyphen: boolean, gap: boolean) => void,
  ) => {
    const s = from.at < 0 ? a : list[from.at].next;
    let any = false,
      cut = -1;
    for (let j = from.at + 1; j <= last; j++) {
      const br = list[j],
        end = Math.max(s, br.trim);
      const wide = w[end] - w[s];
      const less = justify ? shrink[end] - shrink[s] : 0;
      if (wide - less > W + EPS) break;
      if (br.cut) {
        cut = j;
        continue;
      }
      const slack = W - wide - br.hyphen;
      if (slack < -less - EPS) continue;
      any = true;
      let bad: number, ratio: number;
      if (justify) {
        const more = grow[end] - grow[s];
        // A single word is not stretched. In a small gap beside a picture that is fine, but it
        // gets worse with the space it leaves, and is worse than two words far apart.
        if (slack < 0) ratio = slack / Math.max(less, EPS);
        else
          ratio = more
            ? Math.min(slack / more, 5 + (slack / more) * 0.2)
            : Math.min((slack / em) * 1.2, 5 + (slack / em) * 0.4);
        if (j === last && ratio > 0) ratio = 0;
        bad = ratio <= 1 ? 100 * Math.abs(ratio) ** 3 : 100 + 300 * (ratio - 1);
      } else {
        ratio = j === last ? 0 : slack / (W * 0.22);
        bad = 100 * ratio * ratio;
      }
      const hyphen = br.hyphen > 0;
      let cost = (1 + bad + br.penalty * (hyphen && !justify ? 2 : 1)) ** 2;
      if (from.hyphen && (hyphen || j === last)) cost += 6000;
      if (justify && Math.abs(ratio - from.ratio) > 1) cost += 3000;
      // A last line with only a bit of a word looks like a mistake.
      if (j === last && from.at >= 0 && wide < W * 0.12) cost += 4000;
      reach(j, from.cost + cost, ratio, hyphen, false);
    }
    if (any) return;
    if (cut < 0 && !loose) cut = from.at + 1;
    if (cut >= 0) reach(cut, from.cost + GAP * 4, 0, false, false);
    if (loose) reach(from.at, from.cost + GAP, 0, false, true);
  };

  let layer: Node[] = [{ at: -1, cost: 0, ratio: 0, hyphen: false, prev: null, gap: false }];
  let done: Node | null = null;
  let known = 1;
  for (let l = 0; l < room.even && layer.length; l++) {
    const W = room.width(l);
    if (W === null) {
      // No more room. What fits is what matters now: take the way that got furthest.
      const far = layer.reduce((x, y) =>
        y.at > x.at || (y.at === x.at && y.cost < x.cost) ? y : x,
      );
      if (!done) done = far;
      layer = [];
      break;
    }
    known = W;
    const reached = new Map<number, Node>();
    for (const from of layer)
      extend(from, W, true, (at, cost, ratio, hyphen, gap) => {
        const old = reached.get(at);
        if (!old || cost < old.cost) reached.set(at, { at, cost, ratio, hyphen, prev: from, gap });
      });
    const end = reached.get(last);
    if (end && (!done || end.cost < done.cost)) done = end;
    reached.delete(last);
    const limit = done?.cost ?? Number.POSITIVE_INFINITY;
    layer = [...reached.values()].filter((x) => x.cost < limit);
    if (layer.length > 60) layer = layer.sort((x, y) => x.cost - y.cost).slice(0, 60);
  }
  if (layer.length) {
    const W = room.width(room.even) ?? known;
    const best = new Array<Node | undefined>(list.length + 1);
    for (const x of layer) {
      const old = best[x.at + 1];
      if (!old || x.cost < old.cost) best[x.at + 1] = x;
    }
    for (let i = 0; i < list.length; i++) {
      const from = best[i];
      if (from)
        extend(from, W, false, (at, cost, ratio, hyphen, gap) => {
          const old = best[at + 1];
          if (!old || cost < old.cost) best[at + 1] = { at, cost, ratio, hyphen, prev: from, gap };
        });
    }
    const end = best[list.length];
    if (end && (!done || end.cost < done.cost)) done = end;
  }

  const out: Fit[] = [];
  for (let x = done; x?.prev; x = x.prev) {
    const s = x.prev.at < 0 ? a : list[x.prev.at].next;
    out.push({ s, br: x.gap ? null : list[x.at] });
  }
  return out.reverse();
};

/** Fills line after line. For text with tabs, where the width depends on where the line starts. */
export const fillLines = (
  p: Prep,
  a: number,
  b: number,
  next: number,
  room: Room,
  widthOf: (line: number, s: number, end: number) => number,
): Fit[] => {
  const list = withCuts(p, a, breaksIn(p, a, b, next), room.least);
  const out: Fit[] = [];
  let at = -1;
  for (let l = 0; at < list.length - 1 && l < 20000; l++) {
    const W = room.width(l);
    if (W === null) break;
    const s = at < 0 ? a : list[at].next;
    let best = -1,
      cut = -1;
    for (let j = at + 1; j < list.length; j++) {
      const br = list[j];
      if (widthOf(l, s, Math.max(s, br.trim)) + br.hyphen > W + EPS) {
        if (w0(p, s, br.trim) > W) break;
        continue;
      }
      if (br.cut) cut = j;
      else best = j;
    }
    if (best < 0) best = cut;
    if (best < 0 && l < room.even && W < room.least * 3) {
      out.push({ s, br: null });
      continue;
    }
    if (best < 0) best = at + 1;
    out.push({ s, br: list[best] });
    at = best;
  }
  return out;
};
const w0 = (p: Prep, s: number, e: number) => p.w[Math.max(s, e)] - p.w[s];
