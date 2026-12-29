import { ADJUSTMENTS, type AdjustmentType, type Params } from "../engine/adjustments";
import {
  alphaBounds,
  type Canvas,
  type Ctx,
  cloneCanvas,
  createCanvas,
  ctxOf,
  getPixels,
  sizeProblem,
  toBlob,
} from "../engine/canvas";
import { luma } from "../engine/color";
import { flatten } from "../engine/compositor";
import { contentBounds } from "../engine/content";
import { FILTERS, type FilterType } from "../engine/filters";
import {
  around,
  IDENTITY,
  intersect,
  isEmpty,
  type Matrix,
  multiply,
  type Point,
  type Rect,
  rotate,
  roundOut,
  scale,
  transformRect,
  translate,
  union,
} from "../engine/geometry";
import { bake, bakeMask } from "../engine/raster";
import * as sel from "../engine/selection";
import {
  ancestors,
  isShown,
  locate,
  lockedBy,
  type Node,
  solo,
  toList,
  toTree,
  withContents,
} from "../engine/tree";
import {
  type ContentLayer,
  type DocState,
  type GroupLayer,
  type Layer,
  type LayerStyle,
  layerBase,
  type Mask,
  newId,
  type RasterLayer,
  type Selection,
  type ShapeProps,
  type TextLayer,
  type TextProps,
} from "../engine/types";
import { filterAsync } from "./filterClient";
import {
  activeLayer,
  commit,
  get,
  patchSession,
  rasterFrom,
  type Session,
  session,
  set,
  setLive,
  toast,
  undo,
} from "./store";

export const docRect = (d: DocState): Rect => ({ x: 0, y: 0, w: d.width, h: d.height });
export const isContent = (l: Layer | null): l is ContentLayer =>
  !!l && l.kind !== "adjustment" && l.kind !== "group";
export const replaceLayer = (d: DocState, layer: Layer): readonly Layer[] =>
  d.layers.map((l) => (l.id === layer.id ? layer : l));

/**
 * Puts a layer above the active one, or inside it when that is an open group. "beside" never goes
 * inside, and "outside" leaves every group.
 */
export function insertAbove(
  d: DocState,
  added: Layer | Node,
  place: "inside" | "beside" | "outside" = "inside",
): Partial<DocState> {
  const node = "layer" in added ? added : { layer: added, children: [] },
    tree = toTree(d.layers),
    result = () => ({ layers: toList(tree), activeId: node.layer.id });
  let at = d.activeId ? locate(tree, d.activeId) : null;
  if (!at) {
    tree.push(node);
    return result();
  }
  if (place === "outside") while (at.parent) at = locate(tree, at.parent.layer.id)!;
  if (
    place === "inside" &&
    at.node.layer.kind === "group" &&
    !session()?.closed.includes(at.node.layer.id)
  ) {
    at.node.children.push(node);
    return result();
  }
  let i = at.index + 1;
  // Keep a clipped run together: a plain layer goes above the whole run.
  if (!node.layer.clipped) while (at.siblings[i]?.layer.clipped) i++;
  at.siblings.splice(i, 0, node);
  return result();
}

export function addLayer(label: string, layer: Layer) {
  const s = session();
  if (s) commit(label, insertAbove(s.state, layer));
}

// ---------- Layers ----------

export function addEmptyLayer() {
  const s = session();
  if (!s) return;
  const n = s.state.layers.filter((l) => l.kind === "raster").length + 1;
  addLayer("New layer", rasterFrom(createCanvas(s.state.width, s.state.height), `Layer ${n}`));
}

/** A new adjustment starts out limited to the current selection. */
export function addAdjustment(type: AdjustmentType) {
  const s = session();
  if (!s) return;
  const mask = s.state.selection && maskFromSelection(s.state.selection);
  addLayer(`Add ${ADJUSTMENTS[type].label.toLowerCase()}`, {
    ...layerBase(ADJUSTMENTS[type].label),
    kind: "adjustment",
    adjustment: type,
    params: { ...ADJUSTMENTS[type].defaults },
    mask,
  });
}

export function updateLayer(id: string, label: string, patch: Partial<Layer>, key?: string) {
  const s = session(),
    layer = s?.state.layers.find((l) => l.id === id);
  if (s && layer)
    commit(
      label,
      { layers: replaceLayer(s.state, { ...layer, ...patch } as Layer) },
      { key: key && `${key}:${id}` },
    );
}
export const setParams = (id: string, params: Params) =>
  updateLayer(id, "Change adjustment", { params }, "params");
export const setText = (id: string, text: TextProps) =>
  updateLayer(id, "Edit text", { text }, "text");
