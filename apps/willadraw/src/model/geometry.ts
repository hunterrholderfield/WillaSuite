import {
  angleOf,
  apply,
  boxOf,
  corners,
  det,
  ID,
  invert,
  isOrthogonal,
  mul,
  rotate,
  union,
} from "./matrix";
import { corner, extremes, isSmooth, mapSubs } from "./pathData";
import type {
  Box,
  EllipseNode,
  Leaf,
  Matrix,
  Node,
  PathNode,
  Pt,
  RectNode,
  ShapeNode,
  StarNode,
  Sub,
  TextNode,
} from "./types";
import { isShape } from "./types";

const K = 0.5522847498307936;

const localSubs = (n: RectNode | EllipseNode | StarNode): Sub[] => {
  const { w, h } = n;
  if (n.type === "ellipse") {
    const rx = w / 2,
      ry = h / 2,
      kx = rx * K,
      ky = ry * K;
    const a = (x: number, y: number, dx: number, dy: number) => ({
      x,
      y,
      hi: { x: x - dx, y: y - dy },
      ho: { x: x + dx, y: y + dy },
      smooth: true,
    });
    return [
      {
        closed: true,
        nodes: [a(rx, 0, kx, 0), a(w, ry, 0, ky), a(rx, h, -kx, 0), a(0, ry, 0, -ky)],
      },
    ];
  }
  if (n.type === "rect") {
    const r = Math.min(Math.max(0, n.radius), w / 2, h / 2);
    if (r < 1e-6)
      return [{ closed: true, nodes: [corner(0, 0), corner(w, 0), corner(w, h), corner(0, h)] }];
    const k = r * (1 - K);
    const out = (x: number, y: number, hx: number, hy: number) => ({
      ...corner(x, y),
      ho: { x: hx, y: hy },
    });
    const into = (x: number, y: number, hx: number, hy: number) => ({
      ...corner(x, y),
      hi: { x: hx, y: hy },
    });
    return [
      {
        closed: true,
        nodes: [
          into(r, 0, k, 0),
          out(w - r, 0, w - k, 0),
          into(w, r, w, k),
          out(w, h - r, w, h - k),
          into(w - r, h, w - k, h),
          out(r, h, k, h),
          into(0, h - r, 0, h - k),
          out(0, r, 0, k),
        ],
      },
    ];
  }
  const pts: Pt[] = [];
  const star = n.inner < 0.999,
    count = star ? n.points * 2 : n.points;
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / count,
      r = star && i % 2 ? n.inner : 1;
    pts.push({ x: (w / 2) * (1 + r * Math.cos(a)), y: (h / 2) * (1 + r * Math.sin(a)) });
  }
  return [{ closed: true, nodes: pts.map((p) => corner(p.x, p.y)) }];
};

// Nodes are immutable, so derived geometry can be cached per object.
const subsCache = new WeakMap<Node, Sub[]>();
export const subsOf = (n: ShapeNode): Sub[] => {
  if (n.type === "path") return n.subs;
  let s = subsCache.get(n);
  if (!s) {
    s = mapSubs(localSubs(n), n.m);
    subsCache.set(n, s);
  }
  return s;
};

export const toPath = (n: ShapeNode): PathNode => {
  if (n.type === "path") return n;
  const { id, name, visible, locked, opacity, blend, style } = n;
  return {
    id,
    name,
    visible,
    locked,
    opacity,
    blend,
    style,
    type: "path",
    rule: "nonzero",
    rot: isOrthogonal(n.m) ? angleOf(n.m) : 0,
    subs: subsOf(n).map((s) => ({
      ...s,
      nodes: s.nodes.map((a) => ({ ...a, smooth: isSmooth(a) })),
    })),
  };
};

// ---- text metrics ----
let ctx: CanvasRenderingContext2D | null | undefined;
const context = () => {
  if (ctx === undefined) {
    const real = typeof document !== "undefined" && !/jsdom/i.test(navigator.userAgent);
    ctx = real ? document.createElement("canvas").getContext("2d") : null;
  }
  return ctx;
};
// Quoted, these three would be the names of ordinary fonts that nobody has.
const GENERIC = ["sans-serif", "serif", "monospace"];
export const fontStack = (font: string) =>
  GENERIC.includes(font) ? font : `"${font.replace(/["\\]/g, "")}", system-ui, sans-serif`;
