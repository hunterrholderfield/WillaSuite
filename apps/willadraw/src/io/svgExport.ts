import { boundsOf, fontStack, layoutText, localBox, subsOf } from "../model/geometry";
import { css, ID, intersects } from "../model/matrix";
import { num, toPathData } from "../model/pathData";
import type {
  Artboard,
  Box,
  Doc,
  Gradient,
  Matrix,
  Node,
  Paint,
  Style,
  StyledNode,
} from "../model/types";
import { isShape } from "../model/types";

const esc = (s: string) =>
  // Control characters are not allowed in XML at all, even escaped.
  s
    // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Gradient geometry in the space of `box`, shared by the canvas and the SVG export. */
export const gradientAttrs = (g: Gradient, box: Box) => {
  const x1 = box.x + g.from.x * box.w,
    y1 = box.y + g.from.y * box.h;
  const x2 = box.x + g.to.x * box.w,
    y2 = box.y + g.to.y * box.h;
  return g.type === "linear"
    ? { x1: num(x1), y1: num(y1), x2: num(x2), y2: num(y2) }
    : { cx: num(x1), cy: num(y1), r: num(Math.max(0.001, Math.hypot(x2 - x1, y2 - y1))) };
};

/** The box a node's gradients are measured in. */
export const paintBox = (n: StyledNode): Box =>
  (n.type === "text" ? localBox(n) : boundsOf(n)) ?? { x: 0, y: 0, w: 1, h: 1 };

/** With `only`, everything on the way down to a wanted node is kept, but without its siblings. */
export const pick = (list: Node[], only?: Set<string>): Node[] =>
  list.flatMap((n): Node[] => {
    if (!only || only.has(n.id)) return [n];
    if (n.type !== "group") return [];
    const children = pick(n.children, only);
    return children.length ? [{ ...n, clip: false, children }] : [];
  });