export const setShape = (id: string, shape: ShapeProps) =>
  updateLayer(id, "Edit shape", { shape }, "shape");
export const setStyle = (id: string, style: LayerStyle) =>
  updateLayer(id, "Change effects", { style }, "style");

/** The active layer and the others picked with it, bottom to top, without any already inside another. */
export function pickedLayers(s: Session): Layer[] {
  const ids = new Set([s.state.activeId, ...s.picked]),
    { layers } = s.state;
  return layers.filter((l) => ids.has(l.id) && !ancestors(layers, l).some((g) => ids.has(g.id)));
}

/** Tells the person which lock is in the way, if there is one. */
export function blocked(d: DocState, layer: Layer): boolean {
  const lock = lockedBy(d.layers, layer);
  if (lock)
    toast(`“${lock.name}” is locked.`, {
      label: "Unlock",
      run: () => updateLayer(lock.id, "Unlock layer", { locked: false }),
    });
  return !!lock;
}

export function deleteLayer(id?: string) {
  const s = session();
  if (!s) return;
  const { layers, activeId } = s.state,
    going = id ? layers.filter((l) => l.id === id) : pickedLayers(s);
  if (!going.length) return;
  const gone = new Set<string>();
  for (const g of going)
    for (const l of withContents(layers, g.id)) {
      if (blocked(s.state, l)) return;
      gone.add(l.id);
    }
  const tree = toTree(layers);
  let next = activeId;
  if (!next || gone.has(next)) {
    const { siblings, index, parent } = locate(tree, going[0].id)!,
      left = (n?: Node) => n && !gone.has(n.layer.id);
    next =
      (siblings.slice(0, index).reverse().find(left) ?? siblings.slice(index).find(left) ?? parent)
        ?.layer.id ?? null;
  }
  commit(going.length > 1 ? "Delete layers" : `Delete ${noun(going[0])}`, {
    layers: layers.filter((l) => !gone.has(l.id)),
    activeId: next,
  });
}
const noun = (l: Layer) => (l.kind === "group" ? "group" : "layer");

const copyMask = (m: Mask | null): Mask | null => m && { ...m, canvas: cloneCanvas(m.canvas) };

const copyNode = ({ layer, children }: Node): Node => {
  const copy = { ...layer, id: newId(), mask: copyMask(layer.mask) } as Layer;
  // Canvases are edited in place, so each layer needs its own.
  if (copy.kind === "raster") copy.canvas = cloneCanvas(copy.canvas);
  return { layer: copy, children: children.map(copyNode) };
};

export function duplicateLayer() {
  const s = session(),
    l = s && activeLayer(s.state);
  if (!s || !l) return;
  const copy = copyNode(locate(toTree(s.state.layers), l.id)!.node);
  copy.layer = { ...copy.layer, name: `${l.name} copy`, locked: false };
  commit(`Duplicate ${noun(l)}`, insertAbove(s.state, copy, "beside"));
}

export interface Drop {
  id: string;
  where: "above" | "below" | "into";
}
/** Moves a layer next to another one, or to the top of a group. Moves all picked layers if it is one. */
export function moveLayer(id: string, { id: target, where }: Drop) {
  const s = session();
  if (!s) return;
  const { layers } = s.state,
    picked = pickedLayers(s),
    moving = picked.some((l) => l.id === id) ? picked : layers.filter((l) => l.id === id);
  if (!moving.length || moving.some((l) => withContents(layers, l.id).some((x) => x.id === target)))
    return;
  const tree = toTree(layers),
    nodes = moving.map((l) => {
      const { siblings, index } = locate(tree, l.id)!;
      return siblings.splice(index, 1)[0];
    }),
    at = locate(tree, target);
  if (!at) return;
  if (where === "into") at.node.children.push(...nodes);
  else at.siblings.splice(at.index + (where === "above" ? 1 : 0), 0, ...nodes);
  reorder(s, toList(tree));
}
function reorder(s: Session, next: Layer[]) {
  if (next.some((l, i) => l !== s.state.layers[i])) commit("Reorder layers", { layers: next });
}

/** Moves the active layer one place up or down. At the end of its group it moves out. */
export function nudgeLayerOrder(by: 1 | -1) {
  const s = session(),
    tree = s && toTree(s.state.layers),
    at = tree && s.state.activeId && locate(tree, s.state.activeId);
  if (!at) return;
  const to = at.index + by;
  if (to >= 0 && to < at.siblings.length) {
    at.siblings.splice(at.index, 1);
    at.siblings.splice(to, 0, at.node);
  } else if (at.parent) {
    const up = locate(tree, at.parent.layer.id)!;
    at.siblings.splice(at.index, 1);
    up.siblings.splice(up.index + (by > 0 ? 1 : 0), 0, at.node);
  }
  reorder(s, toList(tree));
}

