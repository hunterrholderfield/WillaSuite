import type { BlendMode, GroupLayer, Layer } from "./types";

/*
 * A document keeps its layers in one flat list, bottom to top. A layer in a group names it in
 * `parent`, and a group comes right after everything inside it. This file turns that list into a
 * tree and back, so nothing else has to keep the order right by hand.
 */

export interface Node {
  layer: Layer;
  /** What is inside a group, bottom to top. Empty for other layers. */
  children: Node[];
}

/** A layer whose parent is not in the list, or is not a group, counts as being outside any group. */
export function toTree(layers: readonly Layer[]): Node[] {
  const nodes = new Map<string, Node>(
      layers.map((layer) => [layer.id, { layer, children: [] as Node[] }]),
    ),
    roots: Node[] = [];
  for (const node of nodes.values()) {
    const up = node.layer.parent ? nodes.get(node.layer.parent) : undefined;
    (up?.layer.kind === "group" ? up.children : roots).push(node);
  }
  return roots;
}

/** Puts a tree back into a list. Each layer's `parent` is corrected to match its place. */
export function toList(nodes: readonly Node[], parent: string | null = null): Layer[] {
  return nodes.flatMap(({ layer, children }) => [
    ...toList(children, layer.id),
    layer.parent === parent ? layer : { ...layer, parent },
  ]);
}

/** Finds a layer, along with the list it sits in and its place there. */
export function locate(
  nodes: Node[],
  id: string,
  within: Node | null = null,
): { node: Node; siblings: Node[]; index: number; parent: Node | null } | null {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.layer.id === id) return { node, siblings: nodes, index, parent: within };
    const deeper = locate(node.children, id, node);
    if (deeper) return deeper;
  }
  return null;
}

/** The groups around a layer, from the nearest outward. */
export function ancestors(layers: readonly Layer[], layer: Layer): GroupLayer[] {
  const out: GroupLayer[] = [];
  let id = layer.parent;
  while (id) {
    const up = layers.find((l) => l.id === id);
    if (up?.kind !== "group" || out.includes(up)) break;
    out.push(up);
    id = up.parent;
  }
  return out;
}

/** The layer and everything inside it, in list order. */
export function withContents(layers: readonly Layer[], id: string): Layer[] {
  const ids = new Set([id]);
  // Groups come after their contents, so one pass from the top finds every level.
  for (let i = layers.length - 1; i >= 0; i--) {
    const { parent } = layers[i];
    if (parent && ids.has(parent)) ids.add(layers[i].id);
  }
  return layers.filter((l) => ids.has(l.id));
}

/** A layer on its own, at full strength, as a list that can be flattened. */
export function solo(
  layers: readonly Layer[],
  layer: Layer,
  patch: Partial<Pick<Layer, "style" | "mask">> = {},
): Layer[] {
  const plain = { visible: true, opacity: 1, blend: "normal" as BlendMode, clipped: false };
  return [
    ...withContents(layers, layer.id).filter((l) => l.id !== layer.id),
    { ...layer, ...plain, ...patch, parent: null } as Layer,
  ];
}

/** Hidden itself, or inside a hidden group. */
export const isShown = (layers: readonly Layer[], layer: Layer): boolean =>
  layer.visible && ancestors(layers, layer).every((g) => g.visible);

/** The locked layer or group that keeps this layer from changing, if there is one. */
export const lockedBy = (layers: readonly Layer[], layer: Layer): Layer | null =>
  [layer, ...ancestors(layers, layer)].find((l) => l.locked) ?? null;

/**
 * Whether a group is drawn on its own first and then placed as one picture. Otherwise its layers
 * blend straight with what is below the group. Effects and clipping need the single picture.
 */
export const isIsolated = (group: GroupLayer, carriesClipped = false): boolean =>
  !group.through || group.clipped || carriesClipped || Object.keys(group.style).length > 0;

/** Everything an adjustment layer changes: what is below it, as far down as its effect reaches. */
export function backdrop(layers: readonly Layer[], layer: Layer): Layer[] {
  const below = (list: Node[], id: string): { nodes: Node[]; walled: boolean } | null => {
    for (let i = 0; i < list.length; i++) {
      const { layer: l, children } = list[i];
      if (l.id === id) {
        let base = i;
        while (list[base].layer.clipped && base > 0) base--;
        // A clipped adjustment only changes the layer it is clipped to.
        return base < i && list[base].layer.kind !== "adjustment"
          ? { nodes: list.slice(base, i), walled: true }
          : { nodes: list.slice(0, i), walled: false };
      }
      const inner = below(children, id);
      if (inner && l.kind === "group") {
        if (inner.walled || isIsolated(l, !!list[i + 1]?.layer.clipped))
          return { ...inner, walled: true };
        return { nodes: [...list.slice(0, i), ...inner.nodes], walled: false };
      }
    }
    return null;
  };
  return toList(below(toTree(layers), layer.id)?.nodes ?? []);
}
