import { ADJUSTMENTS } from "./adjustments";
import { type Canvas, type Ctx, createCanvas, ctxOf, withScratch } from "./canvas";
import { drawContent } from "./content";
import { type Matrix, multiply, type Rect, scale, translate } from "./geometry";
import { isIsolated, type Node, toTree } from "./tree";
import {
  type AdjustmentLayer,
  compositeOp,
  type DocState,
  type Layer,
  type LayerStyle,
  type Mask,
} from "./types";

const setM = (ctx: Ctx, m: Matrix) => ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
const reset = (ctx: Ctx) => ctx.setTransform(1, 0, 0, 1, 0, 0);
const hasStyle = (s: LayerStyle) => !!(s.shadow || s.glow || s.outline || s.overlay);

/** Removes the hidden part of the mask from what is on ctx. */
export function applyMask(ctx: Ctx, w: number, h: number, mask: Mask, m: Matrix) {
  if (!mask.enabled) return;
  const mm = multiply(m, mask.matrix);
  const erase = (source: CanvasImageSource, own: boolean) => {
    ctx.save();
    if (own) setM(ctx, mm);
    else reset(ctx);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-out";
    if (own) ctx.drawImage(source, 0, 0);
    else ctx.drawImage(source, 0, 0, w, h, 0, 0, w, h);
    ctx.restore();
  };
  if (!mask.hideOutside) {
    erase(mask.canvas, true);
    return;
  }
  withScratch(w, h, (s, sc) => {
    s.fillRect(0, 0, w, h);
    setM(s, mm);
    s.clearRect(0, 0, mask.canvas.width, mask.canvas.height);
    s.drawImage(mask.canvas, 0, 0);
    erase(sc, false);
  });
}

/** Draws the flat shape of `src` in one color. */
function silhouette(src: Canvas, w: number, h: number, color: string, fn: (c: Canvas) => void) {
  withScratch(w, h, (s, sc) => {
    s.drawImage(src, 0, 0, w, h, 0, 0, w, h);
    s.globalCompositeOperation = "source-in";
    s.fillStyle = color;
    s.fillRect(0, 0, w, h);
    fn(sc);
  });
}

function applyStyle(out: Ctx, src: Canvas, w: number, h: number, style: LayerStyle, k: number) {
  // Only the shadow should land on the canvas, so the source is drawn far off to the side.
  const cast = (color: string, opacity: number, dx: number, dy: number, blur: number) =>
    silhouette(src, w, h, color, (c) => {
      out.save();
      out.globalAlpha = opacity;
      out.shadowColor = color;
      out.shadowBlur = blur;
      out.shadowOffsetX = w * 2 + dx;
      out.shadowOffsetY = dy;
      out.drawImage(c, 0, 0, w, h, -w * 2, 0, w, h);
      out.restore();
    });
  if (style.shadow) {
    const { color, opacity, angle, distance, blur } = style.shadow,
      a = (angle * Math.PI) / 180;
    cast(color, opacity, Math.cos(a) * distance * k, Math.sin(a) * distance * k, blur * k);
  }
  if (style.glow) cast(style.glow.color, style.glow.opacity, 0, 0, style.glow.blur * k);
  if (style.outline && style.outline.width > 0) {
    const { color, opacity, width } = style.outline,
      r = width * k;
    withScratch(w, h, (s, sc) => {
      silhouette(src, w, h, color, (c) => {
        const rings = Math.max(1, Math.ceil(r / 12));
        for (let q = 1; q <= rings; q++) {
          const rr = (r * q) / rings,
            n = Math.min(48, Math.max(8, Math.ceil(rr * 3)));
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            s.drawImage(c, 0, 0, w, h, Math.cos(a) * rr, Math.sin(a) * rr, w, h);
          }
        }
      });
      out.save();
      out.globalAlpha = opacity;
      out.drawImage(sc, 0, 0, w, h, 0, 0, w, h);
      out.restore();
    });
  }
  out.drawImage(src, 0, 0, w, h, 0, 0, w, h);
  if (style.overlay) {
    const { color, opacity } = style.overlay;
    silhouette(src, w, h, color, (c) => {
      out.save();
      out.globalAlpha = opacity;
      out.drawImage(c, 0, 0, w, h, 0, 0, w, h);
      out.restore();
    });
  }
}

