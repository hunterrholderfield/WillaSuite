import { deserialize, FILE_EXT, isSafeImage, serialize } from "../io/document";
import { askDiscard, asText, openFile, readPath, saveFile, stem, toDataUrl } from "../io/files";
import type { PdfPage } from "../io/pdf";
import { boardSvg, svgToPng, toSvg } from "../io/svgExport";
import { importSvg } from "../io/svgImport";
import { type BoolOp, combine } from "../model/boolean";
import {
  boundsOf,
  boundsOfAll,
  frameOf,
  subsOf,
  toPath,
  transformNode,
  visualBounds,
} from "../model/geometry";
import { about, center, invert, mul, rotate, scale, translate, union } from "../model/matrix";
import { closeSub, reverseSub } from "../model/pathData";
import {
  chainOf,
  cloneFresh,
  find,
  insert,
  isLayer,
  leaves,
  mapLeaves,
  mapNodes,
  pick,
  prune,
  relocate,
  remove,
  walk,
} from "../model/tree";
import type {
  Artboard,
  Box,
  Doc,
  GroupNode,
  Matrix,
  Node,
  Paint,
  PathNode,
  Pt,
  ShapeNode,
  Style,
  Sub,
} from "../model/types";
import { base, isShape, isStyled, newDoc, newId, newLayer } from "../model/types";

import { edit, get, isDirty, loadDoc, select, set, toast } from "./store";

export const selected = () => pick(get().doc, get().sel);
export const activeBoard = (): Artboard => {
  const s = get();
  return s.doc.artboards.find((a) => a.id === s.board) ?? s.doc.artboards[0];
};
const parentOf = (doc: Doc, id: string) => chainOf(doc, id).at(-2) as GroupNode | undefined;
/** Where new objects go: the open group, or else the active layer when it can be edited. */
export const targetParent = (): string | null => {
  const s = get(),
    id = s.scope ?? s.layer;
  if (chainOf(s.doc, id).some((n) => n.locked || !n.visible)) {
    toast("The active layer is locked or hidden. Unlock it or pick another layer.", true);
    return null;
  }
  return id;
};
export const addNodes = (nodes: Node[]) => {
  const parent = targetParent();
  if (!parent || !nodes.length) return false;
  edit((d) => insert(d, parent, nodes), { sel: nodes.map((n) => n.id), anchors: [] });
  return true;
};

// ---- transform ----
export const transformSelection = (t: Matrix) =>
  edit((d) => mapNodes(d, get().sel, (n) => transformNode(n, t)));
export const nudge = (dx: number, dy: number) => {
  const s = get();
  if (s.tool === "nodes" && s.anchors.length) moveAnchors(s.doc, s.anchors, dx, dy);
  else if (s.sel.length) transformSelection(translate(dx, dy));
};
export const flip = (axis: "x" | "y") => {
  const b = boundsOfAll(selected());
  if (b) transformSelection(about(scale(axis === "x" ? -1 : 1, axis === "y" ? -1 : 1), center(b)));
};
/** Edits the oriented box from the inspector, keeping the top left corner in place. */
export const setFrame = (
  change: { x?: number; y?: number; w?: number; h?: number; angle?: number },
  lock = false,
) => {
  const ns = selected(),
    fr = frameOf(ns),
    b = boundsOfAll(ns);
  if (!fr || !b) return;
  if (change.x !== undefined || change.y !== undefined)
    return transformSelection(translate((change.x ?? b.x) - b.x, (change.y ?? b.y) - b.y));
  if (change.angle !== undefined) {
    const now = (Math.atan2(fr.f[1], fr.f[0]) * 180) / Math.PI;
    return transformSelection(about(rotate(change.angle - now), center(b)));
  }
  let sx = change.w !== undefined && fr.box.w > 1e-6 ? Math.max(0.01, change.w) / fr.box.w : 1;
  let sy = change.h !== undefined && fr.box.h > 1e-6 ? Math.max(0.01, change.h) / fr.box.h : 1;
  if (lock) sx = sy = change.w !== undefined ? sx : sy;
  transformSelection(mul(fr.f, mul(about(scale(sx, sy), fr.box), invert(fr.f))));
};

