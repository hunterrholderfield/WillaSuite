import type {
  Anchor,
  Artboard,
  Blend,
  Doc,
  GroupNode,
  Matrix,
  Node,
  Paint,
  Pt,
  Style,
  Sub,
} from "../model/types";
import { BLEND_MODES, DEFAULT_SWATCHES, NONE, newDoc, newId, newLayer } from "../model/types";

export const FILE_EXT = "willadraw";
export const serialize = (doc: Doc) => JSON.stringify({ app: "WillaDraw", ...doc });

/** Only images stored inside the file are drawn, so opening a file never contacts a server. */
export const isSafeImage = (href: unknown): href is string =>
  typeof href === "string" && /^data:image\/(png|jpe?g|gif|webp|bmp|avif)[;,]/i.test(href);

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const n = (v: unknown, or: number, min = -1e7, max = 1e7) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or;
const str = (v: unknown, or: string) => (typeof v === "string" ? v : or);
const one = <T extends string>(v: unknown, of: readonly T[], or: T): T =>
  of.includes(v as T) ? (v as T) : or;
const color = (v: unknown, or: string) =>
  typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : or;
const pt = (v: unknown, or: Pt): Pt => ({ x: n(obj(v).x, or.x), y: n(obj(v).y, or.y) });

const paint = (v: unknown): Paint => {
  const p = obj(v);
  if (p.type === "solid")
    return { type: "solid", color: color(p.color, "#000000"), alpha: n(p.alpha, 1, 0, 1) };
  if (p.type === "linear" || p.type === "radial") {
    const stops = list(p.stops)
      .map(obj)
      .map((s) => ({
        offset: n(s.offset, 0, 0, 1),
        color: color(s.color, "#000000"),
        alpha: n(s.alpha, 1, 0, 1),
      }));
    if (stops.length > 1)
      return {
        type: p.type,
        from: pt(p.from, { x: 0, y: 0.5 }),
        to: pt(p.to, { x: 1, y: 0.5 }),
        stops,
      };
  }
  return NONE;
};
const style = (v: unknown): Style => {
  const s = obj(v);
  return {
    fill: paint(s.fill),
    stroke: paint(s.stroke),
    strokeWidth: n(s.strokeWidth, 1, 0, 1e5),
    cap: one(s.cap, ["butt", "round", "square"], "butt"),
    join: one(s.join, ["miter", "round", "bevel"], "miter"),
    dash: list(s.dash).map((d) => n(d, 0, 0)),
  };
};
const sub = (v: unknown): Sub => ({
  closed: obj(v).closed === true,
  nodes: list(obj(v).nodes)
    .map(obj)
    .map((a): Anchor => {
      const p = pt(a, { x: 0, y: 0 });
      return {
        ...p,
        hi: a.hi ? pt(a.hi, p) : null,
        ho: a.ho ? pt(a.ho, p) : null,
        smooth: a.smooth === true,
      };
    }),
});

/** Reads a saved file. Damaged values fall back to safe ones, so a bad file cannot break the editor. */
export const deserialize = (text: string): Doc => {
  let raw: Raw;
  try {
    raw = obj(JSON.parse(text));
  } catch {
    throw new Error("This file is damaged or is not a WillaDraw file.");
  }
  if (raw.app !== "WillaDraw" || !Array.isArray(raw.layers))
    throw new Error("This is not a WillaDraw file.");
  if (typeof raw.version === "number" && raw.version > 1)
    throw new Error("This file was made with a newer version of WillaDraw.");

  const seen = new Set<string>();
  const id = (v: unknown) => {
    const s = typeof v === "string" && /^[\w-]{1,64}$/.test(v) && !seen.has(v) ? v : newId();
    seen.add(s);
    return s;
  };
  const node = (v: unknown, depth: number): Node[] => {
    const r = obj(v);
    if (depth > 500) return [];
    const head = {
      id: id(r.id),
      name: str(r.name, "Object"),
      visible: r.visible !== false,
      locked: r.locked === true,
      opacity: n(r.opacity, 1, 0, 1),
      blend: one<Blend>(r.blend, BLEND_MODES, "normal"),
    };
    const boxed = () => {
      const m = list(r.m);
      return {
        m: [1, 0, 0, 1, 0, 0].map((d, i) => n(m[i], d)) as Matrix,
        w: n(r.w, 1, 0),
        h: n(r.h, 1, 0),
      };
    };
    switch (r.type) {
      case "group":
        return [
          {
            ...head,
            type: "group",
            clip: r.clip === true,
            children: list(r.children).flatMap((c) => node(c, depth + 1)),
          },
        ];
      case "path": {
        const subs = list(r.subs)
          .map(sub)
          .filter((s) => s.nodes.length);
        return subs.length
          ? [
              {
                ...head,
                type: "path",
                subs,
                rule: one(r.rule, ["nonzero", "evenodd"], "nonzero"),
                rot: n(r.rot, 0),
                style: style(r.style),
              },
            ]
          : [];
      }
      case "rect":
        return [
          { ...head, ...boxed(), type: "rect", radius: n(r.radius, 0, 0), style: style(r.style) },
        ];
      case "ellipse":
        return [{ ...head, ...boxed(), type: "ellipse", style: style(r.style) }];
      case "star":
        return [
          {
            ...head,
            ...boxed(),
            type: "star",
            points: Math.round(n(r.points, 5, 3, 200)),
            inner: n(r.inner, 0.5, 0.01, 1),
            style: style(r.style),
          },
        ];
      case "image":
        return isSafeImage(r.href) ? [{ ...head, ...boxed(), type: "image", href: r.href }] : [];
      case "text":
        return [
          {
            ...head,
            type: "text",
            m: boxed().m,
            text: str(r.text, ""),
            font: str(r.font, "sans-serif"),
            size: n(r.size, 16, 0.1, 1e4),
            weight: n(r.weight, 400, 1, 1000),
            italic: r.italic === true,
            align: one(r.align, ["left", "center", "right"], "left"),
            leading: n(r.leading, 1.25, 0.1, 20),
            tracking: n(r.tracking, 0, -1e3, 1e4),
            style: style(r.style),
          },
        ];
      default:
        return [];
    }
  };
  const layers = raw.layers
    .flatMap((l) => node(l, 0))
    .filter((l): l is GroupNode => l.type === "group");
  const artboards = list(raw.artboards)
    .map(obj)
    .map(
      (a): Artboard => ({
        id: id(a.id),
        name: str(a.name, "Board"),
        x: n(a.x, 0),
        y: n(a.y, 0),
        w: n(a.w, 1200, 1, 1e5),
        h: n(a.h, 800, 1, 1e5),
        color: a.color === null ? null : color(a.color, "#ffffff"),
      }),
    );
  return {
    version: 1,
    layers: layers.length ? layers.map((l) => ({ ...l, clip: false })) : [newLayer("Layer 1")],
    artboards: artboards.length ? artboards : newDoc().artboards,
    guides: list(raw.guides)
      .map(obj)
      .map((g) => ({ id: id(g.id), axis: one(g.axis, ["x", "y"], "x"), pos: n(g.pos, 0) })),
    swatches: Array.isArray(raw.swatches)
      ? raw.swatches.map((s) => color(s, "")).filter(Boolean)
      : [...DEFAULT_SWATCHES],
  };
};
