import { makeKey, uid, upsertKey } from "./anim";
import { layerDefs, MASK_PROPS } from "./defs";
import { EFFECT_BY_TYPE } from "./effects";
import { rectPath } from "./path";
import type {
  Asset,
  Effect,
  Layer,
  LayerKind,
  Mask,
  Project,
  Prop,
  PropDef,
  Props,
  PropValue,
  Scene,
} from "./types";

export const makeProp = (def: PropDef): Prop => ({
  type: def.type,
  value: Array.isArray(def.default) ? [...def.default] : def.default,
  keys: [],
});

export const makeProps = (defs: PropDef[]): Props =>
  Object.fromEntries(defs.map((d) => [d.key, makeProp(d)]));

export function makeLayer(
  kind: LayerKind,
  scene: Scene,
  name: string,
  values: Record<string, PropValue> = {},
  opts: Layer["opts"] = {},
): Layer {
  const props = makeProps(layerDefs(kind));
  if (props.position) props.position.value = [scene.width / 2, scene.height / 2];
  for (const [k, v] of Object.entries(values)) if (props[k]) props[k].value = v;
  const defaults: Layer["opts"] =
    kind === "shape"
      ? { shape: "rect", fillMode: "solid", roundCaps: true }
      : kind === "text"
        ? {
            font: "Bricolage Grotesque",
            weight: 700,
            italic: false,
            align: "center",
            revealStyle: "rise",
            revealBy: "letter",
          }
        : {};
  return {
    id: uid(),
    name,
    kind,
    start: 0,
    in: 0,
    out: scene.duration,
    visible: true,
    muted: false,
    locked: false,
    solo: false,
    motionBlur: false,
    parentId: null,
    blend: "source-over",
    matte: { mode: "none", layerId: null },
    speed: 1,
    opts: { ...defaults, ...opts },
    props,
    effects: [],
    masks: [],
  };
}

export function makeAssetLayer(asset: Asset, scene: Scene, at: number): Layer {
  const layer = makeLayer(asset.type, scene, asset.name.replace(/\.[^.]+$/, ""));
  layer.assetId = asset.id;
  layer.start = layer.in = at;
  const frames = asset.duration
    ? Math.max(1, Math.round(asset.duration * scene.fps))
    : scene.duration - at;
  layer.out = Math.max(at + 1, at + frames);
  if (asset.width) {
    const fit = Math.min(1, scene.width / asset.width, scene.height / asset.height) * 100;
    if (fit < 100) layer.props.scale.value = [fit, fit];
  }
  return layer;
}

export function makeEffect(type: string, values: Record<string, PropValue> = {}): Effect {
  const props = makeProps(EFFECT_BY_TYPE.get(type)!.params);
  for (const [k, v] of Object.entries(values)) props[k].value = v;
  return { id: uid(), type, enabled: true, props };
}

export function makeMask(name: string, path: number[]): Mask {
  const props = makeProps(MASK_PROPS);
  props.path.value = path;
  return { id: uid(), name, mode: "add", inverted: false, props };
}

export function makeScene(name: string, o: Partial<Scene> = {}): Scene {
  const s: Scene = {
    id: uid(),
    name,
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 150,
    background: "#0e1f1b",
    range: [0, 150],
    shutter: 180,
    layers: [],
    ...o,
  };
  if (!o.range) s.range = [0, s.duration];
  return s;
}

export function makeProject(name = "Untitled", scene = makeScene("Scene 1")): Project {
  return {
    app: "willaeffects",
    version: 1,
    name,
    scenes: [scene],
    assets: [],
    activeSceneId: scene.id,
  };
}

/** Copies a layer, giving everything inside it new ids. */
export function cloneLayer(layer: Layer): Layer {
  const c = structuredClone(layer);
  c.id = uid();
  for (const e of c.effects) e.id = uid();
  for (const m of c.masks) m.id = uid();
  const bags = [c.props, ...c.effects.map((e) => e.props), ...c.masks.map((m) => m.props)];
  for (const bag of bags) for (const p of Object.values(bag)) for (const k of p.keys) k.id = uid();
  return c;
}

/* ---------- Moves: one-click animations ---------- */

export interface Move {
  id: string;
  label: string;
  hint: string;
  only?: LayerKind[];
  /** `t` is the local frame to start from and `f` converts seconds to frames. */
  run(layer: Layer, t: number, f: (s: number) => number, scene: Scene): void;
}

type Step = [t: number, v: PropValue, ease?: string];