// ---------- Groups ----------

const newGroup = (d: DocState): GroupLayer => ({
  ...layerBase(`Group ${d.layers.filter((l) => l.kind === "group").length + 1}`),
  kind: "group",
  through: true,
});

export function addEmptyGroup() {
  const s = session();
  if (s) addLayer("New group", newGroup(s.state));
}

/** Puts the picked layers in a new group, where the top one was. */
export function groupLayers() {
  const s = session(),
    inside = s ? pickedLayers(s) : [];
  if (!s || !inside.length) {
    toast("Pick the layers to group first.");
    return;
  }
  const tree = toTree(s.state.layers),
    group: Node = { layer: newGroup(s.state), children: [] };
  const top = locate(tree, inside[inside.length - 1].id)!;
  top.siblings.splice(top.index + 1, 0, group);
  for (const l of inside) {
    const { siblings, index } = locate(tree, l.id)!;
    group.children.push(...siblings.splice(index, 1));
  }
  // When only clipped layers go in, the group takes over their clipping.
  if (group.children.every((n) => n.layer.clipped)) {
    group.layer = { ...group.layer, clipped: true };
    for (const n of group.children) n.layer = { ...n.layer, clipped: false };
  }
  commit("Group layers", { layers: toList(tree), activeId: group.layer.id });
}

const activeGroup = (s: Session | null): GroupLayer | null => {
  const l = s && activeLayer(s.state);
  return l?.kind === "group" ? l : null;
};

/** Takes the layers out of the active group. Its opacity and visibility carry over to them. */
export function ungroupLayers() {
  const s = session(),
    group = activeGroup(s);
  if (!s || !group || blocked(s.state, group)) return;
  const tree = toTree(s.state.layers),
    { node, siblings, index } = locate(tree, group.id)!;
  for (const n of node.children)
    n.layer = {
      ...n.layer,
      visible: n.layer.visible && group.visible,
      opacity: n.layer.opacity * group.opacity,
      clipped: n.layer.clipped || group.clipped,
    };
  siblings.splice(index, 1, ...node.children);
  commit("Ungroup", {
    layers: toList(tree),
    activeId:
      node.children.at(-1)?.layer.id ??
      (siblings[index - 1] ?? siblings[index])?.layer.id ??
      group.parent,
  });
}

/** Turns the active group into a single picture. */
export function mergeGroup() {
  const s = session(),
    group = activeGroup(s);
  if (!s || !group || blocked(s.state, group)) return;
  const { layers } = s.state,
    inside = withContents(layers, group.id);
  const merged = pictureOf(group, flatten({ ...s.state, layers: solo(layers, group) }));
  commit("Merge group", {
    layers: layers.flatMap((l) => (l === group ? [merged] : inside.includes(l) ? [] : [l])),
    activeId: merged.id,
  });
}

/** A picture that takes the place of a layer and mixes with the others the same way. */
const pictureOf = (l: Layer, canvas: Canvas): RasterLayer => {
  const { parent, opacity, clipped, visible } = l,
    blend = l.kind === "group" && l.through ? "normal" : l.blend;
  return { ...rasterFrom(canvas, l.name), parent, opacity, blend, clipped, visible };
};

export function mergeDown() {
  const s = session(),
    top = s && activeLayer(s.state);
  if (!s || !top) return;
  const { layers } = s.state,
    { siblings, index, parent } = locate(toTree(layers), top.id)!,
    below = siblings[index - 1]?.layer;
  if (!below) {
    toast(
      parent
        ? `There is nothing below this in “${parent.layer.name}” to merge into.`
        : "There is no layer below to merge into.",
    );
    return;
  }
  if (below.kind === "adjustment") {
    toast("Adjustment layers hold no pixels. Move this layer above an image layer to merge.");
    return;
  }
  if (blocked(s.state, below)) return;
  const over = withContents(layers, top.id),
    under = withContents(layers, below.id);
  // The lower layer keeps its own opacity, blending and clipping, so render it plainly here.
  const merged = pictureOf(
    below,
    flatten({
      ...s.state,
      layers: [
        ...solo(layers, below),
        ...over.map((l) => (l === top ? { ...top, visible: true, parent: null } : l)),
      ],
    }),
  );
  commit("Merge down", {
    layers: layers.flatMap((l) =>
      l === below ? [merged] : over.includes(l) || under.includes(l) ? [] : [l],
    ),
    activeId: merged.id,
  });
}