// ---- anchors ----
export const parseAnchor = (k: string) => {
  const [id, s, i] = k.split("/");
  return { id, s: +s, i: +i };
};
export const anchorKey = (id: string, s: number, i: number) => `${id}/${s}/${i}`;
export const editPath = (doc: Doc, id: string, fn: (subs: Sub[]) => Sub[]): Doc =>
  mapNodes(doc, [id], (n) => (isShape(n) ? { ...toPath(n), subs: fn(toPath(n).subs) } : n));

export const moveAnchors = (from: Doc, keys: string[], dx: number, dy: number) => {
  const set = new Set(keys),
    ids = new Set(keys.map((k) => parseAnchor(k).id));
  const mv = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
  edit(() =>
    [...ids].reduce(
      (d, id) =>
        editPath(d, id, (subs) =>
          subs.map((s, si) => ({
            ...s,
            nodes: s.nodes.map((n, i) =>
              set.has(anchorKey(id, si, i))
                ? { ...n, ...mv(n), hi: n.hi && mv(n.hi), ho: n.ho && mv(n.ho) }
                : n,
            ),
          })),
        ),
      from,
    ),
  );
};
export const deleteAnchors = () => {
  const { anchors } = get(),
    gone = new Set(anchors);
  edit(
    (d) => {
      const empty: string[] = [];
      for (const id of new Set(anchors.map((k) => parseAnchor(k).id))) {
        d = editPath(d, id, (subs) => {
          const next = subs
            .map((s, si) => ({
              ...s,
              nodes: s.nodes.filter((_, i) => !gone.has(anchorKey(id, si, i))),
            }))
            .filter((s) => s.nodes.length > 1)
            .map((s) => (s.nodes.length < 2 ? { ...s, closed: false } : s));
          if (!next.length) empty.push(id);
          return next;
        });
      }
      return empty.length ? remove(d, empty) : d;
    },
    { anchors: [] },
  );
};
export const setAnchorKind = (kind: "corner" | "smooth") => {
  const { anchors } = get(),
    hit = new Set(anchors);
  edit((d) =>
    [...new Set(anchors.map((k) => parseAnchor(k).id))].reduce(
      (acc, id) =>
        editPath(acc, id, (subs) =>
          subs.map((s, si) => ({
            ...s,
            nodes: s.nodes.map((n, i) => {
              if (!hit.has(anchorKey(id, si, i))) return n;
              if (kind === "corner") return { ...n, hi: null, ho: null, smooth: false };
              const len = s.nodes.length,
                prev = s.nodes[i - 1] ?? (s.closed ? s.nodes[len - 1] : n),
                next = s.nodes[i + 1] ?? (s.closed ? s.nodes[0] : n);
              const dx = next.x - prev.x,
                dy = next.y - prev.y,
                l = Math.hypot(dx, dy);
              if (l < 1e-6) return n;
              const a = Math.hypot(n.x - prev.x, n.y - prev.y) / 3,
                b = Math.hypot(next.x - n.x, next.y - n.y) / 3;
              return {
                ...n,
                smooth: true,
                hi: a ? { x: n.x - (dx / l) * a, y: n.y - (dy / l) * a } : null,
                ho: b ? { x: n.x + (dx / l) * b, y: n.y + (dy / l) * b } : null,
              };
            }),
          })),
        ),
      d,
    ),
  );
};
/** Opens the outline at the selected anchor, or splits an open one in two. */
export const cutAtAnchor = () => {
  const { anchors } = get();
  if (anchors.length !== 1) return;
  const { id, s: si, i } = parseAnchor(anchors[0]);
  edit(
    (d) =>
      editPath(d, id, (subs) =>
        subs.flatMap((s, k): Sub[] => {
          if (k !== si) return [s];
          const n = s.nodes[i],
            head = { ...n, hi: null, smooth: false },
            tail = { ...n, ho: null, smooth: false };
          if (s.closed)
            return [
              {
                closed: false,
                nodes: [head, ...s.nodes.slice(i + 1), ...s.nodes.slice(0, i), tail],
              },
            ];
          if (i === 0 || i === s.nodes.length - 1) return [s];
          return [
            { closed: false, nodes: [...s.nodes.slice(0, i), tail] },
            { closed: false, nodes: [head, ...s.nodes.slice(i + 1)] },
          ];
        }),
      ),
    { anchors: [] },
  );
};
/** Closes one open path, or connects the nearest ends of two. */
export const joinPaths = () => {
  const open = selected().filter(
    (n): n is PathNode => n.type === "path" && n.subs.some((s) => !s.closed),
  );
  if (open.length === 1) {
    const [p] = open,
      openSubs = p.subs.filter((s) => !s.closed);
    const link = (a: Sub, b: Sub): Sub => {
      const s = nearestLink(a, b);
      return { closed: false, nodes: s };
    };
    const merged = openSubs.length > 1 ? openSubs.slice(1).reduce(link, openSubs[0]) : null;
    return edit(
      (d) =>
        editPath(d, p.id, (subs) => {
          if (merged) return [...subs.filter((s) => s.closed), merged];
          return subs.map((s) => {
            const c = { ...s, nodes: s.nodes.map((n) => ({ ...n })) };
            if (!c.closed) closeSub(c);
            return c;
          });
        }),
      { anchors: [] },
    );
  }
  if (open.length === 2 && open.every((p) => p.subs.length === 1)) {
    const nodes = nearestLink(open[0].subs[0], open[1].subs[0]);
    return edit(
      (d) =>
        remove(
          editPath(d, open[1].id, () => [{ closed: false, nodes }]),
          [open[0].id],
        ),
      { sel: [open[1].id], anchors: [] },
    );
  }
  toast("Select one open path to close it, or two open paths to connect them.", true);
};
const nearestLink = (a: Sub, b: Sub) => {
  let best: { d: number; nodes: Sub["nodes"] } | null = null;
  for (const x of [a, reverseSub(a)])
    for (const y of [b, reverseSub(b)]) {
      const e = x.nodes[x.nodes.length - 1],
        f = y.nodes[0],
        d = Math.hypot(e.x - f.x, e.y - f.y);
      if (!best || d < best.d - 1e-9)
        best = {
          d,
          nodes:
            d < 0.01
              ? [...x.nodes.slice(0, -1), { ...e, ho: f.ho }, ...y.nodes.slice(1)]
              : [...x.nodes, ...y.nodes],
        };
    }
  return best!.nodes;
};