/** Adds keys; `ease` shapes the segment that leads into its key. */
function animate(p: Prop | undefined, steps: Step[]) {
  if (!p) return;
  steps.forEach(([t, v, ease], i) => {
    const k = upsertKey(p, t, v);
    const e = makeKey(0, 0, ease ?? "glide");
    k.in = e.in;
    if (i > 0) p.keys.find((x) => x.t === steps[i - 1][0])!.out = e.out;
  });
}

const current = (p: Prop, t: number) => {
  const at = p.keys.length ? ([...p.keys].reverse().find((k) => k.t <= t) ?? p.keys[0]) : null;
  return structuredClone(at ? at.v : p.value);
};

export const MOVES: Move[] = [
  {
    id: "fade-in",
    label: "Fade in",
    hint: "Opacity rises from zero",
    run: (l, t, f) =>
      animate(l.props.opacity, [
        [t, 0],
        [t + f(0.6), 100, "soft"],
      ]),
  },
  {
    id: "fade-out",
    label: "Fade out",
    hint: "Fades out at the end of the layer",
    run: (l, _t, f) => {
      const end = l.out - l.start;
      animate(l.props.opacity, [
        [end - f(0.6), 100],
        [end - 1, 0, "soft"],
      ]);
    },
  },
  {
    id: "pop",
    label: "Pop in",
    hint: "Scales up with a little overshoot",
    run: (l, t, f) => {
      const s = current(l.props.scale, t) as number[];
      animate(l.props.scale, [
        [t, [0, 0]],
        [t + f(0.6), s, "overshoot"],
      ]);
    },
  },
  {
    id: "slide",
    label: "Slide up",
    hint: "Rises into place while fading in",
    run: (l, t, f) => {
      const p = current(l.props.position, t) as number[];
      animate(l.props.position, [
        [t, [p[0], p[1] + 160]],
        [t + f(0.8), p, "arrive"],
      ]);
      animate(l.props.opacity, [
        [t, 0],
        [t + f(0.4), 100, "soft"],
      ]);
    },
  },
  {
    id: "sweep",
    label: "Sweep across",
    hint: "Enters from off screen left",
    run: (l, t, f, s) => {
      const p = current(l.props.position, t) as number[];
      animate(l.props.position, [
        [t, [p[0] - s.width, p[1]]],
        [t + f(0.9), p, "arrive"],
      ]);
    },
  },
  {
    id: "spin",
    label: "Spin once",
    hint: "One full turn",
    run: (l, t, f) => {
      const r = current(l.props.rotation, t) as number;
      animate(l.props.rotation, [
        [t, r],
        [t + f(1), r + 360],
      ]);
    },
  },
  {
    id: "pulse",
    label: "Pulse",
    hint: "Beats for the length of the layer",
    run: (l, t, f) => {
      const s = current(l.props.scale, t) as number[];
      animate(l.props.scale, [
        [t, s],
        [t + f(0.35), [s[0] * 1.08, s[1] * 1.08], "soft"],
        [t + f(0.9), s, "soft"],
      ]);
      l.props.scale.expr = "loop()";
    },
  },
  {
    id: "float",
    label: "Float",
    hint: "Drifts gently, no keyframes",
    run: (l) => {
      l.props.position.expr = "wiggle(0.6, 30)";
    },
  },
  {
    id: "shake",
    label: "Shake",
    hint: "Fast handheld jitter",
    run: (l) => {
      l.props.position.expr = "wiggle(9, 12)";
      l.props.rotation.expr = "wiggle(7, 1.5)";
    },
  },
  {
    id: "draw",
    label: "Draw on",
    hint: "Draws the outline of a shape",
    only: ["shape"],
    run: (l, t, f) => {
      if (!l.props.strokeWidth.keys.length && !l.props.strokeWidth.value)
        l.props.strokeWidth.value = 12;
      animate(l.props.trimEnd, [
        [t, 0],
        [t + f(1.2), 100],
      ]);
    },
  },
  {
    id: "type",
    label: "Type on",
    hint: "Letters appear one at a time",
    only: ["text"],
    run: (l, t, f) => {
      l.opts.revealStyle = "type";
      animate(l.props.reveal, [
        [t, 0],
        [t + f(1.5), 100, "linear"],
      ]);
    },
  },
  {
    id: "cascade",
    label: "Cascade",
    hint: "Letters rise in sequence",
    only: ["text"],
    run: (l, t, f) => {
      l.opts.revealStyle = "rise";
      animate(l.props.reveal, [
        [t, 0],
        [t + f(1.2), 100, "linear"],
      ]);
    },
  },
  {
    id: "focus",
    label: "Pull focus",
    hint: "Sharpens from a blur",
    run: (l, t, f) => {
      const e = makeEffect("blur");
      animate(e.props.radius, [
        [t, 60],
        [t + f(0.8), 0, "arrive"],
      ]);
      l.effects.push(e);
      animate(l.props.opacity, [
        [t, 0],
        [t + f(0.5), 100, "soft"],
      ]);
    },
  },
];

