import { fadeAt, sample, sourceTime, type TrackSample, toSeconds, videoAt } from "../core/time";
import type { Clip, Effect, Lut, Sequence, TitleSpec } from "../core/types";
import { BLEND_MODES } from "../core/types";
import { EFFECT_SHADERS, effectSource, type Params } from "./effect-shaders";
import { FRAGMENT_HEAD, Gfx, type Target, type Uniforms } from "./gl";
import { lutBytes } from "./lut";
import { captionTitle, drawTitle, layoutTitle, titleKey, titleMotion } from "./titles";
import { TRANSITION_SHADERS, transitionSource } from "./transitions";
import { VIDEO_EFFECTS } from "./video-effects";

export { loadFonts } from "./titles";

/** A decoded picture, ready to upload to the graphics card. */
export interface Picture {
  source: TexImageSource;
  /** As displayed. */
  width: number;
  height: number;
  /** Changes whenever the pixels do, so that a still picture is uploaded once. */
  key: string;
}

export type PictureLookup = (clip: Clip, mediaTime: number) => Picture | null;

/** x, y, width and height in sequence px, measured from the middle of a clip. */
type Rect = [number, number, number, number];

/** Something ready to be placed on the picture. */
interface Layer {
  texture: WebGLTexture;
  /** The area the texture covers. */
  rect: Rect;
  /** The part of it that is drawn. */
  crop: Rect;
  /** Column by column, from clip px to sequence px. */
  matrix: number[];
  /** How much the matrix enlarges. */
  zoom: number;
  opacity: number;
  /** The texture covers the whole picture, and the clip's shape only says where it shows. */
  whole: boolean;
}

interface CachedTexture {
  texture: WebGLTexture;
  width: number;
  height: number;
  mips: boolean;
  used: number;
}

/** Larger effect buffers cost more than they show. */
const MAX_BUFFER = 4096;
/** Textures kept after they were last drawn, for stepping back and forth. */
const IDLE_TEXTURES = 6;

const LAYER_VERTEX = `#version 300 es
uniform mat3 uMatrix;
uniform vec4 uCrop;
uniform vec2 uPicture;
/** One output pixel in clip px, so that edges can be smoothed just outside the clip. */
uniform float uPixel;
out vec2 vAt;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vAt = uCrop.xy + corner * uCrop.zw + (corner * 2.0 - 1.0) * uPixel;
  vec2 to = (uMatrix * vec3(vAt, 1.0)).xy / uPicture;
  gl_Position = vec4(to * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Blending follows the W3C compositing formulas, on gamma-encoded colors as editors expect. */
const layerFragment = (blends: boolean) => `${FRAGMENT_HEAD}
uniform sampler2D uTexture;
uniform sampler2D uBelow;
uniform vec4 uRect;
uniform vec4 uCrop;
uniform vec2 uOutput;
uniform float uPixel;
uniform float uOpacity;
uniform int uWhole;
uniform int uBlend;
in vec2 vAt;
out vec4 result;
vec3 mixed(vec3 b, vec3 s) {
  if (uBlend == 1) return b * s;
  if (uBlend == 2) return b + s - b * s;
  if (uBlend == 3) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b));
  if (uBlend == 4) return min(b, s);
  if (uBlend == 5) return max(b, s);
  if (uBlend == 6) return min(b + s, 1.0);
  if (uBlend == 7) {
    vec3 d = mix(sqrt(b), ((16.0 * b - 12.0) * b + 4.0) * b, step(b, vec3(0.25)));
    return mix(b + (2.0 * s - 1.0) * (d - b), b - (1.0 - 2.0 * s) * b * (1.0 - b), step(s, vec3(0.5)));
  }
  return abs(b - s);
}
void main() {
  vec2 near = min(vAt - uCrop.xy, uCrop.xy + uCrop.zw - vAt) / uPixel;
  vec2 inside = clamp(near + 0.5, 0.0, 1.0);
  vec2 uv = uWhole == 1 ? gl_FragCoord.xy / uOutput : (vAt - uRect.xy) / uRect.zw;
  vec4 c = texture(uTexture, uv);
  c = vec4(clamp(c.rgb, 0.0, c.a), c.a) * inside.x * inside.y * uOpacity;
${
  blends
    ? `  vec4 below = texelFetch(uBelow, ivec2(gl_FragCoord.xy), 0);
  vec3 b = below.a > 0.0 ? clamp(below.rgb / below.a, 0.0, 1.0) : vec3(0.0);
  vec3 s = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
  result = vec4(c.rgb * (1.0 - below.a) + below.rgb * (1.0 - c.a) + c.a * below.a * mixed(b, s),
    c.a + below.a - c.a * below.a);`
    : "  result = c;"
}
}`;

/** Turns the picture the right way up for the canvas, over black. */
const PRESENT = `${FRAGMENT_HEAD}
uniform sampler2D uSrc;
in vec2 vUv;
out vec4 result;
void main() { result = vec4(texture(uSrc, vUv).rgb, 1.0); }`;

const EFFECT_DEFS = new Map(VIDEO_EFFECTS.map((d) => [d.id, d]));

/** `#rgb`, `#rrggbb` or `#rrggbbaa` as numbers from 0 to 1. */
export function parseColor(hex: string): [number, number, number, number] {
  let h = hex.replace("#", "");
  if (h.length < 6) h = [...h].map((c) => c + c).join("");
  const at = (i: number, empty: number) => {
    const v = Number.parseInt(h.slice(i, i + 2), 16);
    return Number.isNaN(v) ? empty : v / 255;
  };
  return [at(0, 0), at(2, 0), at(4, 0), at(6, 1)];
}

