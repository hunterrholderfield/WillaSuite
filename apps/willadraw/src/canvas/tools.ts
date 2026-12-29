import { paintBox } from "../io/svgExport";
import { fitCurve } from "../model/boolean";
import {
  boundsOf,
  boundsOfAll,
  type Frame,
  frameOf,
  layoutText,
  subsOf,
  transformNode,
} from "../model/geometry";
import {
  about,
  apply,
  boxOf,
  center,
  corners,
  dist,
  intersects,
  invert,
  mul,
  rotate,
  scale,
  translate,
} from "../model/matrix";
import { corner, insertAnchor, nearestOn, reverseSub, segments } from "../model/pathData";
import { chainOf, cloneFresh, find, insert, leaves, mapNodes, pick } from "../model/tree";
import type {
  Anchor,
  Box,
  Doc,
  Gradient,
  Leaf,
  Matrix,
  Node,
  PathNode,
  Pt,
  Sub,
  TextNode,
} from "../model/types";
import { base, isShape, isStyled, NONE, solid } from "../model/types";
import {
  anchorKey,
  editPath,
  moveAnchors,
  parseAnchor,
  setAnchorKind,
  setStyle,
  targetParent,
  zoomAt,
  zoomTo,
} from "../state/actions";
import {
  beginGesture,
  cancelGesture,
  edit,
  endGesture,
  finishEditing,
  get,
  select,
  set,
  setTool,
  startEditing,
  type Tool,
} from "../state/store";
import { snapBox, snapPoint, snapTargets, takeLines } from "./snap";

export interface PointerInfo {
  p: Pt;
  s: Pt;
  shift: boolean;
  alt: boolean;
  mod: boolean;
  clicks: number;
}
export interface Drag {
  move(e: PointerInfo): void;
  up(e: PointerInfo, moved: boolean): void;
}

export const toDoc = (s: Pt): Pt => {
  const v = get().view;
  return { x: (s.x - v.x) / v.z, y: (s.y - v.y) / v.z };
};
export const toScreen = (p: Pt): Pt => {
  const v = get().view;
  return { x: p.x * v.z + v.x, y: p.y * v.z + v.y };
};
const px = (n: number) => n / get().view.z;

// ---- hit testing: the webview already knows what was painted where ----
let surface: SVGSVGElement | null = null;
export const setSurface = (el: SVGSVGElement | null) => {
  surface = el;
};
const RING: Pt[] = [
  { x: 0, y: 0 },
  ...[2, 4].flatMap((r) =>
    [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
      x: r * Math.cos((i * Math.PI) / 4),
      y: r * Math.sin((i * Math.PI) / 4),
    })),
  ),
];
/** The id of the topmost leaf under a screen point, allowing a few pixels of slack for thin lines. */
export const hit = (s: Pt): string | null => {
  if (!surface) return null;
  const r = surface.getBoundingClientRect();
  for (const o of RING) {
    const el = document
      .elementFromPoint(r.left + s.x + o.x, r.top + s.y + o.y)
      ?.closest("[data-id]");
    if (el && surface.contains(el)) return el.getAttribute("data-id");
  }
  return null;
};
/** What a click on a leaf selects: the leaf's outermost group within the open scope. */
export const resolve = (leaf: string, deep: boolean): { id: string; scope: string | null } => {
  const { doc, scope } = get(),
    chain = chainOf(doc, leaf).map((n) => n.id);
  if (deep) return { id: leaf, scope };
  const at = scope ? chain.indexOf(scope) : -1;
  return at >= 0 ? { id: chain[at + 1] ?? leaf, scope } : { id: chain[1] ?? leaf, scope: null };
};

// ---- the selection frame ----
export const HANDLES: [number, number][] = [
  [0, 0],
  [0.5, 0],
  [1, 0],
  [1, 0.5],
  [1, 1],
  [0.5, 1],
  [0, 1],
  [0, 0.5],
];
export const framePoint = (f: Frame, hx: number, hy: number): Pt =>
  apply(f.f, { x: f.box.x + hx * f.box.w, y: f.box.y + hy * f.box.h });
export const visibleHandles = (f: Frame): [number, number][] => {
  const { z } = get().view,
    w = f.box.w * z,
    h = f.box.h * z;
  // A straight line has no width or no height, so it only gets handles at its two ends.
  if (w <= 1)
    return [
      [0, 0],
      [0, 1],
    ];
  if (h <= 1)
    return [
      [0, 0],
      [1, 0],
    ];
  return HANDLES.filter(([x, y]) => (x !== 0.5 || w > 30) && (y !== 0.5 || h > 30));
};
const selection = () => pick(get().doc, get().sel);
const movableSelection = () => selection().filter((n) => !n.locked);

