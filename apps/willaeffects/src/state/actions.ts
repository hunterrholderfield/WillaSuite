import { EASES, evalProp, findProp, smoothTangents, upsertKey } from "../engine/anim";
import { layerDefs, MASK_PROPS } from "../engine/defs";
import { EFFECT_BY_TYPE } from "../engine/effects";
import {
  cloneLayer,
  MOVES,
  makeAssetLayer,
  makeEffect,
  makeLayer,
  makeMask,
  makeScene,
  starterMaskPath,
} from "../engine/factory";
import { compose, invert, type Mat, mul } from "../engine/matrix";
import { media } from "../engine/media";
import { evalCtx, isVisual, layerBounds, layerReader, parentMatrix } from "../engine/render";
import type {
  Asset,
  Key,
  Layer,
  LayerKind,
  Project,
  PropDef,
  PropValue,
  Scene,
} from "../engine/types";
import { activeScene, edit, get, type KeyRef, notify, select, set } from "./store";

const nameFor = (scene: Scene, base: string) => {
  const names = new Set(scene.layers.map((l) => l.name));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
};

const usable = (l: Layer | undefined): l is Layer => !!l && !l.locked;
const selected = (scene: Scene) =>
  scene.layers.filter((l) => get().selection.includes(l.id) && !l.locked);

export function defFor(layer: Layer, path: string): PropDef | undefined {
  const [a, id, key] = path.split(".");
  if (a === "fx") {
    const fx = layer.effects.find((e) => e.id === id);
    return fx && EFFECT_BY_TYPE.get(fx.type)?.params.find((d) => d.key === key);
  }
  if (a === "mask") return MASK_PROPS.find((d) => d.key === key);
  return layerDefs(layer.kind).find((d) => d.key === path);
}

/** A readable name, such as "Glow: Radius". */
export function labelFor(layer: Layer, path: string): string {
  const label = defFor(layer, path)?.label ?? path;
  const [a, id] = path.split(".");
  if (a === "fx")
    return `${EFFECT_BY_TYPE.get(layer.effects.find((e) => e.id === id)?.type ?? "")?.label ?? "Effect"}: ${label}`;
  if (a === "mask") return `${layer.masks.find((m) => m.id === id)?.name ?? "Mask"}: ${label}`;
  return label;
}

/* ---- Properties and keys ---- */

const clampTo = (def: PropDef | undefined, v: PropValue): PropValue => {
  if (!def) return v;
  const f = (x: number) => Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, x));
  return typeof v === "number" ? f(v) : def.type === "vec2" ? (v as number[]).map(f) : v;
};

/** Sets a value at the playhead: on the key there, as a new key when animated, or as the plain value. */
export function writeProp(layer: Layer, path: string, value: PropValue, frame: number) {
  const prop = findProp(layer, path);
  if (!prop) return;
  const v = clampTo(defFor(layer, path), value);
  if (prop.keys.length) upsertKey(prop, frame - layer.start, v);
  else prop.value = v;
}

export function setProp(layerIds: string[], path: string, value: PropValue, merge?: string) {
  edit((_p, s) => {
    for (const id of layerIds) {
      const l = s.layers.find((x) => x.id === id);
      if (usable(l)) writeProp(l, path, value, get().frame);
    }
  }, merge);
}

/** Adds a key at the playhead, or removes the one already there. */
export function toggleKey(layerId: string, path: string) {
  const { frame } = get();
  edit((_p, s) => {
    const l = s.layers.find((x) => x.id === layerId);
    const prop = usable(l) && findProp(l, path);
    if (!prop || !l) return;
    const t = frame - l.start;
    const i = prop.keys.findIndex((k) => k.t === t);
    if (i >= 0) {
      if (prop.keys.length === 1) prop.value = prop.keys[0].v;
      prop.keys.splice(i, 1);
    } else {
      const expr = prop.expr;
      prop.expr = undefined;
      const v = structuredClone(
        evalProp(JSON.parse(JSON.stringify(prop)), path, evalCtx(s, l, frame)),
      );
      if (expr) prop.expr = expr;
      else delete prop.expr;
      upsertKey(prop, t, v);
    }
  });
  set((s) => ({
    keys: [],
    activeProp: { layerId, path },
    expanded: { ...s.expanded, [layerId]: true },
  }));
}

