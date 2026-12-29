import { parseColor } from "./anim";
import { EFFECT_BY_TYPE } from "./effects";
import type { PropValue } from "./types";

const VERTEX = `#version 300 es
in vec2 p; out vec2 v; uniform float flip;
void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p.x, p.y * flip, 0.0, 1.0); }`;

const COMMON = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D src; uniform sampler2D orig; uniform vec2 size; uniform float scale; uniform float frame;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec2 chroma(vec3 c) { return vec2(-0.1687 * c.r - 0.3313 * c.g + 0.5 * c.b, 0.5 * c.r - 0.4187 * c.g - 0.0813 * c.b); }
vec4 straight(vec4 c) { return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 premul(vec4 c) { return vec4(c.rgb * c.a, c.a); }
vec4 inside(sampler2D s, vec2 q) { return any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0))) ? vec4(0.0) : texture(s, q); }
float rand(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(rand(i), rand(i + vec3(1,0,0)), f.x), mix(rand(i + vec3(0,1,0)), rand(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(rand(i + vec3(0,0,1)), rand(i + vec3(1,0,1)), f.x), mix(rand(i + vec3(0,1,1)), rand(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p + 100.0); p = vec3(p.xy * 2.03 + 17.0, p.z * 1.3 + 5.0); a *= 0.5; } return s / 0.96875; }
`;

/** GLSL reserves these words or uses them for built-ins, so shaders spell them with an underscore. */
const RENAMED: Record<string, string> = { length: "length_", distance: "distance_" };

const LUMA_TO_ALPHA = "vec4 c = texture(src, v); o = vec4(luma(c.rgb));";

interface Program {
  program: WebGLProgram;
  loc: Map<string, WebGLUniformLocation | null>;
}
interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
}

/** Runs effect shaders on a canvas. The result is valid until the next call. */
export class ShaderRunner {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null;
  private programs = new Map<string, Program>();
  private targets: Target[] = [];
  private input: WebGLTexture | null = null;
  private w = 0;
  private h = 0;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.gl = this.canvas.getContext("webgl2", {
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
    });
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.reset();
    });
    this.canvas.addEventListener("webglcontextrestored", () => this.setup());
    this.setup();
  }

  get available() {
    return !!this.gl && !this.gl.isContextLost();
  }

  private reset() {
    this.programs.clear();
    this.targets = [];
    this.input = null;
    this.w = this.h = 0;
  }

  private setup() {
    const gl = this.gl;
    if (!gl) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }

  private texture(): WebGLTexture {
    const gl = this.gl!;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    const gl = this.gl!;
    this.canvas.width = this.w = w;
    this.canvas.height = this.h = h;
    for (const t of this.targets) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
    }
    if (this.input) gl.deleteTexture(this.input);
    this.input = this.texture();
    this.targets = [0, 1].map(() => {
      const tex = this.texture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fbo };
    });
    gl.viewport(0, 0, w, h);
  }

  private program(key: string, uniforms: string, body: string): Program {
    const hit = this.programs.get(key);
    if (hit) return hit;
    const gl = this.gl!;
    const program = gl.createProgram()!;
    for (const [type, code] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, `${COMMON}${uniforms}\nvoid main() {${body}\n}`],
    ] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, code);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new Error(`Shader ${key}: ${gl.getShaderInfoLog(sh)}`);
      gl.attachShader(program, sh);
    }
    gl.bindAttribLocation(program, 0, "p");
    gl.linkProgram(program);
    const made = { program, loc: new Map() };
    this.programs.set(key, made);
    return made;
  }

  /** Runs an effect (or the built-in `luma-to-alpha`) and returns the canvas holding the result. */
  run(
    type: string,
    source: HTMLCanvasElement,
    params: Record<string, PropValue>,
    scale: number,
    frame: number,
  ): HTMLCanvasElement {
    const def = EFFECT_BY_TYPE.get(type);
    const passes = type === "luma-to-alpha" ? [LUMA_TO_ALPHA] : def?.passes;
    if (!passes || !this.available) return source;
    const gl = this.gl!;
    this.resize(source.width, source.height);
    gl.bindTexture(gl.TEXTURE_2D, this.input);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    const names = (def?.params ?? []).map((p) => ({ ...p, name: RENAMED[p.key] ?? p.key }));
    const uniforms = names
      .map(
        (p) =>
          `uniform ${p.type === "color" ? "vec4" : p.type === "vec2" ? "vec2" : "float"} ${p.name};`,
      )
      .join(" ");

    let read = this.input!;
    passes.forEach((body, i) => {
      const last = i === passes.length - 1;
      const { program, loc } = this.program(`${type}:${i}`, uniforms, body);
      const at = (name: string) => {
        if (!loc.has(name)) loc.set(name, gl.getUniformLocation(program, name));
        return loc.get(name)!;
      };
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, last ? null : this.targets[i % 2].fbo);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.input);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, read);
      gl.uniform1i(at("src"), 0);
      gl.uniform1i(at("orig"), 1);
      gl.uniform1f(at("flip"), last ? -1 : 1);
      gl.uniform2f(at("size"), this.w, this.h);
      gl.uniform1f(at("scale"), scale);
      gl.uniform1f(at("frame"), frame);
      for (const p of names) {
        const val = params[p.key] ?? p.default;
        if (p.type === "color") {
          const c = parseColor(val as string);
          gl.uniform4f(at(p.name), c[0] / 255, c[1] / 255, c[2] / 255, c[3] / 255);
        } else if (p.type === "vec2")
          gl.uniform2f(at(p.name), (val as number[])[0], (val as number[])[1]);
        else gl.uniform1f(at(p.name), val as number);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!last) read = this.targets[i % 2].tex;
    });
    return this.canvas;
  }
}