// ---- style ----
export const setStyle = (change: Partial<Style>) => {
  set({ style: { ...get().style, ...change } });
  if (get().sel.length)
    edit((d) =>
      mapLeaves(d, get().sel, (n) =>
        isStyled(n) ? { ...n, style: { ...n.style, ...change } } : n,
      ),
    );
};
export const setPaint = (kind: "fill" | "stroke", p: Paint) => setStyle({ [kind]: p });
export const swapPaints = () => {
  const swap = (s: Style): Style => ({ ...s, fill: s.stroke, stroke: s.fill });
  set({ style: swap(get().style) });
  edit((d) => mapLeaves(d, get().sel, (n) => (isStyled(n) ? { ...n, style: swap(n.style) } : n)));
};
/** Changes fields on the selected nodes that already have them. */
export const patch = (change: Record<string, unknown>) =>
  edit((d) =>
    mapNodes(d, get().sel, (n) => {
      const fit = Object.fromEntries(Object.entries(change).filter(([k]) => k in n));
      return Object.keys(fit).length ? ({ ...n, ...fit } as Node) : n;
    }),
  );
export const patchNode = (id: string, change: Record<string, unknown>) =>
  edit((d) => mapNodes(d, [id], (n) => ({ ...n, ...change }) as Node));

// ---- arrange ----
export type AlignTo = "left" | "center" | "right" | "top" | "middle" | "bottom";
export const align = (to: AlignTo) => {
  const ns = selected();
  // A single object lines up with its board.
  const ref: Box | null = ns.length === 1 ? activeBoard() : boundsOfAll(ns);
  if (!ref) return;
  edit((d) =>
    mapNodes(
      d,
      ns.map((n) => n.id),
      (n) => {
        const b = boundsOf(n);
        if (!b) return n;
        const dx =
          to === "left"
            ? ref.x - b.x
            : to === "center"
              ? ref.x + ref.w / 2 - b.x - b.w / 2
              : to === "right"
                ? ref.x + ref.w - b.x - b.w
                : 0;
        const dy =
          to === "top"
            ? ref.y - b.y
            : to === "middle"
              ? ref.y + ref.h / 2 - b.y - b.h / 2
              : to === "bottom"
                ? ref.y + ref.h - b.y - b.h
                : 0;
        return dx || dy ? transformNode(n, translate(dx, dy)) : n;
      },
    ),
  );
};
/** Evens out the gaps between three or more objects. */
export const distribute = (axis: "x" | "y") => {
  const size = axis === "x" ? "w" : "h";
  const items = selected()
    .map((n) => ({ n, b: boundsOf(n)! }))
    .filter((i) => i.b)
    .sort((a, b) => a.b[axis] + a.b[size] / 2 - b.b[axis] - b.b[size] / 2);
  if (items.length < 3) return;
  const first = items[0].b,
    last = items[items.length - 1].b;
  const gap =
    (last[axis] + last[size] - first[axis] - items.reduce((t, i) => t + i.b[size], 0)) /
    (items.length - 1);
  let at = first[axis];
  const by = new Map<string, number>();
  for (const { n, b } of items) {
    by.set(n.id, at - b[axis]);
    at += b[size] + gap;
  }
  edit((d) =>
    mapNodes(d, by.keys(), (n) =>
      transformNode(n, axis === "x" ? translate(by.get(n.id)!, 0) : translate(0, by.get(n.id)!)),
    ),
  );
};
export const reorder = (how: "front" | "forward" | "backward" | "back") => {
  const { sel, doc } = get(),
    ids = new Set(sel);
  const parents = new Set(sel.map((id) => parentOf(doc, id)?.id).filter((x): x is string => !!x));
  edit((d) =>
    mapNodes(d, parents, function go(p): Node {
      if (p.type !== "group") return p;
      // A clip group's first child is its mask, which has to stay first.
      const mask = p.clip ? p.children.slice(0, 1) : [];
      let c = p.children
        .slice(mask.length)
        .map((k) => (k.type === "group" && parents.has(k.id) ? go(k) : k));
      if (how === "front")
        c = [...c.filter((n) => !ids.has(n.id)), ...c.filter((n) => ids.has(n.id))];
      else if (how === "back")
        c = [...c.filter((n) => ids.has(n.id)), ...c.filter((n) => !ids.has(n.id))];
      else if (how === "forward") {
        for (let i = c.length - 2; i >= 0; i--)
          if (ids.has(c[i].id) && !ids.has(c[i + 1].id)) [c[i], c[i + 1]] = [c[i + 1], c[i]];
      } else
        for (let i = 1; i < c.length; i++)
          if (ids.has(c[i].id) && !ids.has(c[i - 1].id)) [c[i], c[i - 1]] = [c[i - 1], c[i]];
      return { ...p, children: [...mask, ...c] };
    }),
  );
};