export function clearAnimation(layerId: string, path: string) {
  const { frame } = get();
  edit((_p, s) => {
    const l = s.layers.find((x) => x.id === layerId);
    const prop = usable(l) && findProp(l, path);
    if (!prop || !l) return;
    prop.value = structuredClone(
      evalProp(
        JSON.parse(JSON.stringify({ ...prop, expr: undefined })),
        path,
        evalCtx(s, l, frame),
      ),
    );
    prop.keys = [];
    delete prop.expr;
  });
}

export function resetProp(layerId: string, path: string) {
  edit((_p, s) => {
    const l = s.layers.find((x) => x.id === layerId);
    const def = usable(l) && defFor(l, path);
    if (!l || !def) return;
    writeProp(
      l,
      path,
      path === "position" ? [s.width / 2, s.height / 2] : structuredClone(def.default),
      get().frame,
    );
  });
}

export function setExpression(layerId: string, path: string, src: string | null, merge?: string) {
  edit((_p, s) => {
    const l = s.layers.find((x) => x.id === layerId);
    const prop = usable(l) && findProp(l, path);
    if (!prop) return;
    if (src === null) delete prop.expr;
    else prop.expr = src;
  }, merge);
}

/** Runs `fn` on each selected key. */
function withKeys(scene: Scene, refs: KeyRef[], fn: (k: Key, l: Layer, path: string) => void) {
  for (const r of refs) {
    const l = scene.layers.find((x) => x.id === r.layerId);
    const k = usable(l) && findProp(l, r.path)?.keys.find((x) => x.id === r.keyId);
    if (k && l) fn(k, l, r.path);
  }
}

/** Moves keys to `origin + delta`. A moved key replaces any unselected key it lands on. */
export function moveKeys(
  refs: KeyRef[],
  origins: Map<string, number>,
  delta: number,
  final: boolean,
) {
  edit((_p, s) => {
    withKeys(s, refs, (k) => {
      k.t = (origins.get(k.id) ?? k.t) + delta;
    });
    const moving = new Set(refs.map((r) => r.keyId));
    for (const at of new Set(refs.map((r) => `${r.layerId}|${r.path}`))) {
      const [layerId, path] = at.split("|");
      const prop = findProp(s.layers.find((l) => l.id === layerId)!, path);
      if (!prop) continue;
      prop.keys.sort((a, b) => a.t - b.t);
      if (final)
        prop.keys = prop.keys.filter(
          (k) =>
            moving.has(k.id) || !prop.keys.some((o) => o !== k && moving.has(o.id) && o.t === k.t),
        );
    }
  }, "move-keys");
}

export function deleteKeys(refs: KeyRef[]) {
  edit((_p, s) => {
    for (const r of refs) {
      const l = s.layers.find((x) => x.id === r.layerId);
      const prop = usable(l) && findProp(l, r.path);
      if (!prop) continue;
      const gone = prop.keys.find((k) => k.id === r.keyId);
      prop.keys = prop.keys.filter((k) => k.id !== r.keyId);
      if (!prop.keys.length && gone) prop.value = gone.v;
    }
  });
  set({ keys: [] });
}

/** Applies an easing to both sides of each selected key. */
export function easeKeys(refs: KeyRef[], ease: string) {
  const e = EASES[ease];
  const chosen = new Set(refs.map((r) => r.keyId));
  edit((_p, s) =>
    withKeys(s, refs, (k, l, path) => {
      const all = findProp(l, path)!.keys;
      const i = all.indexOf(k);
      k.out = [...e.out];
      if (e.hold) k.hold = true;
      else delete k.hold;
      const next = all[i + 1];
      // With one key selected, shape the whole segment that follows it.
      if (next && (chosen.size === 1 || chosen.has(next.id))) next.in = [...e.in];
      if (i > 0 && (chosen.size === 1 ? !next : !chosen.has(all[i - 1].id))) k.in = [...e.in];
    }),
  );
}