type Grip = { kind: "scale"; h: [number, number] } | { kind: "rotate" } | { kind: "inside" };
const gripAt = (s: Pt): { grip: Grip; frame: Frame } | null => {
  const frame = frameOf(movableSelection());
  if (!frame) return null;
  for (const h of visibleHandles(frame))
    if (dist(toScreen(framePoint(frame, ...h)), s) < 8)
      return { grip: { kind: "scale", h }, frame };
  const q = apply(invert(frame.f), toDoc(s)),
    b = frame.box,
    m = px(3);
  if (q.x > b.x - m && q.x < b.x + b.w + m && q.y > b.y - m && q.y < b.y + b.h + m)
    return { grip: { kind: "inside" }, frame };
  for (const h of HANDLES)
    if (h[0] !== 0.5 && h[1] !== 0.5 && dist(toScreen(framePoint(frame, ...h)), s) < 24)
      return { grip: { kind: "rotate" }, frame };
  return null;
};
const RESIZE = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];
const gripCursor = (f: Frame, [x, y]: [number, number]) => {
  const a = apply(f.f, { x: x - 0.5, y: y - 0.5 }),
    o = apply(f.f, { x: 0, y: 0 });
  return RESIZE[((Math.round(Math.atan2(a.y - o.y, a.x - o.x) / (Math.PI / 4)) % 4) + 4) % 4];
};

const fmt = (v: number) => String(+v.toFixed(1));
const done = () => {
  set({ snapLines: [], readout: null, marquee: null });
  endGesture();
};
const live = (from: Doc, ids: string[], t: Matrix) =>
  edit(() => mapNodes(from, ids, (n) => transformNode(n, t)));

const dragMove = (e0: PointerInfo, onClick: () => void): Drag => {
  let from = get().doc,
    ids = movableSelection().map((n) => n.id),
    box: Box | null = null;
  let targets = snapTargets(from, ids),
    started = false;
  return {
    move(e) {
      if (!started) {
        started = true;
        beginGesture();
        if (e0.alt) {
          const copies = new Map(
            pick(from, ids)
              .filter((n) => chainOf(from, n.id).length > 1)
              .map((n) => [n.id, cloneFresh(n)]),
          );
          from = mapNodes(from, copies.keys(), (n) => [n, copies.get(n.id)!]);
          ids = [...copies.values()].map((n) => n.id);
          edit(() => from, { sel: ids });
          targets = snapTargets(from, ids);
        }
        box = boundsOfAll(pick(from, ids));
      }
      if (!box) return;
      let dx = e.p.x - e0.p.x,
        dy = e.p.y - e0.p.y;
      if (e.shift) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const lockX = e.shift && !dx,
        lockY = e.shift && !dy;
      const r = e.mod
        ? { dx: 0, dy: 0, lines: [] }
        : snapBox({ ...box, x: box.x + dx, y: box.y + dy }, targets);
      if (!lockX) dx += r.dx;
      if (!lockY) dy += r.dy;
      live(from, ids, translate(dx, dy));
      set({
        snapLines: r.lines.filter((l) => !(l.axis === "x" ? lockX : lockY)),
        readout: `${fmt(dx)}, ${fmt(dy)}`,
      });
    },
    up(_, moved) {
      if (!moved) onClick();
      done();
    },
  };
};
const dragScale = (frame: Frame, [hx, hy]: [number, number]): Drag => {
  const from = get().doc,
    ids = movableSelection().map((n) => n.id),
    inv = invert(frame.f),
    b = frame.box;
  const targets = snapTargets(from, ids);
  beginGesture();
  return {
    move(e) {
      // Snapping only makes sense for a box that is not rotated.
      const straight = Math.abs(frame.f[1]) < 1e-9;
      const q = apply(inv, straight && !e.mod ? snapPoint(e.p, targets) : e.p);
      const a = e.alt ? center(b) : { x: b.x + (1 - hx) * b.w, y: b.y + (1 - hy) * b.h };
      const h = { x: b.x + hx * b.w, y: b.y + hy * b.h };
      const ratio = (to: number, anchor: number, handle: number) => {
        if (Math.abs(handle - anchor) < 1e-6) return 1;
        const k = (to - anchor) / (handle - anchor);
        return Math.abs(k) < 1e-3 ? (k < 0 ? -1e-3 : 1e-3) : k;
      };
      let sx = hx === 0.5 ? 1 : ratio(q.x, a.x, h.x),
        sy = hy === 0.5 ? 1 : ratio(q.y, a.y, h.y);
      if (e.shift) {
        const k =
          hx === 0.5
            ? Math.abs(sy)
            : hy === 0.5
              ? Math.abs(sx)
              : Math.max(Math.abs(sx), Math.abs(sy));
        sx = k * Math.sign(sx);
        sy = k * Math.sign(sy);
      }
      live(from, ids, mul(frame.f, mul(about(scale(sx, sy), a), inv)));
      set({
        readout: `${fmt(b.w * Math.abs(sx))} × ${fmt(b.h * Math.abs(sy))}`,
        snapLines: straight && !e.shift ? takeLines() : [],
      });
    },
    up: done,
  };
};
const dragRotate = (e0: PointerInfo): Drag => {
  const from = get().doc,
    ns = movableSelection(),
    ids = ns.map((n) => n.id),
    frame = frameOf(ns)!;
  const c = apply(frame.f, center(frame.box)),
    a0 = Math.atan2(e0.p.y - c.y, e0.p.x - c.x);
  beginGesture();
  return {
    move(e) {
      let deg = ((Math.atan2(e.p.y - c.y, e.p.x - c.x) - a0) * 180) / Math.PI;
      if (e.shift) deg = Math.round(deg / 15) * 15;
      deg = ((((deg + 180) % 360) + 360) % 360) - 180;
      live(from, ids, about(rotate(deg), c));
      set({ readout: `${fmt(deg)}°` });
    },
    up: done,
  };
};
const boxBetween = (a: Pt, b: Pt): Box => boxOf([a, b])!;
const dragMarquee = (e0: PointerInfo, pickIn: (b: Box) => void, onClick: () => void): Drag => ({
  move(e) {
    set({ marquee: { a: e0.p, b: e.p } });
    pickIn(boxBetween(e0.p, e.p));
  },
  up(_, moved) {
    set({ marquee: null });
    if (!moved) onClick();
  },
});
const candidates = (): Node[] => {
  const s = get(),
    scope = s.scope ? find(s.doc, s.scope) : null;
  const list =
    scope?.type === "group"
      ? scope.children
      : s.doc.layers.filter((l) => l.visible && !l.locked).flatMap((l) => l.children);
  return list.filter((n) => n.visible && !n.locked);
};
const marqueeObjects = (e: PointerInfo) => {
  const before = e.shift ? get().sel : [];
  return dragMarquee(
    e,
    (b) => {
      const ids = candidates()
        .filter((n) => {
          const x = boundsOf(n);
          return x && intersects(x, b);
        })
        .map((n) => n.id);
      select([...new Set([...before, ...ids])]);
    },
    () => {
      if (!e.shift) {
        select([]);
        set({ scope: null });
      }
    },
  );
};