export function stylePadding(s: LayerStyle): number {
  return Math.max(
    s.shadow ? s.shadow.distance + s.shadow.blur * 1.5 : 0,
    s.glow ? s.glow.blur * 1.5 : 0,
    s.outline ? s.outline.width + 1 : 0,
  );
}

function drawLayer(
  target: Ctx,
  w: number,
  h: number,
  { layer, children }: Node,
  m: Matrix,
  alpha: number,
  op: GlobalCompositeOperation,
) {
  if (layer.kind === "adjustment") return;
  const masked = !!layer.mask?.enabled,
    styled = hasStyle(layer.style);
  const draw = (c: Ctx, cw: number, ch: number, cm: Matrix) => {
    if (layer.kind === "group") {
      paintStack(c, cw, ch, children, cm);
      return;
    }
    const lm = multiply(cm, layer.matrix);
    setM(c, lm);
    c.imageSmoothingQuality = Math.abs(lm[0] * lm[3] - lm[1] * lm[2]) < 0.3 ? "high" : "medium";
    drawContent(c, layer);
  };
  // Vector content can overlap itself, so it only skips the scratch canvas when fully opaque.
  if (
    !masked &&
    !styled &&
    (layer.kind === "raster" || (layer.kind !== "group" && alpha === 1 && op === "source-over"))
  ) {
    target.save();
    target.globalAlpha = alpha;
    target.globalCompositeOperation = op;
    draw(target, w, h, m);
    target.restore();
    return;
  }
  const k = Math.hypot(m[0], m[1]),
    pad = styled ? Math.ceil(stylePadding(layer.style) * k) + 2 : 0;
  const W = w + pad * 2,
    H = h + pad * 2,
    pm = pad ? multiply(translate(pad, pad), m) : m;
  withScratch(W, H, (s, sc) => {
    s.save();
    draw(s, W, H, pm);
    s.restore();
    if (masked) applyMask(s, W, H, layer.mask!, pm);
    const put = (c: Canvas) => {
      target.save();
      reset(target);
      target.globalAlpha = alpha;
      target.globalCompositeOperation = op;
      target.drawImage(c, pad, pad, w, h, 0, 0, w, h);
      target.restore();
    };
    if (!styled) put(sc);
    else
      withScratch(W, H, (o, oc) => {
        applyStyle(o, sc, W, H, layer.style, k);
        put(oc);
      });
  });
}

