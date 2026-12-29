/**
 * The few WebGL2 pieces the compositor needs.
 *
 * Every texture holds its top row first, so v = 0 is the top of a picture. Colors are always
 * premultiplied by alpha, and gamma-encoded as they come from the file unless a shader says so.
 */

export type UniformValue = number | readonly number[] | WebGLTexture;
export type Uniforms = Record<string, UniformValue>;

/** A texture that can be drawn into. */
export interface Target {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
  /** The frame it was last used in. */
  used: number;
}

interface Program {
  program: WebGLProgram;
  shaders: WebGLShader[];
  /** Filled in on first use, because asking earlier would make the browser wait for the compiler. */
  uniforms: { name: string; type: number; at: WebGLUniformLocation }[] | null;
}

const PASS_VERTEX = `#version 300 es
uniform vec4 uMap;
out vec2 vUv;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vUv = uMap.xy + corner * uMap.zw;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FRAGMENT_HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
`;

const COPY = `${FRAGMENT_HEAD}
uniform sampler2D uSrc;
in vec2 vUv;
out vec4 result;
void main() {
  vec2 inside = step(vec2(0.0), vUv) * step(vUv, vec2(1.0));
  result = texture(uSrc, vUv) * inside.x * inside.y;
}`;

const BLUR = `${FRAGMENT_HEAD}
uniform sampler2D uSrc;
uniform vec2 uStep;
uniform float uSigma;
in vec2 vUv;
out vec4 result;
void main() {
  vec4 sum = texture(uSrc, vUv);
  float total = 1.0;
  int reach = int(ceil(uSigma * 3.0));
  // Two neighbours per read: the graphics card mixes them when it samples between texels.
  for (int i = 1; i <= reach; i += 2) {
    float a = float(i), b = a + 1.0;
    float wa = exp(-a * a / (2.0 * uSigma * uSigma));
    float wb = exp(-b * b / (2.0 * uSigma * uSigma));
    float w = wa + wb;
    vec2 off = uStep * (a + wb / max(w, 1e-9));
    sum += (texture(uSrc, vUv + off) + texture(uSrc, vUv - off)) * w;
    total += 2.0 * w;
  }
  result = sum / total;
}`;

export class Gfx {
  readonly maxSize: number;
  /** Counts drawn frames, to tell which textures are idle. */
  tick = 0;
  private readonly half: boolean;
  private readonly programs = new Map<string, Program>();
  private free: Target[] = [];
  private readonly held = new Set<Target>();
  /** Fully transparent, for the missing side of a transition. */
  readonly clear: WebGLTexture;

