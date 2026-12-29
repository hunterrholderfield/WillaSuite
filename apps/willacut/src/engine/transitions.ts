import type { TransitionDef } from "../core/effects";
import { FRAGMENT_HEAD } from "./gl";

export const TRANSITIONS: TransitionDef[] = [
  { id: "dissolve", label: "Cross dissolve", hint: "One clip fades into the next." },
  { id: "dipblack", label: "Dip to black", hint: "Fades to black, then up to the next clip." },
  { id: "dipwhite", label: "Dip to white", hint: "Fades to white, then into the next clip." },
  {
    id: "additive",
    label: "Additive dissolve",
    hint: "Fades with a flash of light where both clips are bright.",
  },
  { id: "blur", label: "Blur", hint: "Goes out of focus and comes back on the next clip." },
  { id: "wiperight", label: "Wipe right", hint: "A soft edge moves from left to right." },
  { id: "wipeleft", label: "Wipe left", hint: "A soft edge moves from right to left." },
  { id: "wipedown", label: "Wipe down", hint: "A soft edge moves from top to bottom." },
  { id: "wipeup", label: "Wipe up", hint: "A soft edge moves from bottom to top." },
  { id: "clock", label: "Clock wipe", hint: "Sweeps around the center like a clock hand." },
  { id: "circle", label: "Circle open", hint: "The next clip appears in a growing circle." },
  { id: "slide", label: "Slide", hint: "The next clip slides in over this one." },
  { id: "push", label: "Push", hint: "The next clip pushes this one out." },
  { id: "zoom", label: "Zoom", hint: "Dives into this clip and lands in the next." },
  { id: "paw", label: "Paw print", hint: "The next clip appears in a growing paw print." },
];

interface TransitionShader {
  /** Blur both clips by this many sequence px (sigma) first, given progress and picture height. */
  blur?: (progress: number, height: number) => number;
  /** GLSL `vec4 mixed(vec2 uv, float p)`, premultiplied. A missing clip is transparent. */
  main: string;
}

/** Half of the change when a side is missing, because there is no other clip to dip towards. */
const dip = (rgb: string) => `
vec4 mixed(vec2 uv, float p) {
  if (!uHasA) p = 0.5 + p / 2.0;
  if (!uHasB) p = p / 2.0;
  vec4 a = texture(uA, uv), b = texture(uB, uv);
  vec4 middle = vec4(${rgb}, 1.0) * (uHasA && uHasB ? mix(a.a, b.a, p) : max(a.a, b.a));
  return p < 0.5 ? mix(a, middle, p * 2.0) : mix(middle, b, p * 2.0 - 1.0);
}`;

/** `d` runs from 0 where the next clip appears first to 1 where it appears last. */
const wipe = (d: string, soft = 0.06) => `
vec4 mixed(vec2 uv, float p) {
  float edge = p * ${(1 + soft).toFixed(3)};
  return mix(texture(uA, uv), texture(uB, uv), clamp((edge - (${d})) / ${soft.toFixed(3)}, 0.0, 1.0));
}`;

