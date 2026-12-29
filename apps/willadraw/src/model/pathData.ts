import { apply } from "./matrix";
import type { Anchor, Matrix, Pt, Sub } from "./types";

export const num = (v: number) => String(+v.toFixed(3) || 0);
export const corner = (x: number, y: number): Anchor => ({
  x,
  y,
  hi: null,
  ho: null,
  smooth: false,
});

/** The segments of a subpath, as [start, end] anchor indexes. */
export const segments = (s: Sub): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < s.nodes.length; i++) out.push([i, i + 1]);
  if (s.closed && s.nodes.length > 1) out.push([s.nodes.length - 1, 0]);
  return out;
};

export const toPathData = (subs: Sub[]): string => {
  let d = "";
  for (const s of subs) {
    if (!s.nodes.length) continue;
    const p = s.nodes[0];
    d += `M${num(p.x)} ${num(p.y)}`;
    for (const [i, j] of segments(s)) {
      const a = s.nodes[i],
        b = s.nodes[j];
      if (!a.ho && !b.hi) {
        if (j !== 0) d += `L${num(b.x)} ${num(b.y)}`;
      } else {
        const c1 = a.ho ?? a,
          c2 = b.hi ?? b;
        d += `C${num(c1.x)} ${num(c1.y)} ${num(c2.x)} ${num(c2.y)} ${num(b.x)} ${num(b.y)}`;
      }
    }
    if (s.closed) d += "Z";
  }
  return d;
};

export const mapSubs = (subs: Sub[], m: Matrix): Sub[] =>
  subs.map((s) => ({
    ...s,
    nodes: s.nodes.map((n) => ({
      ...apply(m, n),
      hi: n.hi && apply(m, n.hi),
      ho: n.ho && apply(m, n.ho),
      smooth: n.smooth,
    })),
  }));

export const reverseSub = (s: Sub): Sub => ({
  ...s,
  nodes: [...s.nodes].reverse().map((n) => ({ ...n, hi: n.ho, ho: n.hi })),
});

/** An SVG elliptical arc as cubic segments: each entry is [c1, c2, end]. */
export const arcToCubics = (
  p0: Pt,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  large: boolean,
  sweep: boolean,
  p1: Pt,
): [Pt, Pt, Pt][] => {
  let rx = Math.abs(rxIn),
    ry = Math.abs(ryIn);
  if (p0.x === p1.x && p0.y === p1.y) return [];
  if (!rx || !ry) return [[p0, p1, p1]];
  const phi = (phiDeg * Math.PI) / 180,
    cos = Math.cos(phi),
    sin = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2,
    dy = (p0.y - p1.y) / 2;
  const x = cos * dx + sin * dy,
    y = -sin * dx + cos * dy;
  const over = (x * x) / (rx * rx) + (y * y) / (ry * ry);
  if (over > 1) {
    rx *= Math.sqrt(over);
    ry *= Math.sqrt(over);
  }
  const denom = rx * rx * y * y + ry * ry * x * x;
  const k =
    (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - denom) / denom));
  const cx1 = (k * rx * y) / ry,
    cy1 = (-k * ry * x) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p1.x) / 2,
    cy = sin * cx1 + cos * cy1 + (p0.y + p1.y) / 2;
  const t0 = Math.atan2((y - cy1) / ry, (x - cx1) / rx);
  let dt = Math.atan2((-y - cy1) / ry, (-x - cx1) / rx) - t0;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / n,
    h = (4 / 3) * Math.tan(step / 4);
  const at = (ux: number, uy: number): Pt => ({
    x: cx + cos * rx * ux - sin * ry * uy,
    y: cy + sin * rx * ux + cos * ry * uy,
  });
  const out: [Pt, Pt, Pt][] = [];
  for (let i = 0; i < n; i++) {
    const a = t0 + i * step,
      b = a + step;
    out.push([
      at(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)),
      at(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)),
      i === n - 1 ? p1 : at(Math.cos(b), Math.sin(b)),
    ]);
  }
  return out;
};

const near = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
const mirror = (p: Pt, c: Pt): Pt => ({ x: 2 * c.x - p.x, y: 2 * c.y - p.y });
const mix = (a: Pt, b: Pt, t: number): Pt => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