// ---- select ----
const selectDown = (e: PointerInfo): Drag | null => {
  const g = e.shift || e.mod ? null : gripAt(e.s),
    leaf = hit(e.s);
  // Holding shift or ctrl on a handle still resizes, since shift keeps proportions.
  const forced = g ?? gripAt(e.s);
  if (forced && forced.grip.kind === "scale" && e.clicks < 2)
    return dragScale(forced.frame, forced.grip.h);
  if (forced && forced.grip.kind === "rotate" && !leaf) return dragRotate(e);
  if (leaf) {
    const r = resolve(leaf, e.mod),
      { sel } = get();
    if (e.clicks >= 2) {
      enter(leaf);
      return null;
    }
    if (r.scope !== get().scope) set({ scope: r.scope });
    if (e.shift) {
      const on = sel.includes(r.id);
      if (on) return dragMove(e, () => select(get().sel.filter((x) => x !== r.id)));
      select([...sel, r.id]);
      return dragMove(e, () => {});
    }
    if (!sel.includes(r.id) || e.mod) select([r.id]);
    return dragMove(e, () => select([r.id]));
  }
  if (g?.grip.kind === "inside") return dragMove(e, () => select([]));
  return marqueeObjects(e);
};
/** Double click: step into a group, edit text, or edit a shape's anchors. */
const enter = (leaf: string) => {
  const { scope, doc } = get(),
    r = resolve(leaf, false),
    n = find(doc, r.id);
  if (!n) return;
  if (n.type === "group") {
    set({ scope: n.id });
    select([resolve(leaf, false).id]);
  } else if (n.type === "text") startEditing(n.id);
  else if (isShape(n)) {
    setTool("nodes");
    select([n.id]);
    set({ scope });
  }
};
const selectHover = (e: PointerInfo) => {
  const g = gripAt(e.s);
  if (g?.grip.kind === "scale") {
    hover(null);
    return gripCursor(g.frame, g.grip.h);
  }
  const leaf = hit(e.s);
  if (g?.grip.kind === "rotate" && !leaf) {
    hover(null);
    return "alias";
  }
  hover(leaf && resolve(leaf, e.mod).id);
  return leaf || g ? "move" : "default";
};
const hover = (id: string | null) => {
  if (get().hover !== id) set({ hover: id });
};