/** Replaces the selection with one node at the position of its topmost member. */
const wrap = (ns: Node[], node: Node) =>
  edit(
    (d) => {
      // One pass, because the new node may hold the old ones.
      const top = ns[ns.length - 1].id;
      return prune(
        mapNodes(
          d,
          ns.map((n) => n.id),
          (n) => (n.id === top ? node : null),
        ),
      );
    },
    { sel: [node.id], anchors: [] },
  );
const movable = () => selected().filter((n) => !isLayer(get().doc, n.id));
export const group = () => {
  const ns = movable();
  if (ns.length) wrap(ns, { ...base("Group"), type: "group", clip: false, children: ns });
};
export const ungroup = () => {
  const ns = movable().filter((n): n is GroupNode => n.type === "group");
  if (!ns.length) return;
  edit(
    (d) =>
      mapNodes(
        d,
        ns.map((n) => n.id),
        (n) => (n as GroupNode).children,
      ),
    { sel: ns.flatMap((n) => n.children.map((c) => c.id)), scope: null },
  );
};
export const makeClip = () => {
  const ns = movable(),
    mask = ns[ns.length - 1];
  if (ns.length < 2)
    return toast("Select the artwork and a shape on top of it to clip with.", true);
  if (!isStyled(mask)) return toast("The top object has to be a shape or text to clip with.", true);
  wrap(ns, {
    ...base("Clip group"),
    type: "group",
    clip: true,
    children: [mask, ...ns.slice(0, -1)],
  });
};
export const releaseClip = () => {
  const ns = selected().filter((n) => n.type === "group" && n.clip);
  edit(
    (d) =>
      mapNodes(
        d,
        ns.map((n) => n.id),
        (n) => (n.type === "group" ? [...n.children.slice(1), n.children[0]] : n),
      ),
    { sel: ns.flatMap((n) => (n as GroupNode).children.map((c) => c.id)) },
  );
};
export const boolean = (op: BoolOp) => {
  const ns = movable(),
    shapes = ns.flatMap(leaves).filter((n): n is ShapeNode => isShape(n));
  if (shapes.length < 2) return toast("Select two or more shapes to combine.", true);
  if (shapes.length !== ns.flatMap(leaves).length)
    return toast("Text and images cannot be combined with shapes.", true);
  let made: PathNode[];
  try {
    made = combine(shapes, op);
  } catch {
    return toast("These shapes could not be combined.", true);
  }
  if (!made.length) return toast("That would leave nothing behind, so nothing was changed.", true);
  if (made.length === 1) wrap(ns, made[0]);
  else wrap(ns, { ...base("Pieces"), type: "group", clip: false, children: made });
};
export const convertToPath = () =>
  edit((d) => mapLeaves(d, get().sel, (n) => (isShape(n) ? toPath(n) : n)));