/* ---------- Starter projects ---------- */

function run(id: string, layer: Layer, scene: Scene, seconds: number) {
  MOVES.find((m) => m.id === id)!.run(
    layer,
    Math.round(seconds * scene.fps),
    (s) => Math.round(s * scene.fps),
    scene,
  );
}

export function titleCard(): Project {
  const s = makeScene("Title card", { background: "#12302b" });
  const cx = 960;
  const title = makeLayer(
    "text",
    s,
    "Title",
    { text: "Good girl, Willa", fontSize: 190, position: [cx, 510], tracking: -4 },
    { weight: 800 },
  );
  run("cascade", title, s, 0.5);
  title.motionBlur = true;
  const sub = makeLayer(
    "text",
    s,
    "Subtitle",
    { text: "made with WillaEffects", fontSize: 52, position: [cx, 690], fill: "#f2b04c" },
    { weight: 500 },
  );
  run("slide", sub, s, 1.4);
  const line = makeLayer(
    "shape",
    s,
    "Underline",
    {
      path: [0, -420, 0, 0, 0, 140, 40, 0, 0, -140, 40, 140, -40, 420, 0, -140, -40, 0, 0],
      position: [cx, 790],
      stroke: "#e0624a",
      strokeWidth: 14,
    },
    { shape: "path", fillMode: "none" },
  );
  run("draw", line, s, 1.6);
  const sun = makeLayer(
    "shape",
    s,
    "Sun",
    { size: [760, 760], position: [cx, 540], fill: "#1e5a4d", fill2: "#17443b" },
    { shape: "ellipse", fillMode: "linear" },
  );
  run("pop", sun, s, 0);
  const rays = makeLayer("shape", s, "Rays", {
    size: [14, 80],
    corner: 8,
    position: [cx, 540],
    anchor: [0, 450],
    fill: "#f2b04c",
    copies: 24,
    copyShift: [0, 0],
    copyTurn: 15,
  });
  rays.props.rotation.expr = "t * 12";
  run("pop", rays, s, 0.2);
  const dots = makeLayer(
    "shape",
    s,
    "Drifting dots",
    {
      size: [22, 22],
      position: [200, 130],
      fill: "#2d7a69",
      copies: 12,
      copyShift: [138, 0],
      copyScale: 104,
    },
    { shape: "ellipse" },
  );
  dots.props.position.expr = "wiggle(0.4, 50)";
  s.layers = [title, sub, line, rays, sun, dots];
  return makeProject("Title card", s);
}

export function lowerThird(): Project {
  const s = makeScene("Lower third", { background: "#24433c" });
  const name = makeLayer(
    "text",
    s,
    "Name",
    { text: "Willa", fontSize: 92, position: [330, 860], fill: "#12302b" },
    { align: "left", weight: 800 },
  );
  const role = makeLayer(
    "text",
    s,
    "Role",
    { text: "Chief Morale Officer", fontSize: 44, position: [330, 968], fill: "#fff6e4" },
    { align: "left", weight: 500 },
  );
  const bar = makeLayer("shape", s, "Bar", {
    size: [760, 130],
    corner: 26,
    position: [660, 860],
    fill: "#f2b04c",
  });
  const tag = makeLayer("shape", s, "Tag", {
    size: [640, 84],
    corner: 20,
    position: [600, 964],
    fill: "#12302b",
  });
  run("cascade", name, s, 0.5);
  run("cascade", role, s, 0.8);
  run("sweep", bar, s, 0);
  run("sweep", tag, s, 0.15);
  bar.motionBlur = tag.motionBlur = true;
  for (const l of [name, role, bar, tag]) run("fade-out", l, s, 0);
  s.layers = [name, role, bar, tag];
  return makeProject("Lower third", s);
}

export const starterMaskPath = (w: number, h: number) => rectPath(w * 0.7, h * 0.7);
