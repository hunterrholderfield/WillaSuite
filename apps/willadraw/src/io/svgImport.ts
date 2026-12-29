import { boundsOf, layoutText, transformNode } from "../model/geometry";
import {
  about,
  apply,
  det,
  ID,
  isOrthogonal,
  mul,
  rotate,
  scale,
  translate,
} from "../model/matrix";
import { corner, parsePathData } from "../model/pathData";
import type {
  Blend,
  Box,
  Cap,
  GradientStop,
  Join,
  Matrix,
  Node,
  Paint,
  Pt,
  Style,
  Sub,
  TextNode,
} from "../model/types";
import { BLEND_MODES, base, NONE, solid } from "../model/types";
import { isSafeImage } from "./document";

type Css = Record<string, string>;
const INHERITED = new Set([
  "fill",
  "fill-opacity",
  "fill-rule",
  "clip-rule",
  "stroke",
  "stroke-opacity",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-anchor",
  "letter-spacing",
  "color",
  "visibility",
]);
const OWN = ["opacity", "mix-blend-mode", "display", "clip-path", "stop-color", "stop-opacity"];

const length = (v: string | null | undefined, rel = 0, fallback = 0): number => {
  if (!v) return fallback;
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return fallback;
  const unit = v.trim().replace(/^[+-]?[\d.]+(e[+-]?\d+)?/i, "");
  const by: Record<string, number> = {
    "%": rel / 100,
    pt: 4 / 3,
    pc: 16,
    mm: 96 / 25.4,
    cm: 96 / 2.54,
    in: 96,
    em: 16,
    rem: 16,
  };
  return n * (by[unit] ?? 1);
};

export const parseTransform = (s: string | null): Matrix => {
  let m = ID;
  for (const [, fn, args] of (s ?? "").matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = args
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(parseFloat);
    if (a.some((v) => !Number.isFinite(v))) continue;
    const tan = (d: number) => Math.tan((d * Math.PI) / 180);
    let t = ID;
    if (fn === "matrix" && a.length === 6) t = a as Matrix;
    else if (fn === "translate") t = translate(a[0], a[1] ?? 0);
    else if (fn === "scale") t = scale(a[0], a[1] ?? a[0]);
    else if (fn === "rotate") t = about(rotate(a[0]), { x: a[1] ?? 0, y: a[2] ?? 0 });
    else if (fn === "skewX") t = [1, 0, tan(a[0]), 1, 0, 0];
    else if (fn === "skewY") t = [1, tan(a[0]), 0, 1, 0, 0];
    m = mul(m, t);
  }
  return m;
};

const hex2 = (n: number) =>
  Math.round(Math.min(255, Math.max(0, n)))
    .toString(16)
    .padStart(2, "0");
let probe: CanvasRenderingContext2D | null | undefined;
export const parseColor = (v: string): { color: string; alpha: number } | null => {
  let s = v.trim().toLowerCase();
  if (!s || s === "none") return null;
  if (s === "transparent") return { color: "#000000", alpha: 0 };
  if (/^[a-z]+$/.test(s) || s.startsWith("hsl")) {
    // Let the webview resolve names and hsl().
    if (probe === undefined)
      probe = /jsdom/i.test(navigator.userAgent)
        ? null
        : document.createElement("canvas").getContext("2d");
    if (probe) {
      probe.fillStyle = "#000000";
      probe.fillStyle = s;
      s = probe.fillStyle as string;
    } else s = ({ white: "#ffffff", red: "#ff0000", blue: "#0000ff" } as Css)[s] ?? "#000000";
  }
  let m = /^#([0-9a-f]{3,4})$/.exec(s);
  if (m) s = `#${[...m[1]].map((c) => c + c).join("")}`;
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) return { color: `#${m[1]}`, alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const c = p
      .slice(0, 3)
      .map((x) => (x.endsWith("%") ? (parseFloat(x) * 255) / 100 : parseFloat(x)));
    if (c.length < 3 || c.some((x) => !Number.isFinite(x))) return null;
    const a = p[3] ? parseFloat(p[3]) / (p[3].endsWith("%") ? 100 : 1) : 1;
    return { color: `#${c.map(hex2).join("")}`, alpha: Number.isFinite(a) ? a : 1 };
  }
  return null;
};