/** Draws a frame of a sequence. The result is on `canvas` until the next call. */
export class Compositor {
  readonly canvas: HTMLCanvasElement = document.createElement("canvas");
  private readonly gl: WebGL2RenderingContext | null;
  private gfx: Gfx | null = null;
  private textures = new Map<string, CachedTexture>();
  private luts = new Map<string, { texture: WebGLTexture; data: string; used: number }>();
  /** The sequence whose shaders have been asked for. */
  private warmed: Sequence | null = null;
  private last: Parameters<Compositor["render"]> | null = null;
  private readonly scratch = document.createElement("canvas");

  constructor() {
    this.canvas.addEventListener("webglcontextlost", this.lost);
    this.canvas.addEventListener("webglcontextrestored", this.restored);
    this.gl = this.canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      // The result is read after the call, by the viewer, the scopes and the encoder.
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (this.gl) this.gfx = new Gfx(this.gl);
  }

  private readonly lost = (e: Event) => {
    // Without this the browser never gives the context back.
    e.preventDefault();
    this.forget();
  };

  private readonly restored = () => {
    if (!this.gl) return;
    this.gfx = new Gfx(this.gl);
    if (this.last) this.render(...this.last);
  };

  private forget() {
    this.gfx = null;
    this.textures.clear();
    this.luts.clear();
    this.warmed = null;
  }

  /** False when the computer cannot draw with WebGL2, and for a moment after a graphics reset. */
  get available(): boolean {
    return !!this.gfx;
  }

  /** `scale` 1 draws at the sequence's full size. */
  render(
    seq: Sequence,
    luts: Lut[],
    frame: number,
    pictures: PictureLookup,
    options: { scale: number; captions?: boolean },
  ): void {
    this.last = [seq, luts, frame, pictures, options];
    const { gfx } = this;
    if (!gfx || gfx.gl.isContextLost()) return;
    const limit = gfx.maxSize;
    const width = Math.min(limit, Math.max(1, Math.round(seq.width * options.scale)));
    const height = Math.min(limit, Math.max(1, Math.round(seq.height * options.scale)));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    gfx.tick++;
    this.warm(gfx, seq);

    const picture = gfx.acquire(width, height);
    gfx.fill(picture);
    const run = new Frame(this, gfx, seq, luts, frame, pictures, width / seq.width, picture);
    for (const s of videoAt(seq, frame)) run.track(s);
    if (options.captions ?? seq.captionStyle.show) run.captions();

    gfx.prepare("present", () => ({ fragment: PRESENT }));
    gfx.draw("present", { uSrc: picture.texture, uMap: [0, 1, 1, -1] }, null);
    gfx.endFrame();
    this.trim(gfx);
  }

