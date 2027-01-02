import { VERTEX } from "./shaders";

export type GL = WebGL2RenderingContext;
type Value =
  number | boolean | readonly number[] | Float32Array | { tex: WebGLTexture; array?: boolean };

/** A shader program whose settings are given by name. Integers are told apart by the shader. */
export class Program {
  readonly id: WebGLProgram;
  private places = new Map<string, { at: WebGLUniformLocation; type: number }>();

  constructor(
    private gl: GL,
    fragment: string,
    vertex = VERTEX,
  ) {
    const id = gl.createProgram();
    this.id = id;
    for (const [type, text] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("The graphics card is not available.");
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(id, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new Error(`Shader: ${gl.getShaderInfoLog(shader)}`);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(`Shader: ${gl.getProgramInfoLog(id)}`);
    const count = (gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) as number) ?? 0;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(id, i),
        at = info && gl.getUniformLocation(id, info.name);
      if (info && at) this.places.set(info.name.replace("[0]", ""), { at, type: info.type });
    }
  }

  /** Makes this the current program and sets its values. Unused names are skipped. */
  use(values: Record<string, Value>) {
    const { gl } = this;
    gl.useProgram(this.id);
    let unit = 0;
    for (const [name, value] of Object.entries(values)) {
      const place = this.places.get(name);
      if (!place) continue;
      const { at, type } = place;
      if (typeof value === "object" && "tex" in value) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(value.array ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, value.tex);
        gl.uniform1i(at, unit++);
        continue;
      }
      const v = typeof value === "object" ? value : [Number(value)];
      switch (type) {
        case gl.FLOAT:
          gl.uniform1fv(at, v);
          break;
        case gl.FLOAT_VEC2:
          gl.uniform2fv(at, v);
          break;
        case gl.FLOAT_VEC3:
          gl.uniform3fv(at, v);
          break;
        case gl.FLOAT_VEC4:
          gl.uniform4fv(at, v);
          break;
        case gl.FLOAT_MAT3:
          gl.uniformMatrix3fv(at, true, v);
          break;
        case gl.INT_VEC2:
          gl.uniform2iv(at, v as number[]);
          break;
        default:
          gl.uniform1iv(at, v as number[]);
      }
    }
  }

  free() {
    this.gl.deleteProgram(this.id);
  }
}

export const texture = (
  gl: GL,
  w: number,
  h: number,
  format: number,
  { smooth = false, levels = 1, layers = 0 } = {},
): WebGLTexture => {
  const tex = gl.createTexture(),
    kind = layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(kind, tex);
  if (layers) gl.texStorage3D(kind, levels, format, w, h, layers);
  else gl.texStorage2D(kind, levels, format, w, h);
  const min = !smooth ? gl.NEAREST : levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
  gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, min);
  gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
  gl.texParameteri(kind, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(kind, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
};

/** A picture that passes can draw into and read from. */
export class Target {
  readonly tex: WebGLTexture;
  readonly buffer: WebGLFramebuffer;

  constructor(
    private gl: GL,
    readonly w: number,
    readonly h: number,
    format: number,
    smooth = false,
  ) {
    this.tex = texture(gl, w, h, format, { smooth });
    this.buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
  }

  free() {
    this.gl.deleteTexture(this.tex);
    this.gl.deleteFramebuffer(this.buffer);
  }
}