export function flattenAll() {
  const s = session();
  if (!s) return;
  const layer = rasterFrom(flatten(s.state), "Background");
  commit("Flatten image", { layers: [layer], activeId: layer.id });
}

export function stampVisible() {
  const s = session();
  if (s)
    commit(
      "Merge visible to new layer",
      insertAbove(s.state, rasterFrom(flatten(s.state), "Merged"), "outside"),
    );
}

export function rasterizeLayer(id = session()?.state.activeId) {
  const s = session(),
    l = s?.state.layers.find((x) => x.id === id) ?? null;
  if (s && isContent(l) && l.kind !== "raster")
    commit("Convert to pixels", { layers: replaceLayer(s.state, bake(l)) });
}

/** Adds a text layer. The first words typed into it join the same undo step, however long they take. */
export function addTextLayer(layer: TextLayer) {
  const s = session();
  if (!s) return;
  commit("Add text", insertAbove(s.state, layer), {
    key: `text:${layer.id}`,
    at: Number.MAX_SAFE_INTEGER,
  });
  set({ editingText: layer.id });
}

/** Runs when typing ends. An empty text layer goes away, and a new one is named after its words. */
export function finishText(id: string) {
  const s = session(),
    l = s?.state.layers.find((x) => x.id === id);
  if (!s || l?.kind !== "text") return;
  const words = l.text.text.trim();
  if (words) {
    if (l.name === "Text")
      updateLayer(id, "Edit text", { name: words.split("\n")[0].slice(0, 32) }, "text");
    return;
  }
  const last = s.history.past.at(-1);
  if (last?.label === "Add text" && last.key === `text:${id}`) {
    undo();
    patchSession((x) => ({ history: { ...x.history, future: [] } }));
  } else deleteLayer(id);
}

// ---------- Masks ----------

function maskFromSelection(selection: Selection): Mask {
  const { width: w, height: h } = selection.canvas;
  const canvas = sel.draw(w, h, (c) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = "destination-out";
    c.drawImage(selection.canvas, 0, 0);
  });
  return { canvas, matrix: IDENTITY, enabled: true, hideOutside: true };
}

export function addMask() {
  const s = session(),
    l = s && activeLayer(s.state);
  if (!s || !l || l.mask) return;
  const mask = s.state.selection
    ? maskFromSelection(s.state.selection)
    : {
        canvas: createCanvas(s.state.width, s.state.height),
        matrix: IDENTITY,
        enabled: true,
        hideOutside: false,
      };
  updateLayer(l.id, "Add mask", { mask });
  patchSession({ editMask: true });
}
export function deleteMask() {
  const s = session(),
    l = s && activeLayer(s.state);
  if (l?.mask) updateLayer(l.id, "Delete mask", { mask: null });
}
export function toggleMask(id: string) {
  const l = session()?.state.layers.find((x) => x.id === id);
  if (l?.mask)
    updateLayer(id, l.mask.enabled ? "Turn mask off" : "Turn mask on", {
      mask: { ...l.mask, enabled: !l.mask.enabled },
    });
}
export function invertMask() {
  const s = session(),
    l = s && activeLayer(s.state);
  if (!s || !l?.mask) return;
  const m = bakeMask(l.mask, s.state.width, s.state.height),
    { width: w, height: h } = m.canvas;
  const canvas = sel.draw(w, h, (c) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = "destination-out";
    c.drawImage(m.canvas, 0, 0);
  });
  updateLayer(l.id, "Invert mask", { mask: { ...m, canvas, hideOutside: !m.hideOutside } });
}

// ---------- Editing pixels ----------

export interface EditTarget {
  state: DocState;
  layer: Layer;
  canvas: Canvas;
  origin: Point;
  isMask: boolean;
}

/**
 * Finds the canvas that painting should change, and makes it cover the document first. Tells the
 * person why when the active layer cannot be painted on.
 */
