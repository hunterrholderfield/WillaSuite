/** Everything that happens to a pixel. All passes work in linear Rec. 2020. */
import { MAX_HEALS, MAX_MASKS } from "../model/edits";

const MASKS = MAX_MASKS;
const HEALS = MAX_HEALS;

export const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
const vec3 LUMA = vec3(0.2627002, 0.6779981, 0.0593017);
float luma(vec3 c) { return dot(c, LUMA); }
`;

/** From a pixel on screen to a place on the photo. */
const PLACE = `
uniform vec2 uOrigin;   // stage position of the first pixel
uniform float uStep;    // stage pixels per pixel
uniform float uFlipRow; // height when rows run upwards, otherwise 0
uniform mat3 uPlane;
uniform mat3 uToUv;
uniform float uBend;
vec2 row() {
  return uFlipRow > 0.0 ? vec2(gl_FragCoord.x, uFlipRow - gl_FragCoord.y) : gl_FragCoord.xy;
}
vec2 planeAt(vec2 stage) {
  vec3 p = uPlane * vec3(stage, 1.0);
  return p.xy / p.z;
}
vec2 uvAt(vec2 p, float scale) {
  return (uToUv * vec3(p * (1.0 + uBend * dot(p, p)) * scale, 1.0)).xy;
}
`;

/** Copies the photo to the graphics card, in the format the other passes need. */
const COPY = `${HEAD}
uniform sampler2D uTex;
out vec4 o;
void main() { o = vec4(texelFetch(uTex, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }`;

/** Pass 1: crop, turn, straighten, lens, repairs. */
const PLACED = `${HEAD}${PLACE}
uniform sampler2D uSrc;
uniform mat3 uIn;       // the photo's colors to Rec. 2020
uniform vec2 uSrcSize;
uniform vec2 uSpan;     // photo size in long edges
uniform vec2 uFringe;
uniform float uShade;
uniform float uLod;     // log2 of photo pixels per pixel
uniform int uHeals;
uniform vec4 uHealAt[${HEALS}];   // x, y, from x, from y
uniform vec4 uHealHow[${HEALS}];  // radius, feather, opacity, 1 to match color
out vec4 o;

// A smooth four by four filter in nine reads, for looking closer than one to one.
vec3 smoothRead(vec2 uv) {
  vec2 pos = uv * uSrcSize, c = floor(pos - 0.5) + 0.5, f = pos - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (c - 1.0) / uSrcSize, t3 = (c + 2.0) / uSrcSize, t12 = (c + w2 / w12) / uSrcSize;
  vec3 s = vec3(0.0);
  s += textureLod(uSrc, vec2(t0.x, t0.y), 0.0).rgb * w0.x * w0.y;
  s += textureLod(uSrc, vec2(t12.x, t0.y), 0.0).rgb * w12.x * w0.y;
  s += textureLod(uSrc, vec2(t3.x, t0.y), 0.0).rgb * w3.x * w0.y;
  s += textureLod(uSrc, vec2(t0.x, t12.y), 0.0).rgb * w0.x * w12.y;
  s += textureLod(uSrc, vec2(t12.x, t12.y), 0.0).rgb * w12.x * w12.y;
  s += textureLod(uSrc, vec2(t3.x, t12.y), 0.0).rgb * w3.x * w12.y;
  s += textureLod(uSrc, vec2(t0.x, t3.y), 0.0).rgb * w0.x * w3.y;
  s += textureLod(uSrc, vec2(t12.x, t3.y), 0.0).rgb * w12.x * w3.y;
  s += textureLod(uSrc, vec2(t3.x, t3.y), 0.0).rgb * w3.x * w3.y;
  return max(s, 0.0);
}
vec3 read(vec2 uv) {
  if (uLod <= 0.01) return smoothRead(uv);
  // Four reads from a sharper level look better than one from the right level.
  vec2 d = exp2(uLod) * 0.25 / uSrcSize;
  float lod = max(0.0, uLod - 1.0);
  return 0.25 * (textureLod(uSrc, uv + d * vec2(0.5, 1.0), lod).rgb
    + textureLod(uSrc, uv + d * vec2(-1.0, 0.5), lod).rgb
    + textureLod(uSrc, uv + d * vec2(-0.5, -1.0), lod).rgb
    + textureLod(uSrc, uv + d * vec2(1.0, -0.5), lod).rgb);
}
vec3 healed(vec2 uv, vec3 c) {
  vec2 s = uv * uSpan;
  float texels = max(uSrcSize.x, uSrcSize.y);
  for (int i = 0; i < uHeals; i++) {
    vec4 at = uHealAt[i], how = uHealHow[i];
    float r = how.x, d = distance(s, at.xy) / r;
    if (d >= 1.0) continue;
    vec2 move = at.zw - at.xy;
    vec3 n = read((s + move) / uSpan);
    if (how.w > 0.5) {
      // Carry the difference along the edge smoothly across the spot.
      float lod = max(0.0, log2(r * texels * 0.25));
      vec3 sum = vec3(0.0);
      float total = 0.0;
      for (int k = 0; k < 16; k++) {
        float a = float(k) * 0.39269908;
        vec2 edge = at.xy + r * 1.08 * vec2(cos(a), sin(a));
        vec2 off = (s - edge) / r;
        float w = 1.0 / (dot(off, off) + 0.02);
        sum += w * (textureLod(uSrc, edge / uSpan, lod).rgb
          - textureLod(uSrc, (edge + move) / uSpan, lod).rgb);
        total += w;
      }
      n = max(n + sum / total, 0.0);
    }
    float soft = max(how.y, 0.02);
    c = mix(c, n, how.z * (1.0 - smoothstep(1.0 - soft, 1.0, d)));
  }
  return c;
}
void main() {
  vec2 p = planeAt(uOrigin + row() * uStep);
  vec2 uv = uvAt(p, 1.0);
  vec3 c = read(uv);
  if (uFringe.x != 0.0) c.r = read(uvAt(p, 1.0 + uFringe.x * dot(p, p))).r;
  if (uFringe.y != 0.0) c.b = read(uvAt(p, 1.0 + uFringe.y * dot(p, p))).b;
  if (uHeals > 0) c = healed(uv, c);
  vec2 soft = fwidth(uv) + 1e-9;
  vec2 edge = clamp(min(uv, 1.0 - uv) / soft + 0.5, 0.0, 1.0);
  c = uIn * c * (1.0 + uShade * dot(p, p));
  o = vec4(c, edge.x * edge.y);
}`;

/** Pass 2, run three times with growing steps: noise reduction that stops at edges. */
const DENOISE = `${HEAD}
uniform sampler2D uTex;
uniform int uGap;
uniform vec2 uStrength; // brightness, color
out vec4 o;
const mat3 TO = mat3(0.2627, -0.1396, 0.5, 0.678, -0.3604, -0.4598, 0.0593, 0.5, -0.0402);
vec3 toY(vec3 c) { return TO * sqrt(max(c, 0.0)); }
vec3 fromY(vec3 y) {
  float r = y.x + 1.4746 * y.z, b = y.x + 1.8814 * y.y;
  vec3 c = max(vec3(r, (y.x - 0.2627 * r - 0.0593 * b) / 0.678, b), 0.0);
  return c * c;
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), top = textureSize(uTex, 0) - 1;
  vec4 mid = texelFetch(uTex, at, 0);
  vec3 c = toY(mid.rgb), sum = vec3(0.0);
  vec2 total = vec2(0.0);
  float k[3] = float[3](0.375, 0.25, 0.0625);
  // The color range widens in the dark, where noise hides.
  float sy = uStrength.x * 0.05 + 1e-4, sc = uStrength.y * 0.12 + 1e-4;
  for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
      vec3 s = toY(texelFetch(uTex, clamp(at + ivec2(i, j) * uGap, ivec2(0), top), 0).rgb), d = s - c;
      float w = k[abs(i)] * k[abs(j)];
      float wy = w * exp(-d.x * d.x / (2.0 * sy * sy));
      float wc = w * exp(-dot(d.yz, d.yz) / (2.0 * sc * sc) - d.x * d.x / 0.02);
      sum += s * vec3(wy, wc, wc);
      total += vec2(wy, wc);
    }
  vec3 y = sum / vec3(total.x, total.y, total.y);
  if (uStrength.x <= 0.0) y.x = c.x;
  if (uStrength.y <= 0.0) y.yz = c.yz;
  o = vec4(fromY(y), mid.a);
}`;

/** Pass 3: sharpening, without bright or dark outlines. */
const SHARPEN = `${HEAD}
uniform sampler2D uTex;
uniform float uAmount, uRadius, uEdges;
out vec4 o;
float light(ivec2 p, ivec2 top) {
  return sqrt(max(luma(texelFetch(uTex, clamp(p, ivec2(0), top), 0).rgb), 0.0));
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), top = textureSize(uTex, 0) - 1;
  vec4 mid = texelFetch(uTex, at, 0);
  float c = sqrt(max(luma(mid.rgb), 0.0)), sum = 0.0, total = 0.0, lo = c, hi = c;
  for (int j = -3; j <= 3; j++)
    for (int i = -3; i <= 3; i++) {
      float v = light(at + ivec2(i, j), top);
      float w = exp(-float(i * i + j * j) / (2.0 * uRadius * uRadius));
      sum += v * w;
      total += w;
      if (abs(i) < 2 && abs(j) < 2) { lo = min(lo, v); hi = max(hi, v); }
    }
  float d = c - sum / total;
  float flat_ = smoothstep(uEdges * 0.02, uEdges * 0.08 + 0.001, hi - lo);
  float room = (hi - lo) * 0.25;
  float y = clamp(c + d * uAmount * flat_, max(lo - room, 0.0), hi + room);
  float gain = c > 1e-4 ? y / c : 1.0;
  o = vec4(mid.rgb * gain * gain, mid.a);
}`;

/** A small map of brightness and haze, averages for the next passes. */
const SURVEY = `${HEAD}
uniform sampler2D uSrc;
uniform mat3 uIn;
uniform vec3 uAir;
uniform float uLod;
uniform vec2 uSize;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 c = max(uIn * textureLod(uSrc, uv, uLod).rgb, 0.0);
  float l = log2(max(luma(c), 1e-4));
  float dark = 1e9;
  for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
      vec3 s = uIn * textureLod(uSrc, uv + vec2(i, j) / uSize, uLod).rgb / uAir;
      dark = min(dark, min(s.r, min(s.g, s.b)));
    }
  dark = clamp(dark, 0.0, 1.0);
  o = vec4(l, l * l, dark, l * dark);
}`;

const BLUR = `${HEAD}
uniform sampler2D uTex;
uniform ivec2 uWay;
uniform int uReach;
out vec4 o;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), top = textureSize(uTex, 0) - 1;
  vec4 sum = vec4(0.0);
  float total = 0.0, s = float(uReach) * 0.45;
  for (int i = -uReach; i <= uReach; i++) {
    float w = exp(-float(i * i) / (2.0 * s * s));
    sum += texelFetch(uTex, clamp(at + uWay * i, ivec2(0), top), 0) * w;
    total += w;
  }
  o = sum / total;
}`;

/** Lines that predict the large shapes from the brightness of a pixel, so edges stay crisp. */
const SOLVE = `${HEAD}
uniform sampler2D uTex;
out vec4 o;
void main() {
  vec4 m = texelFetch(uTex, ivec2(gl_FragCoord.xy), 0);
  float var = max(m.y - m.x * m.x, 0.0);
  float a = var / (var + 0.35);
  float h = (m.w - m.x * m.z) / (var + 0.1);
  o = vec4(a, m.x * (1.0 - a), h, m.z - h * m.x);
}`;

/** Fades and ovals, drawn into a mask layer in photo space. */
const SHAPE = `${HEAD}
uniform vec2 uSize, uSpan;
uniform int uKind; // 0 nothing, 1 fade, 2 oval
uniform vec4 uA, uB;
out vec4 o;
void main() {
  vec2 s = gl_FragCoord.xy / uSize * uSpan;
  float v = 0.0;
  if (uKind == 1) {
    vec2 d = uA.zw - uA.xy;
    float t = clamp(dot(s - uA.xy, d) / max(dot(d, d), 1e-9), 0.0, 1.0);
    v = 1.0 - t * t * (3.0 - 2.0 * t);
  } else if (uKind == 2) {
    vec2 d = s - uA.xy;
    d = vec2(d.x * uB.x + d.y * uB.y, -d.x * uB.y + d.y * uB.x) / max(uA.zw, 1e-5);
    v = 1.0 - smoothstep(1.0 - max(uB.z, 0.01), 1.0, length(d));
  }
  o = vec4(v);
}`;

export const DAB_VERTEX = `#version 300 es
in vec4 aDab; // x, y, radius, flow
uniform vec2 uSpan;
uniform float uFeather;
out vec2 vAt;
flat out vec2 vHow;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vAt = corner;
  vHow = vec2(aDab.w, uFeather);
  gl_Position = vec4((aDab.xy + corner * aDab.z) / uSpan * 2.0 - 1.0, 0.0, 1.0);
}`;

const DAB = `${HEAD}
in vec2 vAt;
flat in vec2 vHow;
out vec4 o;
void main() {
  float v = vHow.x * (1.0 - smoothstep(1.0 - max(vHow.y, 0.04), 1.0, length(vAt)));
  o = vec4(v);
}`;

/** The last pass: light, color and effects. */
const FINISH = `${HEAD}${PLACE}
uniform sampler2D uTex;      // the result of the passes before
uniform sampler2D uSrc;      // the photo, for soft copies of it
uniform sampler2D uShapes;
uniform sampler2D uLut;
uniform sampler2DArray uMaskTex;
uniform mat3 uIn, uWhite, uOut, uToLms, uToLab, uFromLab, uFromLms;
uniform vec3 uAir;
uniform vec2 uSpan, uSrcSize;
uniform float uTextureLod;
uniform float uExposure;     // with the baseline of RAW files
uniform float uPeak;         // what becomes white at no exposure change
uniform float uKnee;
uniform vec4 uLocal;         // highlights, shadows, texture, clarity
uniform float uHaze;
uniform vec2 uColor;         // saturation, vibrance
uniform bool uMono, uMix, uGrade, uLabOn;
uniform vec3 uBand[8];       // hue, saturation, brightness
uniform float uBandAt[8];
uniform vec3 uGradeTint[4];  // a, b, brightness: shadows, middle, highlights, all
uniform float uBalance;
uniform vec4 uCrop;          // on the stage: left, top, width, height
uniform vec3 uVignette;      // amount, size, feather
uniform vec3 uGrain;         // amount, size in photo pixels, photo pixels per pixel
uniform int uMasks;
uniform vec4 uM1[${MASKS}];       // exposure, contrast, highlights, shadows
uniform vec4 uM2[${MASKS}];       // warmth, tint, saturation, texture
uniform vec4 uM3[${MASKS}];       // clarity, haze, invert, range kind
uniform vec4 uM4[${MASKS}];       // range
uniform int uShowMask;       // a mask to show in red, or -1
uniform bool uClipping;
uniform bool uDither;
uniform float uFloat;        // 1 keeps the alpha and skips rounding
out vec4 o;