  /** Compiles what a sequence uses ahead of time, so that playback does not stop for it. */
  private warm(gfx: Gfx, seq: Sequence) {
    if (this.warmed === seq) return;
    this.warmed = seq;
    prepareLayer(gfx, false);
    for (const track of seq.video) {
      for (const clip of track.clips) {
        if (clip.blend !== "normal") prepareLayer(gfx, true);
        for (const e of clip.effects) if (e.enabled) prepareEffect(gfx, e.type);
      }
      for (const t of track.transitions) prepareTransition(gfx, t.type);
    }
  }

  private trim(gfx: Gfx) {
    const idle = [...this.textures].filter(([, t]) => t.used < gfx.tick);
    idle.sort(([, a], [, b]) => b.used - a.used);
    for (const [key, t] of idle.slice(IDLE_TEXTURES)) {
      gfx.gl.deleteTexture(t.texture);
      this.textures.delete(key);
    }
    for (const [id, lut] of this.luts)
      if (gfx.tick - lut.used > 100) {
        gfx.gl.deleteTexture(lut.texture);
        this.luts.delete(id);
      }
  }

  /** A cached texture, or a new one from what `source` returns. Null when it cannot be used. */
  cached(gfx: Gfx, key: string, source: () => TexImageSource): CachedTexture | null {
    const known = this.textures.get(key);
    if (known) {
      known.used = gfx.tick;
      return known;
    }
    const { gl } = gfx;
    let from = source();
    let [width, height] = sizeOf(from);
    if (!width || !height) return null;
    // Images go through a canvas because browsers disagree on whether an upload turns a photo the
    // way its file says, and anything too large for the card has to shrink.
    const most = Math.min(gfx.maxSize, 8192);
    if (from instanceof HTMLImageElement || width > most || height > most) {
      const k = Math.min(1, most / width, most / height);
      width = Math.max(1, Math.round(width * k));
      height = Math.max(1, Math.round(height * k));
      this.scratch.width = width;
      this.scratch.height = height;
      const ctx = this.scratch.getContext("2d");
      if (!ctx) return null;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(from as CanvasImageSource, 0, 0, width, height);
      from = this.scratch;
    }
    const texture = gfx.texture(gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, from);
    } catch {
      // A video frame that was closed in the meantime.
      gl.deleteTexture(texture);
      return null;
    }
    const made = { texture, width, height, mips: false, used: gfx.tick };
    this.textures.set(key, made);
    return made;
  }

  title(gfx: Gfx, spec: TitleSpec, density: number, letters?: number) {
    const key = `title ${density} ${letters} ${titleKey(spec)}`;
    const most = Math.min(gfx.maxSize, MAX_BUFFER);
    let rect = this.titleRects.get(key);
    const texture = this.cached(gfx, key, () => {
      rect = drawTitle(this.scratch, spec, density, most, letters);
      if (this.titleRects.size > 300) this.titleRects.clear();
      this.titleRects.set(key, rect);
      return this.scratch;
    });
    // Only missing when the rects were cleared while the texture stayed.
    rect ??= drawTitle(this.scratch, spec, density, most, letters);
    return texture && { texture, rect };
  }
  private readonly titleRects = new Map<string, Rect>();

  lut(gfx: Gfx, lut: Lut): WebGLTexture {
    const known = this.luts.get(lut.id);
    if (known?.data === lut.data) {
      known.used = gfx.tick;
      return known.texture;
    }
    const { gl } = gfx;
    if (known) gl.deleteTexture(known.texture);
    const texture = gfx.texture(gl.LINEAR, gl.TEXTURE_3D);
    const n = lut.size;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, n, n, n, 0, gl.RGB, gl.UNSIGNED_BYTE, lutBytes(lut));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    this.luts.set(lut.id, { texture, data: lut.data, used: gfx.tick });
    return texture;
  }

  dispose() {
    this.canvas.removeEventListener("webglcontextlost", this.lost);
    this.canvas.removeEventListener("webglcontextrestored", this.restored);
    const { gfx } = this;
    if (gfx) {
      for (const t of this.textures.values()) gfx.gl.deleteTexture(t.texture);
      for (const t of this.luts.values()) gfx.gl.deleteTexture(t.texture);
      gfx.dispose();
      // Browsers allow only a few contexts, and free them late otherwise.
      gfx.gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    this.forget();
    this.last = null;
  }
}

