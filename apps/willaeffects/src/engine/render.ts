import { type EvalCtx, evalProp, reader } from "./anim";
import { ShaderRunner } from "./gl";
import { compose, IDENTITY, type Mat, mul, type Pt } from "./matrix";
import type { MediaStore } from "./media";
import { ellipsePath, pathBounds, pathLength, polygonPath, rectPath, tracePath } from "./path";
import type { Asset, Layer, Project, PropValue, Scene } from "./types";

type Ctx = CanvasRenderingContext2D;
export type Box = [x: number, y: number, w: number, h: number];

export interface RenderOptions {
  /** Output pixels per scene pixel. */
  scale: number;
  /** Sub-frame samples for layers with motion blur. A power of two; 1 turns it off. */
  blurSamples: 1 | 2 | 4 | 8 | 16;
  /** Leave the scene background out. */
  transparent?: boolean;
}

const MAX_NESTING = 8;

export const isVisual = (l: Layer) => l.kind !== "audio" && l.kind !== "rig";

export const evalCtx = (scene: Scene, layer: Layer, frame: number): EvalCtx => ({
  scene,
  layer,
  t: frame - layer.start,
});

export const layerReader = (scene: Scene, layer: Layer, frame: number) =>
  reader(layer.props, "", evalCtx(scene, layer, frame));

export function localMatrix(scene: Scene, layer: Layer, frame: number): Mat {
  if (layer.kind === "filter" || layer.kind === "audio") return IDENTITY;
  const r = layerReader(scene, layer, frame);
  return compose(r.vec("position"), r.vec("anchor"), r.vec("scale", [100, 100]), r.num("rotation"));
}

/** The matrix of the layer's parents alone, without the layer's own transform. */
export function parentMatrix(scene: Scene, layer: Layer, frame: number): Mat {
  let m = IDENTITY;
  const seen = new Set([layer.id]);
  let id = layer.parentId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const parent = scene.layers.find((l) => l.id === id);
    if (!parent) break;
    m = mul(localMatrix(scene, parent, frame), m);
    id = parent.parentId;
  }
  return m;
}

export const worldMatrix = (scene: Scene, layer: Layer, frame: number): Mat =>
  mul(parentMatrix(scene, layer, frame), localMatrix(scene, layer, frame));

const moves = (l: Layer) =>
  l.kind === "scene" || Object.values(l.props).some((p) => p.keys.length > 1 || !!p.expr);

function movesWithParents(scene: Scene, layer: Layer): boolean {
  const seen = new Set<string>();
  let l: Layer | undefined = layer;
  while (l && !seen.has(l.id)) {
    if (moves(l)) return true;
    seen.add(l.id);
    const parentId: string | null = l.parentId;
    l = scene.layers.find((x) => x.id === parentId);
  }
  return false;
}

/** Frame inside a nested scene for a frame of the scene that holds it. */
export const nestedFrame = (scene: Scene, layer: Layer, nested: Scene, frame: number) =>
  Math.min(
    nested.duration - 1,
    Math.max(0, ((frame - layer.start) / scene.fps) * layer.speed * nested.fps),
  );

/** The path of a shape layer in its own space. */
export function shapePath(scene: Scene, layer: Layer, frame: number): number[] {
  const r = layerReader(scene, layer, frame);
  const [w, h] = r.vec("size");
  switch (layer.opts.shape) {
    case "ellipse":
      return ellipsePath(w, h);
    case "polygon":
      return polygonPath(w, h, r.num("sides", 5));
    case "star":
      return polygonPath(w, h, r.num("sides", 5), r.num("inner", 50));
    case "path":
      return r.path("path");
    default:
      return rectPath(w, h, r.num("corner"));
  }
}

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter() : null;
const letters = (s: string) =>
  segmenter ? [...segmenter.segment(s)].map((x) => x.segment) : [...s];

const measure: Ctx = document.createElement("canvas").getContext("2d")!;