export function curveKeys(refs: KeyRef[], curved: boolean) {
  edit((_p, s) => {
    for (const layerId of new Set(refs.map((r) => r.layerId))) {
      const l = s.layers.find((x) => x.id === layerId);
      const mine = new Set(
        refs.filter((r) => r.layerId === layerId && r.path === "position").map((r) => r.keyId),
      );
      if (!usable(l) || !l.props.position || !mine.size) continue;
      if (curved) smoothTangents(l.props.position, mine);
      else
        for (const k of l.props.position.keys)
          if (mine.has(k.id)) {
            delete k.tin;
            delete k.tout;
          }
    }
  });
}

let copiedKeys: { path: string; key: Key; at: number }[] = [];
let copiedLayers: Layer[] = [];
let copiedLast: "keys" | "layers" | null = null;

export function copy() {
  const s = get();
  const scene = activeScene(s.project);
  if (s.keys.length) {
    const found: typeof copiedKeys = [];
    withKeys(scene, s.keys, (k, l, path) => found.push({ path, key: k, at: k.t + l.start }));
    const zero = Math.min(...found.map((f) => f.at));
    copiedKeys = found.map((f) => ({ ...f, at: f.at - zero }));
    copiedLast = "keys";
  } else if (s.selection.length) {
    copiedLayers = scene.layers.filter((l) => s.selection.includes(l.id));
    copiedLast = "layers";
  }
}

export function paste() {
  const { selection, frame } = get();
  if (copiedLast === "keys") {
    if (!selection.length) return notify("Select a layer to paste the keyframes into.");
    let missed = 0;
    edit((_p, s) => {
      for (const l of selected(s))
        for (const c of copiedKeys) {
          const prop = findProp(l, c.path);
          if (!prop) {
            missed++;
            continue;
          }
          const k = upsertKey(prop, frame + c.at - l.start, structuredClone(c.key.v));
          Object.assign(k, structuredClone(c.key), { id: k.id, t: k.t });
        }
    });
    if (missed)
      notify("Some keyframes were skipped because this layer does not have that property.");
  } else if (copiedLast === "layers") insertCopies(copiedLayers);
}

/** Adds copies on top, keeping links between layers that were copied together. */
function insertCopies(source: Layer[]) {
  const map = new Map<string, string>();
  const copies = source.map((l) => {
    const c = cloneLayer(l);
    map.set(l.id, c.id);
    return c;
  });
  edit((p, s) => {
    const here = new Set(s.layers.map((l) => l.id));
    const link = (id: string | null) => (id ? (map.get(id) ?? (here.has(id) ? id : null)) : null);
    const ok = copies.filter((c) => c.kind !== "scene" || !reaches(p, c.sceneId!, s.id));
    for (const c of ok) {
      c.parentId = link(c.parentId);
      c.matte.layerId = link(c.matte.layerId);
      if (!c.matte.layerId) c.matte.mode = "none";
      c.name = nameFor(s, c.name.replace(/ \d+$/, ""));
      s.layers.unshift(c);
    }
    s.layers.splice(0, ok.length, ...ok);
  });
  select(copies.map((c) => c.id));
}

export function duplicate() {
  const s = get();
  const layers = activeScene(s.project).layers.filter((l) => s.selection.includes(l.id));
  if (layers.length) insertCopies(layers);
}

/* ---- Layers ---- */

export function addLayer(layer: Layer) {
  edit((_p, s) => {
    layer.name = nameFor(s, layer.name);
    s.layers.unshift(layer);
  });
  select([layer.id]);
}

export function addKind(
  kind: LayerKind,
  values: Record<string, PropValue> = {},
  opts: Layer["opts"] = {},
  name?: string,
): Layer {
  const scene = activeScene(get().project);
  const layer = makeLayer(
    kind,
    scene,
    name ??
      { shape: "Shape", text: "Text", solid: "Backdrop", rig: "Rig", filter: "Filter" }[
        kind as string
      ] ??
      "Layer",
    values,
    opts,
  );
  if (kind === "solid") layer.props.size.value = [scene.width, scene.height];
  addLayer(layer);
  return layer;
}