function sizeOf(s: TexImageSource): [number, number] {
  if ("displayWidth" in s) return [s.displayWidth, s.displayHeight];
  if ("naturalWidth" in s) return [s.naturalWidth, s.naturalHeight];
  if ("videoWidth" in s) return [s.videoWidth, s.videoHeight];
  return [s.width, s.height];
}

function prepareLayer(gfx: Gfx, blends: boolean): string {
  const key = blends ? "layer blend" : "layer";
  gfx.prepare(key, () => ({ vertex: LAYER_VERTEX, fragment: layerFragment(blends) }));
  return key;
}

function prepareEffect(gfx: Gfx, type: string) {
  const shader = EFFECT_SHADERS[type];
  const def = EFFECT_DEFS.get(type);
  if (!shader || !def) return;
  for (const pass of ["pre", "main"] as const) {
    if (!shader[pass]) continue;
    gfx.prepare(`${type} ${pass}`, () => {
      const kinds = { number: "float", color: "vec4", choice: "int", lut: "sampler3D" };
      const lines = def.params.map((p) => `uniform ${kinds[p.type]} p_${p.key};\n`);
      return { fragment: effectSource(shader, pass, lines.join("")) };
    });
  }
}

function prepareTransition(gfx: Gfx, type: string): string {
  const id = TRANSITION_SHADERS[type] ? type : "dissolve";
  gfx.prepare(`transition ${id}`, () => ({ fragment: transitionSource(TRANSITION_SHADERS[id]) }));
  return id;
}

/** Everything about drawing one frame. */
class Frame {
  private readonly whole: Rect;

  constructor(
    private readonly owner: Compositor,
    private readonly gfx: Gfx,
    private readonly seq: Sequence,
    private readonly luts: Lut[],
    private readonly frame: number,
    private readonly pictures: PictureLookup,
    /** Output px per sequence px. */
    private readonly scale: number,
    /** What has been drawn so far, from the bottom up. */
    private readonly picture: Target,
  ) {
    this.whole = [-seq.width / 2, -seq.height / 2, seq.width, seq.height];
  }