/** Puts several shapes into one path, so that overlaps become holes. */
export const compound = () => {
  const shapes = movable().flatMap(leaves).filter(isShape);
  if (shapes.length < 2) return;
  const top = toPath(shapes[shapes.length - 1]);
  wrap(movable(), {
    ...top,
    id: newId(),
    name: "Compound path",
    rot: 0,
    rule: "evenodd",
    subs: shapes.flatMap(subsOf),
  });
};
export const releaseCompound = () => {
  const ns = movable().filter((n): n is PathNode => n.type === "path" && n.subs.length > 1);
  const made = new Map(
    ns.map((n) => [n.id, n.subs.map((s): PathNode => ({ ...n, id: newId(), subs: [s] }))]),
  );
  if (ns.length)
    edit((d) => mapNodes(d, made.keys(), (n) => made.get(n.id)!), {
      sel: [...made.values()].flat().map((n) => n.id),
      anchors: [],
    });
};

// ---- edit ----
let clipboard: Node[] = [],
  pasted = 0;
export const copy = () => {
  const ns = movable();
  if (!ns.length) return false;
  clipboard = ns;
  pasted = 0;
  return true;
};
export const deleteSelection = () => {
  const s = get();
  if (s.tool === "nodes" && s.anchors.length) return deleteAnchors();
  const layers = s.sel.filter((id) => isLayer(s.doc, id));
  if (layers.length >= s.doc.layers.length)
    return toast("A drawing needs at least one layer.", true);
  edit((d) => remove(d, s.sel), { sel: [], anchors: [] });
};
/** The selection as an SVG, for pasting into other programs. */
export const selectionSvg = () => {
  const b = union(selected().map(visualBounds));
  return b && toSvg(get().doc, { region: b, only: new Set(get().sel) });
};
export const cut = () => {
  if (copy()) deleteSelection();
};
export const paste = (inPlace = false) => {
  const d = inPlace ? 0 : 16 * ++pasted;
  addNodes(clipboard.map((n) => transformNode(cloneFresh(n), translate(d, d))));
};
/** Copies each object right above itself. */
export const duplicate = (dx = 16, dy = 16) => {
  const ns = movable(),
    copies = new Map(ns.map((n) => [n.id, transformNode(cloneFresh(n), translate(dx, dy))]));
  if (ns.length)
    edit((d) => mapNodes(d, copies.keys(), (n) => [n, copies.get(n.id)!]), {
      sel: [...copies.values()].map((n) => n.id),
    });
};
export const selectAll = () => {
  const s = get(),
    scope = s.scope ? find(s.doc, s.scope) : null;
  const lists =
    scope?.type === "group"
      ? [scope.children]
      : s.doc.layers.filter((l) => l.visible && !l.locked).map((l) => l.children);
  const ids = lists
    .flat()
    .filter((n) => n.visible && !n.locked)
    .map((n) => n.id);
  if (s.tool === "nodes" && s.sel.length) {
    set({
      anchors: selected()
        .flatMap(leaves)
        .filter(isShape)
        .flatMap((n) =>
          subsOf(n).flatMap((p, si) => p.nodes.map((_, i) => anchorKey(n.id, si, i))),
        ),
    });
  } else set({ sel: ids, anchors: [] });
};
export const selectSame = (kind: "fill" | "stroke") => {
  const first = selected().flatMap(leaves).find(isStyled);
  if (!first) return;
  const want = JSON.stringify(first.style[kind]),
    ids: string[] = [];
  const go = (list: Node[]) => {
    for (const n of list) {
      if (!n.visible || n.locked) continue;
      if (n.type === "group") go(n.children);
      else if (isStyled(n) && JSON.stringify(n.style[kind]) === want) ids.push(n.id);
    }
  };
  go(get().doc.layers);
  select(ids);
};
export const toggleFlag = (ids: string[], key: "visible" | "locked") => {
  const on = pick(get().doc, ids).some((n) => !n[key]);
  edit((d) => mapNodes(d, ids, (n) => ({ ...n, [key]: on })));
  if ((key === "locked") === on)
    set({ sel: get().sel.filter((id) => !ids.includes(id)), anchors: [] });
};
export const showAll = (key: "visible" | "locked") => {
  const ids: string[] = [],
    want = key === "visible";
  walk(get().doc.layers, (n) => {
    if (n[key] !== want) ids.push(n.id);
  });
  // Handle outer nodes first, one at a time, because mapNodes does not look inside the ones it rewrites.
  edit((d) => ids.reduce((acc, id) => mapNodes(acc, [id], (n) => ({ ...n, [key]: want })), d));
};

