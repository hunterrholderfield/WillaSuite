import {
  bands,
  identity,
  labToLms,
  lmsToLab,
  lmsToWork,
  type Rgb,
  srgbToWork,
  whiteBalance,
  workToLms,
  workToP3,
  workToSrgb,
} from "../model/color";
import { MAX_HEALS, MAX_MASKS } from "../model/edits";
import { cropOf, mapping, type Size, span, upright } from "../model/geometry";
import { bake, LUT_SIZE } from "../model/tone";
import type { Edits, Mask, Wheel } from "../model/types";
import { type GL, Program, Target, texture } from "./gl";
import { DAB_VERTEX, passes, VERTEX } from "./shaders";
import type { Source } from "./source";

/** What part of the stage to draw, and how large. */
export interface View {
  /** Stage position of the top left corner, in full photo pixels from the middle. */
  x: number;
  y: number;
  /** Photo pixels per drawn pixel. */
  step: number;
  w: number;
  h: number;
}

export interface Options {
  /** Draws only this part, in pixels from the left. For comparing two versions. */
  from?: number;
  until?: number;
  clipping?: boolean;
  /** Id of a mask to show in red. */
  showMask?: number | null;
  wide?: boolean;
}

const SURVEY = 640;
const MASK_EDGE = 1536;
/** Passes that look at neighbors need a border around each piece of an export. */
const BORDER = 24;
const PIECE = 2048;

interface Loaded {
  source: Source;
  size: Size;
  tex: WebGLTexture;
  shapes: WebGLTexture;
  air: Rgb;
  /** Photo pixels per pixel of the loaded copy. */
  shrink: number;
}

const wheelTint = (w: Wheel) => {
  const a = (w.hue * Math.PI) / 180,
    s = (w.sat / 100) * 0.11;
  return [Math.cos(a) * s, Math.sin(a) * s, (w.lum / 100) * 0.12];
};

const levelsFor = (w: number, h: number) => Math.floor(Math.log2(Math.max(w, h))) + 1;