/** Bundled variable fonts carry "Variable" in their family name, which people should not have to see. */
export function fontString(layer: Layer, size: number) {
  const family = String(layer.opts.font).replace(/["\\]/g, "");
  return `${layer.opts.italic ? "italic " : ""}${Number(layer.opts.weight) || 400} ${size}px "${family}", "${family} Variable", sans-serif`;
}

function layoutText(scene: Scene, layer: Layer, frame: number) {
  const r = layerReader(scene, layer, frame);
  const size = Math.max(1, r.num("fontSize", 100));
  const tracking = r.num("tracking");
  const lineHeight = (size * r.num("leading", 115)) / 100;
  measure.font = fontString(layer, size);
  const lines = r
    .str("text")
    .split("\n")
    .map((text) => {
      const count = letters(text).length;
      return { text, width: measure.measureText(text).width + Math.max(0, count - 1) * tracking };
    });
  const width = Math.max(0, ...lines.map((l) => l.width));
  const height = lines.length * lineHeight;
  const align = layer.opts.align;
  const left = align === "left" ? 0 : align === "right" ? -width : -width / 2;
  return { r, size, tracking, lineHeight, lines, width, height, align, left };
}

/** The layer's untransformed bounds, or null for layers without an area. */
export function layerBounds(
  project: Project,
  scene: Scene,
  layer: Layer,
  frame: number,
): Box | null {
  const r = layerReader(scene, layer, frame);
  const centered = (w: number, h: number): Box => [-w / 2, -h / 2, w, h];
  switch (layer.kind) {
    case "shape":
      return layer.opts.shape === "path"
        ? pathBounds(shapePath(scene, layer, frame))
        : centered(...r.vec("size"));
    case "solid":
      return centered(...r.vec("size"));
    case "text": {
      const t = layoutText(scene, layer, frame);
      return [t.left, -t.height / 2, t.width, t.height];
    }
    case "image":
    case "video": {
      const a = project.assets.find((x) => x.id === layer.assetId);
      return a ? centered(a.width, a.height) : null;
    }
    case "scene": {
      const s = project.scenes.find((x) => x.id === layer.sceneId);
      return s ? centered(s.width, s.height) : null;
    }
    case "rig":
      return centered(100, 100);
    default:
      return null;
  }
}

interface VideoSlot {
  el: HTMLVideoElement;
  assetId: string;
  used: number;
}

export class Renderer {
  private shader = new ShaderRunner();
  private pool: HTMLCanvasElement[] = [];
  private videos = new Map<string, VideoSlot>();
  private project!: Project;
  private opts!: RenderOptions;
  private tick = 0;

  constructor(private media: MediaStore) {}

  get effectsAvailable() {
    return this.shader.available;
  }

  /* ---- canvases ---- */

  private take(w: number, h: number): Ctx {
    const canvas = this.pool.pop() ?? document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, w, h);
    }
    return ctx;
  }

  private give(ctx: Ctx) {
    if (this.pool.length < 12) this.pool.push(ctx.canvas);
  }

  /* ---- video ---- */

  private *videoLayers(
    project: Project,
    scene: Scene,
    frame: number,
    path = "",
    depth = 0,
  ): Generator<{ key: string; layer: Layer; asset: Asset; time: number }> {
    if (depth > MAX_NESTING) return;
    for (const layer of scene.layers) {
      if (frame < layer.in || frame >= layer.out) continue;
      if (layer.kind === "video") {
        const asset = project.assets.find((a) => a.id === layer.assetId);
        const time = ((frame - layer.start) / scene.fps) * layer.speed;
        if (asset)
          yield {
            key: path + layer.id,
            layer,
            asset,
            time: Math.min(Math.max(0, time), Math.max(0, asset.duration - 0.001)),
          };
      } else if (layer.kind === "scene") {
        const nested = project.scenes.find((s) => s.id === layer.sceneId);
        if (nested)
          yield* this.videoLayers(
            project,
            nested,
            nestedFrame(scene, layer, nested, frame),
            `${path}${layer.id}/`,
            depth + 1,
          );
      }
    }
  }

  hasVideo(project: Project, scene: Scene, depth = 0): boolean {
    return (
      depth <= MAX_NESTING &&
      scene.layers.some(
        (l) =>
          l.kind === "video" ||
          (l.kind === "scene" &&
            project.scenes.some((s) => s.id === l.sceneId && this.hasVideo(project, s, depth + 1))),
      )
    );
  }

  private slot(key: string, assetId: string): VideoSlot | null {
    const item = this.media.get(assetId);
    if (!item) return null;
    let slot = this.videos.get(key);
    if (slot && (slot.assetId !== assetId || slot.el.src !== item.url)) {
      slot.el.removeAttribute("src");
      slot = undefined;
    }
    if (!slot) {
      const el = document.createElement("video");
      el.muted = true;
      el.playsInline = true;
      el.preload = "auto";
      el.src = item.url;
      slot = { el, assetId, used: 0 };
      this.videos.set(key, slot);
    }
    slot.used = this.tick;
    return slot;
  }

  /**
   * Seeks every video to the exact frame and waits until each one is ready to draw.
   * Returns the names of videos that did not get there, whose picture may be wrong.
   */
  async prepare(project: Project, scene: Scene, frame: number): Promise<string[]> {
    this.tick++;
    const jobs: Promise<string | null>[] = [];
    for (const v of this.videoLayers(project, scene, frame)) {
      const slot = this.slot(v.key, v.asset.id);
      if (!slot) {
        jobs.push(Promise.resolve(v.asset.name));
        continue;
      }
      slot.el.pause();
      jobs.push(seek(slot.el, v.time + 0.0005).then((ok) => (ok ? null : v.asset.name)));
    }
    const late = (await Promise.all(jobs)).filter((x) => x !== null);
    this.dropIdleVideos();
    return late;
  }

  /** Keeps videos running alongside live playback, correcting any that drift. */
  follow(project: Project, scene: Scene, frame: number) {
    this.tick++;
    for (const v of this.videoLayers(project, scene, frame)) {
      const slot = this.slot(v.key, v.asset.id);
      if (!slot) continue;
      const { el } = slot;
      const rate = Math.min(16, Math.max(0.0625, v.layer.speed));
      if (el.playbackRate !== rate) el.playbackRate = rate;
      if (Math.abs(el.currentTime - v.time) > 0.2 && !el.seeking) el.currentTime = v.time;
      if (el.paused && !el.ended) void el.play().catch(() => {});
    }
    for (const s of this.videos.values()) if (s.used !== this.tick && !s.el.paused) s.el.pause();
  }

  pauseVideos() {
    for (const s of this.videos.values()) s.el.pause();
  }

  private dropIdleVideos() {
    for (const [key, s] of this.videos)
      if (s.used < this.tick - 200) {
        s.el.removeAttribute("src");
        s.el.load();
        this.videos.delete(key);
      }
  }

  /* ---- drawing ---- */

  render(
    target: HTMLCanvasElement,
    project: Project,
    scene: Scene,
    frame: number,
    opts: RenderOptions,
  ) {
    this.project = project;
    this.opts = opts;
    const w = Math.max(1, Math.round(scene.width * opts.scale));
    const h = Math.max(1, Math.round(scene.height * opts.scale));
    if (target.width !== w || target.height !== h) {
      target.width = w;
      target.height = h;
    }
    const ctx = target.getContext("2d")!;
    const out = this.renderScene(scene, frame, "", 0, !opts.transparent);
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(out.canvas, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    this.give(out);
  }

  private renderScene(
    scene: Scene,
    frame: number,
    path: string,
    depth: number,
    background: boolean,
  ): Ctx {
    const w = Math.max(1, Math.round(scene.width * this.opts.scale));
    const h = Math.max(1, Math.round(scene.height * this.opts.scale));
    const out = this.take(w, h);
    if (background) {
      out.fillStyle = scene.background;
      out.fillRect(0, 0, w, h);
    }
    if (depth > MAX_NESTING) return out;
    const mattes = new Set(
      scene.layers.map((l) => (l.matte.mode !== "none" ? l.matte.layerId : null)),
    );
    const solo = scene.layers.some((l) => l.solo && isVisual(l));

    for (let i = scene.layers.length - 1; i >= 0; i--) {
      const layer = scene.layers[i];
      if (!isVisual(layer) || !layer.visible || mattes.has(layer.id) || (solo && !layer.solo))
        continue;
      if (frame < layer.in || frame >= layer.out) continue;
      const opacity =
        Math.min(100, Math.max(0, layerReader(scene, layer, frame).num("opacity", 100))) / 100;
      if (!opacity) continue;

      if (layer.kind === "filter") {
        const fx = this.take(w, h);
        fx.drawImage(out.canvas, 0, 0);
        this.applyEffects(fx, scene, layer, frame);
        const area = this.take(w, h);
        area.fillStyle = "#fff";
        area.fillRect(0, 0, w, h);
        this.applyMasks(area, scene, layer, frame);
        this.applyMatte(area, scene, layer, frame, path, depth);
        fx.globalCompositeOperation = "destination-in";
        fx.globalAlpha = opacity;
        fx.drawImage(area.canvas, 0, 0);
        if (layer.blend === "source-over") {
          // Swap the covered part for the filtered version, so that blurs can also remove pixels.
          out.globalAlpha = opacity;
          out.globalCompositeOperation = "destination-out";
          out.drawImage(area.canvas, 0, 0);
          out.globalAlpha = 1;
          out.globalCompositeOperation = "lighter";
        } else out.globalCompositeOperation = layer.blend as GlobalCompositeOperation;
        out.drawImage(fx.canvas, 0, 0);
        this.give(area);
        this.give(fx);
      } else {
        const ctx = this.renderLayer(scene, layer, frame, path, depth, w, h);
        this.applyMatte(ctx, scene, layer, frame, path, depth);
        out.globalAlpha = opacity;
        out.globalCompositeOperation = layer.blend as GlobalCompositeOperation;
        out.drawImage(ctx.canvas, 0, 0);
        this.give(ctx);
      }
      out.globalAlpha = 1;
      out.globalCompositeOperation = "source-over";
    }
    return out;
  }

  /** A layer with its transform, masks and effects, on a canvas the size of the scene. */
  private renderLayer(
    scene: Scene,
    layer: Layer,
    frame: number,
    path: string,
    depth: number,
    w: number,
    h: number,
  ): Ctx {
    const samples =
      layer.motionBlur &&
      this.opts.blurSamples > 1 &&
      scene.shutter > 0 &&
      movesWithParents(scene, layer)
        ? this.opts.blurSamples
        : 1;
    const draw = (at: number) => {
      const ctx = this.take(w, h);
      const s = this.opts.scale;
      ctx.setTransform(...mul([s, 0, 0, s, 0, 0], worldMatrix(scene, layer, at)));
      this.drawContent(ctx, scene, layer, at, frame, path, depth);
      this.applyMasks(ctx, scene, layer, at);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return ctx;
    };
    // Samples are averaged in pairs, then pairs of pairs. Adding up n faint samples instead would
    // shift colors, because each one is rounded to 8 bits before it is added.
    const average = (first: number, count: number): Ctx => {
      if (count === 1) return draw(frame + ((first + 0.5) / samples - 0.5) * (scene.shutter / 360));
      const a = average(first, count / 2);
      const b = average(first + count / 2, count / 2);
      a.globalAlpha = 0.5;
      a.globalCompositeOperation = "destination-out";
      a.fillStyle = "#000";
      a.fillRect(0, 0, w, h);
      a.globalCompositeOperation = "lighter";
      a.drawImage(b.canvas, 0, 0);
      a.globalAlpha = 1;
      a.globalCompositeOperation = "source-over";
      this.give(b);
      return a;
    };
    const out = samples === 1 ? draw(frame) : average(0, samples);
    this.applyEffects(out, scene, layer, frame);
    return out;
  }

  private applyEffects(ctx: Ctx, scene: Scene, layer: Layer, frame: number) {
    for (const fx of layer.effects) {
      if (!fx.enabled) continue;
      const params: Record<string, PropValue> = {};
      for (const [k, p] of Object.entries(fx.props))
        params[k] = evalProp(p, `fx.${fx.id}.${k}`, evalCtx(scene, layer, frame));
      const result = this.shader.run(fx.type, ctx.canvas, params, this.opts.scale, frame);
      if (result !== ctx.canvas) replace(ctx, result);
    }
  }

  private applyMasks(ctx: Ctx, scene: Scene, layer: Layer, frame: number) {
    if (!layer.masks.length) return;
    const { width: w, height: h } = ctx.canvas;
    const s = this.opts.scale;
    const matrix = mul([s, 0, 0, s, 0, 0], worldMatrix(scene, layer, frame));
    const total = this.take(w, h);
    layer.masks.forEach((mask, i) => {
      const r = reader(mask.props, `mask.${mask.id}.`, evalCtx(scene, layer, frame));
      const one = this.take(w, h);
      one.fillStyle = "#fff";
      if (mask.inverted) {
        one.fillRect(0, 0, w, h);
        one.globalCompositeOperation = "destination-out";
      }
      one.setTransform(...matrix);
      one.beginPath();
      tracePath(one, r.path("path"));
      one.fill();
      const feather = r.num("feather");
      if (feather > 0)
        replace(one, this.shader.run("blur", one.canvas, { radius: feather }, s, frame));
      if (i === 0 && mask.mode !== "add") {
        total.fillStyle = "#fff";
        total.fillRect(0, 0, w, h);
      }
      total.globalAlpha = Math.min(1, Math.max(0, r.num("opacity", 100) / 100));
      total.globalCompositeOperation =
        mask.mode === "add"
          ? "source-over"
          : mask.mode === "subtract"
            ? "destination-out"
            : "destination-in";
      total.drawImage(one.canvas, 0, 0);
      total.globalAlpha = 1;
      this.give(one);
    });
    stencil(ctx, total.canvas, false);
    this.give(total);
  }

  private applyMatte(
    ctx: Ctx,
    scene: Scene,
    layer: Layer,
    frame: number,
    path: string,
    depth: number,
  ) {
    const { mode, layerId } = layer.matte;
    if (mode === "none" || layerId === layer.id) return;
    const source = scene.layers.find((l) => l.id === layerId);
    if (!source || !isVisual(source) || source.kind === "filter") return;
    const { width: w, height: h } = ctx.canvas;
    const cut = this.take(w, h);
    if (frame >= source.in && frame < source.out) {
      const m = this.renderLayer(scene, source, frame, path, depth, w, h);
      cut.globalAlpha = Math.min(
        1,
        Math.max(0, layerReader(scene, source, frame).num("opacity", 100) / 100),
      );
      cut.drawImage(m.canvas, 0, 0);
      cut.globalAlpha = 1;
      this.give(m);
      if (mode.startsWith("luma"))
        replace(cut, this.shader.run("luma-to-alpha", cut.canvas, {}, 1, frame));
    }
    stencil(ctx, cut.canvas, mode.endsWith("inverted"));
    this.give(cut);
  }

  private drawContent(
    ctx: Ctx,
    scene: Scene,
    layer: Layer,
    frame: number,
    wholeFrame: number,
    path: string,
    depth: number,
  ) {
    ctx.imageSmoothingQuality = "high";
    const r = layerReader(scene, layer, frame);
    switch (layer.kind) {
      case "solid": {
        const [w, h] = r.vec("size");
        ctx.fillStyle = r.str("fill", "#000000");
        ctx.fillRect(-w / 2, -h / 2, w, h);
        break;
      }
      case "image": {
        const img = this.media.get(layer.assetId)?.image;
        const a = this.project.assets.find((x) => x.id === layer.assetId);
        if (img && a) ctx.drawImage(img, -a.width / 2, -a.height / 2, a.width, a.height);
        else this.drawMissing(ctx, a);
        break;
      }
      case "video": {
        const el = this.videos.get(path + layer.id)?.el;
        const a = this.project.assets.find((x) => x.id === layer.assetId);
        if (el && a && el.readyState >= 2)
          ctx.drawImage(el, -a.width / 2, -a.height / 2, a.width, a.height);
        else if (!this.media.get(layer.assetId)) this.drawMissing(ctx, a);
        break;
      }
      case "scene": {
        const nested = this.project.scenes.find((s) => s.id === layer.sceneId);
        if (!nested) break;
        // Nested scenes are sampled on whole outer frames so that their videos stay in step.
        const sub = this.renderScene(
          nested,
          nestedFrame(scene, layer, nested, wholeFrame),
          `${path}${layer.id}/`,
          depth + 1,
          false,
        );
        ctx.drawImage(
          sub.canvas,
          -nested.width / 2,
          -nested.height / 2,
          nested.width,
          nested.height,
        );
        this.give(sub);
        break;
      }
      case "shape":
        this.drawShape(ctx, scene, layer, frame);
        break;
      case "text":
        this.drawText(ctx, scene, layer, frame);
        break;
    }
  }

  private drawMissing(ctx: Ctx, a: Asset | undefined) {
    const w = a?.width || 400;
    const h = a?.height || 300;
    ctx.fillStyle = "#e0624a55";
    ctx.fillRect(-w / 2, -h / 2, w, h);
  }

  private drawShape(ctx: Ctx, scene: Scene, layer: Layer, frame: number) {
    const r = layerReader(scene, layer, frame);
    const path = shapePath(scene, layer, frame);
    const mode = layer.opts.fillMode;
    let fill: string | CanvasGradient | null = null;
    if (mode === "solid") fill = r.str("fill");
    else if (mode === "linear" || mode === "radial") {
      const [x, y, w, h] = pathBounds(path);
      const cx = x + w / 2;
      const cy = y + h / 2;
      let g: CanvasGradient;
      if (mode === "radial")
        g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h, 0.01) / 2);
      else {
        const a = (r.num("gradientAngle", 90) * Math.PI) / 180;
        const half = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h) / 2;
        g = ctx.createLinearGradient(
          cx - Math.cos(a) * half,
          cy - Math.sin(a) * half,
          cx + Math.cos(a) * half,
          cy + Math.sin(a) * half,
        );
      }
      g.addColorStop(0, r.str("fill"));
      g.addColorStop(1, r.str("fill2"));
      fill = g;
    }

    const lineWidth = r.num("strokeWidth");
    const from = Math.min(r.num("trimStart"), r.num("trimEnd", 100)) / 100;
    const to = Math.max(r.num("trimStart"), r.num("trimEnd", 100)) / 100;
    const amount = Math.min(1, Math.max(0, to - from));
    const trimmed = amount < 1;
    const length = trimmed && lineWidth > 0 ? pathLength(path) : 0;

    const copies = Math.min(200, Math.max(1, Math.round(r.num("copies", 1))));
    const shift = r.vec("copyShift");
    const turn = (r.num("copyTurn") * Math.PI) / 180;
    const grow = r.num("copyScale", 100) / 100;
    const fade = r.num("copyFade", 100) / 100;
    // Copies turn and shrink around the pivot, so moving the pivot off center makes a ring.
    const pivot = r.vec("anchor");
    ctx.save();
    for (let i = 0; i < copies; i++) {
      ctx.globalAlpha = Math.max(0, copies > 1 ? 1 + (fade - 1) * (i / (copies - 1)) : 1);
      ctx.beginPath();
      tracePath(ctx, path);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (lineWidth > 0 && amount > 0) {
        ctx.strokeStyle = r.str("stroke");
        ctx.lineWidth = lineWidth;
        ctx.lineJoin = layer.opts.roundCaps ? "round" : "miter";
        ctx.lineCap = layer.opts.roundCaps ? "round" : "butt";
        if (trimmed && length > 0) {
          const start = (from + r.num("trimOffset") / 100) * length;
          ctx.setLineDash([amount * length, length - amount * length]);
          ctx.lineDashOffset = -start;
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.translate(shift[0] + pivot[0], shift[1] + pivot[1]);
      ctx.rotate(turn);
      ctx.scale(grow, grow);
      ctx.translate(-pivot[0], -pivot[1]);
    }
    ctx.restore();
  }

  private drawText(ctx: Ctx, scene: Scene, layer: Layer, frame: number) {
    const t = layoutText(scene, layer, frame);
    const { r, size, tracking, lineHeight } = t;
    ctx.font = fontString(layer, size);
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.lineJoin = "round";
    ctx.fillStyle = r.str("fill");
    ctx.strokeStyle = r.str("stroke");
    ctx.lineWidth = r.num("strokeWidth") * 2;
    const paint = (s: string, x: number, y: number) => {
      if (ctx.lineWidth > 0 && r.num("strokeWidth") > 0) ctx.strokeText(s, x, y);
      ctx.fillText(s, x, y);
    };
    const lineX = (w: number) => (t.align === "left" ? 0 : t.align === "right" ? -w : -w / 2);
    const lineY = (i: number) => -t.height / 2 + (i + 0.5) * lineHeight;
    const reveal = r.num("reveal", 100) / 100;

    // Drawing whole lines keeps ligatures and joined scripts intact.
    if (reveal >= 1 && !tracking) {
      t.lines.forEach((l, i) => {
        paint(l.text, lineX(l.width), lineY(i));
      });
      return;
    }

    const by = layer.opts.revealBy;
    const glyphs: { s: string; x: number; y: number; w: number; unit: number }[] = [];
    let unit = -1;
    t.lines.forEach((l, i) => {
      if (by === "line") unit++;
      let before = "";
      let inWord = false;
      letters(l.text).forEach((s, n) => {
        const space = !s.trim();
        if (by === "word") {
          if (!space && !inWord) unit++;
          inWord = !space;
        } else if (by !== "line" && !space) unit++;
        const x = lineX(l.width) + ctx.measureText(before).width + n * tracking;
        before += s;
        if (!space) glyphs.push({ s, x, y: lineY(i), w: ctx.measureText(s).width, unit });
      });
    });
    const count = unit + 1;
    const overlap = 1 + (r.num("revealSpread", 25) / 100) * count;
    const strength = r.num("revealAmount", 100) / 100;
    for (const g of glyphs) {
      const u =
        reveal >= 1
          ? 1
          : Math.min(1, Math.max(0, (reveal * (count - 1 + overlap) - g.unit) / overlap));
      if (u <= 0) continue;
      if (u >= 1 || layer.opts.revealStyle === "type") {
        paint(g.s, g.x, g.y);
        continue;
      }
      const e = 1 - (1 - u) ** 3;
      const away = (1 - e) * strength;
      ctx.save();
      ctx.globalAlpha = Math.min(1, u * 2);
      ctx.translate(g.x + g.w / 2, g.y);
      switch (layer.opts.revealStyle) {
        case "rise":
          ctx.translate(0, away * size * 0.8);
          break;
        case "drop":
          ctx.translate(0, -away * size * 0.8);
          break;
        case "pop": {
          const k = Math.max(0, 1 - away);
          ctx.scale(k, k);
          break;
        }
        case "turn":
          ctx.rotate(-away * 1.4);
          ctx.translate(0, away * size * 0.4);
          break;
      }
      paint(g.s, -g.w / 2, 0);
      ctx.restore();
    }
  }
}