/** Closes a subpath, folding a final anchor that sits on the first one into it. */
export const closeSub = (s: Sub) => {
  s.closed = true;
  const first = s.nodes[0],
    last = s.nodes[s.nodes.length - 1];
  if (s.nodes.length > 2 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-4) {
    first.hi = last.hi;
    s.nodes.pop();
  }
};

export const isSmooth = (n: Anchor): boolean => {
  if (!n.hi || !n.ho) return false;
  const ax = n.x - n.hi.x,
    ay = n.y - n.hi.y,
    bx = n.ho.x - n.x,
    by = n.ho.y - n.y;
  const len = Math.hypot(ax, ay) * Math.hypot(bx, by);
  return len > 1e-9 && ax * bx + ay * by > 0 && Math.abs(ax * by - ay * bx) / len < 0.01;
};

const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const NUMBER = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iy;
const FLAG = /[\s,]*([01])/y;
const LETTER = /[\s,]*([a-zA-Z])/y;

/** Parses SVG path data. Like browsers do, it keeps everything up to the first error. */
export const parsePathData = (d: string): Sub[] => {
  const subs: Sub[] = [];
  let sub: Sub | null = null;
  let cur: Pt = { x: 0, y: 0 },
    start = cur;
  let ctrl: Pt | null = null,
    prev = "";
  let at = 0,
    cmd = "";

  const read = (re: RegExp): string | null => {
    re.lastIndex = at;
    const m = re.exec(d);
    if (!m) return null;
    at = re.lastIndex;
    return m[1];
  };
  const open = (): Sub => {
    if (!sub) {
      sub = { closed: false, nodes: [corner(cur.x, cur.y)] };
      subs.push(sub);
    }
    return sub;
  };
  const line = (p: Pt) => {
    open().nodes.push(corner(p.x, p.y));
    cur = p;
  };
  const curve = (c1: Pt, c2: Pt, p: Pt) => {
    const s = open(),
      last = s.nodes[s.nodes.length - 1];
    last.ho = near(c1, last) ? null : c1;
    s.nodes.push({ x: p.x, y: p.y, hi: near(c2, p) ? null : c2, ho: null, smooth: false });
    cur = p;
  };

  while (at < d.length) {
    const letter = read(LETTER);
    if (letter) cmd = letter;
    else if (!cmd || cmd.toUpperCase() === "Z") break;
    const up = cmd.toUpperCase(),
      rel = cmd !== up;
    if (!(up in ARGS) || (!subs.length && up !== "M")) break;
    const a: number[] = [];
    for (let i = 0; i < ARGS[up]; i++) {
      const v = read(up === "A" && (i === 3 || i === 4) ? FLAG : NUMBER);
      if (v === null) break;
      a.push(+v);
    }
    if (a.length < ARGS[up]) break;
    const o = rel ? cur : { x: 0, y: 0 };
    const pt = (i: number): Pt => ({ x: a[i] + o.x, y: a[i + 1] + o.y });
    let nextCtrl: Pt | null = null;
    switch (up) {
      case "M":
        cur = start = pt(0);
        sub = null;
        open();
        cmd = rel ? "l" : "L";
        break;
      case "L":
        line(pt(0));
        break;
      case "H":
        line({ x: a[0] + o.x, y: cur.y });
        break;
      case "V":
        line({ x: cur.x, y: a[0] + o.y });
        break;
      case "C":
        nextCtrl = pt(2);
        curve(pt(0), nextCtrl, pt(4));
        break;
      case "S": {
        const c1 = ctrl && "CS".includes(prev) ? mirror(ctrl, cur) : cur;
        nextCtrl = pt(0);
        curve(c1, nextCtrl, pt(2));
        break;
      }
      case "Q":
      case "T": {
        const q: Pt = up === "Q" ? pt(0) : ctrl && "QT".includes(prev) ? mirror(ctrl, cur) : cur;
        const p = up === "Q" ? pt(2) : pt(0);
        curve(mix(cur, q, 2 / 3), mix(p, q, 2 / 3), p);
        nextCtrl = q;
        break;
      }
      case "A": {
        const p = pt(5);
        for (const [c1, c2, e] of arcToCubics(cur, a[0], a[1], a[2], !!a[3], !!a[4], p))
          curve(c1, c2, e);
        cur = p;
        break;
      }
      case "Z":
        if (sub) closeSub(sub);
        sub = null;
        cur = start;
        break;
    }
    ctrl = nextCtrl;
    prev = up;
  }
  for (const s of subs) for (const n of s.nodes) n.smooth = isSmooth(n);
  return subs.filter((s) => s.nodes.length > 1);
};