  track({ a, b, transition, progress }: TrackSample) {
    const { gfx, picture } = this;
    if (!transition) {
      if (a) this.clip(a, picture, a.blend);
      return;
    }
    const id = prepareTransition(gfx, transition.type);
    const sigma = TRANSITION_SHADERS[id].blur?.(progress, this.seq.height) ?? 0;
    const sides = [a, b].map((clip) => {
      if (!clip) return null;
      let side = gfx.acquire(picture.width, picture.height);
      gfx.fill(side);
      this.clip(clip, side, "normal");
      if (sigma > 0) {
        const sharp = side;
        side = gfx.blur(sharp, [sigma * this.scale, sigma * this.scale]);
        gfx.release(sharp);
      }
      return side;
    });
    const values: Uniforms = {
      uMap: [0, 0, 1, 1],
      uA: sides[0]?.texture ?? gfx.clear,
      uB: sides[1]?.texture ?? gfx.clear,
      uHasA: a ? 1 : 0,
      uHasB: b ? 1 : 0,
      uProgress: progress,
      uSize: [this.seq.width, this.seq.height],
    };
    // The two clips can blend differently. The one that shows most decides.
    const blend = ((progress < 0.5 ? a : b) ?? a ?? b)?.blend ?? "normal";
    if (blend === "normal") gfx.draw(`transition ${id}`, values, picture, true);
    else {
      const both = gfx.acquire(picture.width, picture.height);
      gfx.draw(`transition ${id}`, values, both);
      this.place(this.flat(both.texture), picture, blend);
      gfx.release(both);
    }
    for (const side of sides) if (side) gfx.release(side);
  }

  captions() {
    const { seq, frame } = this;
    const text = seq.captions
      .filter((c) => frame >= c.start && frame < c.end && c.text.trim())
      .map((c) => c.text.trim())
      .join("\n");
    if (!text) return;
    const spec = captionTitle(text, seq.captionStyle, seq.width);
    const drawn = this.owner.title(this.gfx, spec, this.scale);
    if (!drawn) return;
    const { height } = layoutTitle(spec);
    const y = seq.height * (1 - seq.captionStyle.bottom / 100) - height / 2;
    const layer = {
      ...this.flat(drawn.texture.texture),
      rect: drawn.rect,
      crop: drawn.rect,
      matrix: [1, 0, 0, 0, 1, 0, seq.width / 2, y, 1],
    };
    this.place(layer, this.picture, "normal");
  }

  /** A texture that covers the picture as it is. */
  private flat(texture: WebGLTexture): Layer {
    const { whole } = this;
    const matrix = [1, 0, 0, 0, 1, 0, -whole[0], -whole[1], 1];
    return { texture, rect: whole, crop: whole, matrix, zoom: 1, opacity: 1, whole: false };
  }

  private place(layer: Layer, to: Target, blend: Clip["blend"]) {
    const { gfx, seq } = this;
    const mode = BLEND_MODES.indexOf(blend);
    const below = mode > 0 ? gfx.duplicate(to) : null;
    const values: Uniforms = {
      uTexture: layer.texture,
      uRect: layer.rect,
      uCrop: layer.crop,
      uMatrix: layer.matrix,
      uPicture: [seq.width, seq.height],
      uOutput: [to.width, to.height],
      uPixel: 1 / (layer.zoom * this.scale),
      uOpacity: layer.opacity,
      uWhole: layer.whole ? 1 : 0,
      uBlend: mode,
    };
    if (below) values.uBelow = below.texture;
    gfx.draw(prepareLayer(gfx, !!below), values, to, !below);
    if (below) gfx.release(below);
  }