export const toSvg = (
  doc: Doc,
  opts: { region: Box; background?: string | null; only?: Set<string>; scale?: number },
): string => {
  const defs: string[] = [];
  let serial = 0;
  const { region } = opts;

  const paint = (p: Paint, kind: "fill" | "stroke", box: Box): string => {
    if (p.type === "none") return `${kind}="none"`;
    if (p.type === "solid")
      return `${kind}="${p.color}"${p.alpha < 1 ? ` ${kind}-opacity="${num(p.alpha)}"` : ""}`;
    const id = `paint${++serial}`,
      tag = `${p.type}Gradient`;
    const attrs = Object.entries(gradientAttrs(p, box))
      .map(([k, v]) => `${k}="${v}"`)
      .join(" ");
    const stops = p.stops
      .map(
        (s) =>
          `<stop offset="${num(s.offset)}" stop-color="${s.color}"${s.alpha < 1 ? ` stop-opacity="${num(s.alpha)}"` : ""}/>`,
      )
      .join("");
    defs.push(`<${tag} id="${id}" gradientUnits="userSpaceOnUse" ${attrs}>${stops}</${tag}>`);
    return `${kind}="url(#${id})"`;
  };
  const styleAttrs = (s: Style, box: Box) => {
    const out = [paint(s.fill, "fill", box)];
    if (s.stroke.type !== "none" && s.strokeWidth > 0) {
      out.push(paint(s.stroke, "stroke", box), `stroke-width="${num(s.strokeWidth)}"`);
      if (s.cap !== "butt") out.push(`stroke-linecap="${s.cap}"`);
      if (s.join !== "miter") out.push(`stroke-linejoin="${s.join}"`);
      if (s.dash.length) out.push(`stroke-dasharray="${s.dash.map(num).join(" ")}"`);
    }
    return out.join(" ");
  };
  const matrix = (m: Matrix) => (css(m) === css(ID) ? "" : ` transform="${css(m)}"`);

  const render = (n: Node): string => {
    if (!n.visible) return "";
    let common = "";
    if (n.opacity < 1) common += ` opacity="${num(n.opacity)}"`;
    if (n.blend !== "normal") common += ` style="mix-blend-mode:${n.blend}"`;
    if (n.type === "group") {
      let kids = n.children;
      if (n.clip && kids.length) {
        const id = `clip${++serial}`;
        defs.push(`<clipPath id="${id}">${clipShape(kids[0])}</clipPath>`);
        common += ` clip-path="url(#${id})"`;
        kids = kids.slice(1);
      }
      return `<g id="${esc(n.name)}"${common}>${kids.map(render).join("")}</g>`;
    }
    if (n.type === "image")
      return `<image width="${num(n.w)}" height="${num(n.h)}" preserveAspectRatio="none"${matrix(n.m)}${common} href="${esc(n.href)}"/>`;
    const attrs = `${styleAttrs(n.style, paintBox(n))}${common}`;
    if (isShape(n)) return shape(n, attrs);
    return text(n, attrs);
  };
  const shape = (n: Node, attrs: string) =>
    isShape(n)
      ? `<path d="${toPathData(subsOf(n))}"${n.type === "path" && n.rule === "evenodd" ? ` fill-rule="evenodd" clip-rule="evenodd"` : ""} ${attrs}/>`
      : "";
  const text = (n: Node, attrs: string) => {
    if (n.type !== "text") return "";
    const t = layoutText(n),
      anchor = { left: "", center: ` text-anchor="middle"`, right: ` text-anchor="end"` }[n.align];
    const spans = t.lines
      .map((l, i) => `<tspan x="0" y="${num(t.baseline + i * t.step)}">${esc(l)}</tspan>`)
      .join("");
    return (
      `<text xml:space="preserve" font-family="${esc(fontStack(n.font).replace(/"/g, "'"))}" font-size="${num(n.size)}" font-weight="${n.weight}"` +
      `${n.italic ? ` font-style="italic"` : ""}${n.tracking ? ` letter-spacing="${num(n.tracking)}"` : ""}${anchor}${matrix(n.m)} ${attrs}>${spans}</text>`
    );
  };
  const clipShape = (n: Node) => (isShape(n) ? shape(n, "") : text(n, ""));

  const inRegion = (n: Node) => {
    const b = boundsOf(n);
    return !b || intersects(grow(b, 200), region);
  };
  const body = pick(doc.layers, opts.only)
    .map((l) => render(l.type === "group" ? { ...l, children: l.children.filter(inRegion) } : l))
    .join("\n");
  const s = opts.scale ?? 1;
  const bg = opts.background
    ? `<rect x="${num(region.x)}" y="${num(region.y)}" width="${num(region.w)}" height="${num(region.h)}" fill="${opts.background}"/>\n`
    : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(region.w * s)}" height="${num(region.h * s)}" ` +
    `viewBox="${num(region.x)} ${num(region.y)} ${num(region.w)} ${num(region.h)}">\n` +
    `${defs.length ? `<defs>${defs.join("")}</defs>\n` : ""}${bg}${body}\n</svg>\n`
  );
};
const grow = (b: Box, d: number): Box => ({
  x: b.x - d,
  y: b.y - d,
  w: b.w + 2 * d,
  h: b.h + 2 * d,
});

export const boardSvg = (doc: Doc, a: Artboard, background: boolean, scale = 1) =>
  toSvg(doc, { region: a, background: background ? a.color : null, scale });

/** Largest canvas side that Windows, macOS and Linux webviews all accept. */
export const MAX_PNG_SIDE = 8192;

export const svgToPng = async (svg: string, w: number, h: number): Promise<Uint8Array> => {
  if (Math.max(w, h) > MAX_PNG_SIDE)
    throw new Error(
      `That PNG would be over ${MAX_PNG_SIDE} pixels on one side. Pick a smaller scale.`,
    );
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w));
    canvas.height = Math.max(1, Math.round(h));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) throw new Error("The PNG could not be created.");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
};