  constructor(readonly gl: WebGL2RenderingContext) {
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.half =
      !!(
        gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float")
      ) && this.canDrawHalf();
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.DITHER);
    this.clear = this.pixel([0, 0, 0, 0]);
  }

  private canDrawHalf(): boolean {
    const t = this.create(4, 4, true);
    const ok = this.gl.checkFramebufferStatus(this.gl.FRAMEBUFFER) === this.gl.FRAMEBUFFER_COMPLETE;
    this.destroy(t);
    return ok;
  }

  /** A one-pixel texture of a premultiplied color, 0 to 1. */
  pixel(color: readonly number[]): WebGLTexture {
    const { gl } = this;
    const texture = this.texture(gl.NEAREST);
    const bytes = new Uint8Array(color.map((v) => Math.round(v * 255)));
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    return texture;
  }

  /** A new texture, left bound. */
  texture(filter: number, dim: number = this.gl.TEXTURE_2D): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(dim, texture);
    gl.texParameteri(dim, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(dim, gl.TEXTURE_MAG_FILTER, filter);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(dim, side, gl.CLAMP_TO_EDGE);
    return texture;
  }

  private create(width: number, height: number, half: boolean): Target {
    const { gl } = this;
    const texture = this.texture(gl.LINEAR);
    gl.texStorage2D(gl.TEXTURE_2D, 1, half ? gl.RGBA16F : gl.RGBA8, width, height);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer, width, height, used: this.tick };
  }

  private destroy(t: Target) {
    this.gl.deleteFramebuffer(t.buffer);
    this.gl.deleteTexture(t.texture);
  }

  /** A target to draw into. Its content is undefined. Give it back with `release`. */
  acquire(width: number, height: number): Target {
    const i = this.free.findIndex((t) => t.width === width && t.height === height);
    const t = i < 0 ? this.create(width, height, this.half) : this.free.splice(i, 1)[0];
    t.used = this.tick;
    this.held.add(t);
    return t;
  }

  release(t: Target) {
    if (this.held.delete(t)) this.free.push(t);
  }

  /** Call after each frame. Takes everything back and frees what has been idle for a while. */
  endFrame() {
    this.free.push(...this.held);
    this.held.clear();
    this.free = this.free.filter((t) => {
      if (this.tick - t.used < 20) return true;
      this.destroy(t);
      return false;
    });
  }

  /** Starts compiling a program, without waiting for it. */
  prepare(key: string, source: () => { fragment: string; vertex?: string }): Program {
    const known = this.programs.get(key);
    if (known) return known;
    const { gl } = this;
    const { fragment, vertex = PASS_VERTEX } = source();
    const program = gl.createProgram();
    const shaders = (
      [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const
    ).flatMap(([type, text]) => {
      const shader = gl.createShader(type);
      if (!shader) return [];
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      return [shader];
    });
    gl.linkProgram(program);
    const made: Program = { program, shaders, uniforms: null };
    this.programs.set(key, made);
    return made;
  }

  private uniformsOf(key: string, p: Program) {
    const { gl } = this;
    if (p.uniforms) return p.uniforms;
    if (!gl.getProgramParameter(p.program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const log = p.shaders.map((s) => gl.getShaderInfoLog(s)).join("\n");
      throw new Error(`Shader ${key}: ${log}\n${gl.getProgramInfoLog(p.program)}`);
    }
    for (const s of p.shaders) gl.deleteShader(s);
    p.uniforms = [];
    const count = (gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS) as number | null) ?? 0;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(p.program, i);
      const at = info && gl.getUniformLocation(p.program, info.name);
      if (info && at) p.uniforms.push({ name: info.name, type: info.type, at });
    }
    return p.uniforms;
  }

  /** Draws a prepared program over the whole target, or over the canvas when it is null. */
  draw(key: string, values: Uniforms, to: Target | null, blend = false) {
    const { gl } = this;
    const p = this.programs.get(key);
    if (!p) throw new Error(`Shader ${key} is not prepared`);
    const uniforms = this.uniformsOf(key, p);
    gl.useProgram(p.program);
    let unit = 0;
    for (const { name, type, at } of uniforms) {
      const v = values[name];
      if (v === undefined) continue;
      if (type === gl.SAMPLER_2D || type === gl.SAMPLER_3D) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(type === gl.SAMPLER_2D ? gl.TEXTURE_2D : gl.TEXTURE_3D, v as WebGLTexture);
        gl.uniform1i(at, unit++);
      } else if (type === gl.FLOAT) gl.uniform1f(at, v as number);
      else if (type === gl.INT || type === gl.BOOL) gl.uniform1i(at, v as number);
      else if (type === gl.FLOAT_VEC2) gl.uniform2fv(at, v as number[]);
      else if (type === gl.FLOAT_VEC3) gl.uniform3fv(at, v as number[]);
      else if (type === gl.FLOAT_VEC4) gl.uniform4fv(at, v as number[]);
      else if (type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(at, false, v as number[]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.buffer ?? null);
    gl.viewport(0, 0, to?.width ?? gl.drawingBufferWidth, to?.height ?? gl.drawingBufferHeight);
    if (blend) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  fill(to: Target, r = 0, g = 0, b = 0, a = 0) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.buffer);
    gl.clearColor(r, g, b, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Copies part of a texture, given in its own 0 to 1 coordinates. Outside it is transparent. */
  copy(from: WebGLTexture, to: Target, map: readonly number[] = [0, 0, 1, 1]) {
    this.prepare("copy", () => ({ fragment: COPY }));
    this.draw("copy", { uSrc: from, uMap: map }, to);
  }

  /** Same size to same size, without sampling. */
  duplicate(from: Target): Target {
    const { gl } = this;
    const to = this.acquire(from.width, from.height);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.buffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.buffer);
    const { width: w, height: h } = from;
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    return to;
  }

  /**
   * Gaussian blur, with a sigma in texels for each direction. Wide blurs run on a smaller copy, so
   * the result can be smaller than the input. It is a new target, and the input is kept.
   */
  blur(from: Target, sigma: readonly [number, number]): Target {
    this.prepare("blur", () => ({ fragment: BLUR }));
    let now = from;
    const replace = (next: Target) => {
      if (now !== from) this.release(now);
      now = next;
    };
    let [sx, sy] = sigma;
    while ((sx > 4 && now.width > 8) || (sy > 4 && now.height > 8)) {
      const halfX = sx > 4 && now.width > 8;
      const halfY = sy > 4 && now.height > 8;
      const next = this.acquire(
        halfX ? Math.ceil(now.width / 2) : now.width,
        halfY ? Math.ceil(now.height / 2) : now.height,
      );
      this.copy(now.texture, next);
      if (halfX) sx /= 2;
      if (halfY) sy /= 2;
      replace(next);
    }
    for (const [s, x, y] of [
      [sx, 1, 0],
      [sy, 0, 1],
    ]) {
      if (s < 0.05 && now !== from) continue;
      const next = this.acquire(now.width, now.height);
      const values: Uniforms = {
        uSrc: now.texture,
        uMap: [0, 0, 1, 1],
        uStep: [x / now.width, y / now.height],
        uSigma: Math.max(s, 0.05),
      };
      this.draw("blur", values, next);
      replace(next);
    }
    return now;
  }

  dispose() {
    this.endFrame();
    for (const t of this.free) this.destroy(t);
    this.free = [];
    for (const p of this.programs.values()) this.gl.deleteProgram(p.program);
    this.programs.clear();
    this.gl.deleteTexture(this.clear);
  }
}