// ---- anchors ----
export const editableShapes = () => selection().flatMap(leaves).filter(isShape);
/** Handles are shown for selected anchors and their neighbours. */
export const shownHandles = (
  id: string,
  subs: Sub[],
): { si: number; i: number; side: "hi" | "ho"; p: Pt; a: Anchor }[] => {
  const on = new Set(get().anchors);
  return subs.flatMap((s, si) =>
    s.nodes.flatMap((a, i) => {
      const len = s.nodes.length,
        wrap = (k: number) => (s.closed ? (k + len) % len : k);
      const sel = (k: number) => on.has(anchorKey(id, si, wrap(k)));
      const out = [];
      if (a.hi && (sel(i) || sel(i - 1))) out.push({ si, i, side: "hi" as const, p: a.hi, a });
      if (a.ho && (sel(i) || sel(i + 1))) out.push({ si, i, side: "ho" as const, p: a.ho, a });
      return out;
    }),
  );
};
const anchorAt = (s: Pt) => {
  for (const n of editableShapes().reverse()) {
    let best: { key: string; id: string; d: number; a: Anchor } | null = null;
    subsOf(n).forEach((sub, si) => {
      sub.nodes.forEach((a, i) => {
        const d = dist(toScreen(a), s);
        if (d < 7 && (!best || d < best.d)) best = { key: anchorKey(n.id, si, i), id: n.id, d, a };
      });
    });
    if (best) return best as { key: string; id: string; d: number; a: Anchor };
  }
  return null;
};
const handleAt = (s: Pt) => {
  for (const n of editableShapes())
    for (const h of shownHandles(n.id, subsOf(n)))
      if (dist(toScreen(h.p), s) < 6) return { id: n.id, ...h };
  return null;
};
const segmentAt = (p: Pt) => {
  for (const n of editableShapes().reverse()) {
    const near = nearestOn(subsOf(n), p);
    if (near && near.d < px(5)) return { id: n.id, near, n };
  }
  return null;
};
const nodesDown = (e: PointerInfo): Drag | null => {
  const from = get().doc,
    h = handleAt(e.s),
    a = anchorAt(e.s);
  if (h && !(a && a.d < dist(toScreen(h.p), e.s))) {
    beginGesture();
    return {
      move(ev) {
        const p = ev.shift ? constrain(h.a, ev.p) : ev.p;
        edit(() =>
          editPath(from, h.id, (subs) =>
            subs.map((s, si) =>
              si !== h.si
                ? s
                : {
                    ...s,
                    nodes: s.nodes.map((n, i) => (i !== h.i ? n : setHandle(n, h.side, p, ev.alt))),
                  },
            ),
          ),
        );
      },
      up(ev, moved) {
        if (!moved && ev.alt)
          edit(() =>
            editPath(from, h.id, (subs) =>
              subs.map((s, si) =>
                si !== h.si
                  ? s
                  : {
                      ...s,
                      nodes: s.nodes.map((n, i) =>
                        i !== h.i ? n : { ...n, [h.side]: null, smooth: false },
                      ),
                    },
              ),
            ),
          );
        done();
      },
    };
  }
  if (a) {
    if (e.alt) {
      set({ anchors: [a.key] });
      setAnchorKind(a.a.hi || a.a.ho ? "corner" : "smooth");
      return null;
    }
    const on = get().anchors.includes(a.key);
    if (e.shift)
      set({ anchors: on ? get().anchors.filter((k) => k !== a.key) : [...get().anchors, a.key] });
    else if (!on) set({ anchors: [a.key] });
    return dragAnchors(from, a.a, e.shift ? null : a.key);
  }
  const seg = segmentAt(e.p);
  if (seg) {
    const { sub, seg: k, t } = seg.near;
    if (e.clicks >= 2) {
      edit(
        (d) =>
          editPath(d, seg.id, (subs) =>
            subs.map((s, i) => (i === sub ? insertAnchor(s, k, t) : s)),
          ),
        { anchors: [anchorKey(seg.id, sub, segments(subsOf(seg.n)[sub])[k][0] + 1)] },
      );
      return null;
    }
    const [i, j] = segments(subsOf(seg.n)[sub])[k],
      keys = [anchorKey(seg.id, sub, i), anchorKey(seg.id, sub, j)];
    set({ anchors: e.shift ? [...new Set([...get().anchors, ...keys])] : keys });
    return dragAnchors(from, e.p, null);
  }
  const leaf = hit(e.s);
  if (leaf) {
    if (e.clicks >= 2 && find(from, leaf)?.type === "text") {
      startEditing(leaf);
      return null;
    }
    select(e.shift ? [...new Set([...get().sel, leaf])] : [leaf]);
    return dragMove(e, () => {});
  }
  if (!get().sel.length) return marqueeObjects(e);
  const before = e.shift ? get().anchors : [];
  return dragMarquee(
    e,
    (b) => {
      const keys = editableShapes().flatMap((n) =>
        subsOf(n).flatMap((s, si) =>
          s.nodes.flatMap((p, i) =>
            intersects({ x: p.x, y: p.y, w: 0, h: 0 }, b) ? [anchorKey(n.id, si, i)] : [],
          ),
        ),
      );
      set({ anchors: [...new Set([...before, ...keys])] });
    },
    () => {
      if (get().anchors.length) set({ anchors: [] });
      else select([]);
    },
  );
};
const dragAnchors = (from: Doc, origin: Pt, only: string | null): Drag => {
  const start = { x: origin.x, y: origin.y },
    keys = get().anchors;
  const targets = snapTargets(from, [...new Set(keys.map((k) => parseAnchor(k).id))]);
  beginGesture();
  return {
    move(e) {
      let p = e.shift ? constrain(start, e.p) : e.p;
      if (!e.shift && !e.mod) p = snapPoint(p, targets);
      moveAnchors(from, keys, p.x - start.x, p.y - start.y);
      set({ snapLines: e.shift || e.mod ? [] : takeLines(), readout: `${fmt(p.x)}, ${fmt(p.y)}` });
    },
    up(_, moved) {
      if (!moved && only) set({ anchors: [only] });
      done();
    },
  };
};
const setHandle = (n: Anchor, side: "hi" | "ho", p: Pt, breakIt: boolean): Anchor => {
  const other = side === "hi" ? "ho" : "hi",
    o = n[other];
  if (breakIt || !n.smooth || !o) return { ...n, [side]: p, smooth: n.smooth && !breakIt };
  // Smooth anchors keep their handles in line, each with its own length.
  const l = dist(p, n),
    len = dist(o, n);
  return l < 1e-6
    ? n
    : {
        ...n,
        [side]: p,
        [other]: { x: n.x - ((p.x - n.x) / l) * len, y: n.y - ((p.y - n.y) / l) * len },
      };
};
/** Keeps a point on the nearest 45 degree line from another. */
const constrain = (from: Pt, p: Pt): Pt => {
  const step = Math.PI / 4,
    a = Math.round(Math.atan2(p.y - from.y, p.x - from.x) / step) * step;
  const l = (p.x - from.x) * Math.cos(a) + (p.y - from.y) * Math.sin(a);
  return { x: from.x + Math.cos(a) * l, y: from.y + Math.sin(a) * l };
};