function replace(ctx: Ctx, from: HTMLCanvasElement) {
  if (from === ctx.canvas) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(from, 0, 0);
  ctx.restore();
}

function stencil(ctx: Ctx, mask: HTMLCanvasElement, inverted: boolean) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = inverted ? "destination-out" : "destination-in";
  ctx.drawImage(mask, 0, 0);
  ctx.restore();
}

/** Resolves to true when the element shows the requested time, or false on an error or after 5 seconds. */
function seek(el: HTMLVideoElement, time: number): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      el.removeEventListener("seeked", done);
      el.removeEventListener("error", fail);
      el.removeEventListener("loadedmetadata", go);
      resolve(ok);
    };
    const done = () => finish(true);
    const fail = () => finish(false);
    const timer = setTimeout(fail, 5000);
    const go = () => {
      if (Math.abs(el.currentTime - time) < 0.001 && el.readyState >= 2 && !el.seeking)
        return done();
      el.addEventListener("seeked", done);
      el.currentTime = time;
    };
    if (el.error) return fail();
    el.addEventListener("error", fail);
    if (el.readyState >= 1) go();
    else el.addEventListener("loadedmetadata", go, { once: true });
  });
}

/** Finds the front-most layer under a scene point. */
export function hitTest(
  project: Project,
  scene: Scene,
  frame: number,
  p: Pt,
  toLocal: (m: Mat, p: Pt) => Pt | null,
): Layer | null {
  const solo = scene.layers.some((l) => l.solo && isVisual(l));
  for (const l of scene.layers) {
    if (!l.visible || l.locked || l.kind === "filter" || l.kind === "audio" || (solo && !l.solo))
      continue;
    if (frame < l.in || frame >= l.out) continue;
    const b = layerBounds(project, scene, l, frame);
    const q = b && toLocal(worldMatrix(scene, l, frame), p);
    if (!b || !q) continue;
    // Thin lines and rigs get a few pixels of slack.
    const pad = Math.max(0, 8 - Math.min(b[2], b[3]) / 2);
    if (
      q[0] >= b[0] - pad &&
      q[0] <= b[0] + b[2] + pad &&
      q[1] >= b[1] - pad &&
      q[1] <= b[1] + b[3] + pad
    )
      return l;
  }
  return null;
}
