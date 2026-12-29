/**
 * How each effect in VIDEO_EFFECTS is drawn.
 *
 * An effect gets the clip as a texture that covers it exactly, before the clip is moved, scaled or
 * turned. Numbers arrive as p_<key>, choices as the index of the option, colors as straight RGBA.
 * Distances are in sequence pixels, so a preview at half size looks the same as the export.
 *
 * Colors are gamma-encoded, which is what the usual look of contrast, wheels, curves, LUTs and
 * keys expects. The parts that imitate light (exposure, white balance, glow) convert to linear
 * light and back. Values above 1 survive between effects when the card has half-float targets.
 */
import { FRAGMENT_HEAD } from "./gl";

export type Params = Record<string, number>;

export interface EffectShader {
  /**
   * Room needed around the clip, in sequence px. `soft` is true for clips that are see-through at
   * their edges, such as titles.
   */
  pad?: (p: Params, soft: boolean) => number;
  /** GLSL `vec4 pre(vec2 uv)`: a first pass, which `blur` then softens. The clip when left out. */
  pre?: string;
  /** Sigma across and down in sequence px. The result is `uAux`. */
  blur?: (p: Params) => [number, number];
  /** GLSL with either `vec3 grade(vec3 c)`, on straight color, or `vec4 fx(vec2 uv)`. */
  main: string;
}

const COMMON = `
uniform sampler2D uSrc;
/** The result of pre and blur. */
uniform sampler2D uAux;
/** Of the clip, in sequence px. */
uniform vec2 uSize;
/** Frames since the clip started. */
uniform float uFrame;
in vec2 vUv;
out vec4 result;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float luma(vec3 c) { return dot(c, LUMA); }
vec3 toLinear(vec3 c) {
  c = max(c, 0.0);
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 toGamma(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 straight(vec4 c) { return c.a > 0.0 ? c.rgb / c.a : vec3(0.0); }
/** Transparent outside the picture, with a smooth edge. */
vec4 at(sampler2D t, vec2 uv) {
  vec2 inside = clamp(min(uv, 1.0 - uv) / max(fwidth(uv), 1e-6) + 0.5, 0.0, 1.0);
  return texture(t, uv) * inside.x * inside.y;
}
vec2 along(float degrees) { return vec2(cos(radians(degrees)), sin(radians(degrees))); }
/** Color difference, as blue and red. */
vec2 chroma(vec3 c) {
  float y = luma(c);
  return vec2((c.b - y) / 1.8556, (c.r - y) / 1.5748);
}
/** The middle of the block a point is in. Blocks are laid out from the center. */
vec2 block(vec2 uv, float size) {
  vec2 px = (uv - 0.5) * uSize;
  return clamp(((floor(px / size) + 0.5) * size) / uSize + 0.5, 0.0, 1.0);
}
`;

/** Averages 16 points in a row. Two rounds of it, coarse then fine, equal 256 points. */
const smear = (name: string, sampler: string, part: string) => `
vec4 ${name}(vec2 uv) {
  vec2 all = along(p_angle) * p_length ${part} / uSize;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 16; i++) sum += texture(${sampler}, uv + all * ((float(i) + 0.5) / 16.0 - 0.5));
  return sum / 16.0;
}`;