export function addAssetLayer(asset: Asset) {
  addLayer(makeAssetLayer(asset, activeScene(get().project), get().frame));
}

/** Whether scene `from` contains scene `to` at any depth. */
function reaches(p: Project, from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return (
    p.scenes
      .find((s) => s.id === from)
      ?.layers.some((l) => l.kind === "scene" && reaches(p, l.sceneId!, to, seen)) ?? false
  );
}

export function addSceneLayer(sceneId: string) {
  const { project, frame } = get();
  const scene = activeScene(project);
  const nested = project.scenes.find((s) => s.id === sceneId);
  if (!nested) return;
  if (reaches(project, sceneId, scene.id)) return notify("A scene cannot contain itself.", true);
  const layer = makeLayer("scene", scene, nested.name);
  layer.sceneId = sceneId;
  layer.start = layer.in = frame;
  layer.out = frame + Math.max(1, Math.round((nested.duration / nested.fps) * scene.fps));
  addLayer(layer);
}

export async function importFiles(files: { name: string; blob: Blob }[], place: boolean) {
  const added: Asset[] = [];
  for (const f of files) {
    try {
      added.push(await media.import(f.blob, f.name));
    } catch (e) {
      notify((e as Error).message, true);
    }
  }
  if (!added.length) return;
  const layers = place
    ? added.map((a) => makeAssetLayer(a, activeScene(get().project), get().frame))
    : [];
  edit((p, s) => {
    p.assets.push(...added);
    for (const l of layers) {
      l.name = nameFor(s, l.name);
      s.layers.unshift(l);
    }
  });
  if (layers.length) select(layers.map((l) => l.id));
}

export function removeAsset(id: string) {
  if (get().project.scenes.some((s) => s.layers.some((l) => l.assetId === id)))
    return notify("This file is used by a layer. Delete the layer first.");
  // The bytes stay in memory so that undo can bring the file back.
  edit((p) => {
    p.assets = p.assets.filter((a) => a.id !== id);
  });
}

export function patchLayers(ids: string[], recipe: (l: Layer) => void, merge?: string) {
  edit((_p, s) => {
    for (const l of s.layers) if (ids.includes(l.id)) recipe(l);
  }, merge);
}

export function deleteLayers() {
  const ids = new Set(selected(activeScene(get().project)).map((l) => l.id));
  if (!ids.size) return;
  edit((_p, s) => {
    for (const l of s.layers) {
      if (l.parentId && ids.has(l.parentId) && !ids.has(l.id)) reparent(s, l, null, get().frame);
      if (l.matte.layerId && ids.has(l.matte.layerId)) l.matte = { mode: "none", layerId: null };
    }
    s.layers = s.layers.filter((l) => !ids.has(l.id));
  });
  select([]);
}

/** Splits the selected layers in two at the playhead. */
export function splitLayers() {
  const { frame } = get();
  const made: string[] = [];
  edit((_p, s) => {
    for (const l of selected(s)) {
      if (frame <= l.in || frame >= l.out) continue;
      const tail = cloneLayer(JSON.parse(JSON.stringify(l)));
      tail.name = nameFor(s, l.name);
      tail.in = frame;
      l.out = frame;
      s.layers.splice(s.layers.indexOf(l), 0, tail);
      made.push(tail.id);
    }
  });
  if (made.length) select(made);
  else notify("Move the playhead over a selected layer to split it.");
}

export function shiftLayer(l: Layer, by: number) {
  l.start += by;
  l.in += by;
  l.out += by;
}

/** Moves the start or end of each layer to the playhead, or trims it there. */
export function alignToPlayhead(edge: "in" | "out", trim: boolean) {
  const { frame } = get();
  edit((_p, s) => {
    for (const l of selected(s)) {
      if (!trim) shiftLayer(l, frame - (edge === "in" ? l.in : l.out - 1));
      else if (edge === "in" && frame < l.out) l.in = frame;
      else if (edge === "out" && frame >= l.in) l.out = frame + 1;
    }
  });
}