// ---- pen ----
const penSub = (): Sub | null => {
  const { pen, doc } = get(),
    n = pen && find(doc, pen.id);
  return n?.type === "path" ? (n.subs[pen!.sub] ?? null) : null;
};
export const newPath = (name: string, subs: Sub[]): PathNode => ({
  ...base(name),
  type: "path",
  subs,
  rule: "nonzero",
  rot: 0,
  style: get().style,
});
const penDown = (e: PointerInfo): Drag | null => {
  let sub = penSub();
  if (!sub) {
    // Pick up an open path where it ends.
    for (const n of editableShapes()) {
      if (n.type !== "path") continue;
      const si = n.subs.findIndex(
        (s) =>
          !s.closed &&
          [s.nodes[0], s.nodes[s.nodes.length - 1]].some((a) => dist(toScreen(a), e.s) < 8),
      );
      if (si < 0) continue;
      if (dist(toScreen(n.subs[si].nodes[0]), e.s) < 8)
        edit((d) =>
          editPath(d, n.id, (subs) => subs.map((s, i) => (i === si ? reverseSub(s) : s))),
        );
      set({ pen: { id: n.id, sub: si } });
      return null;
    }
  }
  sub = penSub();
  const pen = get().pen;
  const targets = snapTargets(get().doc, pen ? [pen.id] : []);
  const at = (ev: PointerInfo, from?: Pt) =>
    ev.shift && from ? constrain(from, ev.p) : ev.mod ? ev.p : snapPoint(ev.p, targets);
  beginGesture();
  let index: number,
    id: string,
    si: number,
    closing = false;
  if (!sub || !pen) {
    const parent = targetParent();
    if (!parent) {
      endGesture();
      return null;
    }
    const p = at(e),
      n = newPath("Path", [{ closed: false, nodes: [corner(p.x, p.y)] }]);
    edit((d) => insert(d, parent, [n]), { sel: [n.id], pen: { id: n.id, sub: 0 } });
    id = n.id;
    si = 0;
    index = 0;
  } else {
    id = pen.id;
    si = pen.sub;
    const last = sub.nodes[sub.nodes.length - 1];
    if (sub.nodes.length > 1 && dist(toScreen(sub.nodes[0]), e.s) < 8) {
      closing = true;
      index = 0;
      editSub(id, si, (s) => ({ ...s, closed: true }));
    } else if (dist(toScreen(last), e.s) < 8) {
      // Clicking the last anchor again pulls its outgoing handle in, for a corner after a curve.
      editSub(id, si, (s) => ({
        ...s,
        nodes: s.nodes.map((n, i) =>
          i === s.nodes.length - 1 ? { ...n, ho: null, smooth: false } : n,
        ),
      }));
      index = sub.nodes.length - 1;
    } else {
      const p = at(e, last);
      index = sub.nodes.length;
      editSub(id, si, (s) => ({ ...s, nodes: [...s.nodes, corner(p.x, p.y)] }));
    }
  }
  set({ penHover: null, snapLines: [] });
  return {
    move(ev) {
      editSub(id, si, (s) => ({
        ...s,
        nodes: s.nodes.map((n, i) => {
          if (i !== index) return n;
          const p = ev.shift ? constrain(n, ev.p) : ev.p,
            back = { x: 2 * n.x - p.x, y: 2 * n.y - p.y };
          return ev.alt
            ? { ...n, [closing ? "hi" : "ho"]: closing ? back : p, smooth: false }
            : { ...n, ho: p, hi: back, smooth: true };
        }),
      }));
    },
    up() {
      if (closing) set({ pen: null });
      done();
    },
  };
};
const editSub = (id: string, si: number, fn: (s: Sub) => Sub) =>
  edit((d) => editPath(d, id, (subs) => subs.map((s, i) => (i === si ? fn(s) : s))));