export function editTarget(quiet = false): EditTarget | null {
  const s = session(),
    say = (t: string, a?: Parameters<typeof toast>[1]) => {
      if (!quiet) toast(t, a);
      return null;
    };
  if (!s) return null;
  const layer = activeLayer(s.state);
  if (!layer) return say("Pick a layer first.", { label: "New layer", run: addEmptyLayer });
  const lock = lockedBy(s.state.layers, layer);
  if (lock)
    return say(`“${lock.name}” is locked.`, {
      label: "Unlock",
      run: () => updateLayer(lock.id, "Unlock layer", { locked: false }),
    });
  const hidden = [layer, ...ancestors(s.state.layers, layer)].find((l) => !l.visible);
  if (hidden) return say(`“${hidden.name}” is hidden. Show it before you edit it.`);
  if (layer.mask && (s.editMask || !isContent(layer))) {
    const mask = bakeMask(layer.mask, s.state.width, s.state.height),
      next = { ...layer, mask } as Layer;
    return {
      state: { ...s.state, layers: replaceLayer(s.state, next) },
      layer: next,
      canvas: mask.canvas,
      origin: { x: 0, y: 0 },
      isMask: true,
    };
  }
  if (layer.kind === "adjustment")
    return say("Adjustment layers have no pixels. Add a mask to limit where this one applies.", {
      label: "Add mask",
      run: addMask,
    });
  if (layer.kind === "group")
    return say("A group has no pixels of its own. Pick a layer inside it to edit.");
  if (layer.kind !== "raster")
    return say(`This is a ${layer.kind} layer. Convert it to pixels to paint on it.`, {
      label: "Convert",
      run: () => rasterizeLayer(layer.id),
    });
  const baked = bake(layer, docRect(s.state));
  return {
    state: { ...s.state, layers: replaceLayer(s.state, baked) },
    layer: baked,
    canvas: baked.canvas,
    origin: { x: baked.matrix[4], y: baked.matrix[5] },
    isMask: false,
  };
}

/** Gives the edited layer a new identity, so thumbnails and cached bounds refresh. */
export const touched = (t: EditTarget): readonly Layer[] => replaceLayer(t.state, { ...t.layer });

/** Runs `paint` on the active layer, in document coordinates, as one undo step limited to `area`. */
export function editPixels(
  label: string,
  area: Rect,
  paint: (ctx: Ctx, t: EditTarget) => void,
): boolean {
  const t = editTarget();
  if (!t) return false;
  const r = intersect(roundOut({ ...area, x: area.x - t.origin.x, y: area.y - t.origin.y }), {
    x: 0,
    y: 0,
    w: t.canvas.width,
    h: t.canvas.height,
  });
  if (isEmpty(r)) return false;
  const before = getPixels(t.canvas, r),
    ctx = ctxOf(t.canvas);
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.translate(-t.origin.x, -t.origin.y);
  paint(ctx, t);
  ctx.restore();
  commit(
    label,
    { layers: touched(t) },
    { patches: [{ canvas: t.canvas, x: r.x, y: r.y, before, after: getPixels(t.canvas, r) }] },
  );
  return true;
}

/** Limits a document-sized image to the selection. Edits the image. */
export function clipToSelection(img: Canvas) {
  const s = session()?.state.selection;
  if (!s) return;
  const c = ctxOf(img);
  c.globalCompositeOperation = "destination-in";
  c.drawImage(s.canvas, 0, 0);
  c.globalCompositeOperation = "source-over";
}

/** Paints a document-sized image onto the active layer, or as gray levels onto its mask. */
export function paintImage(label: string, img: Canvas, area?: Rect) {
  const s = session();
  if (!s) return;
  clipToSelection(img);
  editPixels(label, area ?? s.state.selection?.bounds ?? docRect(s.state), (ctx, t) => {
    if (!t.isMask) {
      ctx.globalCompositeOperation = t.layer.lockAlpha ? "source-atop" : "source-over";
      ctx.drawImage(img, 0, 0);
      return;
    }
    const src = getPixels(img).data,
      dst = getPixels(t.canvas),
      d = dst.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = src[i + 3] / 255;
      if (!a) continue;
      d[i + 3] = d[i + 3] * (1 - a) + (255 - luma(src[i], src[i + 1], src[i + 2])) * a;
      d[i] = d[i + 1] = d[i + 2] = 0;
    }
    // putImageData ignores the clip, and the area outside the selection is unchanged anyway.
    ctx.putImageData(dst, 0, 0);
  });
}

export function fillWith(color: string) {
  const s = session();
  if (!s) return;
  paintImage(
    "Fill",
    sel.draw(s.state.width, s.state.height, (c) => {
      c.fillStyle = color;
      c.fillRect(0, 0, s.state.width, s.state.height);
    }),
  );
}

export function clearPixels(label = "Clear") {
  const s = session();
  if (!s) return;
  if (!s.state.selection) {
    deleteLayer();
    return;
  }
  const { canvas, bounds } = s.state.selection;
  editPixels(label, bounds, (ctx) => {
    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(canvas, 0, 0);
  });
}

// ---------- Filters ----------