export function moveLayerTo(id: string, index: number) {
  edit((_p, s) => {
    const from = s.layers.findIndex((l) => l.id === id);
    if (from < 0) return;
    const [l] = s.layers.splice(from, 1);
    s.layers.splice(index > from ? index - 1 : index, 0, l);
  });
}

export function nudgeOrder(by: -1 | 1) {
  edit((_p, s) => {
    const ids = get().selection;
    const order = by < 0 ? s.layers.map((_, i) => i) : s.layers.map((_, i) => i).reverse();
    for (const i of order) {
      const j = i + by;
      if (ids.includes(s.layers[i].id) && s.layers[j] && !ids.includes(s.layers[j].id))
        [s.layers[i], s.layers[j]] = [s.layers[j], s.layers[i]];
    }
  });
}

/** Rewrites a layer's transform so that it looks the same after its parent space changes by `d`. */
function rebase(l: Layer, d: Mat) {
  const { position, scale, rotation } = l.props;
  if (!position) return;
  const sx = Math.hypot(d[0], d[1]);
  const sy = sx ? (d[0] * d[3] - d[1] * d[2]) / sx : 1;
  const turn = (Math.atan2(d[1], d[0]) * 180) / Math.PI;
  const linear = (v: number[]): [number, number] => [
    d[0] * v[0] + d[2] * v[1],
    d[1] * v[0] + d[3] * v[1],
  ];
  const place = (v: PropValue): PropValue => {
    const [x, y] = linear(v as number[]);
    return [x + d[4], y + d[5]];
  };
  const grow = (v: PropValue): PropValue => [(v as number[])[0] * sx, (v as number[])[1] * sy];
  position.value = place(position.value);
  scale.value = grow(scale.value);
  rotation.value = (rotation.value as number) + turn;
  for (const k of position.keys) {
    k.v = place(k.v);
    if (k.tin) k.tin = linear(k.tin);
    if (k.tout) k.tout = linear(k.tout);
  }
  for (const k of scale.keys) k.v = grow(k.v);
  for (const k of rotation.keys) k.v = (k.v as number) + turn;
}

function reparent(s: Scene, l: Layer, parentId: string | null, frame: number) {
  const plain: Scene = JSON.parse(JSON.stringify(s));
  const me = plain.layers.find((x) => x.id === l.id)!;
  const before = parentMatrix(plain, me, frame);
  me.parentId = parentId;
  const inv = invert(parentMatrix(plain, me, frame));
  l.parentId = parentId;
  if (inv) rebase(l, mul(inv, before));
}

/** Attaches layers to a parent without making them jump. */
export function setParent(ids: string[], parentId: string | null) {
  const scene = activeScene(get().project);
  const descends = (id: string | null): boolean => {
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      if (ids.includes(id)) return true;
      seen.add(id);
      id = scene.layers.find((l) => l.id === id)?.parentId ?? null;
    }
    return false;
  };
  if (descends(parentId)) return notify("A layer cannot follow one of its own followers.", true);
  edit((_p, s) => {
    for (const l of s.layers)
      if (ids.includes(l.id) && !l.locked) reparent(s, l, parentId, get().frame);
  });
}

/** Moves the pivot while the picture stays where it is. */
export function movePivot(layerId: string, anchor: [number, number], merge?: string) {
  const { frame } = get();
  edit((_p, s) => {
    const l = s.layers.find((x) => x.id === layerId);
    if (!usable(l) || !l.props.anchor) return;
    const r = layerReader(JSON.parse(JSON.stringify(s)), JSON.parse(JSON.stringify(l)), frame);
    const old = r.vec("anchor");
    const pos = r.vec("position");
    const m = compose([0, 0], [0, 0], r.vec("scale", [100, 100]), r.num("rotation"));
    const dx = anchor[0] - old[0];
    const dy = anchor[1] - old[1];
    writeProp(l, "anchor", anchor, frame);
    writeProp(
      l,
      "position",
      [pos[0] + m[0] * dx + m[2] * dy, pos[1] + m[1] * dx + m[3] * dy],
      frame,
    );
  }, merge);
}