// ---- layers and boards ----
export const addLayer = () => {
  const l = newLayer(`Layer ${get().doc.layers.length + 1}`);
  edit(
    (d) => {
      const layers = [...d.layers];
      layers.splice(layers.findIndex((x) => x.id === get().layer) + 1, 0, l);
      return { ...d, layers };
    },
    { layer: l.id, sel: [], scope: null },
  );
};
export const deleteLayer = (id: string) => {
  if (get().doc.layers.length < 2) return toast("A drawing needs at least one layer.", true);
  edit((d) => remove(d, [id]));
};
export const moveInTree = (ids: string[], target: string, where: "above" | "below" | "inside") =>
  edit((d) => relocate(d, ids, target, where));

export const patchBoard = (id: string, change: Partial<Artboard>) =>
  edit((d) => ({
    ...d,
    artboards: d.artboards.map((a) => (a.id === id ? { ...a, ...change } : a)),
  }));
export const addBoard = () => {
  const { doc } = get(),
    last = activeBoard(),
    all = union(doc.artboards)!;
  const a: Artboard = {
    ...last,
    id: newId(),
    name: `Board ${doc.artboards.length + 1}`,
    x: all.x + all.w + 80,
    y: last.y,
  };
  edit((d) => ({ ...d, artboards: [...d.artboards, a] }), { board: a.id, sel: [] });
};
export const deleteBoard = (id: string) => {
  if (get().doc.artboards.length < 2) return toast("A drawing needs at least one board.", true);
  edit((d) => ({ ...d, artboards: d.artboards.filter((a) => a.id !== id) }));
};
export const fitBoardToArt = () => {
  const b = union((get().sel.length ? selected() : get().doc.layers).map(visualBounds));
  if (b && b.w > 0 && b.h > 0) patchBoard(activeBoard().id, b);
};
export const addSwatch = (color: string) =>
  edit((d) => (d.swatches.includes(color) ? d : { ...d, swatches: [...d.swatches, color] }));
export const removeSwatch = (color: string) =>
  edit((d) => ({ ...d, swatches: d.swatches.filter((c) => c !== color) }));