export interface TextLayout {
  lines: string[];
  box: Box;
  baseline: number;
  step: number;
}
const textCache = new WeakMap<Node, TextLayout>();
export const layoutText = (n: TextNode): TextLayout => {
  let t = textCache.get(n);
  if (t) return t;
  const lines = n.text.split("\n"),
    step = n.size * n.leading;
  let asc = 0.93 * n.size,
    desc = 0.24 * n.size;
  let widths = lines.map((l) => l.length * n.size * 0.55);
  const c = context();
  if (c) {
    c.font = `${n.italic ? "italic " : ""}${n.weight} ${n.size}px ${fontStack(n.font)}`;
    const ms = lines.map((l) => c.measureText(l));
    widths = ms.map((m) => m.width);
    if (ms[0].fontBoundingBoxAscent) {
      asc = ms[0].fontBoundingBoxAscent;
      desc = ms[0].fontBoundingBoxDescent;
    }
  }
  const w = Math.max(1, ...widths.map((v, i) => v + n.tracking * lines[i].length));
  const x = n.align === "left" ? 0 : n.align === "center" ? -w / 2 : -w;
  t = {
    lines,
    step,
    baseline: (step - asc - desc) / 2 + asc,
    box: { x, y: 0, w, h: step * lines.length },
  };
  textCache.set(n, t);
  return t;
};

/** The box of a leaf in its own space, for leaves that carry a matrix. */
export const localBox = (n: Exclude<Leaf, PathNode>): Box =>
  n.type === "text" ? layoutText(n).box : { x: 0, y: 0, w: n.w, h: n.h };

const boxCache = new WeakMap<Node, { b: Box | null }>();
export const boundsOf = (n: Node): Box | null => {
  let c = boxCache.get(n);
  if (!c) {
    let b: Box | null;
    if (n.type === "group")
      b = n.clip && n.children[0] ? boundsOf(n.children[0]) : union(n.children.map(boundsOf));
    else if (isShape(n)) b = boxOf(extremes(subsOf(n)));
    else b = boxOf(corners(localBox(n)).map((p) => apply(n.m, p)));
    c = { b };
    boxCache.set(n, c);
  }
  return c.b;
};
export const boundsOfAll = (ns: Node[]) => union(ns.map(boundsOf));

/** Bounds including strokes, used for exports. */
export const visualBounds = (n: Node): Box | null => {
  if (n.type === "group")
    return n.clip ? boundsOf(n) : union(n.children.filter((c) => c.visible).map(visualBounds));
  const b = boundsOf(n);
  if (!b || n.type === "image" || n.style.stroke.type === "none") return b;
  const g = (n.style.strokeWidth / 2) * (n.style.join === "miter" && n.type !== "ellipse" ? 2 : 1);
  return { x: b.x - g, y: b.y - g, w: b.w + 2 * g, h: b.h + 2 * g };
};

/** An oriented box: `box` is measured in the space of the rotation-only matrix `f`. */
export interface Frame {
  f: Matrix;
  box: Box;
}
export const frameOf = (ns: Node[]): Frame | null => {
  if (ns.length === 1 && ns[0].type !== "group") {
    const n = ns[0];
    const angle = n.type === "path" ? n.rot : isOrthogonal(n.m) ? angleOf(n.m) : 0;
    if (Math.abs(angle) > 1e-6) {
      const f = rotate(angle),
        inv = invert(f);
      const box = boxOf(
        isShape(n)
          ? extremes(mapSubs(subsOf(n), inv))
          : corners(localBox(n)).map((p) => apply(mul(inv, n.m), p)),
      );
      return box && { f, box };
    }
  }
  const box = boundsOfAll(ns);
  return box && { f: ID, box };
};

/** Moves scale out of the matrix and into the size, so corner radii survive resizing. */
const settle = <T extends { m: Matrix; w: number; h: number }>(n: T): T => {
  const { m } = n;
  if (!isOrthogonal(m)) return n;
  const sx = Math.hypot(m[0], m[1]),
    sy = Math.hypot(m[2], m[3]);
  if (sx < 1e-9 || sy < 1e-9 || (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9)) return n;
  return {
    ...n,
    w: n.w * sx,
    h: n.h * sy,
    m: [m[0] / sx, m[1] / sx, m[2] / sy, m[3] / sy, m[4], m[5]],
  };
};

export const transformNode = <T extends Node>(node: T, t: Matrix): T => {
  const go = (n: Node): Node => {
    switch (n.type) {
      case "group":
        return { ...n, children: n.children.map(go) };
      case "path": {
        const turned = mul(t, rotate(n.rot));
        let rot = isOrthogonal(turned) ? angleOf(turned) : 0;
        // A mirrored box looks the same from either side, so keep its angle small.
        if (det(t) < 0) rot = ((rot + 270) % 180) - 90;
        return { ...n, subs: mapSubs(n.subs, t), rot: Math.abs(rot) < 1e-6 ? 0 : rot };
      }
      case "text":
        return { ...n, m: mul(t, n.m) };
      default:
        return settle({ ...n, m: mul(t, n.m) });
    }
  };
  return go(node) as T;
};