/** Moves the selected layers into a new scene that takes their place. */
export function groupIntoScene() {
  const { project, selection, frame } = get();
  const scene = activeScene(project);
  const picked = selected(scene);
  if (!picked.length) return notify("Select the layers to group first.");
  const nested = makeScene(`${scene.name} group ${project.scenes.length}`, {
    width: scene.width,
    height: scene.height,
    fps: scene.fps,
    duration: scene.duration,
    shutter: scene.shutter,
  });
  const holder = makeLayer("scene", scene, nested.name);
  holder.sceneId = nested.id;
  holder.in = Math.max(0, Math.min(...picked.map((l) => l.in)));
  holder.out = Math.max(
    holder.in + 1,
    Math.min(scene.duration, Math.max(...picked.map((l) => l.out))),
  );
  const inside = new Set(picked.map((l) => l.id));
  edit((p, s) => {
    for (const l of s.layers) {
      if (l.parentId && inside.has(l.id) !== inside.has(l.parentId)) reparent(s, l, null, frame);
      if (l.matte.layerId && inside.has(l.id) !== inside.has(l.matte.layerId))
        l.matte = { mode: "none", layerId: null };
    }
    const at = s.layers.findIndex((l) => inside.has(l.id));
    nested.layers = JSON.parse(JSON.stringify(s.layers.filter((l) => inside.has(l.id))));
    s.layers = s.layers.filter((l) => !inside.has(l.id));
    s.layers.splice(at, 0, holder);
    p.scenes.push(nested);
  });
  select([holder.id]);
  if (selection.length > picked.length) notify("Locked layers were left where they are.");
}

/* ---- Effects, masks and moves ---- */

export function addEffect(type: string) {
  const layers = selected(activeScene(get().project)).filter(isVisual);
  if (!layers.length) return notify("Select a layer to put the effect on.");
  patchLayers(
    layers.map((l) => l.id),
    (l) => {
      l.effects.push(makeEffect(type));
    },
  );
}

export function moveEffect(layerId: string, fxId: string, by: number) {
  patchLayers([layerId], (l) => {
    const i = l.effects.findIndex((e) => e.id === fxId);
    const j = i + by;
    if (l.effects[j]) [l.effects[i], l.effects[j]] = [l.effects[j], l.effects[i]];
  });
}

export function addMask(layerId: string, path?: number[]) {
  const { project, frame } = get();
  const scene = activeScene(project);
  const layer = scene.layers.find((l) => l.id === layerId);
  if (!usable(layer) || !isVisual(layer)) return;
  const b = layerBounds(project, scene, layer, frame);
  const mask = makeMask(
    `Mask ${layer.masks.length + 1}`,
    path ?? starterMaskPath(b?.[2] || scene.width, b?.[3] || scene.height),
  );
  patchLayers([layerId], (l) => {
    l.masks.push(mask);
  });
  set({ activeMask: mask.id });
}

export function applyMove(id: string) {
  const { project, frame } = get();
  const scene = activeScene(project);
  const move = MOVES.find((m) => m.id === id)!;
  const layers = selected(scene).filter(
    (l) => l.props.position && (!move.only || move.only.includes(l.kind)),
  );
  if (!layers.length)
    return notify(
      move.only
        ? `${move.label} works on ${move.only.join(" and ")} layers. Select one first.`
        : "Select a layer to animate.",
    );
  edit((_p, s) => {
    for (const l of s.layers) {
      if (!layers.some((x) => x.id === l.id)) continue;
      const at = frame >= l.in && frame < l.out ? frame : l.in;
      const plain: Layer = JSON.parse(JSON.stringify(l));
      move.run(plain, at - l.start, (sec) => Math.max(1, Math.round(sec * s.fps)), s);
      Object.assign(l, plain);
    }
  });
  set((s) => ({
    expanded: { ...s.expanded, ...Object.fromEntries(layers.map((l) => [l.id, true])) },
  }));
}

