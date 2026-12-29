import type { PropDef } from "./types";

/**
 * Effects are WebGL2 fragment shaders rather than canvas filters, because the system web views
 * differ in which canvas filters they support and all of them have WebGL2.
 *
 * In every shader: `v` is the pixel's position from the top left in 0..1, `src` is the layer with
 * premultiplied alpha, `size` is the frame in pixels, and `scale` converts scene pixels to
 * preview pixels.
 */
export interface EffectDef {
  type: string;
  label: string;
  group: "Blur and light" | "Color" | "Distort" | "Keying" | "Generate" | "Reveal";
  params: PropDef[];
  /** One entry per pass. Each pass reads the previous pass; `orig` is always the untouched layer. */
  passes: string[];
}

const n = (
  key: string,
  label: string,
  def: number,
  min: number,
  max: number,
  unit = "",
  step = 1,
): PropDef => ({ key, label, type: "number", default: def, min, max, step, unit });
const color = (key: string, label: string, def: string): PropDef => ({
  key,
  label,
  type: "color",
  default: def,
});
const point = (key: string, label: string): PropDef => ({
  key,
  label,
  type: "vec2",
  default: [50, 50],
  step: 0.5,
  unit: "%",
});

const GAUSS = (dir: string, radius: string) => `
  vec2 d = ${dir} / size;
  float r = max(0.0, ${radius}) * scale;
  if (r < 0.3) { o = texture(src, v); return; }
  float stepSize = max(1.0, r / 30.0);
  float sigma = r / 2.0;
  vec4 sum = texture(src, v); float w = 1.0;
  for (int i = 1; i <= 30; i++) {
    float x = float(i) * stepSize;
    if (x > r) break;
    float g = exp(-x * x / (2.0 * sigma * sigma));
    sum += (texture(src, v + d * x) + texture(src, v - d * x)) * g; w += 2.0 * g;
  }
  o = sum / w;`;