  private clip(clip: Clip, to: Target, blend: Clip["blend"]) {
    const { gfx, seq } = this;
    const t = this.frame - clip.start;
    const { props } = clip;
    const zoom = Math.abs(sample(props.scale, t)) / 100;
    const opacity = Math.min(1, sample(props.opacity, t) / 100) * fadeAt(clip, this.frame);
    if (!(opacity > 0) || !(zoom > 0)) return;

    const motion =
      clip.kind === "title" && clip.title
        ? titleMotion(clip.title, toSeconds(seq.rate, t), toSeconds(seq.rate, clip.length))
        : null;
    const size = zoom * (motion?.scale ?? 1);
    if (!(size > 0)) return;
    // Buffers follow the clip's scale in steps, so that a slow zoom does not remake them each frame.
    const step = 2 ** (Math.ceil(Math.log2(zoom) * 2 - 1e-6) / 2);
    const detail = this.scale * Math.min(4, Math.max(1 / 8, step));

    const source = this.source(clip, detail, motion?.letters);
    if (!source) return;
    const natural: Rect =
      clip.kind === "title" && clip.title
        ? centered(naturalSize(seq, clip, undefined))
        : clip.kind === "media"
          ? source.rect
          : this.whole;
    const crop = cropped(natural, source.rect, clip, t);
    if (!(crop[2] > 0) || !(crop[3] > 0)) return;

    const layer: Layer = {
      ...source,
      crop,
      matrix: placement(seq, clip, t, motion ?? undefined),
      zoom: size,
      opacity: opacity * (motion?.opacity ?? 1),
      whole: clip.kind === "adjust",
    };
    const effects = clip.effects.filter((e) => e.enabled && EFFECT_SHADERS[e.type]);
    if (clip.kind === "adjust") {
      if (!effects.length) return;
      const made = this.adjust(effects, t);
      layer.texture = made.texture;
      this.place(layer, to, blend);
      gfx.release(made);
      return;
    }
    let made: Target | null = null;
    if (effects.length) {
      // No finer than the file itself, unless the output is.
      const native = source.pixels ? source.pixels.width / source.rect[2] : detail;
      const density = Math.min(detail, Math.max(native, this.scale));
      const start = this.buffer(source, crop, density);
      const done = this.effects(effects, start, crop, t, clip.kind === "title");
      made = done.target;
      layer.texture = made.texture;
      layer.rect = done.rect;
      layer.crop = done.rect;
    } else if (source.pixels) this.filter(source.pixels, source.rect[2] * size * this.scale);
    this.place(layer, to, blend);
    if (made) gfx.release(made);
  }

  /** The untouched picture of a clip. `pixels` is there when it can need shrinking. */
  private source(
    clip: Clip,
    detail: number,
    letters?: number,
  ): { texture: WebGLTexture; rect: Rect; pixels: CachedTexture | null } | null {
    const { gfx, owner } = this;
    if (clip.kind === "adjust") return { texture: gfx.clear, rect: this.whole, pixels: null };
    if (clip.kind === "solid") {
      const pixel = owner.cached(gfx, `solid ${clip.color}`, () => {
        const [r, g, b, a] = parseColor(clip.color).map((v) => Math.round(v * 255));
        return new ImageData(new Uint8ClampedArray([r, g, b, a]), 1, 1);
      });
      return pixel && { texture: pixel.texture, rect: this.whole, pixels: null };
    }
    if (clip.kind === "title") {
      const drawn = clip.title && owner.title(gfx, clip.title, detail, letters);
      return drawn && { texture: drawn.texture.texture, rect: drawn.rect, pixels: null };
    }
    const picture = this.pictures(clip, sourceTime(this.seq, clip, this.frame));
    if (!picture) return null;
    const pixels = owner.cached(gfx, `picture ${picture.key}`, () => picture.source);
    if (!pixels) return null;
    const rect = centered(fitted(this.seq, picture));
    return { texture: pixels.texture, rect, pixels };
  }

