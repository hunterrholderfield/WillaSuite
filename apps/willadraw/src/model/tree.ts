import type { Doc, GroupNode, Leaf, Node } from "./types";
import { newId } from "./types";

/** From the layer down to the node itself. Empty when the id is unknown. */
export const chainOf = (doc: Doc, id: string): Node[] => {
  const go = (list: Node[]): Node[] | null => {
    for (const n of list) {
      if (n.id === id) return [n];
      if (n.type === "group") {
        const r = go(n.children);
        if (r) return [n, ...r];
      }
    }
    return null;
  };
  return go(doc.layers) ?? [];
};
export const find = (doc: Doc, id: string): Node | null => chainOf(doc, id).at(-1) ?? null;
export const isLayer = (doc: Doc, id: string) => doc.layers.some((l) => l.id === id);

/** Every node in paint order, parents before children. */
export const walk = (
  list: Node[],
  fn: (n: Node, parent: GroupNode | null) => void,
  parent: GroupNode | null = null,
) => {
  for (const n of list) {
    fn(n, parent);
    if (n.type === "group") walk(n.children, fn, n);
  }
};
export const leaves = (n: Node): Leaf[] => (n.type === "group" ? n.children.flatMap(leaves) : [n]);

/** The nodes for these ids in paint order, leaving out any whose ancestor is also listed. */
export const pick = (doc: Doc, ids: string[]): Node[] => {
  const set = new Set(ids),
    out: Node[] = [];
  const go = (list: Node[]) => {
    for (const n of list) {
      if (set.has(n.id)) out.push(n);
      else if (n.type === "group") go(n.children);
    }
  };
  go(doc.layers);
  return out;
};

/** Rewrites nodes. Returning null removes one, an array replaces it. Untouched branches keep their identity. */
export const mapNodes = (
  doc: Doc,
  ids: Iterable<string>,
  fn: (n: Node) => Node | Node[] | null,
): Doc => {
  const set = new Set(ids);
  if (!set.size) return doc;
  const go = <T extends Node>(list: T[]): T[] => {
    let changed = false;
    const out: Node[] = [];
    for (const n of list) {
      let r: Node | Node[] | null = n;
      if (set.has(n.id)) r = fn(n);
      else if (n.type === "group") {
        const c = go(n.children);
        if (c !== n.children) r = { ...n, children: c };
      }
      if (r !== n) changed = true;
      if (Array.isArray(r)) out.push(...r);
      else if (r) out.push(r);
    }
    return changed ? (out as T[]) : list;
  };
  const layers = go(doc.layers);
  return layers === doc.layers ? doc : { ...doc, layers };
};
export const mapLeaves = (doc: Doc, ids: Iterable<string>, fn: (n: Leaf) => Node): Doc => {
  const go = (n: Node): Node =>
    n.type === "group" ? { ...n, children: n.children.map(go) } : fn(n);
  return mapNodes(doc, ids, go);
};

/** Drops groups that lost all their children. Layers stay. */
export const prune = (doc: Doc): Doc => {
  const go = (g: GroupNode): GroupNode => {
    let changed = false;
    const children = g.children.flatMap((c): Node[] => {
      if (c.type !== "group") return [c];
      const r = go(c);
      if (r !== c) changed = true;
      if (!r.children.length) {
        changed = true;
        return [];
      }
      return [r];
    });
    return changed ? { ...g, children } : g;
  };
  return { ...doc, layers: doc.layers.map(go) };
};
export const remove = (doc: Doc, ids: Iterable<string>): Doc =>
  prune(mapNodes(doc, ids, () => null));

export const insert = (doc: Doc, parent: string, nodes: Node[], index = Infinity): Doc =>
  mapNodes(doc, [parent], (n) => {
    if (n.type !== "group") return n;
    const children = [...n.children];
    children.splice(Math.min(index, children.length), 0, ...nodes);
    return { ...n, children };
  });

/** Moves nodes next to or into a target, as the layers panel does. */
export const relocate = (
  doc: Doc,
  ids: string[],
  target: string,
  where: "above" | "below" | "inside",
): Doc => {
  const chain = chainOf(doc, target);
  if (!chain.length || chain.some((n) => ids.includes(n.id))) return doc;
  if (ids.every((id) => isLayer(doc, id))) {
    if (chain.length > 1 || where === "inside") return doc;
    const moving = doc.layers.filter((l) => ids.includes(l.id)),
      rest = doc.layers.filter((l) => !ids.includes(l.id));
    rest.splice(rest.findIndex((l) => l.id === target) + (where === "above" ? 1 : 0), 0, ...moving);
    return { ...doc, layers: rest };
  }
  const nodes = pick(
    doc,
    ids.filter((id) => !isLayer(doc, id)),
  );
  if (!nodes.length) return doc;
  const without = mapNodes(
    doc,
    nodes.map((n) => n.id),
    () => null,
  );
  if (where === "inside" || chain.length === 1) return prune(insert(without, target, nodes));
  const parent = find(without, chain.at(-2)!.id) as GroupNode;
  const at = parent.children.findIndex((c) => c.id === target) + (where === "above" ? 1 : 0);
  return prune(insert(without, parent.id, nodes, at));
};

export const cloneFresh = <T extends Node>(n: T): T => {
  const go = (x: Node): Node =>
    x.type === "group"
      ? { ...x, id: newId(), children: x.children.map(go) }
      : { ...x, id: newId() };
  return go(n) as T;
};