export const EFFECTS: EffectDef[] = [
  {
    type: "blur",
    label: "Soft blur",
    group: "Blur and light",
    params: [n("radius", "Radius", 20, 0, 300, "px")],
    passes: [GAUSS("vec2(1.0, 0.0)", "radius"), GAUSS("vec2(0.0, 1.0)", "radius")],
  },
  {
    type: "streak",
    label: "Streak blur",
    group: "Blur and light",
    params: [n("length", "Length", 60, 0, 600, "px"), n("angle", "Angle", 0, -360, 360, "°")],
    passes: [
      `
      vec2 d = vec2(cos(radians(angle)), sin(radians(angle))) * length_ * scale / size;
      vec4 s = vec4(0.0);
      for (int i = 0; i < 48; i++) s += texture(src, v + d * (float(i) / 47.0 - 0.5));
      o = s / 48.0;`,
    ],
  },
  {
    type: "zoomblur",
    label: "Zoom blur",
    group: "Blur and light",
    params: [n("amount", "Amount", 20, 0, 100, "%"), point("center", "Center")],
    passes: [
      `
      vec2 d = (center / 100.0 - v) * amount / 100.0;
      vec4 s = vec4(0.0);
      for (int i = 0; i < 48; i++) s += texture(src, v + d * (float(i) / 47.0));
      o = s / 48.0;`,
    ],
  },
  {
    type: "glow",
    label: "Glow",
    group: "Blur and light",
    params: [
      n("radius", "Radius", 40, 0, 300, "px"),
      n("strength", "Strength", 100, 0, 400, "%"),
      n("threshold", "Threshold", 20, 0, 100, "%"),
      color("tint", "Tint", "#ffffff"),
    ],
    passes: [
      `vec4 c = texture(src, v); o = c * smoothstep(threshold / 100.0 - 0.05, threshold / 100.0 + 0.15, luma(c.rgb));`,
      GAUSS("vec2(1.0, 0.0)", "radius"),
      GAUSS("vec2(0.0, 1.0)", "radius"),
      `vec4 g = texture(src, v) * strength / 100.0; g.rgb *= tint.rgb; vec4 c = texture(orig, v);
       o = min(vec4(1.0), c + g * (1.0 - c * 0.35)); o.a = max(o.a, max(o.r, max(o.g, o.b)));`,
    ],
  },
  {
    type: "shadow",
    label: "Cast shadow",
    group: "Blur and light",
    params: [
      n("distance", "Distance", 20, 0, 1000, "px"),
      n("angle", "Angle", 90, -360, 360, "°"),
      n("softness", "Softness", 30, 0, 300, "px"),
      n("opacity", "Opacity", 60, 0, 100, "%"),
      color("shade", "Color", "#000000"),
    ],
    passes: [
      `vec2 d = vec2(cos(radians(angle)), sin(radians(angle))) * distance_ * scale / size; o = vec4(inside(src, v - d).a);`,
      GAUSS("vec2(1.0, 0.0)", "softness"),
      GAUSS("vec2(0.0, 1.0)", "softness"),
      `vec4 c = texture(orig, v); float a = texture(src, v).a * opacity / 100.0; o = c + vec4(shade.rgb * a, a) * (1.0 - c.a);`,
    ],
  },
  {
    type: "vignette",
    label: "Vignette",
    group: "Blur and light",
    params: [
      n("amount", "Amount", 60, 0, 100, "%"),
      n("sizeOf", "Size", 60, 0, 150, "%"),
      n("softness", "Softness", 50, 1, 100, "%"),
    ],
    passes: [
      `vec4 c = texture(src, v); float d = length((v - 0.5) * 2.0) / 1.4142;
      o = vec4(c.rgb * (1.0 - amount / 100.0 * smoothstep(sizeOf / 100.0, sizeOf / 100.0 + softness / 100.0, d)), c.a);`,
    ],
  },
  {
    type: "adjust",
    label: "Color balance",
    group: "Color",
    params: [
      n("exposure", "Exposure", 0, -5, 5, "EV", 0.05),
      n("contrast", "Contrast", 0, -100, 100, "%"),
      n("saturation", "Saturation", 0, -100, 200, "%"),
      n("hue", "Hue", 0, -360, 360, "°"),
      n("warmth", "Warmth", 0, -100, 100, "%"),
    ],
    passes: [
      `vec4 c = straight(texture(src, v)); vec3 x = c.rgb * exp2(exposure);
      x = (x - 0.5) * (1.0 + contrast / 100.0) + 0.5;
      x += vec3(0.12, 0.02, -0.12) * warmth / 100.0;
      float a = radians(hue); vec3 k = vec3(0.57735);
      x = x * cos(a) + cross(k, x) * sin(a) + k * dot(k, x) * (1.0 - cos(a));
      x = mix(vec3(luma(x)), x, 1.0 + saturation / 100.0);
      o = premul(vec4(clamp(x, 0.0, 1.0), c.a));`,
    ],
  },
  {
    type: "levels",
    label: "Tone range",
    group: "Color",
    params: [
      n("black", "Black point", 0, 0, 100, "%"),
      n("white", "White point", 100, 0, 100, "%"),
      n("gamma", "Midtones", 1, 0.1, 5, "", 0.05),
      n("outBlack", "Lift blacks", 0, 0, 100, "%"),
      n("outWhite", "Lower whites", 100, 0, 100, "%"),
    ],
    passes: [
      `vec4 c = straight(texture(src, v)); vec3 x = clamp((c.rgb - black / 100.0) / max(0.001, (white - black) / 100.0), 0.0, 1.0);
      x = pow(x, vec3(1.0 / max(0.01, gamma))); o = premul(vec4(mix(vec3(outBlack / 100.0), vec3(outWhite / 100.0), x), c.a));`,
    ],
  },
  {
    type: "duotone",
    label: "Duotone",
    group: "Color",
    params: [
      color("dark", "Shadows", "#12302b"),
      color("light", "Highlights", "#f6d08a"),
      n("amount", "Amount", 100, 0, 100, "%"),
    ],
    passes: [
      `vec4 c = straight(texture(src, v)); o = premul(vec4(mix(c.rgb, mix(dark.rgb, light.rgb, luma(c.rgb)), amount / 100.0), c.a));`,
    ],
  },
  {
    type: "fill",
    label: "Solid fill",
    group: "Color",
    params: [color("tint", "Color", "#f2b04c"), n("amount", "Amount", 100, 0, 100, "%")],
    passes: [
      `vec4 c = straight(texture(src, v)); o = premul(vec4(mix(c.rgb, tint.rgb, amount / 100.0), c.a));`,
    ],
  },
  {
    type: "invert",
    label: "Invert",
    group: "Color",
    params: [n("amount", "Amount", 100, 0, 100, "%")],
    passes: [
      `vec4 c = straight(texture(src, v)); o = premul(vec4(mix(c.rgb, 1.0 - c.rgb, amount / 100.0), c.a));`,
    ],
  },
  {
    type: "posterize",
    label: "Posterize",
    group: "Color",
    params: [n("levels", "Levels", 5, 2, 32)],
    passes: [
      `vec4 c = straight(texture(src, v)); float k = max(1.0, floor(levels) - 1.0); o = premul(vec4(floor(c.rgb * k + 0.5) / k, c.a));`,
    ],
  },
  {
    type: "pixelate",
    label: "Pixelate",
    group: "Distort",
    params: [n("cell", "Cell size", 24, 1, 300, "px")],
    passes: [
      `vec2 k = max(1.0, cell * scale) / size; o = texture(src, min((floor(v / k) + 0.5) * k, vec2(1.0)));`,
    ],
  },
  {
    type: "wave",
    label: "Wave",
    group: "Distort",
    params: [
      n("height", "Height", 20, 0, 400, "px"),
      n("width", "Width", 240, 2, 4000, "px"),
      n("phase", "Phase", 0, -36000, 36000, "°"),
      n("angle", "Direction", 0, -360, 360, "°"),
    ],
    passes: [
      `vec2 dir = vec2(cos(radians(angle)), sin(radians(angle))); vec2 p = v * size / scale;
      float s = sin(dot(p, dir) / max(1.0, width) * 6.28318 + radians(phase)) * height;
      o = inside(src, v + vec2(-dir.y, dir.x) * s * scale / size);`,
    ],
  },
  {
    type: "turbulence",
    label: "Turbulence",
    group: "Distort",
    params: [
      n("amount", "Amount", 40, 0, 500, "px"),
      n("grain", "Size", 200, 4, 2000, "px"),
      n("evolve", "Evolution", 0, -1000, 1000, "", 0.05),
    ],
    passes: [
      `vec2 p = v * size / scale / max(1.0, grain);
      vec2 d = vec2(fbm(vec3(p, evolve)), fbm(vec3(p + 37.0, evolve))) - 0.5; o = inside(src, v + d * 2.0 * amount * scale / size);`,
    ],
  },
  {
    type: "twirl",
    label: "Twirl",
    group: "Distort",
    params: [
      n("angle", "Angle", 90, -3600, 3600, "°"),
      n("radius", "Radius", 60, 1, 200, "%"),
      point("center", "Center"),
    ],
    passes: [
      `vec2 c = center / 100.0 * size; vec2 p = v * size - c; float d = length(p) / (radius / 100.0 * size.y);
      float a = radians(angle) * pow(max(0.0, 1.0 - d), 2.0); o = inside(src, (c + vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a))) / size);`,
    ],
  },
  {
    type: "bulge",
    label: "Bulge",
    group: "Distort",
    params: [
      n("amount", "Amount", 50, -100, 100, "%"),
      n("radius", "Radius", 60, 1, 200, "%"),
      point("center", "Center"),
    ],
    passes: [
      `vec2 c = center / 100.0 * size; vec2 p = v * size - c; float d = length(p) / (radius / 100.0 * size.y);
      float k = d < 1.0 ? 1.0 - amount / 100.0 * pow(1.0 - d, 2.0) : 1.0; o = inside(src, (c + p * k) / size);`,
    ],
  },
  {
    type: "mirror",
    label: "Kaleidoscope",
    group: "Distort",
    params: [
      n("segments", "Segments", 6, 1, 32),
      n("angle", "Angle", 0, -3600, 3600, "°"),
      point("center", "Center"),
    ],
    passes: [
      `vec2 c = center / 100.0 * size; vec2 p = v * size - c; float seg = 6.28318 / max(1.0, floor(segments));
      float a = mod(atan(p.y, p.x) - radians(angle), seg); a = abs(a - seg * 0.5); vec2 q = (c + length(p) * vec2(cos(a), sin(a))) / size;
      o = texture(src, 1.0 - abs(mod(q, 2.0) - 1.0));`,
    ],
  },
  {
    type: "tile",
    label: "Tile",
    group: "Distort",
    params: [
      n("columns", "Columns", 3, 1, 40),
      n("rows", "Rows", 3, 1, 40),
      n("shift", "Shift", 0, -10000, 10000, "%"),
    ],
    passes: [`o = texture(src, fract(v * floor(vec2(columns, rows)) + vec2(shift / 100.0, 0.0)));`],
  },
  {
    type: "split",
    label: "Color split",
    group: "Distort",
    params: [n("amount", "Amount", 12, 0, 300, "px"), n("angle", "Angle", 0, -360, 360, "°")],
    passes: [
      `vec2 d = vec2(cos(radians(angle)), sin(radians(angle))) * amount * scale / size;
      vec4 r = inside(src, v - d); vec4 g = texture(src, v); vec4 b = inside(src, v + d);
      o = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));`,
    ],
  },
  {
    type: "key",
    label: "Screen key",
    group: "Keying",
    params: [
      color("screen", "Screen color", "#00c040"),
      n("tolerance", "Tolerance", 25, 0, 100, "%"),
      n("softness", "Softness", 12, 0, 100, "%"),
      n("spill", "Spill removal", 60, 0, 100, "%"),
    ],
    passes: [
      `vec4 c = straight(texture(src, v));
      vec2 kc = chroma(screen.rgb); float d = distance(chroma(c.rgb), kc);
      float m = smoothstep(tolerance / 100.0 * 0.6, tolerance / 100.0 * 0.6 + softness / 100.0 * 0.5 + 0.001, d);
      float along = max(0.0, dot(chroma(c.rgb), normalize(kc + 1e-5)));
      vec3 x = mix(c.rgb, vec3(luma(c.rgb)), clamp(along * 2.0, 0.0, 1.0) * spill / 100.0);
      o = premul(vec4(x, c.a * m));`,
    ],
  },
  {
    type: "lumakey",
    label: "Brightness key",
    group: "Keying",
    params: [
      n("low", "Cut below", 10, 0, 100, "%"),
      n("high", "Cut above", 100, 0, 100, "%"),
      n("softness", "Softness", 10, 0, 100, "%"),
    ],
    passes: [
      `vec4 c = straight(texture(src, v)); float l = luma(c.rgb); float s = softness / 100.0 + 0.001;
      float hi = high >= 100.0 ? 1.0 : 1.0 - smoothstep(high / 100.0, high / 100.0 + s, l);
      float lo = low <= 0.0 ? 1.0 : smoothstep(low / 100.0 - s, low / 100.0, l); o = premul(vec4(c.rgb, c.a * hi * lo));`,
    ],
  },
  {
    type: "gradient",
    label: "Gradient",
    group: "Generate",
    params: [
      color("from", "From", "#f2b04c"),
      color("to", "To", "#1e5a4d"),
      n("angle", "Angle", 90, -360, 360, "°"),
      n("amount", "Amount", 100, 0, 100, "%"),
    ],
    passes: [
      `vec4 c = straight(texture(src, v)); vec2 dir = vec2(cos(radians(angle)), sin(radians(angle)));
      float g = clamp(dot(v - 0.5, dir) / (abs(dir.x) + abs(dir.y)) + 0.5, 0.0, 1.0);
      o = premul(vec4(mix(c.rgb, mix(from.rgb, to.rgb, g), amount / 100.0), c.a));`,
    ],
  },
  {
    type: "clouds",
    label: "Cloud noise",
    group: "Generate",
    params: [
      n("grain", "Size", 300, 4, 4000, "px"),
      n("evolve", "Evolution", 0, -1000, 1000, "", 0.05),
      n("contrast", "Contrast", 100, 0, 500, "%"),
      n("amount", "Amount", 100, 0, 100, "%"),
      color("dark", "Dark", "#000000"),
      color("light", "Light", "#ffffff"),
    ],
    passes: [
      `vec4 c = straight(texture(src, v)); float f = fbm(vec3(v * size / scale / max(1.0, grain), evolve));
      f = clamp((f - 0.5) * (1.0 + contrast / 100.0) + 0.5, 0.0, 1.0); o = premul(vec4(mix(c.rgb, mix(dark.rgb, light.rgb, f), amount / 100.0), c.a));`,
    ],
  },
  {
    type: "grain",
    label: "Film grain",
    group: "Generate",
    params: [n("amount", "Amount", 15, 0, 100, "%"), n("cell", "Size", 1.5, 1, 20, "px", 0.1)],
    passes: [
      `vec4 c = straight(texture(src, v)); vec2 p = floor(v * size / max(1.0, cell * scale));
      o = premul(vec4(clamp(c.rgb + (rand(vec3(p, floor(frame))) - 0.5) * amount / 100.0, 0.0, 1.0), c.a));`,
    ],
  },
  {
    type: "outline",
    label: "Outline",
    group: "Generate",
    params: [n("width", "Width", 6, 0, 60, "px"), color("ink", "Color", "#ffffff")],
    passes: [
      `float m = 0.0; for (int i = 0; i < 32; i++) { float a = float(i) / 32.0 * 6.28318; vec2 d = vec2(cos(a), sin(a)) * width * scale / size;
        m = max(m, max(inside(src, v + d).a, inside(src, v + d * 0.5).a)); }
      vec4 c = texture(src, v); o = c + vec4(ink.rgb, 1.0) * m * (1.0 - c.a);`,
    ],
  },
  {
    type: "wipe",
    label: "Straight wipe",
    group: "Reveal",
    params: [
      n("progress", "Progress", 50, 0, 100, "%"),
      n("angle", "Angle", 0, -360, 360, "°"),
      n("softness", "Softness", 5, 0, 100, "%"),
    ],
    passes: [
      `vec2 dir = vec2(cos(radians(angle)), sin(radians(angle))); float g = dot(v - 0.5, dir) / (abs(dir.x) + abs(dir.y)) + 0.5;
      float s = softness / 100.0 + 0.0005; float e = progress / 100.0 * (1.0 + s); o = texture(src, v) * (1.0 - smoothstep(e - s, e, g));`,
    ],
  },
  {
    type: "iris",
    label: "Clock wipe",
    group: "Reveal",
    params: [
      n("progress", "Progress", 50, 0, 100, "%"),
      n("angle", "Start angle", 0, -360, 360, "°"),
      point("center", "Center"),
    ],
    passes: [
      `vec2 p = (v - center / 100.0) * size; float a = fract((atan(p.x, -p.y) - radians(angle)) / 6.28318 + 1.0);
      o = progress >= 100.0 ? texture(src, v) : texture(src, v) * step(a, progress / 100.0 - 0.00001);`,
    ],
  },
  {
    type: "dissolve",
    label: "Noise dissolve",
    group: "Reveal",
    params: [
      n("progress", "Progress", 50, 0, 100, "%"),
      n("grain", "Size", 80, 1, 1000, "px"),
      n("softness", "Softness", 5, 0, 100, "%"),
    ],
    passes: [
      `float f = clamp((fbm(vec3(v * size / scale / max(1.0, grain), 3.0)) - 0.2) / 0.6, 0.0, 1.0);
      float s = softness / 100.0 + 0.001; float e = progress / 100.0 * (1.0 + s); o = texture(src, v) * (1.0 - smoothstep(e - s, e, f));`,
    ],
  },
];

export const EFFECT_BY_TYPE = new Map(EFFECTS.map((e) => [e.type, e]));