export const TRANSITION_SHADERS: Record<string, TransitionShader> = {
  dissolve: {
    main: `
vec4 mixed(vec2 uv, float p) { return mix(texture(uA, uv), texture(uB, uv), p); }`,
  },
  dipblack: { main: dip("vec3(0.0)") },
  dipwhite: { main: dip("vec3(1.0)") },
  additive: {
    main: `
vec4 mixed(vec2 uv, float p) {
  return min(texture(uA, uv) * min(2.0 - 2.0 * p, 1.0) + texture(uB, uv) * min(2.0 * p, 1.0), 1.0);
}`,
  },
  blur: {
    blur: (p, height) => (1 - Math.abs(2 * p - 1)) * height * 0.04,
    main: `
vec4 mixed(vec2 uv, float p) {
  return mix(texture(uA, uv), texture(uB, uv), smoothstep(0.0, 1.0, p));
}`,
  },
  wiperight: { main: wipe("uv.x") },
  wipeleft: { main: wipe("1.0 - uv.x") },
  wipedown: { main: wipe("uv.y") },
  wipeup: { main: wipe("1.0 - uv.y") },
  clock: {
    main: wipe("fract(atan(uv.x - 0.5, (0.5 - uv.y) * uSize.y / uSize.x) / 6.2831853)", 0.01),
  },
  circle: {
    main: wipe("length((uv - 0.5) * uSize) / length(uSize) * 2.0", 0.02),
  },
  slide: {
    main: `
vec4 mixed(vec2 uv, float p) {
  p = smoothstep(0.0, 1.0, p);
  // With nothing coming in, the clip itself leaves the same way.
  if (!uHasB) return at(uA, uv + vec2(p, 0.0));
  vec4 b = at(uB, uv - vec2(1.0 - p, 0.0));
  return b + texture(uA, uv) * (1.0 - b.a);
}`,
  },
  push: {
    main: `
vec4 mixed(vec2 uv, float p) {
  p = smoothstep(0.0, 1.0, p);
  return at(uA, uv + vec2(p, 0.0)) + at(uB, uv - vec2(1.0 - p, 0.0));
}`,
  },
  zoom: {
    main: `
vec4 rush(sampler2D t, vec2 uv, float from, float to) {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 24; i++) sum += texture(t, (uv - 0.5) / mix(from, to, float(i) / 23.0) + 0.5);
  return sum / 24.0;
}
vec4 mixed(vec2 uv, float p) {
  float e = smoothstep(0.0, 1.0, p);
  float a = 1.0 + 1.5 * e * e, b = 1.0 - 0.4 * (1.0 - e) * (1.0 - e);
  float streak = 0.25 * (1.0 - abs(2.0 * p - 1.0));
  return mix(rush(uA, uv, a, a * (1.0 + streak)), rush(uB, uv, b, b * (1.0 + streak)),
    smoothstep(0.3, 0.7, p));
}`,
  },
  paw: {
    // One pad and four toes, in units of the picture's height at size 1. The pad ends up larger
    // than the picture, so the toes have left by then.
    main: `
float toe(vec2 q, vec2 center, vec2 radius, float turn) {
  q -= center;
  q = vec2(q.x * cos(turn) + q.y * sin(turn), q.y * cos(turn) - q.x * sin(turn));
  return (length(q / radius) - 1.0) * min(radius.x, radius.y);
}
float join(float a, float b) {
  float h = max(0.12 - abs(a - b), 0.0) / 0.12;
  return min(a, b) - h * h * 0.03;
}
vec4 mixed(vec2 uv, float p) {
  float reach = length(uSize) / uSize.y / 2.0;
  float size = max(1.4 * p + pow(p, 4.0) * reach * 6.0, 1e-4);
  float turn = -0.3 * (1.0 - p);
  vec2 q = (uv - 0.5) * uSize / uSize.y;
  q = vec2(q.x * cos(turn) + q.y * sin(turn), q.y * cos(turn) - q.x * sin(turn)) / size;
  q.y -= 0.02;
  float d = join(join(length(q - vec2(0.0, 0.03)) - 0.17, length(q - vec2(-0.11, 0.13)) - 0.11),
    length(q - vec2(0.11, 0.13)) - 0.11);
  q.x = abs(q.x);
  d = min(d, toe(q, vec2(0.1, -0.27), vec2(0.075, 0.11), 0.12));
  d = min(d, toe(q, vec2(0.265, -0.1), vec2(0.068, 0.1), 0.45));
  return mix(texture(uA, uv), texture(uB, uv), clamp(0.5 - d * size * uSize.y / 3.0, 0.0, 1.0) *
    min(p * 50.0, 1.0));
}`,
  },
};

export const transitionSource = (shader: TransitionShader) => `${FRAGMENT_HEAD}
/** The outgoing and incoming clip, drawn at full picture size. */
uniform sampler2D uA;
uniform sampler2D uB;
uniform bool uHasA;
uniform bool uHasB;
/** 0 to 1. */
uniform float uProgress;
/** Of the picture, in sequence px. */
uniform vec2 uSize;
in vec2 vUv;
out vec4 result;
vec4 at(sampler2D t, vec2 uv) {
  vec2 inside = clamp(min(uv, 1.0 - uv) / max(fwidth(uv), 1e-6) + 0.5, 0.0, 1.0);
  return texture(t, uv) * inside.x * inside.y;
}
${shader.main}
void main() { result = mixed(vUv, uProgress); }`;
