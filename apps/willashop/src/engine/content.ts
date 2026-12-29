import { alphaBounds, type Canvas, type Ctx, withScratch } from "./canvas";
import { inflate, type Rect } from "./geometry";
import type { ContentLayer, ShapeProps, TextProps } from "./types";

export const FONTS = [
  { name: "Sans serif", css: 'system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif' },
  { name: "Gabarito", css: '"Gabarito Variable", system-ui, sans-serif' },
  {
    name: "Atkinson Hyperlegible",
    css: '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif',
  },
  { name: "Arial", css: 'Arial, "Liberation Sans", Helvetica, sans-serif' },
  { name: "Verdana", css: 'Verdana, "DejaVu Sans", Geneva, sans-serif' },
  { name: "Trebuchet", css: '"Trebuchet MS", "Lucida Grande", sans-serif' },
  { name: "Impact", css: 'Impact, "Arial Narrow Bold", "Liberation Sans Narrow", sans-serif' },
  { name: "Serif", css: 'Georgia, Cambria, "Noto Serif", serif' },
  { name: "Times", css: '"Times New Roman", "Liberation Serif", Times, serif' },
  { name: "Palatino", css: '"Palatino Linotype", Palatino, "Book Antiqua", serif' },
  { name: "Monospace", css: 'ui-monospace, "Cascadia Mono", Menlo, "DejaVu Sans Mono", monospace' },
  { name: "Courier", css: '"Courier New", "Liberation Mono", Courier, monospace' },
  { name: "Handwriting", css: '"Comic Sans MS", "Segoe Print", "Bradley Hand", cursive' },
];

/** Projects can come from anywhere, so only a plain font name is accepted outside the list. */
export function fontCss(name: string): string {
  return (
    FONTS.find((f) => f.name === name)?.css ??
    `"${name.replace(/[^\p{L}\p{N} _-]/gu, "")}", sans-serif`
  );
}

export const fontString = (t: TextProps): string =>
  `${t.italic ? "italic " : ""}${t.bold ? 700 : 400} ${t.size}px ${fontCss(t.font)}`;

const ASCENT = 0.95;

interface Line {
  text: string;
  width: number;
}
function measure(ctx: Ctx, t: TextProps): Line[] {
  ctx.font = fontString(t);
  return t.text.split("\n").map((text) => ({
    text,
    width: ctx.measureText(text).width + t.spacing * Math.max(0, [...text].length - 1),
  }));
}

/** The first line starts at the layer origin. Alignment moves lines around x = 0. */
function drawText(ctx: Ctx, t: TextProps) {
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = t.color;
  measure(ctx, t).forEach((line, i) => {
    let x = t.align === "left" ? 0 : t.align === "center" ? -line.width / 2 : -line.width;
    const y = t.size * (ASCENT + i * t.lineHeight);
    if (!t.spacing) {
      ctx.fillText(line.text, x, y);
      return;
    }
    for (const ch of line.text) {
      ctx.fillText(ch, x, y);
      x += ctx.measureText(ch).width + t.spacing;
    }
  });
}

export function shapePath(s: ShapeProps): Path2D {
  const p = new Path2D(),
    { w, h } = s;
  if (s.shape === "rect") {
    const r = Math.min(s.radius, w / 2, h / 2);
    if (r > 0) p.roundRect(0, 0, w, h, r);
    else p.rect(0, 0, w, h);
  } else if (s.shape === "ellipse") {
    p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (s.shape === "line") {
    p.moveTo(0, 0);
    p.lineTo(w, h);
  } else {
    const star = s.shape === "star",
      n = Math.max(3, Math.round(s.sides)) * (star ? 2 : 1);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2,
        r = star && i % 2 ? 0.45 : 1;
      const x = (w / 2) * (1 + Math.cos(a) * r),
        y = (h / 2) * (1 + Math.sin(a) * r);
      if (i) p.lineTo(x, y);
      else p.moveTo(x, y);
    }
    p.closePath();
  }
  return p;
}

function drawShape(ctx: Ctx, s: ShapeProps) {
  const p = shapePath(s);
  if (s.fill && s.shape !== "line") {
    ctx.fillStyle = s.fill;
    ctx.fill(p);
  }
  if (s.stroke && s.strokeWidth > 0) {
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.strokeWidth;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(p);
  }
}

/** Draws in the layer's own coordinates. The caller sets the transform. */
export function drawContent(ctx: Ctx, layer: ContentLayer) {
  if (layer.kind === "raster") ctx.drawImage(layer.canvas, 0, 0);
  else if (layer.kind === "text") drawText(ctx, layer.text);
  else drawShape(ctx, layer.shape);
}

const rasterBounds = new WeakMap<Canvas, { layer: ContentLayer; bounds: Rect | null }>();

/** Bounds of visible content in the layer's own coordinates, or null when there is nothing to see. */
export function contentBounds(layer: ContentLayer): Rect | null {
  if (layer.kind === "shape") {
    const { w, h, strokeWidth, stroke } = layer.shape;
    const r = { x: Math.min(0, w), y: Math.min(0, h), w: Math.abs(w), h: Math.abs(h) };
    return stroke ? inflate(r, strokeWidth / 2) : r;
  }
  if (layer.kind === "text") {
    const t = layer.text;
    return withScratch(1, 1, (ctx) => {
      const lines = measure(ctx, t),
        w = Math.max(t.size * 0.2, ...lines.map((l) => l.width));
      return {
        x: t.align === "left" ? 0 : t.align === "center" ? -w / 2 : -w,
        y: 0,
        w,
        h: t.size * (1.25 + (lines.length - 1) * t.lineHeight),
      };
    });
  }
  // Canvases are edited in place, but every edit makes a new layer object.
  const hit = rasterBounds.get(layer.canvas);
  if (hit?.layer === layer) return hit.bounds;
  const bounds = alphaBounds(layer.canvas);
  rasterBounds.set(layer.canvas, { layer, bounds });
  return bounds;
}