function applyAdjustment(ctx: Ctx, w: number, h: number, layer: AdjustmentLayer, m: Matrix) {
  const img = ctx.getImageData(0, 0, w, h),
    d = img.data,
    partial = layer.opacity < 1 || !!layer.mask?.enabled;
  const before = partial ? d.slice() : null;
  ADJUSTMENTS[layer.adjustment].compile(layer.params)(d);
  if (before) {
    let cover: Uint8ClampedArray | null = null;
    if (layer.mask?.enabled) {
      cover = withScratch(w, h, (s) => {
        s.fillRect(0, 0, w, h);
        applyMask(s, w, h, layer.mask!, m);
        return s.getImageData(0, 0, w, h).data;
      });
    }
    for (let i = 0; i < d.length; i += 4) {
      const k = cover ? (layer.opacity * cover[i + 3]) / 255 : layer.opacity;
      d[i] = before[i] + (d[i] - before[i]) * k;
      d[i + 1] = before[i + 1] + (d[i + 1] - before[i + 1]) * k;
      d[i + 2] = before[i + 2] + (d[i + 2] - before[i + 2]) * k;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Paints a group whose layers blend with what is already on ctx, faded by its opacity and mask. */
function paintThrough(ctx: Ctx, w: number, h: number, { layer, children }: Node, m: Matrix) {
  const mask = layer.mask?.enabled ? layer.mask : null;
  if (layer.opacity === 1 && !mask) {
    paintStack(ctx, w, h, children, m);
    return;
  }
  withScratch(w, h, (after, afterCanvas) => {
    after.drawImage(ctx.canvas, 0, 0, w, h, 0, 0, w, h);
    paintStack(after, w, h, children, m);
    if (mask) applyMask(after, w, h, mask, m);
    withScratch(w, h, (cover, coverCanvas) => {
      cover.fillRect(0, 0, w, h);
      if (mask) applyMask(cover, w, h, mask, m);
      ctx.save();
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = "destination-out";
      ctx.drawImage(coverCanvas, 0, 0, w, h, 0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      ctx.drawImage(afterCanvas, 0, 0, w, h, 0, 0, w, h);
      ctx.restore();
    });
  });
}

/** Paints layers onto the top-left w by h pixels of ctx. `m` maps document space to those pixels. */
function paintStack(ctx: Ctx, w: number, h: number, nodes: readonly Node[], m: Matrix) {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i],
      base = node.layer;
    const riders: Node[] = [];
    if (base.kind !== "adjustment") while (nodes[i + 1]?.layer.clipped) riders.push(nodes[++i]);
    if (!base.visible || base.opacity === 0) continue;
    if (base.kind === "adjustment") {
      applyAdjustment(ctx, w, h, base, m);
      continue;
    }
    const shown = riders.filter((r) => r.layer.visible && r.layer.opacity > 0);
    if (base.kind === "group" && !isIsolated(base, shown.length > 0)) {
      paintThrough(ctx, w, h, node, m);
      continue;
    }
    const op = compositeOp(base.kind === "group" && base.through ? "normal" : base.blend);
    if (!shown.length) {
      drawLayer(ctx, w, h, node, m, base.opacity, op);
      continue;
    }
    withScratch(w, h, (g, gc) => {
      drawLayer(g, w, h, node, m, 1, "source-over");
      withScratch(w, h, (shape, shapeCanvas) => {
        shape.drawImage(gc, 0, 0, w, h, 0, 0, w, h);
        for (const rider of shown) {
          const r = rider.layer,
            blend = r.kind === "group" && r.through ? "normal" : r.blend;
          if (r.kind === "adjustment") applyAdjustment(g, w, h, r, m);
          else if (blend === "normal") drawLayer(g, w, h, rider, m, r.opacity, "source-atop");
          else
            withScratch(w, h, (t, tc) => {
              drawLayer(t, w, h, rider, m, 1, "source-over");
              t.globalCompositeOperation = "destination-in";
              t.drawImage(shapeCanvas, 0, 0, w, h, 0, 0, w, h);
              g.save();
              g.globalAlpha = r.opacity;
              g.globalCompositeOperation = compositeOp(blend);
              g.drawImage(tc, 0, 0, w, h, 0, 0, w, h);
              g.restore();
            });
        }
      });
      ctx.save();
      ctx.globalAlpha = base.opacity;
      ctx.globalCompositeOperation = op;
      ctx.drawImage(gc, 0, 0, w, h, 0, 0, w, h);
      ctx.restore();
    });
  }
}

/**
 * Renders the document into `target`, replacing only the whole-pixel rectangle `clip`.
 * `m` maps document space to target pixels.
 */
export function renderInto(target: Ctx, layers: readonly Layer[], m: Matrix, clip: Rect) {
  if (clip.w <= 0 || clip.h <= 0) return;
  withScratch(clip.w, clip.h, (s, sc) => {
    paintStack(s, clip.w, clip.h, toTree(layers), multiply(translate(-clip.x, -clip.y), m));
    target.save();
    reset(target);
    target.clearRect(clip.x, clip.y, clip.w, clip.h);
    target.drawImage(sc, 0, 0, clip.w, clip.h, clip.x, clip.y, clip.w, clip.h);
    target.restore();
  });
}

/** Flattens the document, or a stack of its layers, into a new canvas. */
export function flatten(
  doc: Pick<DocState, "width" | "height" | "layers">,
  factor = 1,
  background?: string,
): Canvas {
  const c = createCanvas(doc.width * factor, doc.height * factor),
    ctx = ctxOf(c);
  renderInto(ctx, doc.layers, scale(c.width / doc.width, c.height / doc.height), {
    x: 0,
    y: 0,
    w: c.width,
    h: c.height,
  });
  if (background) {
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return c;
}