/** Mixes the filtered pixels back in where the selection covers them. `m` maps document space to pixels. */
function mixBySelection(
  original: Canvas,
  filtered: Canvas,
  selection: Selection | null,
  m: Matrix,
): Canvas {
  if (!selection) return filtered;
  const cover = (c: Canvas, op: GlobalCompositeOperation) => {
    const x = ctxOf(c);
    x.save();
    x.globalCompositeOperation = op;
    x.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    x.drawImage(selection.canvas, 0, 0);
    x.restore();
  };
  const out = cloneCanvas(original);
  cover(out, "destination-out");
  cover(filtered, "destination-in");
  const o = ctxOf(out);
  o.globalCompositeOperation = "lighter";
  o.drawImage(filtered, 0, 0);
  o.globalCompositeOperation = "source-over";
  return out;
}

async function filterCanvas(
  src: Canvas,
  type: FilterType,
  params: Params,
  at: Point,
  d: DocState,
  factor: number,
): Promise<Canvas> {
  const res = await filterAsync(
    type,
    getPixels(src),
    params,
    { x: at.x * factor, y: at.y * factor, width: d.width * factor, height: d.height * factor },
    factor,
  );
  const out = createCanvas(res.width, res.height);
  ctxOf(out).putImageData(new ImageData(res.data, res.width, res.height), 0, 0);
  return out;
}

export async function applyFilter(type: FilterType, params: Params) {
  const s = session(),
    t = editTarget();
  if (!s || !t) {
    setLive(null);
    return;
  }
  const label = FILTERS[type].label;
  set({ busy: `Applying ${label.toLowerCase()}` });
  try {
    const filtered = await filterCanvas(t.canvas, type, params, t.origin, s.state, 1);
    const canvas = mixBySelection(
      t.canvas,
      filtered,
      s.state.selection,
      translate(-t.origin.x, -t.origin.y),
    );
    // The document could have been closed or switched while the filter ran.
    if (session()?.id !== s.id || session()?.state !== s.state) return;
    const layer = t.isMask
      ? { ...t.layer, mask: { ...t.layer.mask!, canvas } }
      : { ...(t.layer as RasterLayer), canvas };
    commit(label, { layers: replaceLayer(t.state, layer as Layer) });
  } catch (e) {
    setLive(null);
    toast(e instanceof Error ? e.message : "The filter failed.");
  } finally {
    set({ busy: null });
  }
}

let previewRun = 0,
  previewBusy = false;
let previewNext: (() => void) | null = null;
/** Filters only what is on screen, at screen resolution, and shows it without changing the layer. */
export async function previewFilter(type: FilterType, params: Params) {
  const run = ++previewRun;
  if (previewBusy) {
    previewNext = () => void previewFilter(type, params);
    return;
  }
  const s = session(),
    t = editTarget(true);
  if (!s || !t) return;
  const { view } = s,
    { viewport: v } = get(),
    f = Math.min(1, view.zoom * devicePixelRatio),
    pad = 160 / view.zoom;
  const seen = {
    x: -view.x / view.zoom - pad,
    y: -view.y / view.zoom - pad,
    w: v.w / view.zoom + pad * 2,
    h: v.h / view.zoom + pad * 2,
  };
  const area = roundOut(intersect(seen, { ...t.origin, w: t.canvas.width, h: t.canvas.height }));
  if (isEmpty(area)) return;
  const small = createCanvas(area.w * f, area.h * f),
    k = { x: small.width / area.w, y: small.height / area.h },
    c = ctxOf(small, true);
  c.imageSmoothingQuality = "high";
  c.drawImage(
    t.canvas,
    area.x - t.origin.x,
    area.y - t.origin.y,
    area.w,
    area.h,
    0,
    0,
    small.width,
    small.height,
  );
  previewBusy = true;
  try {
    const out = await filterCanvas(small, type, params, area, s.state, f);
    const canvas = mixBySelection(
      small,
      out,
      s.state.selection,
      multiply(scale(k.x, k.y), translate(-area.x, -area.y)),
    );
    const matrix = multiply(translate(area.x, area.y), scale(1 / k.x, 1 / k.y));
    if (run === previewRun && session()?.id === s.id && session()?.state === s.state) {
      const layer = t.isMask
        ? { ...t.layer, mask: { ...t.layer.mask!, canvas, matrix } }
        : { ...t.layer, canvas, matrix };
      setLive({ ...t.state, layers: replaceLayer(t.state, layer as Layer) });
    }
  } catch {
    /* Applying the filter reports the problem. */
  } finally {
    previewBusy = false;
    const next = previewNext;
    previewNext = null;
    next?.();
  }
}
export function cancelPreview() {
  previewRun++;
  previewNext = null;
  setLive(null);
}

// ---------- Selection ----------