export const finishPen = () => {
  const { pen, doc } = get(),
    n = pen && find(doc, pen.id);
  set({ pen: null, penHover: null });
  // A lone anchor draws nothing, so it is taken out again.
  if (n?.type === "path" && n.subs.every((s) => s.nodes.length < 2))
    edit((d) => mapNodes(d, [n.id], () => null), { sel: [] });
};
const penHoverAt = (e: PointerInfo) => {
  const sub = penSub(),
    last = sub?.nodes.at(-1);
  set({ penHover: last ? (e.shift ? constrain(last, e.p) : e.p) : null });
  return sub && sub.nodes.length > 1 && dist(toScreen(sub.nodes[0]), e.s) < 8
    ? "pointer"
    : "crosshair";
};

// ---- drawing ----
/** Adds a node on the first real movement and rebuilds it on each one after. */
const dragCreate = (make: (e: PointerInfo) => Node, click: () => Node | null): Drag | null => {
  const parent = targetParent();
  if (!parent) return null;
  const from = get().doc;
  let id: string | null = null;
  const put = (n: Node) => {
    beginGesture();
    if (id) n = { ...n, id };
    else id = n.id;
    edit(() => insert(from, parent, [n]), { sel: [n.id], anchors: [] });
  };
  return {
    move: (e) => put(make(e)),
    up(_, moved) {
      if (!moved) {
        const n = click();
        if (n) put(n);
      }
      done();
    },
  };
};
const boxDown = (tool: Tool) => (e0: PointerInfo) => {
  const targets = snapTargets(get().doc),
    a = e0.mod ? e0.p : snapPoint(e0.p, targets);
  const shape = (b: Box): Node => {
    const s = get(),
      box = {
        m: translate(b.x, b.y),
        w: Math.max(b.w, 0.01),
        h: Math.max(b.h, 0.01),
        style: s.style,
      };
    if (tool === "rect") return { ...base("Rectangle"), type: "rect", radius: 0, ...box };
    if (tool === "ellipse") return { ...base("Ellipse"), type: "ellipse", ...box };
    return tool === "star"
      ? { ...base("Star"), type: "star", points: s.starPoints, inner: 0.45, ...box }
      : { ...base("Polygon"), type: "star", points: s.polygonSides, inner: 1, ...box };
  };
  return dragCreate(
    (e) => {
      const p = e.mod ? e.p : snapPoint(e.p, targets);
      let dx = p.x - a.x,
        dy = p.y - a.y;
      if (e.shift) {
        const m = Math.max(Math.abs(dx), Math.abs(dy));
        dx = m * (Math.sign(dx) || 1);
        dy = m * (Math.sign(dy) || 1);
      }
      const b = boxBetween(e.alt ? { x: a.x - dx, y: a.y - dy } : a, { x: a.x + dx, y: a.y + dy });
      set({ readout: `${fmt(b.w)} × ${fmt(b.h)}`, snapLines: takeLines() });
      return shape(b);
    },
    () => shape({ x: a.x - 50, y: a.y - 50, w: 100, h: 100 }),
  );
};
const lineStyle = () => {
  const { style } = get();
  return {
    ...style,
    fill: NONE,
    stroke: style.stroke.type === "none" ? solid("#23303a") : style.stroke,
    strokeWidth: style.strokeWidth || 1,
  };
};
const lineDown = (e0: PointerInfo) => {
  const targets = snapTargets(get().doc),
    a = e0.mod ? e0.p : snapPoint(e0.p, targets);
  return dragCreate(
    (e) => {
      const p = e.shift ? constrain(a, e.p) : e.mod ? e.p : snapPoint(e.p, targets),
        s = e.alt ? { x: 2 * a.x - p.x, y: 2 * a.y - p.y } : a;
      set({
        readout: `${fmt(dist(s, p))} at ${fmt((-Math.atan2(p.y - s.y, p.x - s.x) * 180) / Math.PI)}°`,
        snapLines: e.shift ? [] : takeLines(),
      });
      return {
        ...newPath("Line", [{ closed: false, nodes: [corner(s.x, s.y), corner(p.x, p.y)] }]),
        style: lineStyle(),
      };
    },
    () => null,
  );
};
const pencilDown = (e0: PointerInfo) => {
  const pts = [e0.p],
    style = lineStyle();
  const raw = (): Node => ({
    ...newPath("Sketch", [{ closed: false, nodes: pts.map((p) => corner(p.x, p.y)) }]),
    style,
  });
  const drag = dragCreate(
    (e) => {
      if (dist(e.p, pts[pts.length - 1]) > px(1)) pts.push(e.p);
      return raw();
    },
    () => null,
  );
  return (
    drag && {
      move: drag.move,
      up(e: PointerInfo, moved: boolean) {
        const id = get().sel[0];
        if (moved && pts.length > 2) {
          const reach = boxOf(pts)!,
            closed =
              dist(pts[0], pts[pts.length - 1]) < px(10) && Math.max(reach.w, reach.h) > px(30);
          const sub = fitCurve(closed ? pts.slice(0, -1) : pts, px(2), closed);
          edit((d) =>
            mapNodes(
              d,
              [id],
              (n) =>
                ({
                  ...n,
                  subs: [sub],
                  style: closed ? { ...style, fill: get().style.fill } : style,
                }) as Node,
            ),
          );
        }
        drag.up(e, moved);
      },
    }
  );
};
export const TEXT_DEFAULTS = {
  font: "sans-serif",
  size: 48,
  weight: 400,
  italic: false,
  align: "left" as const,
  leading: 1.25,
  tracking: 0,
};
let lastText: Partial<TextNode> = {};
export const rememberText = (t: Partial<TextNode>) => {
  lastText = { ...lastText, ...t };
};
const textDown = (e: PointerInfo) => {
  if (get().editing) {
    finishEditing();
    return null;
  }
  const leaf = hit(e.s);
  if (leaf && find(get().doc, leaf)?.type === "text") {
    startEditing(leaf);
    return null;
  }
  const parent = targetParent();
  if (!parent) return null;
  const { style } = get(),
    fill = style.fill.type === "none" ? solid("#23303a") : style.fill;
  const n: TextNode = {
    ...base("Text"),
    ...TEXT_DEFAULTS,
    ...lastText,
    type: "text",
    text: "",
    m: translate(e.p.x, e.p.y),
    style: { ...style, fill, stroke: NONE },
  };
  n.m = translate(e.p.x, e.p.y - layoutText(n).baseline);
  beginGesture();
  edit((d) => insert(d, parent, [n]));
  startEditingFresh(n.id);
  return null;
};
/** Keeps the gesture that added the node open, so adding and typing undo together. */
const startEditingFresh = (id: string) => set({ editing: id, sel: [id], anchors: [] });