vec3 enc(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, 1e-9), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 dec(vec3 c) {
  return mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 cbrt(vec3 v) { return sign(v) * pow(abs(v), vec3(1.0 / 3.0)); }
vec3 toLab(vec3 c) { return uToLab * cbrt(uToLms * c); }

// Soft copy of the photo without the blocks that single reads of small levels show.
vec3 softRead(vec2 uv, float lod) {
  float base = floor(lod);
  vec2 size = max(uSrcSize / exp2(base), 1.0), p = uv * size - 0.5, i = floor(p), f = p - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0 + 0.0) / size, b = (i + 1.5 + w3 / g1) / size;
  return textureLod(uSrc, vec2(a.x, a.y), lod).rgb * g0.x * g0.y
    + textureLod(uSrc, vec2(b.x, a.y), lod).rgb * g1.x * g0.y
    + textureLod(uSrc, vec2(a.x, b.y), lod).rgb * g0.x * g1.y
    + textureLod(uSrc, vec2(b.x, b.y), lod).rgb * g1.x * g1.y;
}

vec4 curve(float x) {
  float p = clamp(x, 0.0, 1.0) * 1023.0, f = fract(p);
  int i = int(p);
  return mix(texelFetch(uLut, ivec2(i, 0), 0), texelFetch(uLut, ivec2(min(i + 1, 1023), 0), 0), f);
}
// Everything up to the knee stays, the rest bends so that the peak lands on white.
float shoulder(float v, float peak) {
  if (v <= uKnee || peak <= 1.0) return v;
  float r = 1.0 - uKnee, u = (v - uKnee) / r, w = (peak - uKnee) / r;
  return uKnee + r * u * (1.0 + u / (w * w)) / (1.0 + u);
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
    mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y) - 0.5;
}