export class Engine {
  readonly gl: GL;
  private programs = new Map<string, Program>();
  private loaded: Loaded | null = null;
  private targets = new Map<string, Target>();
  private placedKey = "";
  private placed: Target | null = null;
  private lut: WebGLTexture;
  private lutKey: unknown[] = [];
  private masks: { tex: WebGLTexture; w: number; h: number } | null = null;
  private maskKeys: (Mask | null)[] = [];
  private maskBuffer: WebGLFramebuffer;
  private dabs: WebGLBuffer;
  private plainVao: WebGLVertexArrayObject;
  private dabVao: WebGLVertexArrayObject;
  private generation = 0;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      powerPreference: "high-performance",
    }) as GL | null;
    if (!gl?.getExtension("EXT_color_buffer_float"))
      throw new Error(
        "WillaPhoto needs a graphics card with WebGL 2. Updating the graphics driver often helps.",
      );
    this.gl = gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    this.lut = texture(gl, LUT_SIZE, 1, gl.RGBA32F);
    this.maskBuffer = gl.createFramebuffer();
    this.dabs = gl.createBuffer();
    this.plainVao = gl.createVertexArray();
    this.dabVao = gl.createVertexArray();
  }

  get maxEdge() {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  get source() {
    return this.loaded?.source ?? null;
  }

  private program(name: keyof typeof passes) {
    let p = this.programs.get(name);
    if (!p) {
      p = new Program(this.gl, passes[name], name === "DAB" ? DAB_VERTEX : VERTEX);
      this.programs.set(name, p);
    }
    return p;
  }

  /** Reuses pictures between frames. They are remade only when the size changes. */
  private target(name: string, w: number, h: number, format: number, smooth = false) {
    const old = this.targets.get(name);
    if (old && old.w === w && old.h === h) return old;
    old?.free();
    const made = new Target(this.gl, w, h, format, smooth);
    this.targets.set(name, made);
    return made;
  }

  private draw(to: Target | null, w = to?.w ?? 0, h = to?.h ?? 0) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.buffer ?? null);
    gl.viewport(0, 0, w, h);
    gl.bindVertexArray(this.plainVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ---------- loading a photo ---------- */

  unload() {
    const { gl, loaded } = this;
    if (!loaded) return;
    gl.deleteTexture(loaded.tex);
    gl.deleteTexture(loaded.shapes);
    this.loaded = null;
    this.placedKey = "";
  }

  load(source: Source) {
    if (this.loaded?.source === source) return;
    const { gl } = this,
      { width: w, height: h } = source,
      old = this.loaded;
    if (Math.max(w, h) > this.maxEdge)
      throw new Error("This photo is too large for the graphics card.");
    while (gl.getError()) {
      /* Forget problems from before. */
    }
    const levels = levelsFor(w, h);
    let tex: WebGLTexture;
    if (source.kind === "srgb") {
      tex = texture(gl, w, h, gl.SRGB8_ALPHA8, { smooth: true, levels });
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        w,
        h,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        source.data as Uint8Array,
      );
    } else {
      // Three values per pixel save a quarter of the way here, but smaller copies need four.
      const raw = texture(gl, w, h, gl.RGB16F);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        w,
        h,
        gl.RGB,
        gl.HALF_FLOAT,
        source.data as Uint16Array,
      );
      tex = texture(gl, w, h, gl.RGBA16F, { smooth: true, levels });
      const buffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.program("COPY").use({ uTex: { tex: raw } });
      gl.viewport(0, 0, w, h);
      gl.bindVertexArray(this.plainVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.deleteFramebuffer(buffer);
      gl.deleteTexture(raw);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() === gl.OUT_OF_MEMORY) {
      gl.deleteTexture(tex);
      throw new Error("The graphics card has too little memory for this photo.");
    }
    const next = {
      source,
      tex,
      size: { w: source.fullWidth, h: source.fullHeight },
      shrink: source.fullWidth / w,
    };
    this.loaded = { ...next, ...this.survey(next) };
    if (old) {
      gl.deleteTexture(old.tex);
      gl.deleteTexture(old.shapes);
    }
    this.placedKey = "";
    this.generation++;
    // Masks are drawn on the shape of the photo, which may have changed.
    this.maskKeys = [];
  }

  private inMatrix(source: Source) {
    return source.kind === "srgb" ? srgbToWork : identity;
  }

  /** Learns where the photo is bright, dark and hazy. */
  private survey({ source, tex }: Pick<Loaded, "source" | "tex">) {
    const { gl } = this,
      k = Math.min(1, SURVEY / Math.max(source.width, source.height)),
      w = Math.max(1, Math.round(source.width * k)),
      h = Math.max(1, Math.round(source.height * k)),
      lod = Math.max(0, Math.log2(1 / k)),
      make = (name: string) => this.target(name, w, h, gl.RGBA32F),
      first = make("survey1"),
      second = make("survey2"),
      look = (air: Rgb) => {
        this.program("SURVEY").use({
          uSrc: { tex },
          uIn: this.inMatrix(source),
          uAir: air,
          uLod: lod,
          uSize: [w, h],
        });
        this.draw(first);
      };
    look([1, 1, 1]);
    const seen = new Float32Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, seen);
    // Haze has the brightness of the places where even the darkest color is bright.
    const all: [dark: number, light: number][] = [];
    for (let i = 0; i < seen.length; i += 4 * 7) all.push([seen[i + 2], 2 ** seen[i]]);
    all.sort((a, b) => b[0] - a[0]);
    const top = all.slice(0, Math.max(1, Math.ceil(all.length * 0.01))),
      level = Math.max(0.05, top.reduce((n, x) => n + x[1], 0) / top.length),
      air: Rgb = [level, level, level];
    look(air);
    const blur = (from: Target, to: Target, way: number[], reach: number) => {
        this.program("BLUR").use({ uTex: { tex: from.tex }, uWay: way, uReach: reach });
        this.draw(to);
      },
      reach = Math.max(1, Math.round((28 * Math.max(w, h)) / SURVEY));
    blur(first, second, [1, 0], reach);
    blur(second, first, [0, 1], reach);
    this.program("SOLVE").use({ uTex: { tex: first.tex } });
    this.draw(second);
    const last = new Target(gl, w, h, gl.RGBA16F, true),
      soft = Math.max(1, Math.round(reach / 2));
    blur(second, first, [1, 0], soft);
    blur(first, last, [0, 1], soft);
    gl.deleteFramebuffer(last.buffer);
    return { shapes: last.tex, air };
  }

  /* ---------- masks ---------- */

  private drawMasks(list: Mask[]) {
    const { gl, loaded } = this;
    if (!loaded || !list.length) return;
    const [sx, sy] = span(loaded.size),
      w = Math.max(1, Math.round(MASK_EDGE * sx)),
      h = Math.max(1, Math.round(MASK_EDGE * sy));
    if (!this.masks || this.masks.w !== w || this.masks.h !== h) {
      if (this.masks) gl.deleteTexture(this.masks.tex);
      const tex = texture(gl, w, h, gl.R8, { smooth: true, layers: MAX_MASKS });
      this.masks = { tex, w, h };
      this.maskKeys = [];
    }
    const { tex } = this.masks;
    for (const [i, mask] of list.entries()) {
      const old = this.maskKeys[i];
      if (old && old.shape === mask.shape && old.strokes === mask.strokes) continue;
      // While painting only the newest stroke is new, so it can go on top of the rest.
      const more =
        old &&
        old.id === mask.id &&
        old.shape === mask.shape &&
        mask.strokes.length > old.strokes.length &&
        old.strokes.every((s, n) => s === mask.strokes[n]);
      this.maskKeys[i] = mask;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskBuffer);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, i);
      gl.viewport(0, 0, w, h);
      if (!more) {
        const s = mask.shape,
          a =
            s.kind === "linear"
              ? [s.x0, s.y0, s.x1, s.y1]
              : s.kind === "radial"
                ? [s.x, s.y, s.rx, s.ry]
                : [0, 0, 0, 0],
          turn = s.kind === "radial" ? (s.angle * Math.PI) / 180 : 0;
        this.program("SHAPE").use({
          uSize: [w, h],
          uSpan: [sx, sy],
          uKind: { brush: 0, linear: 1, radial: 2 }[s.kind],
          uA: a,
          uB: [Math.cos(turn), Math.sin(turn), s.kind === "radial" ? s.feather / 100 : 0, 0],
        });
        gl.bindVertexArray(this.plainVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      const fresh = more ? mask.strokes.slice(old.strokes.length) : mask.strokes;
      if (!fresh.length) continue;
      gl.enable(gl.BLEND);
      gl.bindVertexArray(this.dabVao);
      const dab = this.program("DAB");
      for (const stroke of fresh) {
        const spots = dabsOf(stroke);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dabs);
        gl.bufferData(gl.ARRAY_BUFFER, spots, gl.STREAM_DRAW);
        const at = gl.getAttribLocation(dab.id, "aDab");
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(at, 1);
        gl.blendFunc(stroke.erase ? gl.ZERO : gl.ONE, gl.ONE_MINUS_SRC_COLOR);
        dab.use({ uSpan: [sx, sy], uFeather: stroke.feather / 100 });
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, spots.length / 4);
      }
      gl.disable(gl.BLEND);
    }
  }

  /* ---------- drawing ---------- */

  private space(e: Edits, view: View) {
    const m = mapping(this.loaded?.size ?? { w: 1, h: 1 }, e);
    return {
      uOrigin: [view.x, view.y],
      uStep: view.step,
      uPlane: m.plane,
      uToUv: m.uv,
      uBend: m.bend,
    };
  }

  /** The passes before light and color. Their result is kept while only sliders move. */
  private place(e: Edits, view: View, keep: boolean): Target {
    const { gl, loaded } = this;
    if (!loaded) throw new Error("No photo is open.");
    const { source, tex, size, shrink } = loaded,
      { w, h } = view,
      key = JSON.stringify([
        this.generation,
        view,
        e.turns,
        e.flipX,
        e.flipY,
        e.angle,
        e.vertical,
        e.horizontal,
        e.distortion,
        e.fringeRed,
        e.fringeBlue,
        e.lensShade,
        e.heals,
        e.sharpen,
        e.sharpenRadius,
        e.sharpenEdges,
        e.noise,
        e.noiseColor,
      ]);
    if (keep && key === this.placedKey && this.placed) return this.placed;
    const heals = e.heals.slice(0, MAX_HEALS),
      // The screen keeps its pictures while small ones are made in between.
      use = keep ? "screen" : "other",
      a = this.target(`${use}-a`, w, h, gl.RGBA16F),
      b = this.target(`${use}-b`, w, h, gl.RGBA16F);
    let now = a,
      spare = b;
    this.program("PLACED").use({
      ...this.space(e, view),
      uFlipRow: 0,
      uSrc: { tex },
      uIn: this.inMatrix(source),
      uSrcSize: [source.width, source.height],
      uSpan: span(size),
      uFringe: [e.fringeRed * 2.5e-5, e.fringeBlue * 2.5e-5],
      uShade: (e.lensShade / 100) * 1.2,
      uLod: Math.log2(view.step / shrink),
      uHeals: heals.length,
      ...(heals.length && {
        uHealAt: heals.flatMap((x) => [x.x, x.y, x.fromX, x.fromY]),
        uHealHow: heals.flatMap((x) => [
          x.radius,
          x.feather / 100,
          x.opacity / 100,
          x.kind === "heal" ? 1 : 0,
        ]),
      }),
    });
    this.draw(now);
    const pass = () => {
      this.draw(spare);
      [now, spare] = [spare, now];
    };
    // Seen from afar, noise has averaged out and sharpening would not show.
    const near = Math.min(1, 1 / view.step);
    if ((e.noise || e.noiseColor) && near > 0.15)
      for (const gap of near > 0.6 ? [1, 2, 4] : [1, 2]) {
        this.program("DENOISE").use({
          uTex: { tex: now.tex },
          uGap: gap,
          uStrength: [(e.noise / 100) * near, (e.noiseColor / 100) * near],
        });
        pass();
      }
    if (e.sharpen && near > 0.3) {
      this.program("SHARPEN").use({
        uTex: { tex: now.tex },
        uAmount: (e.sharpen / 100) * 2.4,
        uRadius: Math.max(0.45, (e.sharpenRadius * 0.9) / view.step),
        uEdges: e.sharpenEdges / 100,
      });
      pass();
    }
    if (keep) {
      this.placed = now;
      this.placedKey = key;
    }
    return now;
  }

  private finish(e: Edits, view: View, pixels: Target, to: Target | null, options: Options) {
    const { gl, loaded } = this;
    if (!loaded) return;
    const { source, tex, size, shapes, air, shrink } = loaded,
      { raw } = source,
      lutKey = [e.curves, e.contrast, e.whites, e.blacks, raw];
    if (lutKey.some((v, i) => v !== this.lutKey[i])) {
      this.lutKey = lutKey;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.lut);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LUT_SIZE, 1, gl.RGBA, gl.FLOAT, bake(e, raw));
    }
    const masks = e.masks.filter((m) => m.on || m.id === options.showMask).slice(0, MAX_MASKS);
    this.drawMasks(masks);
    const up = upright(size, e),
      crop = cropOf(size, e),
      mix = [e.bandHue, e.bandSat, e.bandLum].some((list) => list.some(Boolean)),
      wheels = [e.gradeShadows, e.gradeMids, e.gradeHighlights, e.gradeAll],
      grade = wheels.some((w) => w.sat || w.lum),
      on = (m: Mask) => (m.on ? 1 : 0),
      a = (m: Mask) => m.amounts;
    this.program("FINISH").use({
      ...this.space(e, view),
      uFlipRow: to ? 0 : view.h,
      uTex: { tex: pixels.tex },
      uSrc: { tex },
      uShapes: { tex: shapes },
      uLut: { tex: this.lut },
      uMaskTex: { tex: this.masks?.tex ?? this.noMasks(), array: true },
      uIn: this.inMatrix(source),
      uWhite: whiteBalance(source.kelvin, e.temp, e.tint),
      uOut: options.wide ? workToP3 : workToSrgb,
      uToLms: workToLms,
      uToLab: lmsToLab,
      uFromLab: labToLms,
      uFromLms: lmsToWork,
      uAir: air,
      uSpan: span(size),
      uSrcSize: [source.width, source.height],
      uTextureLod: Math.max(0, Math.log2((Math.max(size.w, size.h) * 0.0016) / shrink)),
      uExposure: e.exposure + source.baseline,
      uPeak: raw ? Math.min(source.headroom, 1.35) : 1,
      uKnee: raw ? 0.55 : 0.7,
      uLocal: [e.highlights / 100, e.shadows / 100, e.texture / 100, e.clarity / 100],
      uHaze: e.dehaze / 100,
      uColor: [e.saturation / 100, e.vibrance / 100],
      uMono: e.mono,
      uMix: mix,
      uGrade: grade,
      uLabOn: mix || grade || e.mono || e.vibrance !== 0,
      uBand: bands.flatMap((_, i) => [e.bandHue[i] / 100, e.bandSat[i] / 100, e.bandLum[i] / 100]),
      uBandAt: bands.map((x) => x.hue),
      uGradeTint: wheels.flatMap(wheelTint),
      uBalance: e.gradeBalance / 100,
      uCrop: [(crop.x - 0.5) * up.w, (crop.y - 0.5) * up.h, crop.w * up.w, crop.h * up.h],
      uVignette: [e.vignette / 100, e.vignetteSize / 100, e.vignetteFeather / 100],
      uGrain: [
        e.grain / 100,
        (0.35 + (e.grainSize / 100) * 2.2) * (Math.max(size.w, size.h) / 4000),
        view.step,
      ],
      uMasks: masks.length,
      ...(masks.length && {
        uM1: masks.flatMap((m) => [
          a(m).exposure * on(m),
          (a(m).contrast / 100) * on(m),
          (a(m).highlights / 100) * on(m),
          (a(m).shadows / 100) * on(m),
        ]),
        uM2: masks.flatMap((m) => [
          (a(m).temp / 100) * on(m),
          (a(m).tint / 100) * on(m),
          (a(m).saturation / 100) * on(m),
          (a(m).texture / 100) * on(m),
        ]),
        uM3: masks.flatMap((m) => [
          (a(m).clarity / 100) * on(m),
          (a(m).dehaze / 100) * on(m),
          m.invert ? 1 : 0,
          { none: 0, light: 1, color: 2 }[m.range.kind],
        ]),
        uM4: masks.flatMap(({ range: r }) =>
          r.kind === "light"
            ? [r.low, r.high, r.soft, 0]
            : r.kind === "color"
              ? [r.a, r.b, r.reach, 0]
              : [0, 0, 0, 0],
        ),
      }),
      uShowMask: masks.findIndex((m) => m.id === options.showMask),
      uClipping: !!options.clipping,
      uDither: !to,
      uFloat: to ? 1 : 0,
    });
    this.draw(to, view.w, view.h);
  }

  private empty: WebGLTexture | null = null;
  private noMasks() {
    this.empty ??= texture(this.gl, 1, 1, this.gl.R8, { layers: 1 });
    return this.empty;
  }

  /** Draws on the canvas, which has to have the size of the view. */
  show(e: Edits, view: View, options: Options = {}) {
    const { gl } = this;
    if (!this.loaded) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    const pixels = this.place(e, view, true),
      from = Math.max(0, Math.round(options.from ?? 0)),
      until = Math.min(view.w, Math.round(options.until ?? view.w)),
      part = from > 0 || until < view.w;
    if (part) {
      const whole = this.target("part", view.w, view.h, gl.RGBA16F);
      this.finish(e, view, pixels, whole, options);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(from, 0, until - from, view.h);
      this.flipCopy(whole, view);
      gl.disable(gl.SCISSOR_TEST);
    } else this.finish(e, view, pixels, null, options);
  }

  /** Puts a stored picture, first row first, on the canvas. */
  private flipCopy(from: Target, view: View) {
    this.program("FLIP").use({ uTex: { tex: from.tex }, uH: view.h });
    this.draw(null, view.w, view.h);
  }

  /** The finished colors as numbers from 0 to 1, four per pixel, first row first. */
  private readBack(e: Edits, view: View, options: Options): Target {
    const pixels = this.place(e, view, false),
      to = this.target("out", view.w, view.h, this.gl.RGBA16F);
    this.finish(e, view, pixels, to, options);
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, to.buffer);
    return to;
  }

  /** The whole crop, small. For small pictures, histograms and automatic settings. */
  small(
    e: Edits,
    edge: number,
    options: Options = {},
  ): { w: number; h: number; data: Float32Array } {
    const view = this.whole(e, edge),
      { gl } = this;
    this.readBack(e, view, options);
    const data = new Float32Array(view.w * view.h * 4);
    gl.readPixels(0, 0, view.w, view.h, gl.RGBA, gl.FLOAT, data);
    return { w: view.w, h: view.h, data };
  }

  /** A view that fits the whole crop into a long edge. */
  whole(e: Edits, edge: number): View {
    const size = this.loaded?.size ?? { w: 1, h: 1 },
      up = upright(size, e),
      c = cropOf(size, e),
      w = c.w * up.w,
      h = c.h * up.h,
      step = Math.max(1e-6, Math.max(w, h) / edge);
    return {
      x: (c.x - 0.5) * up.w,
      y: (c.y - 0.5) * up.h,
      step,
      w: Math.max(1, Math.round(w / step)),
      h: Math.max(1, Math.round(h / step)),
    };
  }

  /** The color of the photo itself around a place on the stage, before any light or color. */
  sample(e: Edits, x: number, y: number, reach: number): Rgb {
    const n = 9,
      step = Math.max(1, reach / n),
      view: View = { x: x - (n / 2) * step, y: y - (n / 2) * step, step, w: n, h: n },
      bare = { ...e, sharpen: 0, noise: 0, noiseColor: 0 },
      { gl } = this,
      got = this.place(bare, view, false),
      data = new Float32Array(n * n * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, got.buffer);
    gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, data);
    const sum: Rgb = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4)
      for (let c = 0; c < 3; c++) sum[c] += data[i + c] / (n * n);
    return sum;
  }

  /**
   * Renders the finished photo piece by piece, so that memory stays small. `size` is how
   * large the whole result is. Pieces have 8 or 16 bits per color and four colors.
   */
  async pieces(
    e: Edits,
    size: Size,
    deep: boolean,
    wide: boolean,
    take: (x: number, y: number, w: number, h: number, data: Uint8Array) => Promise<void>,
  ) {
    const { gl } = this,
      all = this.whole(e, Math.max(size.w, size.h)),
      max = Math.min(PIECE, this.maxEdge - BORDER * 2);
    for (let y = 0; y < size.h; y += max)
      for (let x = 0; x < size.w; x += max) {
        const w = Math.min(max, size.w - x),
          h = Math.min(max, size.h - y),
          view: View = {
            x: all.x + (x - BORDER) * all.step,
            y: all.y + (y - BORDER) * all.step,
            step: all.step,
            w: w + BORDER * 2,
            h: h + BORDER * 2,
          };
        this.readBack(e, view, { wide });
        const data = new Float32Array(w * h * 4);
        gl.readPixels(BORDER, BORDER, w, h, gl.RGBA, gl.FLOAT, data);
        await take(x, y, w, h, deep ? to16(data) : to8(data, w));
      }
    for (const name of ["other-a", "other-b", "out"]) {
      this.targets.get(name)?.free();
      this.targets.delete(name);
    }
  }

  free() {
    this.unload();
    for (const t of this.targets.values()) t.free();
    for (const p of this.programs.values()) p.free();
    this.targets.clear();
    this.programs.clear();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

/** Dots along a stroke, close enough to look like a line. */
export const dabsOf = (s: Mask["strokes"][number]): Float32Array<ArrayBuffer> => {
  const out: number[] = [],
    flow = s.flow / 100,
    gap = Math.max(s.radius * 0.18, 0.0008),
    add = (x: number, y: number) => out.push(x, y, s.radius, flow),
    p = s.points;
  if (p.length < 2) return new Float32Array();
  add(p[0], p[1]);
  let left = gap;
  for (let i = 2; i < p.length; i += 2) {
    const dx = p[i] - p[i - 2],
      dy = p[i + 1] - p[i - 1],
      d = Math.hypot(dx, dy);
    let at = left;
    for (; at <= d; at += gap) add(p[i - 2] + (dx * at) / d, p[i - 1] + (dy * at) / d);
    left = at - d;
  }
  return new Float32Array(out);
};

const to16 = (data: Float32Array): Uint8Array => {
  const out = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++)
    out[i] = Math.min(65535, Math.max(0, data[i] * 65535 + 0.5));
  return new Uint8Array(out.buffer);
};

/** Rounds with a fine pattern, so that skies do not get steps. */
const to8 = (data: Float32Array, w: number): Uint8Array => {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const n = i / 4,
      x = n % w,
      y = (n / w) | 0,
      pattern = ((x * 0.7548776662 + y * 0.5698402909) % 1) - 0.5;
    for (let c = 0; c < 3; c++) {
      const v = data[i + c] * 255,
        near = Math.round(v);
      // Values that are already whole stay as they are.
      out[i + c] = Math.abs(v - near) < 0.15 ? near : Math.round(v + pattern * 0.9);
    }
    out[i + 3] = 255;
  }
  return out;
};