// ---- color ----
/** A gradient's end points in document space. */
export const gradientLine = (
  n: Leaf,
  kind: "fill" | "stroke" = "fill",
): { g: Gradient; a: Pt; b: Pt } | null => {
  if (!isStyled(n)) return null;
  const g = n.style[kind];
  if (g.type !== "linear" && g.type !== "radial") return null;
  const b = paintBox(n),
    at = (p: Pt) => {
      const q = { x: b.x + p.x * b.w, y: b.y + p.y * b.h };
      return n.type === "text" ? apply(n.m, q) : q;
    };
  return { g, a: at(g.from), b: at(g.to) };
};
const gradientDown = (e0: PointerInfo): Drag | null => {
  if (!get().sel.length) {
    const leaf = hit(e0.s);
    if (leaf) select([resolve(leaf, false).id]);
  }
  const ns = selection().flatMap(leaves).filter(isStyled);
  if (!ns.length) return null;
  const from = get().doc,
    line = gradientLine(ns[0]);
  let start = e0.p,
    fixed: "a" | "b" | null = null;
  if (line && dist(toScreen(line.a), e0.s) < 9) {
    fixed = "b";
    start = line.b;
  } else if (line && dist(toScreen(line.b), e0.s) < 9) {
    fixed = "a";
    start = line.a;
  }
  beginGesture();
  return {
    move(e) {
      const end = e.shift ? constrain(start, e.p) : e.p,
        [a, b] = fixed === "b" ? [end, start] : [start, end];
      edit(() =>
        mapNodes(
          from,
          ns.map((n) => n.id),
          (n) => {
            if (!isStyled(n)) return n;
            const box = paintBox(n),
              f = n.style.fill;
            const rel = (p: Pt) => {
              const q = n.type === "text" ? apply(invert(n.m), p) : p;
              return { x: (q.x - box.x) / (box.w || 1), y: (q.y - box.y) / (box.h || 1) };
            };
            const old = f.type === "linear" || f.type === "radial" ? f : null,
              color = f.type === "solid" ? f.color : "#1fae8f";
            const stops = old?.stops ?? [
              { offset: 0, color, alpha: 1 },
              { offset: 1, color: "#ffffff", alpha: 1 },
            ];
            return {
              ...n,
              style: {
                ...n.style,
                fill: { type: old?.type ?? "linear", from: rel(a), to: rel(b), stops },
              },
            };
          },
        ),
      );
    },
    up: done,
  };
};
const pickerDown = (e: PointerInfo) => {
  const leaf = hit(e.s),
    n = leaf && find(get().doc, leaf);
  if (n && isStyled(n)) setStyle(n.style);
  return null;
};