export function setSelection(selection: Selection | null, label = "Select") {
  const s = session();
  if (s && s.state.selection !== selection) commit(label, { selection });
}
export function selectEverything() {
  const s = session();
  if (s) setSelection(sel.selectAll(s.state.width, s.state.height), "Select all");
}
export const deselect = () => setSelection(null, "Deselect");
export function invertSelected() {
  const s = session();
  if (s)
    setSelection(
      s.state.selection
        ? sel.invertSelection(s.state.selection)
        : sel.selectAll(s.state.width, s.state.height),
      "Invert selection",
    );
}
export function changeSelection(label: string, fn: (s: Selection) => Selection | null) {
  const s = session()?.state.selection;
  if (s) setSelection(fn(s), label);
  else toast("Select an area first.");
}
/** Selects the visible shape of a layer. */
export function selectLayerShape(id: string) {
  const s = session(),
    l = s?.state.layers.find((x) => x.id === id) ?? null;
  if (s && l && l.kind !== "adjustment")
    setSelection(
      sel.fromCanvas(flatten({ ...s.state, layers: solo(s.state.layers, l, { style: {} }) })),
      "Select layer contents",
    );
}

// ---------- Clipboard ----------

let clip: { canvas: Canvas; x: number; y: number } | null = null;
export const hasClip = () => clip !== null;

function grab(merged: boolean): typeof clip {
  const s = session(),
    l = s && activeLayer(s.state);
  if (!s || (!merged && (!l || l.kind === "adjustment"))) {
    if (s) toast("Pick a layer with pixels to copy.");
    return null;
  }
  const flat = flatten(
    merged ? s.state : { ...s.state, layers: solo(s.state.layers, l!, { style: {} }) },
  );
  clipToSelection(flat);
  const b = alphaBounds(flat);
  if (!b) {
    toast("The selected area is empty.");
    return null;
  }
  const canvas = createCanvas(b.w, b.h);
  ctxOf(canvas).drawImage(flat, -b.x, -b.y);
  return { canvas, x: b.x, y: b.y };
}

export function copy(merged = false): boolean {
  const g = grab(merged);
  if (!g) return false;
  clip = g;
  // The system copy is a bonus: some platforms refuse it, and pasting inside the app still works.
  try {
    navigator.clipboard
      ?.write([new ClipboardItem({ "image/png": toBlob(g.canvas) })])
      .catch(() => {});
  } catch {
    /* same */
  }
  return true;
}
export function cut() {
  if (editTarget() && copy()) {
    if (session()?.state.selection) clearPixels("Cut");
    else deleteLayer();
  }
}

export function pasteCanvas(canvas: Canvas, name = "Pasted layer") {
  const s = session();
  if (!s) return;
  const own =
    clip && clip.canvas.width === canvas.width && clip.canvas.height === canvas.height
      ? clip
      : null;
  addLayer(
    "Paste",
    own
      ? rasterFrom(cloneCanvas(own.canvas), name, own.x, own.y)
      : rasterFrom(
          canvas,
          name,
          (s.state.width - canvas.width) / 2,
          (s.state.height - canvas.height) / 2,
        ),
  );
}
export function pasteInternal() {
  if (clip) pasteCanvas(clip.canvas);
  else toast("There is no image to paste.");
}

export function layerFromSelection() {
  const s = session();
  if (!s?.state.selection) {
    duplicateLayer();
    return;
  }
  const g = grab(false);
  if (g)
    addLayer(
      "Layer from selection",
      rasterFrom(g.canvas, `${activeLayer(s.state)!.name} copy`, g.x, g.y),
    );
}

// ---------- Geometry ----------

const transformed = (l: Layer, m: Matrix): Layer => {
  const mask = l.mask && { ...l.mask, matrix: multiply(m, l.mask.matrix) };
  return isContent(l) ? { ...l, matrix: multiply(m, l.matrix), mask } : { ...l, mask };
};
/** Moves every layer, or one layer and whatever is inside it. */
export function transformLayers(d: DocState, m: Matrix, only?: string): readonly Layer[] {
  const moving = only ? new Set(withContents(d.layers, only)) : null;
  return d.layers.map((l) => (!moving || moving.has(l) ? transformed(l, m) : l));
}

export interface Frame {
  local: Rect;
  matrix: Matrix;
}
/** The box around a layer, in its own coordinates. For a group it goes around what shows inside. */
export function frameOf(d: DocState, l: Layer | null): Frame | null {
  if (isContent(l)) {
    const local = contentBounds(l);
    return local && { local, matrix: l.matrix };
  }
  if (l?.kind !== "group") return null;
  let local: Rect | null = null;
  for (const x of withContents(d.layers, l.id)) {
    const b = isContent(x) && isShown(d.layers, x) ? contentBounds(x) : null;
    if (b) local = union(local, transformRect((x as ContentLayer).matrix, b));
  }
  return local && { local, matrix: IDENTITY };
}