  /** Smaller copies keep a shrunken picture from shimmering. Made only when it is shrunk. */
  private filter(pixels: CachedTexture, shownWidth: number) {
    const { gl } = this.gfx;
    const shrinks = pixels.width > shownWidth * 1.15;
    if (shrinks === pixels.mips && !shrinks) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, pixels.texture);
    if (shrinks && !pixels.mips) {
      gl.generateMipmap(gl.TEXTURE_2D);
      pixels.mips = true;
    }
    const min = shrinks ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
  }

  /** Copies the cropped part of a clip into a buffer that fits it exactly. */
  private buffer(
    source: { texture: WebGLTexture; rect: Rect; pixels: CachedTexture | null },
    crop: Rect,
    density: number,
  ): Target {
    const { gfx } = this;
    const most = Math.min(MAX_BUFFER, gfx.maxSize);
    const d = Math.min(density, most / crop[2], most / crop[3]);
    const to = gfx.acquire(
      Math.max(1, Math.round(crop[2] * d)),
      Math.max(1, Math.round(crop[3] * d)),
    );
    if (source.pixels) this.filter(source.pixels, source.rect[2] * d);
    const [x, y, w, h] = source.rect;
    gfx.copy(source.texture, to, [(crop[0] - x) / w, (crop[1] - y) / h, crop[2] / w, crop[3] / h]);
    return to;
  }

  /** Applies the effects of an adjustment clip to all that is below it, on black. */
  private adjust(effects: Effect[], t: number): Target {
    const { gfx, picture } = this;
    const flat = () => {
      const target = gfx.acquire(picture.width, picture.height);
      gfx.fill(target, 0, 0, 0, 1);
      return target;
    };
    const below = flat();
    this.place(this.flat(picture.texture), below, "normal");
    const { target } = this.effects(effects, below, this.whole, t, false, true);
    const result = flat();
    this.place(this.flat(target.texture), result, "normal");
    gfx.release(target);
    return result;
  }

  /** Runs effects in order. Takes over `start` and returns a target and the area it covers. */
  private effects(
    effects: Effect[],
    start: Target,
    area: Rect,
    t: number,
    soft: boolean,
    fixed = false,
  ): { target: Target; rect: Rect } {
    const { gfx } = this;
    let now = start;
    let rect = area;
    for (const effect of effects) {
      const shader = EFFECT_SHADERS[effect.type];
      const read = this.params(effect, t);
      if (!read) continue;
      const { params, uniforms } = read;
      prepareEffect(gfx, effect.type);

      const pad = fixed ? 0 : (shader.pad?.(params, soft) ?? 0);
      if (pad > 0) {
        // Whole texels, so that the picture itself is copied without resampling.
        const across = now.width / rect[2];
        const down = now.height / rect[3];
        const room = (size: number, d: number) =>
          Math.max(0, Math.min(Math.ceil(pad * d), Math.floor((gfx.maxSize - size) / 2)));
        const x = room(now.width, across);
        const y = room(now.height, down);
        const wide = gfx.acquire(now.width + x * 2, now.height + y * 2);
        gfx.copy(now.texture, wide, [
          -x / now.width,
          -y / now.height,
          wide.width / now.width,
          wide.height / now.height,
        ]);
        gfx.release(now);
        now = wide;
        rect = [
          rect[0] - x / across,
          rect[1] - y / down,
          rect[2] + (x * 2) / across,
          rect[3] + (y * 2) / down,
        ];
      }

      const values: Uniforms = {
        ...uniforms,
        uMap: [0, 0, 1, 1],
        uSrc: now.texture,
        uSize: [rect[2], rect[3]],
        uFrame: t,
      };
      let aux: Target | null = null;
      if (shader.pre) {
        aux = gfx.acquire(now.width, now.height);
        gfx.draw(`${effect.type} pre`, values, aux);
      }
      if (shader.blur) {
        const [x, y] = shader.blur(params);
        const blurred = gfx.blur(aux ?? now, [
          (x * now.width) / rect[2],
          (y * now.height) / rect[3],
        ]);
        if (aux) gfx.release(aux);
        aux = blurred;
      }
      if (aux) values.uAux = aux.texture;
      const next = gfx.acquire(now.width, now.height);
      gfx.draw(`${effect.type} main`, values, next);
      if (aux) gfx.release(aux);
      gfx.release(now);
      now = next;
    }
    return { target: now, rect };
  }

  /** Values at this moment. Null when the effect has nothing to work with. */
  private params(effect: Effect, t: number): { params: Params; uniforms: Uniforms } | null {
    const params: Params = {};
    const uniforms: Uniforms = {};
    for (const def of EFFECT_DEFS.get(effect.type)?.params ?? []) {
      // Projects from before a setting existed do not have it.
      const given = effect.params[def.key] ?? def.default;
      const name = `p_${def.key}`;
      if (def.type === "lut") {
        const lut = this.luts.find((l) => l.id === given);
        if (!lut) return null;
        uniforms[name] = this.owner.lut(this.gfx, lut);
      } else if (def.type === "color") uniforms[name] = parseColor(String(given));
      else if (def.type === "choice") {
        const i = def.options?.findIndex(([value]) => value === given) ?? 0;
        params[def.key] = Math.max(0, i);
        uniforms[name] = params[def.key];
      } else {
        params[def.key] = typeof given === "object" ? sample(given, t) : Number(given);
        uniforms[name] = params[def.key];
      }
    }
    return { params, uniforms };
  }
}