// ---- view ----
export const dragPan = (e0: PointerInfo): Drag => {
  const v = get().view;
  return {
    move: (e) => set({ view: { ...v, x: v.x + e.s.x - e0.s.x, y: v.y + e.s.y - e0.s.y } }),
    up() {},
  };
};
const zoomDown = (e0: PointerInfo): Drag => ({
  move: (e) => set({ marquee: { a: e0.p, b: toDoc(e.s) } }),
  up(e, moved) {
    set({ marquee: null });
    if (moved) zoomTo(boxBetween(e0.p, toDoc(e.s)), 0);
    else zoomAt(get().view.z * (e.alt ? 0.5 : 2), e.s);
  },
});

const cross = () => "crosshair";
export const TOOLS: Record<
  Tool,
  { down(e: PointerInfo): Drag | null; hover(e: PointerInfo): string }
> = {
  select: { down: selectDown, hover: selectHover },
  nodes: {
    down: nodesDown,
    hover(e) {
      if (handleAt(e.s) || anchorAt(e.s)) {
        hover(null);
        return "pointer";
      }
      hover(hit(e.s));
      return segmentAt(e.p) ? "pointer" : "default";
    },
  },
  pen: { down: penDown, hover: penHoverAt },
  pencil: { down: pencilDown, hover: cross },
  line: { down: lineDown, hover: cross },
  rect: { down: boxDown("rect"), hover: cross },
  ellipse: { down: boxDown("ellipse"), hover: cross },
  polygon: { down: boxDown("polygon"), hover: cross },
  star: { down: boxDown("star"), hover: cross },
  text: { down: textDown, hover: () => "text" },
  gradient: { down: gradientDown, hover: cross },
  picker: {
    down: pickerDown,
    hover(e) {
      hover(hit(e.s));
      return "crosshair";
    },
  },
  hand: { down: dragPan, hover: () => "grab" },
  zoom: { down: zoomDown, hover: (e) => (e.alt ? "zoom-out" : "zoom-in") },
};
/** Escape: stop the drag, then the pen, then leave groups, then clear the selection. */
export const stepBack = () => {
  const s = get();
  if (s.gesture && !s.editing) {
    cancelGesture();
    set({ snapLines: [], readout: null, marquee: null });
    return true;
  }
  if (s.pen) finishPen();
  else if (s.anchors.length) set({ anchors: [] });
  else if (s.scope) {
    const up = chainOf(s.doc, s.scope).at(-2);
    select([s.scope]);
    set({ scope: up && chainOf(s.doc, up.id).length > 1 ? up.id : null });
  } else if (s.tool !== "select") setTool("select");
  else select([]);
  return false;
};
export const outline = (n: Node): Pt[][] =>
  leaves(n)
    .filter((l) => !isShape(l))
    .map((l) => {
      const b =
        l.type === "text"
          ? layoutText(l).box
          : { x: 0, y: 0, w: (l as { w: number }).w, h: (l as { h: number }).h };
      return corners(b).map((p) => apply((l as { m: Matrix }).m, p));
    });