/* ---- Scenes ---- */

export function addScene() {
  const { project } = get();
  const now = activeScene(project);
  const scene = makeScene(`Scene ${project.scenes.length + 1}`, {
    width: now.width,
    height: now.height,
    fps: now.fps,
    duration: now.duration,
  });
  edit((p) => {
    p.scenes.push(scene);
    p.activeSceneId = scene.id;
  });
  set({ selection: [], keys: [], activeProp: null, activeMask: null, frame: 0, playing: false });
}

export function deleteScene(id: string) {
  const { project } = get();
  if (project.scenes.length < 2) return notify("A project needs at least one scene.");
  if (project.scenes.some((s) => s.id !== id && s.layers.some((l) => l.sceneId === id)))
    return notify("This scene is nested in another scene. Delete that layer first.");
  edit((p) => {
    p.scenes = p.scenes.filter((s) => s.id !== id);
    if (p.activeSceneId === id) p.activeSceneId = p.scenes[0].id;
  });
  set({ selection: [], keys: [], activeProp: null, activeMask: null, frame: 0, playing: false });
}

export type SceneSettings = Pick<
  Scene,
  "name" | "width" | "height" | "fps" | "duration" | "background" | "shutter"
>;

/** Changes scene settings. A new frame rate keeps every key at the same moment in time. */
export function updateScene(next: SceneSettings) {
  edit((_p, s) => {
    const full = s.range[0] === 0 && s.range[1] === s.duration;
    const k = next.fps / s.fps;
    if (k !== 1) for (const l of s.layers) retime(l, k);
    // Layers that ran to the end of the scene keep doing so.
    const end = Math.round(s.duration * k);
    for (const l of s.layers)
      if (l.out === end && !l.assetId) l.out = Math.max(l.in + 1, next.duration);
    const range = s.range.map((r) => Math.round(r * k));
    Object.assign(s, next);
    s.range = full
      ? [0, s.duration]
      : [Math.min(range[0], s.duration - 1), Math.min(range[1], s.duration)];
    if (s.range[1] <= s.range[0]) s.range = [0, s.duration];
  });
  set((s) => ({ frame: Math.min(s.frame, next.duration - 1) }));
}

function retime(l: Layer, k: number) {
  l.start = Math.round(l.start * k);
  l.in = Math.round(l.in * k);
  l.out = Math.max(l.in + 1, Math.round(l.out * k));
  const bags = [l.props, ...l.effects.map((e) => e.props), ...l.masks.map((m) => m.props)];
  for (const bag of bags)
    for (const p of Object.values(bag)) {
      let last = -Infinity;
      for (const key of p.keys) {
        key.t = Math.max(last + 1, Math.round(key.t * k));
        last = key.t;
      }
    }
}

export function setRange(edge: "start" | "end") {
  const { frame } = get();
  edit((_p, s) => {
    if (edge === "start") s.range = [frame, Math.max(frame + 1, s.range[1])];
    else s.range = [Math.min(s.range[0], frame), frame + 1];
  });
}

/** Moves the playhead to the nearest key before or after it on the selected layers. */
export function jumpToKey(dir: -1 | 1, path?: string) {
  const { frame, selection, project } = get();
  const scene = activeScene(project);
  const layers = selection.length
    ? scene.layers.filter((l) => selection.includes(l.id))
    : scene.layers;
  const times = layers
    .flatMap((l) => {
      const props = path
        ? [findProp(l, path)]
        : [
            ...Object.values(l.props),
            ...l.effects.flatMap((e) => Object.values(e.props)),
            ...l.masks.flatMap((m) => Object.values(m.props)),
          ];
      return [
        ...(path ? [] : [l.in, l.out - 1]),
        ...props.flatMap((p) => p?.keys.map((k) => k.t + l.start) ?? []),
      ];
    })
    .filter((t) => (dir < 0 ? t < frame : t > frame) && t >= 0 && t < scene.duration);
  if (times.length) set({ frame: dir < 0 ? Math.max(...times) : Math.min(...times) });
}