export const EFFECT_SHADERS: Record<string, EffectShader> = {
  color: {
    // Light first (exposure, white balance), then tone, then color strength.
    main: `
float bend(float v, float amount) {
  return mix(pow(max(v, 0.0), exp2(-0.7 * amount)), v, smoothstep(0.0, 0.7, v));
}
vec3 grade(vec3 c) {
  float warm = p_temperature / 100.0, magenta = p_tint / 100.0;
  vec3 gain = exp2(vec3(0.6 * warm + 0.2 * magenta, -0.4 * magenta, -0.6 * warm + 0.2 * magenta));
  c = toGamma(toLinear(c) * exp2(p_exposure) * gain / luma(gain));
  c = (c - 0.46) * exp2(p_contrast / 100.0 * 1.3) + 0.46;
  float y = luma(c);
  if (y > 0.0 && y < 1.0) {
    float to = bend(y, p_shadows / 100.0);
    to = 1.0 - bend(1.0 - to, -p_highlights / 100.0);
    c *= to / y;
  }
  y = luma(c);
  float strength = clamp(max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)), 0.0, 1.0);
  float k = 1.0 + p_saturation / 100.0;
  k *= 1.0 + p_vibrance / 100.0 * (1.0 - strength);
  return mix(vec3(y), c, max(k, 0.0));
}`,
  },
  wheels: {
    main: `
vec3 grade(vec3 c) {
  vec3 lift = (vec3(p_liftR, p_liftG, p_liftB) + p_lift) / 200.0;
  vec3 gamma = exp2((vec3(p_gammaR, p_gammaG, p_gammaB) + p_gamma) / 100.0);
  vec3 gain = max(1.0 + (vec3(p_gainR, p_gainG, p_gainB) + p_gain) / 100.0, 0.0);
  c = c * gain + lift * (1.0 - c);
  return pow(max(c, 0.0), 1.0 / gamma);
}`,
  },
  curve: {
    // A smooth curve that never turns back on itself between points (Fritsch-Carlson).
    main: `
float slope(float before, float after) {
  return before * after <= 0.0 ? 0.0 : 2.0 * before * after / (before + after);
}
vec3 grade(vec3 c) {
  float y[5] = float[5](p_blacks, p_darks, p_mids, p_lights, p_whites);
  float d[4], m[5];
  for (int i = 0; i < 4; i++) d[i] = (y[i + 1] - y[i]) / 100.0;
  m[0] = d[0];
  m[4] = d[3];
  for (int i = 1; i < 4; i++) m[i] = slope(d[i - 1], d[i]);
  for (int n = 0; n < 3; n++) {
    float x = clamp(c[n], 0.0, 1.0) * 4.0;
    int i = min(int(x), 3);
    float t = x - float(i), t2 = t * t, t3 = t2 * t;
    c[n] = (2.0 * t3 - 3.0 * t2 + 1.0) * y[i] / 100.0 + (t3 - 2.0 * t2 + t) * m[i] +
      (3.0 * t2 - 2.0 * t3) * y[i + 1] / 100.0 + (t3 - t2) * m[i + 1];
  }
  return c;
}`,
  },
  lut: {
    main: `
vec3 grade(vec3 c) {
  float n = float(textureSize(p_lut, 0).x);
  vec3 look = texture(p_lut, (clamp(c, 0.0, 1.0) * (n - 1.0) + 0.5) / n).rgb;
  return mix(c, look, p_strength / 100.0);
}`,
  },
  bw: {
    main: `
vec3 grade(vec3 c) {
  float y = max(dot(c, vec3(p_red, p_green, p_blue)) / 100.0, 0.0);
  return mix(c, vec3(y), p_strength / 100.0);
}`,
  },
  duotone: {
    main: `
vec3 grade(vec3 c) {
  return mix(c, mix(p_dark.rgb, p_light.rgb, clamp(luma(c), 0.0, 1.0)), p_strength / 100.0);
}`,
  },
  hue: {
    // Turns color difference and keeps brightness.
    main: `
vec3 grade(vec3 c) {
  float y = luma(c);
  vec2 d = chroma(c), t = along(p_angle);
  d = vec2(d.x * t.x - d.y * t.y, d.x * t.y + d.y * t.x);
  float r = y + 1.5748 * d.y, b = y + 1.8556 * d.x;
  return vec3(r, (y - LUMA.r * r - LUMA.b * b) / LUMA.g, b);
}`,
  },
  invert: {
    main: `
vec3 grade(vec3 c) { return mix(c, 1.0 - clamp(c, 0.0, 1.0), p_strength / 100.0); }`,
  },
  blur: {
    pad: (p, soft) => (soft || p.edges ? p.radius * 1.5 : 0),
    blur: (p) => [p.radius / 2, p.radius / 2],
    main: `
vec4 fx(vec2 uv) { return texture(uAux, uv); }`,
  },
  motionblur: {
    pad: (p, soft) => (soft || p.edges ? p.length / 2 : 0),
    pre: smear("pre", "uSrc", ""),
    main: smear("fx", "uAux", "/ 16.0"),
  },
  sharpen: {
    blur: (p) => [p.radius / 2, p.radius / 2],
    main: `
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv);
  vec3 sharp = c.rgb + (c.rgb - texture(uAux, uv).rgb) * p_amount / 100.0;
  return vec4(clamp(sharp, 0.0, c.a), c.a);
}`,
  },
  denoise: {
    // Averages nearby pixels, but only those of a similar color.
    main: `
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv), sum = c;
  float total = 1.0, range = 0.002 + p_strength / 100.0 * 0.2;
  for (int y = -2; y <= 2; y++)
    for (int x = -2; x <= 2; x++) {
      if (x == 0 && y == 0) continue;
      vec2 off = vec2(x, y);
      vec4 n = texture(uSrc, uv + off * 1.5 / uSize);
      vec4 d = (n - c) / range;
      float w = exp(-dot(off, off) / 6.0 - dot(d, d)) * min(p_strength / 10.0, 1.0);
      sum += n * w;
      total += w;
    }
  return sum / total;
}`,
  },
  chroma: {
    // How much of the screen's own color a pixel has: 1 for the screen, 0 or less for skin.
    main: `
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv);
  vec3 rgb = straight(c);
  vec2 key = chroma(p_key.rgb), d = chroma(rgb);
  float size = max(length(key), 0.01);
  vec2 dir = key / size;
  float along = dot(d, dir), across = abs(dot(d, vec2(-dir.y, dir.x)));
  float amount = (along - across * 0.7) / size;
  float high = mix(1.0, 0.1, p_tolerance / 100.0);
  float low = high * (1.0 - p_softness / 100.0) - 0.001;
  float alpha = 1.0 - smoothstep(low, high, amount);
  if (p_view == 1) return vec4(vec3(alpha), 1.0) * c.a;
  d -= dir * max(along - across * 0.7, 0.0) * p_spill / 100.0;
  float y = luma(rgb), r = y + 1.5748 * d.y, b = y + 1.8556 * d.x;
  rgb = max(vec3(r, (y - LUMA.r * r - LUMA.b * b) / LUMA.g, b), 0.0);
  return vec4(rgb, 1.0) * c.a * alpha;
}`,
  },
  luma: {
    main: `
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv);
  float y = luma(straight(c)), half_ = max(p_softness / 200.0, 0.002);
  float mid = mix(-half_, 1.0 + half_, p_threshold / 100.0);
  if (p_remove == 1) { y = 1.0 - y; }
  return c * smoothstep(mid - half_, mid + half_, y);
}`,
  },
  vignette: {
    main: `
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv);
  vec2 q = (uv - 0.5) * 2.0;
  q *= mix(vec2(1.0), uSize / min(uSize.x, uSize.y), p_roundness / 100.0);
  float start = mix(0.2, 1.4, p_size / 100.0), soft = mix(0.02, 1.2, p_softness / 100.0);
  float k = smoothstep(start - soft * 0.5, start + soft * 0.5, length(q));
  k *= p_amount / 100.0;
  c.rgb = k >= 0.0 ? c.rgb * (1.0 - k) : mix(c.rgb, vec3(c.a), -k);
  return c;
}`,
  },
  grain: {
    main: `
vec3 noise(ivec2 cell) {
  uvec3 v = uvec3(uint(cell.x + 32768), uint(cell.y + 32768), uint(int(uFrame) + 32768));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v >> 8u) / 16777215.0 - 0.5;
}
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv);
  vec2 at_ = (uv - 0.5) * uSize / p_size;
  ivec2 cell = ivec2(floor(at_));
  vec2 f = fract(at_);
  vec3 n = mix(mix(noise(cell), noise(cell + ivec2(1, 0)), f.x),
    mix(noise(cell + ivec2(0, 1)), noise(cell + ivec2(1, 1)), f.x), f.y);
  n = mix(vec3(n.x), n, p_color / 100.0);
  // Film shows its grain most in the middle tones.
  float y = clamp(luma(straight(c)), 0.0, 1.0);
  c.rgb += n * p_amount / 100.0 * (0.25 + 2.4 * y * (1.0 - y)) * c.a;
  return vec4(clamp(c.rgb, 0.0, c.a), c.a);
}`,
  },
  glow: {
    pad: (p, soft) => (soft ? p.radius * 1.5 : 0),
    blur: (p) => [p.radius / 2, p.radius / 2],
    pre: `
vec4 pre(vec2 uv) {
  vec4 c = texture(uSrc, uv);
  vec3 rgb = straight(c);
  float t = p_threshold / 100.0;
  float k = smoothstep(t - 0.1, min(t + 0.2, 1.05), max(rgb.r, max(rgb.g, rgb.b)));
  return vec4(toLinear(rgb) * k * c.a, k * c.a);
}`,
    main: `
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv), light = texture(uAux, uv) * p_amount / 100.0;
  // Added as light, on top of what is there. Over nothing the glow brings its own opacity.
  float a = c.a + min(light.a, 1.0) * (1.0 - c.a);
  vec3 sum = toLinear(straight(c)) * c.a + light.rgb;
  return a > 0.0 ? vec4(min(toGamma(sum / a), 1.0) * a, a) : vec4(0.0);
}`,
  },
  pixelate: {
    blur: (p) => [p.size / 3.5, p.size / 3.5],
    main: `
vec4 fx(vec2 uv) { return p_size <= 1.0 ? texture(uSrc, uv) : textureLod(uAux, block(uv, p_size), 0.0); }`,
  },
  posterize: {
    main: `
vec3 grade(vec3 c) {
  float n = max(floor(p_levels + 0.5), 2.0);
  return min(floor(clamp(c, 0.0, 1.0) * n), n - 1.0) / (n - 1.0);
}`,
  },
  split: {
    main: `
vec4 fx(vec2 uv) {
  vec2 off = along(p_angle) * p_amount / 2.0 / uSize;
  vec4 r = texture(uSrc, uv - off), g = texture(uSrc, uv), b = texture(uSrc, uv + off);
  return vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}`,
    pad: (p, soft) => (soft ? p.amount / 2 : 0),
  },
  corners: {
    main: `
vec4 fx(vec2 uv) {
  float r = min(p_radius, min(uSize.x, uSize.y) / 2.0);
  vec2 q = abs(uv - 0.5) * uSize - uSize / 2.0 + r;
  float d = length(max(q, 0.0)) - r, px = uSize.x * fwidth(uv.x);
  return texture(uSrc, uv) * (r > 0.0 ? clamp(0.5 - d / px, 0.0, 1.0) : 1.0);
}`,
  },
  shadow: {
    pad: (p) => p.distance + p.softness * 1.5,
    blur: (p) => [p.softness / 2, p.softness / 2],
    main: `
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv);
  float a = at(uAux, uv - along(p_angle) * p_distance / uSize).a * p_opacity / 100.0 * p_color.a;
  return c + vec4(p_color.rgb, 1.0) * a * (1.0 - c.a);
}`,
  },
  censor: {
    blur: (p) => [p.size / 3.5, p.size / 3.5],
    main: `
vec4 fx(vec2 uv) {
  vec4 c = texture(uSrc, uv);
  vec2 half_ = max(vec2(p_width, p_height) / 200.0 * uSize, 0.001);
  vec2 q = (uv - vec2(p_x, p_y) / 100.0) * uSize;
  float px = uSize.x * fwidth(uv.x);
  vec2 box = abs(q) - half_;
  float d = p_shape == 0 ? max(box.x, box.y) : (length(q / half_) - 1.0) * min(half_.x, half_.y);
  vec4 cover = p_style == 0 ? textureLod(uAux, block(uv, p_size), 0.0) : vec4(p_color.rgb, 1.0) * p_color.a;
  return mix(c, cover, clamp(0.5 - d / px, 0.0, 1.0));
}`,
  },
  mirror: {
    main: `
vec4 fx(vec2 uv) {
  if (p_from == 0) uv.x = min(uv.x, 1.0 - uv.x);
  else if (p_from == 1) uv.x = max(uv.x, 1.0 - uv.x);
  else if (p_from == 2) uv.y = min(uv.y, 1.0 - uv.y);
  else uv.y = max(uv.y, 1.0 - uv.y);
  return texture(uSrc, uv);
}`,
  },
  flip: {
    main: `
vec4 fx(vec2 uv) {
  if (p_direction != 1) uv.x = 1.0 - uv.x;
  if (p_direction != 0) uv.y = 1.0 - uv.y;
  return texture(uSrc, uv);
}`,
  },
  lens: {
    main: `
vec4 fx(vec2 uv) {
  vec2 q = (uv - 0.5) * uSize / length(uSize) * 2.0;
  float k = p_amount / 100.0 * 0.5, edge = min(uSize.x, uSize.y) / length(uSize);
  // Zoomed just enough that no empty corners or sides show.
  vec2 to = q * (1.0 + k * dot(q, q)) / (1.0 + k * (k > 0.0 ? 1.0 : edge * edge));
  to /= p_zoom / 100.0;
  return at(uSrc, to * length(uSize) / 2.0 / uSize + 0.5);
}`,
  },
};

/** The full fragment shader of one pass. `declarations` are the p_ uniforms. */
export function effectSource(shader: EffectShader, pass: "pre" | "main", declarations: string) {
  const body = pass === "pre" ? shader.pre : shader.main;
  const call =
    pass === "pre"
      ? "result = pre(vUv);"
      : shader.main.includes("vec3 grade(")
        ? "vec4 c = texture(uSrc, vUv); result = vec4(grade(straight(c)) * c.a, c.a);"
        : "result = fx(vUv);";
  return `${FRAGMENT_HEAD}${COMMON}${declarations}${body}\nvoid main() { ${call} }`;
}