export interface Imported {
  name: string;
  w: number;
  h: number;
  nodes: Node[];
  skipped: string[];
}

/** Reads an SVG into editable nodes. Scripts and remote files are never loaded. */
export const importSvg = (source: string, name = "Imported"): Imported => {
  const xml = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = xml.documentElement;
  if (root.localName !== "svg" || xml.querySelector("parsererror"))
    throw new Error("This file is not a valid SVG.");
  const skipped = new Set<string>();
  const byId = new Map<string, Element>();
  for (const el of xml.querySelectorAll("[id]")) byId.set(el.id, el);
  const ref = (v: string | null | undefined) => {
    const m = /url\(\s*["']?#([^"')]+)["']?\s*\)|^#(.+)$/.exec(v?.trim() ?? "");
    return m ? (byId.get(m[1] ?? m[2]) ?? null) : null;
  };
  const href = (el: Element) =>
    el.getAttribute("href") ?? el.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? "";

  const sheet = new Map<Element, Css>();
  const declare = (text: string, into: Css) => {
    for (const d of text.split(";")) {
      const i = d.indexOf(":");
      if (i > 0)
        into[d.slice(0, i).trim().toLowerCase()] = d
          .slice(i + 1)
          .replace(/!important/i, "")
          .trim();
    }
  };
  for (const st of xml.querySelectorAll("style"))
    for (const [, sel, body] of (st.textContent ?? "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      try {
        for (const el of xml.querySelectorAll(sel.trim())) {
          const c = sheet.get(el) ?? {};
          declare(body, c);
          sheet.set(el, c);
        }
      } catch {
        /* a selector the webview does not know */
      }
    }
  const own = (el: Element): Css => {
    const c: Css = {};
    for (const k of [...INHERITED, ...OWN]) {
      const v = el.getAttribute(k);
      if (v !== null) c[k] = v;
    }
    Object.assign(c, sheet.get(el));
    declare(el.getAttribute("style") ?? "", c);
    return c;
  };
  const cascade = (parent: Css, el: Element) => {
    const mine = own(el),
      next = { ...parent };
    for (const k in mine) if (INHERITED.has(k) && mine[k] !== "inherit") next[k] = mine[k];
    return { mine, next };
  };

  const vb = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(parseFloat);
  const hasBox = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0;
  const w = length(root.getAttribute("width"), hasBox ? vb[2] : 300, hasBox ? vb[2] : 300) || 300;
  const h = length(root.getAttribute("height"), hasBox ? vb[3] : 150, hasBox ? vb[3] : 150) || 150;
  const view = { w: hasBox ? vb[2] : w, h: hasBox ? vb[3] : h };
  const fit = (box: number[], bw: number, bh: number): Matrix => {
    const k = Math.min(bw / box[2], bh / box[3]);
    return mul(
      translate((bw - box[2] * k) / 2, (bh - box[3] * k) / 2),
      mul(scale(k), translate(-box[0], -box[1])),
    );
  };

  /** `space` maps the element's own coordinates to the document, `box` is the node's box in the document. */
  const paint = (c: Css, kind: "fill" | "stroke", space: Matrix, local: Box, box: Box): Paint => {
    const v = c[kind] ?? (kind === "fill" ? "#000000" : "none");
    const alpha = Math.min(1, Math.max(0, length(c[`${kind}-opacity`], 1, 1)));
    if (v.startsWith("url(")) {
      const g = ref(v);
      if (g && /^(linear|radial)Gradient$/.test(g.localName))
        return gradient(g, alpha, space, local, box);
      if (g) skipped.add(g.localName);
      const after = v.slice(v.indexOf(")") + 1).trim();
      const k = parseColor(after);
      return k ? solid(k.color, k.alpha * alpha) : NONE;
    }
    const k = parseColor(v.toLowerCase() === "currentcolor" ? (c.color ?? "#000000") : v);
    return k ? solid(k.color, +(k.alpha * alpha).toFixed(4)) : NONE;
  };
  const gradient = (g: Element, alpha: number, space: Matrix, local: Box, box: Box): Paint => {
    const chain: Element[] = [];
    for (let e: Element | null = g; e && !chain.includes(e); e = ref(href(e))) chain.push(e);
    const attr = (k: string) => chain.find((e) => e.hasAttribute(k))?.getAttribute(k) ?? null;
    const stops: GradientStop[] = [
      ...(chain.find((e) => e.querySelector("stop"))?.querySelectorAll("stop") ?? []),
    ].map((s) => {
      const c = own(s),
        k = parseColor(c["stop-color"] ?? "#000000") ?? { color: "#000000", alpha: 1 };
      return {
        offset: Math.min(1, Math.max(0, length(s.getAttribute("offset"), 1))),
        color: k.color,
        alpha: k.alpha * Math.min(1, Math.max(0, length(c["stop-opacity"], 1, 1))) * alpha,
      };
    });
    if (!stops.length) return NONE;
    if (stops.length === 1) return solid(stops[0].color, stops[0].alpha);
    const user = attr("gradientUnits") === "userSpaceOnUse";
    const rw = user ? view.w : 1,
      rh = user ? view.h : 1;
    const m = mul(
      space,
      mul(
        user ? ID : [local.w, 0, 0, local.h, local.x, local.y],
        parseTransform(attr("gradientTransform")),
      ),
    );
    const at = (p: Pt): Pt => {
      const q = apply(m, p);
      return { x: (q.x - box.x) / (box.w || 1), y: (q.y - box.y) / (box.h || 1) };
    };
    if (g.localName === "linearGradient")
      return {
        type: "linear",
        stops,
        from: at({ x: length(attr("x1"), rw), y: length(attr("y1"), rh) }),
        to: at({ x: length(attr("x2") ?? "100%", rw), y: length(attr("y2"), rh) }),
      };
    const cx = length(attr("cx") ?? "50%", rw),
      cy = length(attr("cy") ?? "50%", rh);
    const r = length(attr("r") ?? "50%", user ? Math.hypot(rw, rh) / Math.SQRT2 : 1);
    return { type: "radial", stops, from: at({ x: cx, y: cy }), to: at({ x: cx + r, y: cy }) };
  };

  const styleOf = (c: Css, m: Matrix): Omit<Style, "fill" | "stroke"> => {
    const k = Math.sqrt(Math.abs(det(m)));
    const cap = c["stroke-linecap"],
      join = c["stroke-linejoin"];
    let dash =
      c["stroke-dasharray"] && c["stroke-dasharray"] !== "none"
        ? c["stroke-dasharray"]
            .split(/[\s,]+/)
            .map((v) => length(v) * k)
            .filter((v) => v >= 0)
        : [];
    if (!dash.some((v) => v > 0)) dash = [];
    return {
      strokeWidth: length(c["stroke-width"], view.w, 1) * k,
      dash,
      cap: (["round", "square"].includes(cap) ? cap : "butt") as Cap,
      join: (["round", "bevel"].includes(join) ? join : "miter") as Join,
    };
  };

  const shapeSubs = (el: Element): Sub[] | null => {
    const n = (k: string, rel = 0) => length(el.getAttribute(k), rel);
    switch (el.localName) {
      case "path":
        return parsePathData(el.getAttribute("d") ?? "");
      case "line":
        return [
          {
            closed: false,
            nodes: [
              corner(n("x1", view.w), n("y1", view.h)),
              corner(n("x2", view.w), n("y2", view.h)),
            ],
          },
        ];
      case "polyline":
      case "polygon": {
        const v = (el.getAttribute("points") ?? "")
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(parseFloat);
        const nodes = [];
        for (
          let i = 0;
          i + 1 < v.length && Number.isFinite(v[i]) && Number.isFinite(v[i + 1]);
          i += 2
        )
          nodes.push(corner(v[i], v[i + 1]));
        return nodes.length > 1 ? [{ closed: el.localName === "polygon", nodes }] : [];
      }
      default:
        return null;
    }
  };

  const labels: Css = {
    path: "Path",
    line: "Line",
    polyline: "Path",
    polygon: "Polygon",
    rect: "Rectangle",
    circle: "Ellipse",
    ellipse: "Ellipse",
    text: "Text",
    image: "Image",
    g: "Group",
    use: "Group",
    svg: "Group",
    a: "Group",
  };
  const read = (el: Element, parent: Css, m0: Matrix, depth: number, using: Element[]): Node[] => {
    const tag = el.localName;
    if (
      depth > 200 ||
      [
        "defs",
        "style",
        "title",
        "desc",
        "metadata",
        "clipPath",
        "linearGradient",
        "radialGradient",
        "symbol",
        "namedview",
      ].includes(tag)
    )
      return [];
    const { mine, next } = cascade(parent, el);
    if (mine.display === "none") return [];
    let m = mul(m0, parseTransform(el.getAttribute("transform")));
    const head = {
      ...base(el.getAttribute("inkscape:label") || el.id || labels[tag] || tag),
      opacity: Math.min(1, Math.max(0, length(mine.opacity, 1, 1))),
      blend: (BLEND_MODES.includes(mine["mix-blend-mode"] as Blend)
        ? mine["mix-blend-mode"]
        : "normal") as Blend,
      visible: !["hidden", "collapse"].includes(next.visibility),
    };
    const num = (k: string, rel = 0) => length(el.getAttribute(k), rel);
    let out: Node[] = [];

    if (["g", "svg", "a", "switch", "use"].includes(tag)) {
      let kids: Element[] = [...el.children];
      if (tag === "use") {
        const t = ref(href(el));
        if (!t || using.includes(t)) return [];
        using = [...using, t];
        m = mul(m, translate(num("x", view.w), num("y", view.h)));
        const box = (t.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(parseFloat);
        if (t.localName === "symbol" && box.length === 4 && box[2] > 0 && box[3] > 0)
          m = mul(m, fit(box, num("width", view.w) || box[2], num("height", view.h) || box[3]));
        kids = t.localName === "symbol" ? [...t.children] : [t];
      }
      const children = kids.flatMap((k) => read(k, next, m, depth + 1, using));
      if (!children.length) return [];
      // `visible` is inherited by the children already, so the group itself stays on.
      out = [{ ...head, visible: true, type: "group", clip: false, children }];
    } else if (tag === "rect" || tag === "circle" || tag === "ellipse") {
      const r = num("r", view.w),
        rx = tag === "circle" ? r : num("rx", view.w),
        ry = tag === "circle" ? r : num("ry", view.h);
      const round = tag !== "rect";
      const x = round ? num("cx", view.w) - rx : num("x", view.w),
        y = round ? num("cy", view.h) - ry : num("y", view.h);
      const bw = round ? rx * 2 : num("width", view.w),
        bh = round ? ry * 2 : num("height", view.h);
      if (!(bw > 0 && bh > 0)) return [];
      const style: Style = { ...styleOf(next, m), fill: NONE, stroke: NONE },
        at = mul(m, translate(x, y));
      // Settling moves the scale into the size, so the radius has to be scaled along with it.
      const seed: Node = round
        ? { ...head, type: "ellipse", m: ID, w: bw, h: bh, style }
        : {
            ...head,
            type: "rect",
            m: ID,
            w: bw,
            h: bh,
            radius: (rx || ry) * (isOrthogonal(m) ? Math.sqrt(Math.abs(det(m))) : 1),
            style,
          };
      const node = transformNode(seed, at),
        box = boundsOf(node)!,
        local = { x, y, w: bw, h: bh };
      out = [
        {
          ...node,
          style: {
            ...style,
            fill: paint(next, "fill", m, local, box),
            stroke: paint(next, "stroke", m, local, box),
          },
        } as Node,
      ];
    } else if (tag === "text") {
      const node = readText(el, next, m, head);
      if (node) out = [node];
    } else if (tag === "image") {
      const src = href(el);
      if (!isSafeImage(src)) {
        skipped.add("linked image");
        return [];
      }
      const iw = num("width", view.w),
        ih = num("height", view.h);
      if (!(iw > 0 && ih > 0)) {
        skipped.add("image without a size");
        return [];
      }
      out = [
        transformNode(
          {
            ...head,
            type: "image",
            m: translate(num("x", view.w), num("y", view.h)),
            w: iw,
            h: ih,
            href: src,
          },
          m,
        ),
      ];
    } else {
      const subs = shapeSubs(el);
      if (!subs) {
        skipped.add(tag);
        return [];
      }
      if (!subs.length) return [];
      const seed: Node = {
        ...head,
        type: "path",
        subs,
        rot: 0,
        rule: next["fill-rule"] === "evenodd" ? "evenodd" : "nonzero",
        style: { ...styleOf(next, m), fill: NONE, stroke: NONE },
      };
      const local = boundsOf(seed)!,
        node = { ...transformNode(seed, m), rot: 0 } as typeof seed,
        box = boundsOf(node)!;
      node.style = {
        ...seed.style,
        fill: paint(next, "fill", m, local, box),
        stroke: paint(next, "stroke", m, local, box),
      };
      out = [node];
    }

    const clip = ref(mine["clip-path"]);
    if (clip?.localName === "clipPath" && out.length) {
      const shapes = [...clip.children].flatMap((k) =>
        read(
          k,
          { ...next, fill: "#000000", stroke: "none" },
          mul(m, parseTransform(clip.getAttribute("transform"))),
          depth + 1,
          using,
        ),
      );
      if (
        shapes.length === 1 &&
        shapes[0].type !== "group" &&
        shapes[0].type !== "image" &&
        clip.getAttribute("clipPathUnits") !== "objectBoundingBox"
      )
        out = [{ ...base("Clip group"), type: "group", clip: true, children: [shapes[0], ...out] }];
      else skipped.add("complex clip path");
    }
    for (const k of ["mask", "filter"])
      if (el.getAttribute(k) && el.getAttribute(k) !== "none") skipped.add(k);
    return out;
  };

  const readText = (el: Element, c: Css, m: Matrix, head: ReturnType<typeof base>): Node | null => {
    const spans = [...el.querySelectorAll("tspan")].filter(
      (s) => s.hasAttribute("y") || s.hasAttribute("dy"),
    );
    const keep =
      el.getAttribute("xml:space") === "preserve" ||
      el.getAttributeNS("http://www.w3.org/XML/1998/namespace", "space") === "preserve";
    const clean = (s: string | null) => (keep ? (s ?? "") : (s ?? "").replace(/\s+/g, " ").trim());
    const lines =
      spans.length > 1 ? spans.map((s) => clean(s.textContent)) : [clean(el.textContent)];
    if (!lines.join("").trim()) return null;
    const size = length(c["font-size"], 16, 16) || 16;
    const pos = (k: string) =>
      el.getAttribute(k) ?? spans[0]?.getAttribute(k) ?? el.querySelector("tspan")?.getAttribute(k);
    const x = length(pos("x"), view.w),
      y = length(pos("y"), view.h);
    let leading = 1.25;
    if (spans.length > 1) {
      const step = spans[1].hasAttribute("y")
        ? length(spans[1].getAttribute("y"), view.h) - y
        : length(spans[1].getAttribute("dy")?.replace("em", "") ?? "") *
          (spans[1].getAttribute("dy")?.includes("em") ? size : 1);
      if (step > 0) leading = step / size;
    }
    const weight =
      { normal: 400, bold: 700 }[c["font-weight"] ?? "normal"] ??
      (parseInt(c["font-weight"], 10) || 400);
    const first = (c["font-family"] ?? "sans-serif")
      .split(",")[0]
      .trim()
      .replace(/^["']|["']$/g, "");
    const node: TextNode = {
      ...head,
      type: "text",
      name: lines[0].trim().slice(0, 40) || "Text",
      m: ID,
      text: lines.join("\n"),
      font: first || "sans-serif",
      size,
      weight,
      leading,
      italic: /italic|oblique/.test(c["font-style"] ?? ""),
      tracking: length(c["letter-spacing"]),
      align: ({ middle: "center", end: "right" } as const)[c["text-anchor"] as "middle"] ?? "left",
      style: { ...styleOf(c, ID), fill: NONE, stroke: NONE },
    };
    node.m = mul(m, translate(x, y - layoutText(node).baseline));
    const box = layoutText(node).box,
      local = { ...box, x: box.x + x, y: y - layoutText(node).baseline };
    // Text gradients are measured in the text's own space.
    const own = translate(-x, -local.y);
    return {
      ...node,
      style: {
        ...node.style,
        fill: paint(c, "fill", own, local, box),
        stroke: paint(c, "stroke", own, local, box),
      },
    };
  };

  const start = cascade({}, root).next;
  const m = hasBox ? fit(vb, w, h) : ID;
  const nodes = [...root.children].flatMap((el) => read(el, start, m, 0, []));
  return { name, w, h, nodes, skipped: [...skipped] };
};