// ---- view ----
export const zoomAt = (z: number, at?: Pt) => {
  const { view, viewport } = get(),
    p = at ?? { x: viewport.w / 2, y: viewport.h / 2 };
  z = Math.min(64, Math.max(0.02, z));
  set({
    view: { z, x: p.x - ((p.x - view.x) / view.z) * z, y: p.y - ((p.y - view.y) / view.z) * z },
  });
};
export const zoomTo = (b: Box | null, pad = 48) => {
  const { viewport: v } = get();
  if (!b || !v.w || !v.h) return;
  const z = Math.min(
    16,
    Math.max(
      0.02,
      Math.min((v.w - pad * 2) / Math.max(b.w, 1), (v.h - pad * 2) / Math.max(b.h, 1)),
    ),
  );
  set({ view: { z, x: v.w / 2 - (b.x + b.w / 2) * z, y: v.h / 2 - (b.y + b.h / 2) * z } });
};
export const zoomBoards = () => zoomTo(union(get().doc.artboards));

export const zoomSelection = () => zoomTo(boundsOfAll(selected()), 80);
export const clearGuides = () => edit((d) => ({ ...d, guides: [] }));

// ---- files ----
const DOC_FILTER = { name: "WillaDraw drawing", extensions: [FILE_EXT] };
const guard = async (fn: () => Promise<void>) => {
  try {
    await fn();
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
  }
};
/** Resolves to true when it is fine to replace or close the current drawing. */
export const confirmDiscard = async (): Promise<boolean> => {
  if (!isDirty()) return true;
  return askDiscard(get().file.name);
};
export const createDoc = async (w: number, h: number) => {
  if (!(await confirmDiscard())) return;
  loadDoc(newDoc(w, h), "Untitled", null);
  zoomBoards();
};
export const loadBytes = (name: string, path: string | null, bytes: Uint8Array) => {
  const text = asText(bytes);
  if (/\.svg$/i.test(name)) {
    const r = importSvg(text, stem(name)),
      doc = newDoc(r.w, r.h);
    doc.layers[0].children = r.nodes;
    // An SVG becomes a new drawing, so that saving does not overwrite the original.
    loadDoc(doc, stem(name), null);
    reportSkipped(r.skipped);
  } else loadDoc(deserialize(text), stem(name), path);
  zoomBoards();
};
const reportSkipped = (skipped: string[]) => {
  if (skipped.length)
    toast(`Opened without some parts that are not supported yet: ${skipped.join(", ")}.`, true);
};
export const open = () =>
  guard(async () => {
    if (!(await confirmDiscard())) return;
    const f = await openFile({ name: "Drawings", extensions: [FILE_EXT, "svg"] }, true);
    if (f) loadBytes(f.name, f.path, f.bytes);
  });
/** Opens a file handed over by the hub or the system. */
export const openPath = (path: string) =>
  guard(async () => {
    if (!(await confirmDiscard())) return;
    const f = await readPath(path, true);
    loadBytes(f.name, f.path, f.bytes);
  });
export const save = (as = false) =>
  guard(async () => {
    const { doc, file } = get();
    const r = await saveFile(
      `${file.name}.${FILE_EXT}`,
      serialize(doc),
      DOC_FILTER,
      as ? null : file.path,
    );
    if (!r) return;
    set({ saved: doc, file: { name: stem(r.name), path: r.path } });
    toast(`Saved ${r.name}`);
  });
export const placeBlob = async (blob: Blob, name: string, at?: Pt) => {
  const c = at ?? center(activeBoard());
  if (/\.svg$/i.test(name) || blob.type === "image/svg+xml") {
    const r = importSvg(await blob.text(), stem(name)),
      b = boundsOfAll(r.nodes);
    if (!b) return toast("There is nothing to place in that SVG.", true);
    const g: Node = {
      ...base(stem(name) || "Placed SVG"),
      type: "group",
      clip: false,
      children: r.nodes,
    };
    addNodes([transformNode(g, translate(c.x - b.x - b.w / 2, c.y - b.y - b.h / 2))]);
    return reportSkipped(r.skipped);
  }
  const href = await toDataUrl(blob);
  if (!isSafeImage(href))
    return toast("That file type cannot be placed. Use SVG, PNG, JPEG, WebP or GIF.", true);
  const img = new Image();
  img.src = href;
  await img.decode();
  const board = activeBoard(),
    k = Math.min(1, board.w / img.naturalWidth, board.h / img.naturalHeight);
  const w = img.naturalWidth * k,
    h = img.naturalHeight * k;
  addNodes([
    {
      ...base(stem(name) || "Image"),
      type: "image",
      href,
      w,
      h,
      m: translate(c.x - w / 2, c.y - h / 2),
    },
  ]);
};
const MIME: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
export const place = () =>
  guard(async () => {
    const f = await openFile({ name: "Images", extensions: Object.keys(MIME) }, false);
    if (f)
      await placeBlob(
        new Blob([f.bytes as BlobPart], {
          type: MIME[f.name.split(".").pop()!.toLowerCase()] ?? "",
        }),
        f.name,
      );
  });