function reshape(label: string, m: Matrix, width: number, height: number, resample = false) {
  const s = session();
  if (!s) return;
  const problem = sizeProblem(width, height);
  if (problem) {
    toast(problem);
    return;
  }
  let layers = transformLayers(s.state, m);
  // After a resize the stored pixels should match the new resolution, or files would stay large.
  if (resample)
    layers = layers.map(
      (l) =>
        ({
          ...(l.kind === "raster" ? bake(l) : l),
          mask: l.mask && bakeMask(l.mask, width, height),
        }) as Layer,
    );
  commit(label, { width, height, layers, selection: null });
}

export function applyCrop(rect: Rect, angle: number) {
  const s = session();
  if (!s) return;
  const r = roundOut({
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    w: Math.round(rect.w),
    h: Math.round(rect.h),
  });
  const m = multiply(translate(-r.x, -r.y), straighten(s.state, angle));
  reshape("Crop", m, r.w, r.h);
}
export const straighten = (d: DocState, angle: number): Matrix =>
  angle ? around(rotate((angle * Math.PI) / 180), { x: d.width / 2, y: d.height / 2 }) : IDENTITY;

export function resizeImage(w: number, h: number) {
  const s = session();
  if (s) reshape("Resize image", scale(w / s.state.width, h / s.state.height), w, h, true);
}
/** ax and ay place the old image in the new one: 0 is left or top, 1 is right or bottom. */
export function resizeCanvas(w: number, h: number, ax: number, ay: number) {
  const s = session();
  if (s)
    reshape(
      "Resize canvas",
      translate(Math.round((w - s.state.width) * ax), Math.round((h - s.state.height) * ay)),
      w,
      h,
    );
}
export function rotateImage(turn: 90 | -90 | 180) {
  const s = session();
  if (!s) return;
  const { width: w, height: h } = s.state;
  if (turn === 180) reshape("Rotate 180°", [-1, 0, 0, -1, w, h], w, h);
  else if (turn === 90) reshape("Rotate right", [0, 1, -1, 0, h, 0], h, w);
  else reshape("Rotate left", [0, -1, 1, 0, 0, w], h, w);
}
export function flipImage(axis: "x" | "y") {
  const s = session();
  if (s)
    reshape(
      axis === "x" ? "Flip image left to right" : "Flip image top to bottom",
      axis === "x" ? [-1, 0, 0, 1, s.state.width, 0] : [1, 0, 0, -1, 0, s.state.height],
      s.state.width,
      s.state.height,
    );
}
export function trimImage() {
  const s = session();
  if (!s) return;
  const b = alphaBounds(flatten(s.state));
  if (!b) toast("The image is empty.");
  else if (b.w === s.state.width && b.h === s.state.height)
    toast("There are no transparent edges to trim.");
  else reshape("Trim", translate(-b.x, -b.y), b.w, b.h);
}
export function cropToSelection() {
  const b = session()?.state.selection?.bounds;
  if (b) reshape("Crop to selection", translate(-b.x, -b.y), b.w, b.h);
  else toast("Select an area first.");
}

export function transformActive(label: string, make: (box: Rect) => Matrix) {
  const s = session(),
    l = s && activeLayer(s.state);
  if (!s || !l) return;
  const frame = frameOf(s.state, l);
  if (!frame) {
    toast("Pick a layer with content first.");
    return;
  }
  if (!blocked(s.state, l))
    commit(label, {
      layers: transformLayers(s.state, make(transformRect(frame.matrix, frame.local)), l.id),
    });
}
const mid = (b: Rect): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const flipLayer = (axis: "x" | "y") =>
  transformActive("Flip layer", (b) => around(axis === "x" ? scale(-1, 1) : scale(1, -1), mid(b)));
export const centerLayer = () =>
  transformActive("Center layer", (b) => {
    const d = session()!.state;
    return translate(Math.round(d.width / 2 - mid(b).x), Math.round(d.height / 2 - mid(b).y));
  });
export const fitLayer = () =>
  transformActive("Fit layer to image", (b) => {
    const d = session()!.state,
      k = Math.min(d.width / b.w, d.height / b.h);
    return multiply(
      translate(d.width / 2, d.height / 2),
      multiply(scale(k), translate(-mid(b).x, -mid(b).y)),
    );
  });
export function nudge(dx: number, dy: number) {
  const s = session(),
    l = s && activeLayer(s.state);
  if (s && l && frameOf(s.state, l) && !lockedBy(s.state.layers, l))
    commit(
      "Move",
      { layers: transformLayers(s.state, translate(dx, dy), l.id) },
      { key: `nudge:${l.id}` },
    );
}