type Size = { width: number; height: number };

const centered = ({ width, height }: Size): Rect => [-width / 2, -height / 2, width, height];

/** The largest size that shows all of a picture inside the sequence. */
function fitted(seq: Sequence, of: Size): Size {
  const k = Math.min(seq.width / of.width, seq.height / of.height);
  return { width: of.width * k, height: of.height * k };
}

/**
 * What is left of a clip after cropping. A side that is not cropped keeps everything in `full`,
 * such as the shadow around a title.
 */
function cropped(natural: Rect, full: Rect, clip: Clip, t: number): Rect {
  const { cropL, cropT, cropR, cropB } = clip.props;
  const [x, y, w, h] = natural;
  const cut = (side: Clip["props"]["cropL"], size: number) =>
    (Math.min(100, Math.max(0, sample(side, t))) / 100) * size;
  const l = cut(cropL, w);
  const r = cut(cropR, w);
  const top = cut(cropT, h);
  const b = cut(cropB, h);
  const left = l > 0 ? x + l : full[0];
  const up = top > 0 ? y + top : full[1];
  const right = r > 0 ? x + w - r : full[0] + full[2];
  const down = b > 0 ? y + h - b : full[1] + full[3];
  return [left, up, right - left, down - up];
}

/** The matrix that puts a clip on the picture. `y` runs down, so a positive turn is clockwise. */
function placement(
  seq: Sequence,
  clip: Clip,
  t: number,
  motion: { x: number; y: number; scale: number } = { x: 0, y: 0, scale: 1 },
): number[] {
  const { props } = clip;
  const zoom = sample(props.scale, t) / 100;
  const angle = (sample(props.rotation, t) * Math.PI) / 180;
  const cos = Math.cos(angle) * zoom;
  const sin = Math.sin(angle) * zoom;
  const k = motion.scale;
  const x = seq.width / 2 + sample(props.x, t) + cos * motion.x - sin * motion.y;
  const y = seq.height / 2 + sample(props.y, t) + sin * motion.x + cos * motion.y;
  return [cos * k, sin * k, 0, -sin * k, cos * k, 0, x, y, 1];
}

/** Corners of a clip on the picture, in sequence px from the top left: TL, TR, BR, BL. */
export function clipCorners(
  seq: Sequence,
  clip: Clip,
  frame: number,
  natural: Size,
): [number, number][] {
  const t = frame - clip.start;
  const size = clip.kind === "media" ? fitted(seq, natural) : natural;
  const [x, y, w, h] = cropped(centered(size), centered(size), clip, t);
  const m = placement(seq, clip, t);
  const right = x + Math.max(0, w);
  const down = y + Math.max(0, h);
  return (
    [
      [x, y],
      [right, y],
      [right, down],
      [x, down],
    ] as const
  ).map(([px, py]) => [m[0] * px + m[3] * py + m[6], m[1] * px + m[4] * py + m[7]]);
}

/** Size of a clip before its transform. Titles are measured, solids fill the picture. */
export function naturalSize(seq: Sequence, clip: Clip, media: Size | undefined): Size {
  if (clip.kind === "title" && clip.title) {
    const { width, height } = layoutTitle(clip.title);
    return { width, height };
  }
  if (clip.kind === "media" && media?.width && media.height) return fitted(seq, media);
  return { width: seq.width, height: seq.height };
}
