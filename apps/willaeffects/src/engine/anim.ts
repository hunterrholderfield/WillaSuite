import { runExpression } from "./expr";
import type { Key, Layer, Prop, Props, PropValue, Scene } from "./types";

export const uid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 10);

/** Solves a CSS-style cubic bezier (0,0) (x1,y1) (x2,y2) (1,1) for y at the given x. */
export function bezierEase(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const at = (a: number, b: number, u: number) =>
    3 * a * u * (1 - u) * (1 - u) + 3 * b * u * u * (1 - u) + u * u * u;
  let lo = 0;
  let hi = 1;
  let u = x;
  for (let i = 0; i < 24; i++) {
    const err = at(x1, x2, u) - x;
    if (Math.abs(err) < 1e-6) break;
    if (err > 0) hi = u;
    else lo = u;
    u = (lo + hi) / 2;
  }
  return at(y1, y2, u);
}

export function parseColor(c: string): [number, number, number, number] {
  let h = c.replace("#", "");
  if (h.length === 3) h = [...h].map((x) => x + x).join("");
  const n = (i: number) => {
    const v = parseInt(h.slice(i, i + 2), 16);
    return Number.isNaN(v) ? 0 : v;
  };
  return [n(0), n(2), n(4), h.length >= 8 ? n(6) : 255];
}

export function formatColor(c: number[]): string {
  const x = (v: number) =>
    Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, "0");
  return `#${x(c[0])}${x(c[1])}${x(c[2])}${c[3] !== undefined && c[3] < 254.5 ? x(c[3]) : ""}`;
}

const mix = (a: number, b: number, u: number) => a + (b - a) * u;

export function blendValues(type: Prop["type"], a: PropValue, b: PropValue, u: number): PropValue {
  if (type === "number") return mix(a as number, b as number, u);
  if (type === "vec2" || type === "path") {
    const p = a as number[];
    const q = b as number[];
    // Paths with a different number of points cannot morph, so they switch at the end.
    if (p.length !== q.length) return u < 1 ? p : q;
    return p.map((v, i) => mix(v, q[i], u));
  }
  if (type === "color") {
    const q = parseColor(b as string);
    return formatColor(parseColor(a as string).map((v, i) => mix(v, q[i], u)));
  }
  return u < 1 ? a : b;
}

const cubic = (a: number, b: number, c: number, d: number, u: number) => {
  const v = 1 - u;
  return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
};

/** Point along a curved motion path, moving at constant speed for a constant `u`. */
export function pointOnPath(a: Key, b: Key, u: number): [number, number] {
  const p = a.v as number[];
  const q = b.v as number[];
  const o = a.tout ?? [0, 0];
  const n = b.tin ?? [0, 0];
  const at = (s: number): [number, number] => [
    cubic(p[0], p[0] + o[0], q[0] + n[0], q[0], s),
    cubic(p[1], p[1] + o[1], q[1] + n[1], q[1], s),
  ];
  // Overshooting eases continue past the ends in a straight line.
  if (u <= 0 || u >= 1) {
    const [e, d] = u <= 0 ? [at(0), at(0.01)] : [at(1), at(0.99)];
    const k = (u <= 0 ? -u : u - 1) * 100;
    return [e[0] + (e[0] - d[0]) * k, e[1] + (e[1] - d[1]) * k];
  }
  const N = 40;
  const lengths = [0];
  let prev = at(0);
  for (let i = 1; i <= N; i++) {
    const c = at(i / N);
    lengths.push(lengths[i - 1] + Math.hypot(c[0] - prev[0], c[1] - prev[1]));
    prev = c;
  }
  const target = lengths[N] * u;
  let i = 1;
  while (i < N && lengths[i] < target) i++;
  const span = lengths[i] - lengths[i - 1];
  return at((i - 1 + (span ? (target - lengths[i - 1]) / span : 0)) / N);
}

/** Eased progress through the segment a -> b at local frame t. */
export function segmentProgress(a: Key, b: Key, t: number): number {
  if (a.hold) return 0;
  return bezierEase(a.out[0], a.out[1], b.in[0], b.in[1], (t - a.t) / (b.t - a.t));
}