export const cubicAt = (a: Pt, b: Pt, c: Pt, d: Pt, t: number): Pt => {
  const u = 1 - t,
    w0 = u * u * u,
    w1 = 3 * u * u * t,
    w2 = 3 * u * t * t,
    w3 = t * t * t;
  return {
    x: w0 * a.x + w1 * b.x + w2 * c.x + w3 * d.x,
    y: w0 * a.y + w1 * b.y + w2 * c.y + w3 * d.y,
  };
};
const cubic = (s: Sub, i: number, j: number): [Pt, Pt, Pt, Pt] => {
  const a = s.nodes[i],
    b = s.nodes[j];
  return [a, a.ho ?? a, b.hi ?? b, b];
};

/** Points whose bounding box is the exact box of the curve. */
export const extremes = (subs: Sub[]): Pt[] => {
  const out: Pt[] = [];
  for (const s of subs) {
    out.push(...s.nodes);
    for (const [i, j] of segments(s)) {
      if (!s.nodes[i].ho && !s.nodes[j].hi) continue;
      const [a, b, c, d] = cubic(s, i, j);
      for (const k of ["x", "y"] as const) {
        const A = -a[k] + 3 * b[k] - 3 * c[k] + d[k],
          B = 2 * (a[k] - 2 * b[k] + c[k]),
          C = b[k] - a[k];
        const ts: number[] = [];
        if (Math.abs(A) < 1e-9) {
          if (Math.abs(B) > 1e-9) ts.push(-C / B);
        } else {
          const D = B * B - 4 * A * C;
          if (D >= 0) ts.push((-B + Math.sqrt(D)) / (2 * A), (-B - Math.sqrt(D)) / (2 * A));
        }
        for (const t of ts) if (t > 0 && t < 1) out.push(cubicAt(a, b, c, d, t));
      }
    }
  }
  return out;
};

export interface Nearest {
  sub: number;
  seg: number;
  t: number;
  p: Pt;
  d: number;
}
export const nearestOn = (subs: Sub[], p: Pt): Nearest | null => {
  let best: Nearest | null = null;
  subs.forEach((s, si) => {
    segments(s).forEach(([i, j], k) => {
      const c = cubic(s, i, j);
      let bt = 0,
        bd = Infinity,
        bp: Pt = c[0];
      const test = (t: number) => {
        const q = cubicAt(...c, t),
          d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < bd) {
          bd = d;
          bt = t;
          bp = q;
        }
      };
      for (let n = 0; n <= 24; n++) test(n / 24);
      for (let step = 1 / 48; step > 1e-4; step /= 2) {
        const t = bt;
        test(Math.max(0, t - step));
        test(Math.min(1, t + step));
      }
      if (!best || bd < best.d) best = { sub: si, seg: k, t: bt, p: bp, d: bd };
    });
  });
  return best;
};

/** Adds an anchor on a segment without changing the outline. */
export const insertAnchor = (s: Sub, segIndex: number, t: number): Sub => {
  const [i, j] = segments(s)[segIndex];
  const nodes = s.nodes.map((n) => ({ ...n }));
  const a = nodes[i],
    b = nodes[j];
  let fresh: Anchor;
  if (!a.ho && !b.hi) {
    const p = mix(a, b, t);
    fresh = corner(p.x, p.y);
  } else {
    const c1 = a.ho ?? a,
      c2 = b.hi ?? b;
    const ab = mix(a, c1, t),
      bc = mix(c1, c2, t),
      cd = mix(c2, b, t);
    const abc = mix(ab, bc, t),
      bcd = mix(bc, cd, t),
      p = mix(abc, bcd, t);
    a.ho = ab;
    b.hi = cd;
    fresh = { x: p.x, y: p.y, hi: abc, ho: bcd, smooth: true };
  }
  nodes.splice(i + 1, 0, fresh);
  return { ...s, nodes };
};