export const dropFiles = (files: File[], at: Pt) =>
  guard(async () => {
    const doc = files.find((f) => f.name.toLowerCase().endsWith(`.${FILE_EXT}`));
    if (doc) {
      if (await confirmDiscard())
        loadBytes(doc.name, null, new Uint8Array(await doc.arrayBuffer()));
      return;
    }
    for (const f of files) await placeBlob(f, f.name, at);
  });

export interface ExportOptions {
  what: "board" | "boards" | "selection";
  format: "svg" | "png" | "pdf";
  scale: number;
  background: boolean;
}
const fileSafe = (name: string) => name.replace(/[\\/:*?"<>|]/g, "-");

/** All boards go into one file, a page for each. */
const exportAsPdf = async (o: ExportOptions) => {
  const { doc, file } = get();
  let pages: PdfPage[];
  let name = file.name;
  if (o.what === "selection") {
    const box = union(selected().map(visualBounds));
    if (!box) return toast("Select something to export first.", true);
    pages = [{ name: "Selection", box, background: null, only: new Set(get().sel) }];
    name += "-selection";
  } else {
    const board = activeBoard();
    pages = (o.what === "board" ? [board] : doc.artboards).map((a) => ({
      name: a.name,
      box: a,
      background: o.background ? a.color : null,
    }));
    if (o.what === "board" && doc.artboards.length > 1) name += `-${board.name}`;
  }
  // Only loaded here, because it is as large as the rest of the app.
  const { exportPdf } = await import("../io/pdf");
  const { bytes, pictured } = await exportPdf(doc, pages, name);
  if (!(await saveFile(`${fileSafe(name)}.pdf`, bytes, { name: "PDF", extensions: ["pdf"] })))
    return;
  set({ dialog: null });
  toast(
    pictured.length
      ? `Exported. Some text went in as a picture, because its font file can't show it just as it looks here: ${pictured.join(", ")}.`
      : "Exported",
  );
};

export const exportArt = (o: ExportOptions) =>
  guard(async () => {
    const { doc, file } = get();
    if (o.format === "pdf") return exportAsPdf(o);
    const jobs: { name: string; box: Box; svg: (k: number) => string }[] = [];
    if (o.what === "selection") {
      const ns = selected(),
        b = union(ns.map(visualBounds));
      if (!b) return toast("Select something to export first.", true);
      jobs.push({
        name: `${file.name}-selection`,
        box: b,
        svg: (scale) => toSvg(doc, { region: b, only: new Set(get().sel), scale }),
      });
    } else
      for (const a of o.what === "board" ? [activeBoard()] : doc.artboards)
        jobs.push({
          name: doc.artboards.length > 1 ? `${file.name}-${a.name}` : file.name,
          box: a,
          svg: (scale) => boardSvg(doc, a, o.background, scale),
        });
    let done = 0;
    for (const j of jobs) {
      const name = `${fileSafe(j.name)}.${o.format}`;
      const filter = { name: o.format.toUpperCase(), extensions: [o.format] };
      const data =
        o.format === "svg"
          ? j.svg(1)
          : await svgToPng(j.svg(o.scale), j.box.w * o.scale, j.box.h * o.scale);
      if (await saveFile(name, data, filter)) done++;
      else break;
    }
    if (done) {
      set({ dialog: null });
      toast(done === 1 ? "Exported" : `Exported ${done} files`);
    }
  });