float maskAt(int i, vec2 uv, vec3 shown) {
  float m = texture(uMaskTex, vec3(uv, float(i))).r;
  if (uM3[i].z > 0.5) m = 1.0 - m;
  vec4 r = uM4[i];
  if (uM3[i].w > 1.5) {
    m *= 1.0 - smoothstep(r.z * 0.6, r.z * 1.4, distance(toLab(shown).yz, r.xy));
  } else if (uM3[i].w > 0.5) {
    float l = enc(vec3(luma(shown))).r, s = max(r.z, 0.005);
    m *= smoothstep(r.x - s, r.x + 1e-4, l) * (1.0 - smoothstep(r.y - 1e-4, r.y + s, l));
  }
  return m;
}

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec2 here = row(), stage = uOrigin + here * uStep;
  // The passes before always store their first row first.
  vec4 px = texelFetch(uTex, ivec2(here), 0);
  vec2 uv = uvAt(planeAt(stage), 1.0);
  vec3 c = max(px.rgb, 0.0);
  float l = log2(max(luma(c), 1e-4));

  vec4 m1 = vec4(0.0), m2 = vec4(0.0);
  vec2 m3 = vec2(0.0);
  float red = 0.0;
  vec3 shown = min(c * exp2(uExposure), 1.0);
  for (int i = 0; i < uMasks; i++) {
    float m = maskAt(i, uv, shown);
    m1 += uM1[i] * m;
    m2 += uM2[i] * m;
    m3 += uM3[i].xy * m;
    if (i == uShowMask) red = m;
  }

  vec4 lines = texture(uShapes, uv);
  float haze = clamp(uHaze + m3.y, -1.0, 1.0);
  if (haze != 0.0) {
    float d = clamp(lines.z * l + lines.w, 0.0, 1.0);
    if (haze > 0.0) {
      float t = 1.0 - 0.92 * d * haze;
      c = max((c - uAir * (1.0 - t)) / max(t, 0.12), 0.0);
    } else c = mix(c, uAir, -haze * 0.55 * (0.35 + 0.65 * d));
  }

  c = max(uWhite * c, 0.0);
  c *= exp2(vec3(0.45, 0.0, -0.45) * m2.x + vec3(0.12, -0.24, 0.12) * m2.y);

  float ev = uExposure + m1.x;
  if (uVignette.x != 0.0) {
    vec2 q = ((stage - uCrop.xy) / uCrop.zw - 0.5) * 2.0;
    float d = length(q) / 1.41421, mid = mix(0.25, 1.0, uVignette.y), s = mix(0.05, 0.75, uVignette.z);
    ev += uVignette.x * 2.2 * smoothstep(mid - s, mid + s * 0.5, d);
  }

  float base = lines.x * l + lines.y, detail = l - base, seen = base + ev;
  vec4 local = uLocal + vec4(m1.z, m1.w, m2.w, m3.x);
  float gain = 1.45 * local.x * smoothstep(-3.2, 0.3, seen)
    + 1.7 * local.y * (1.0 - smoothstep(-6.0, -1.6, seen));
  float mids = 1.0 - smoothstep(2.0, 6.0, abs(seen + 2.4));
  gain += local.w * 0.75 * detail / (1.0 + 0.6 * abs(detail)) * (0.35 + 0.65 * mids);
  if (local.z != 0.0) {
    float soft = log2(max(luma(uIn * softRead(uv, uTextureLod)), 1e-4)), d = l - soft;
    gain += local.z * 0.95 * d / (1.0 + 1.6 * abs(d));
  }
  gain += m1.y * 0.45 * clamp(l + ev + 2.4, -3.0, 2.4);
  c *= exp2(ev + gain);

  float peak = uPeak * exp2(max(ev + max(gain, 0.0) * 0.5, 0.0));
  // Curves on the brightest and darkest color keep the hue, curves on each color look
  // more like film. The mix has some of both.
  float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b));
  vec3 flat_ = enc(vec3(shoulder(c.r, peak), shoulder(c.g, peak), shoulder(c.b, peak)));
  vec2 ends = enc(vec3(shoulder(hi, peak), shoulder(lo, peak), 0.0)).xy;
  float t1 = curve(ends.x).a, t0 = curve(ends.y).a;
  vec3 keep = hi > lo ? t0 + (t1 - t0) * (enc(c) - enc(vec3(lo))) / max(enc(vec3(hi)).x - enc(vec3(lo)).x, 1e-6) : vec3(t1);
  vec3 each = vec3(curve(flat_.r).a, curve(flat_.g).a, curve(flat_.b).a);
  c = mix(each, keep, 0.5);
  c = vec3(curve(c.r).r, curve(c.g).g, curve(c.b).b);

  float grain = 0.0;
  if (uGrain.x > 0.0) {
    vec2 g = (stage - uCrop.xy) / uGrain.y;
    // Seen from afar, grain averages out.
    float seenAs = 1.0 / max(1.0, uGrain.z / uGrain.y * 0.7);
    grain = (noise(g) + 0.5 * noise(g * 2.03 + 17.0)) * uGrain.x * 0.2 * seenAs;
    float y = dot(c, LUMA);
    c = clamp(c + grain * (1.0 - 0.75 * abs(2.0 * y - 1.0)), 0.0, 1.0);
  }
  c = dec(c);

  float sat = uColor.x + m2.z;
  if (uLabOn || sat != 0.0) {
    vec3 lab = toLab(c);
    float C = length(lab.yz), H = degrees(atan(lab.z, lab.y));
    if (H < 0.0) H += 360.0;
    vec3 band = vec3(0.0);
    if (uMix) {
      float h = H < uBandAt[0] ? H + 360.0 : H;
      for (int i = 0; i < 8; i++) {
        int n = (i + 1) % 8;
        float a = uBandAt[i], b = n == 0 ? uBandAt[0] + 360.0 : uBandAt[n];
        if (h < a || h >= b) continue;
        float t = (h - a) / (b - a);
        band = mix(uBand[i], uBand[n], t * t * (3.0 - 2.0 * t));
      }
      band *= smoothstep(0.0, 0.05, C);
    }
    lab.x *= 1.0 + band.z * 0.45 * min(1.0, C / 0.12);
    if (uMono) lab.yz = vec2(0.0);
    else {
      H += band.x * 32.0;
      C *= max(0.0, 1.0 + band.y);
      float warm = exp(-pow((H - 55.0) / 28.0, 2.0));
      C *= max(0.0, 1.0 + uColor.y * (1.0 - smoothstep(0.02, 0.24, C)) * (1.0 - 0.45 * warm));
      C *= max(0.0, 1.0 + clamp(sat, -1.0, 1.0));
      lab.yz = C * vec2(cos(radians(H)), sin(radians(H)));
    }
    if (uGrade) {
      float x = clamp(lab.x + uBalance * 0.25, 0.0, 1.0);
      float low = 1.0 - smoothstep(0.1, 0.6, x), high = smoothstep(0.5, 0.95, x);
      vec3 add = uGradeTint[0] * low + uGradeTint[1] * (1.0 - low) * (1.0 - high)
        + uGradeTint[2] * high + uGradeTint[3];
      // Black and white stay clean.
      float room = smoothstep(0.0, 0.25, lab.x) * (1.0 - 0.6 * smoothstep(0.9, 1.0, lab.x));
      lab.yz += add.xy * room;
      lab.x += add.z * room;
    }
    c = uFromLms * pow(uFromLab * lab, vec3(3.0));
  }

  c = uOut * c;
  // Colors the file cannot hold move toward gray instead of changing hue.
  float y = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  float top = max(c.r, max(c.g, c.b)), low = min(c.r, min(c.g, c.b)), k = 1.0;
  if (top > 1.0) k = min(k, (1.0 - y) / max(top - y, 1e-6));
  if (low < 0.0) k = min(k, y / max(y - low, 1e-6));
  c = enc(clamp(y + (c - y) * k, 0.0, 1.0));

  if (uClipping && px.a > 0.5) {
    if (min(c.r, min(c.g, c.b)) >= 0.9985) c = vec3(0.95, 0.15, 0.1);
    else if (max(c.r, max(c.g, c.b)) <= 0.002) c = vec3(0.15, 0.35, 1.0);
  }
  if (uShowMask >= 0) c = mix(c, vec3(0.93, 0.16, 0.22), red * 0.55);
  if (uDither) c += (hash(vec2(at)) + hash(vec2(at) + 71.7) - 1.0) * 0.5 / 255.0;
  o = uFloat > 0.5 ? vec4(c, px.a) : vec4(c * px.a, px.a);
}`;

/** Puts a stored picture, first row first, on the canvas. */
const FLIP = `${HEAD}
uniform sampler2D uTex;
uniform float uH;
out vec4 o;
void main() {
  vec4 c = texelFetch(uTex, ivec2(gl_FragCoord.x, uH - gl_FragCoord.y), 0);
  o = vec4(c.rgb * c.a, c.a);
}`;

export const passes = {
  COPY,
  PLACED,
  DENOISE,
  SHARPEN,
  SURVEY,
  BLUR,
  SOLVE,
  SHAPE,
  DAB,
  FINISH,
  FLIP,
};