/** The keyframed value, ignoring any expression. */
export function sampleKeys(prop: Prop, t: number): PropValue {
  const k = prop.keys;
  if (!k.length) return prop.value;
  if (t <= k[0].t) return k[0].v;
  const last = k[k.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (k[i + 1].t <= t) i++;
  const a = k[i];
  const b = k[i + 1];
  const u = segmentProgress(a, b, t);
  if (prop.type === "vec2" && !a.hold && (a.tout || b.tin)) return pointOnPath(a, b, u);
  return blendValues(prop.type, a.v, b.v, u);
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}

export interface EvalCtx {
  scene: Scene;
  layer: Layer;
  /** Local frame. May be fractional. */
  t: number;
  depth?: number;
}

/** Finds a property by path: `opacity`, `fx.<effect id>.radius` or `mask.<mask id>.path`. */
export function findProp(layer: Layer, path: string): Prop | undefined {
  const [a, id, key] = path.split(".");
  if (a === "fx") return layer.effects.find((e) => e.id === id)?.props[key];
  if (a === "mask") return layer.masks.find((m) => m.id === id)?.props[key];
  return layer.props[path];
}

export function evalProp(prop: Prop, path: string, ctx: EvalCtx): PropValue {
  const base = sampleKeys(prop, ctx.t);
  if (!prop.expr || (prop.type !== "number" && prop.type !== "vec2")) return base;
  const depth = ctx.depth ?? 0;
  if (depth > 6) return base;
  const { scene, layer, t } = ctx;
  const component = (v: PropValue, axis: number) =>
    Array.isArray(v) ? (v[axis] ?? 0) : (v as number);
  const run = (axis: number) =>
    runExpression(prop.expr!, {
      value: component(base, axis),
      axis,
      t: t / scene.fps,
      frame: t,
      fps: scene.fps,
      seed: hashString(layer.id + path),
      sample: (f) => component(sampleKeys(prop, f), axis),
      keyRange: prop.keys.length > 1 ? [prop.keys[0].t, prop.keys[prop.keys.length - 1].t] : null,
      link: (name, key, ax) => {
        const target = scene.layers.find((l) => l.name === name);
        const p = target && findProp(target, key);
        if (!target || !p) throw new Error("Nothing to link to");
        const v = evalProp(p, key, {
          scene,
          layer: target,
          t: t + layer.start - target.start,
          depth: depth + 1,
        });
        const n = component(v, ax);
        if (typeof n !== "number") throw new Error("Not a number");
        return n;
      },
    });
  return prop.type === "number" ? run(0) : (base as number[]).map((_, i) => run(i));
}

/** Reads evaluated values from a bag of props, with typed accessors. */
export function reader(props: Props, prefix: string, ctx: EvalCtx) {
  const get = (key: string) => {
    const p = props[key];
    return p ? evalProp(p, prefix + key, ctx) : undefined;
  };
  return {
    num: (key: string, fallback = 0) => {
      const v = get(key);
      return typeof v === "number" ? v : fallback;
    },
    vec: (key: string, fallback: [number, number] = [0, 0]) => {
      const v = get(key);
      return Array.isArray(v) ? ([v[0], v[1]] as [number, number]) : fallback;
    },
    path: (key: string) => {
      const v = get(key);
      return Array.isArray(v) ? v : [];
    },
    str: (key: string, fallback = "") => {
      const v = get(key);
      return typeof v === "string" ? v : fallback;
    },
    raw: get,
  };
}
export type Reader = ReturnType<typeof reader>;

export const EASES: Record<
  string,
  { label: string; out: [number, number]; in: [number, number]; hold?: boolean }
> = {
  linear: { label: "Linear", out: [1 / 3, 1 / 3], in: [2 / 3, 2 / 3] },
  soft: { label: "Soft", out: [0.4, 0], in: [0.6, 1] },
  glide: { label: "Glide", out: [0.75, 0], in: [0.2, 1] },
  arrive: { label: "Arrive", out: [0.1, 0.7], in: [0.3, 1] },
  depart: { label: "Depart", out: [0.7, 0], in: [0.9, 0.3] },
  overshoot: { label: "Overshoot", out: [0.3, 0.9], in: [0.45, 1.35] },
  hold: { label: "Hold", out: [1 / 3, 1 / 3], in: [2 / 3, 2 / 3], hold: true },
};

export function makeKey(t: number, v: PropValue, ease = "soft"): Key {
  const e = EASES[ease];
  return { id: uid(), t, v, out: [...e.out], in: [...e.in], ...(e.hold ? { hold: true } : {}) };
}

/** Sets the value at a local frame, updating the key there or adding one. */
export function upsertKey(prop: Prop, t: number, v: PropValue): Key {
  const at = prop.keys.find((k) => k.t === t);
  if (at) {
    at.v = v;
    return at;
  }
  const key = makeKey(
    t,
    v,
    prop.type === "text" || prop.type === "choice" || prop.type === "bool" ? "hold" : "soft",
  );
  prop.keys.push(key);
  prop.keys.sort((a, b) => a.t - b.t);
  return key;
}

/** Gives position keys tangents that make the motion path flow through each point. */
export function smoothTangents(prop: Prop, ids: Set<string>) {
  const k = prop.keys;
  k.forEach((key, i) => {
    if (!ids.has(key.id)) return;
    const p = (k[i - 1] ?? key).v as number[];
    const n = (k[i + 1] ?? key).v as number[];
    const d = [(n[0] - p[0]) / 6, (n[1] - p[1]) / 6];
    key.tin = i > 0 ? [-d[0], -d[1]] : [0, 0];
    key.tout = i < k.length - 1 ? [d[0], d[1]] : [0, 0];
  });
}

/** Every animatable property on a layer, with its path. */
export function eachProp(layer: Layer): [string, Prop][] {
  return [
    ...Object.entries(layer.props),
    ...layer.effects.flatMap((e) =>
      Object.entries(e.props).map(([k, p]) => [`fx.${e.id}.${k}`, p] as [string, Prop]),
    ),
    ...layer.masks.flatMap((m) =>
      Object.entries(m.props).map(([k, p]) => [`mask.${m.id}.${k}`, p] as [string, Prop]),
    ),
  ];
}
