import { flood } from "../core/fill";
import {
  apply,
  type Box,
  boundsOf,
  erase,
  inRing,
  invert,
  poseMatrix,
  ringArea,
  transformShape,
} from "../core/geom";
import {
  addDrawing,
  cloneShapes,
  makeArea,
  makeCell,
  makeLayer,
  restPose,
  uid,
} from "../core/make";
import {
  addKey,
  type Clip,
  copyCells,
  drawingFor,
  endOf,
  indexAt,
  insertDrawing,
  pasteCells,
  removeCells,
  reorder,
  repeatToEnd,
  reverse,
  setHold,
} from "../core/timeline";
import { viewAt } from "../core/tween";
import type {
  Cell,
  Drawing,
  Layer,
  Matrix,
  Paint,
  Pose,
  Project,
  Shape,
  Stroke,
  Tween,
} from "../core/types";
import { media } from "../engine/media";
import { Painter, stageMatrix } from "../engine/render";
import {
  clampFrame,
  edit,
  endGesture,
  get,
  layerOf,
  notify,
  type State,
  set,
  setPrefs,
  soundOf,
  trackOf,
} from "./store";

/* ---- What is being worked on ---- */

/** The layer to draw on, or a message about why that is not possible. */
function paper(): Layer | null {
  const s = get();
  const layer = layerOf(s.project, s.active);
  if (!layer) notify("Choose a drawing layer in the timeline first.");
  else if (layer.locked) notify(`${layer.name} is locked. Unlock it to draw on it.`);
  else if (!layer.visible) notify(`${layer.name} is hidden. Show it to draw on it.`);
  else return layer;
  return null;
}

/** True when the frame shows a drawing bent halfway into the next, which cannot be drawn on. */
const isMorph = (s: State, layer: Layer) => {
  const v = viewAt(s.project, layer, s.frame, false);
  return v.t > 0 && layer.cells[v.cell]?.tween?.kind === "morph";
};

/** Checks that the active layer can be drawn on. Turns a morphed in-between into a real drawing. */
export function readyToDraw(): Layer | null {
  const layer = paper();
  if (!layer) return null;
  if (isMorph(get(), layer)) keepInBetween();
  return layerOf(get().project, layer.id) ?? null;
}

/** The drawing on the active layer and where it sits on the stage. */
export function onPaper(s: State = get()): { drawing: Drawing | null; pose: Pose; m: Matrix } {
  const layer = layerOf(s.project, s.active);
  const v = layer && viewAt(s.project, layer, s.frame, false);
  const pose = v?.pose ?? restPose();
  return { drawing: v?.drawing ?? null, pose, m: poseMatrix(pose) };
}

/** Changes the shapes of the drawing under the pen. */
export function changeShapes(change: (shapes: Shape[]) => Shape[], merge?: string) {
  const { active, frame } = get();
  edit((p) => {
    const layer = layerOf(p, active);
    if (!layer) return;
    const d = drawingFor(p, layer, frame);
    const next = change(d.shapes);
    if (next !== d.shapes) d.shapes = next;
  }, merge);
}

/* ---- Drawing ---- */

export function addShapes(shapes: Shape[], behind = false, merge?: string) {
  changeShapes((old) => (behind ? [...shapes, ...old] : [...old, ...shapes]), merge);
}

export function eraseWith(stroke: Stroke) {
  const now = onPaper().drawing?.shapes;
  if (!now?.length) return;
  const next = erase(now, stroke);
  if (next.length === now.length && next.every((s, i) => s === now[i])) return;
  changeShapes(() => next);
}

let painter: Painter | null = null;

/** Fills the closed space around a point on the stage. */
export function fillAt(x: number, y: number) {
  const s = get();
  const p = s.project;
  const layer = layerOf(p, s.active);
  if (!layer || x < 0 || y < 0 || x >= p.width || y >= p.height) return;
  const scale = Math.min(2, 2400 / Math.max(p.width, p.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(p.width * scale);
  canvas.height = Math.round(p.height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const seen: Project = {
    ...p,
    camera: null,
    // See-through layers would blur the edges that the color has to stop at.
    layers: (s.fillSees === "all" ? p.layers : [layer]).map((l) => ({ ...l, alpha: 1 })),
  };
  painter ??= new Painter(media);
  painter.frame(ctx, seen, s.frame, stageMatrix(scale));
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const patch = flood(data, canvas.width, canvas.height, x * scale, y * scale, s.gap * scale);
  if (!patch?.rings.length) return;

  const { drawing, m } = onPaper(s);
  const back = invert(m);
  const rings = patch.rings.map((r) => {
    const out: number[] = [];
    for (let i = 0; i < r.length; i += 2) out.push(...apply(back, r[i] / scale, r[i + 1] / scale));
    return out;
  });
  const [px, py] = apply(back, x, y);
  const shapes = drawing?.shapes ?? [];
  const under = shapes.findLastIndex((o) => o.kind === "area" && insideRings(o.rings, px, py));
  const area = shapes[under];
  // Filling all of a color again changes that color. Filling part of it adds a new patch on top.
  if (area?.kind === "area") {
    const size = (r: number[][]) => Math.abs(r.reduce((n, ring) => n + ringArea(ring), 0));
    if (patch.size / scale ** 2 > 0.8 * size(area.rings) * Math.abs(m[0] * m[3] - m[1] * m[2])) {
      if (area.paint !== s.paint) changeShapes((o) => o.with(under, { ...area, paint: s.paint }));
      return;
    }
  }
  const made = makeArea(rings, s.paint);
  changeShapes((o) => o.toSpliced(under + 1, 0, made));
}

const insideRings = (rings: number[][], x: number, y: number) =>
  rings.filter((r) => inRing(r, x, y)).length % 2 === 1;

/* ---- Chosen shapes ---- */

export const chosenShapes = (s: State = get()): Shape[] =>
  s.shapes.length ? (onPaper(s).drawing?.shapes.filter((o) => s.shapes.includes(o.id)) ?? []) : [];

const eachChosen = (change: (s: Shape) => Shape, merge?: string) => {
  const ids = new Set(get().shapes);
  changeShapes((all) => all.map((s) => (ids.has(s.id) ? change(s) : s)), merge);
};

export function transformChosen(originals: Shape[], m: Matrix, merge: string) {
  const made = new Map(originals.map((s) => [s.id, transformShape(s, m)]));
  changeShapes((all) => all.map((s) => made.get(s.id) ?? s), merge);
}

export const nudgeChosen = (dx: number, dy: number) =>
  eachChosen((s) => transformShape(s, [1, 0, 0, 1, dx, dy]), "nudge");

/** Picks a color to draw with, and gives it to whatever is selected. */
export function usePaint(paint: Paint, merge?: string) {
  set({ paint });
  if (get().shapes.length) eachChosen((s) => (s.kind === "picture" ? s : { ...s, paint }), merge);
}

/** Makes the chosen lines thicker or thinner, measured at their widest. */
export function setThickness(size: number) {
  eachChosen((s) => {
    if (s.kind !== "stroke") return s;
    const k = size / widest([s]);
    return { ...s, pts: s.pts.map((v, i) => (i % 3 === 2 ? v * k : v)) };
  }, "thickness");
}
export const widest = (shapes: Shape[]) => {
  let w = 0;
  for (const s of shapes)
    if (s.kind === "stroke") for (let i = 2; i < s.pts.length; i += 3) w = Math.max(w, s.pts[i]);
  return w;
};

export function arrange(to: "front" | "back") {
  const ids = new Set(get().shapes);
  changeShapes((all) => {
    const mine = all.filter((s) => ids.has(s.id));
    const rest = all.filter((s) => !ids.has(s.id));
    return to === "front" ? [...rest, ...mine] : [...mine, ...rest];
  });
}

export const flipChosen = (axis: "x" | "y") => {
  const b = boundsOf(chosenShapes());
  if (!b) return;
  const m: Matrix = axis === "x" ? [-1, 0, 0, 1, b[0] + b[2], 0] : [1, 0, 0, -1, 0, b[1] + b[3]];
  eachChosen((s) => transformShape(s, m));
};

/* ---- Clipboard ---- */

let board: { shapes: Shape[] } | { clip: Clip } | null = null;

export function copy(cut = false) {
  const s = get();
  const shapes = chosenShapes(s);
  if (shapes.length) {
    board = { shapes: shapes.map((o) => transformShape(o, onPaper(s).m)) };
    if (cut) remove();
    return;
  }
  const t = trackOf(s.project, s.active);
  if (!t) return;
  const ids = chosenCells(s);
  if (!ids.size) return;
  board = { clip: copyCells(s.project, t, ids) };
  notify(ids.size === 1 ? "Copied 1 drawing." : `Copied ${ids.size} drawings.`);
  if (cut) edit((p) => withTrack(p, s.active, (u) => removeCells(p, u, ids)));
}

export function paste(linked = false) {
  if (!board) return;
  const s = get();
  if ("shapes" in board) {
    if (!readyToDraw()) return;
    const back = invert(onPaper().m);
    const made = cloneShapes(board.shapes).map((o) => transformShape(o, back));
    addShapes(made);
    set({ shapes: made.map((o) => o.id), tool: "select" });
    return;
  }
  const { clip } = board;
  const t = trackOf(s.project, s.active);
  if (!t) return;
  let ids: string[] = [];
  edit((p) =>
    withTrack(p, s.active, (u) => {
      ids = pasteCells(p, u, clip, s.frame, linked);
    }),
  );
  set({ cells: ids, shapes: [] });
}

export function duplicateShapes() {
  const made = cloneShapes(chosenShapes()).map((o) => transformShape(o, [1, 0, 0, 1, 20, 20]));
  if (!made.length) return;
  addShapes(made);
  set({ shapes: made.map((o) => o.id) });
}

/** Deletes the chosen shapes, or else the chosen drawings. */
export function remove() {
  const s = get();
  if (s.shapes.length) {
    const ids = new Set(s.shapes);
    changeShapes((all) => all.filter((o) => !ids.has(o.id)));
    set({ shapes: [] });
    return;
  }
  const t = trackOf(s.project, s.active);
  if (!t || !s.cells.length) return;
  edit((p) => withTrack(p, s.active, (u) => removeCells(p, u, new Set(s.cells))));
  set({ cells: [] });
}

/* ---- Cells ---- */

function withTrack(
  p: Project,
  id: string,
  run: (t: NonNullable<ReturnType<typeof trackOf>>) => void,
) {
  const t = trackOf(p, id);
  if (t) run(t);
}

/** The chosen cells, or the one under the playhead when none are chosen. */
export function chosenCells(s: State = get()): Set<string> {
  if (s.cells.length) return new Set(s.cells);
  const t = trackOf(s.project, s.active);
  const c = t?.cells[indexAt(t, s.frame)];
  return new Set(c ? [c.id] : []);
}
export function currentCell(s: State = get()): Cell | undefined {
  const t = trackOf(s.project, s.active);
  return t?.cells[indexAt(t, s.frame)];
}

/** Starts a new sheet: empty, a copy of the current one, or the current one shown again. */
export function newDrawing(kind: "blank" | "copy" | "link") {
  const s = get();
  const layer = layerOf(s.project, s.active);
  if (!layer) return notify("Choose a drawing layer in the timeline first.");
  if (layer.locked) return notify(`${layer.name} is locked.`);
  let at = s.frame;
  edit((p) =>
    withTrack(p, s.active, (t) => {
      at = insertDrawing(p, t, s.frame, s.hold, (from) => {
        if (kind === "link") return from?.drawing ?? null;
        const shapes = kind === "copy" && from?.drawing ? p.drawings[from.drawing].shapes : [];
        return addDrawing(p, cloneShapes(shapes)).id;
      });
    }),
  );
  set({ frame: at, cells: [], shapes: [] });
}

/** Stops showing the drawing from this frame on. */
export function clearFromHere() {
  const s = get();
  edit((p) =>
    withTrack(p, s.active, (t) => {
      const i = indexAt(t, s.frame);
      if (!t.cells[i]?.drawing) return;
      if (t.cells[i].at === s.frame) t.cells[i].drawing = null;
      else t.cells.splice(i + 1, 0, makeCell(s.frame, null));
    }),
  );
}

export function changeHold(by: number) {
  const s = get();
  const ids = chosenCells(s);
  edit((p) =>
    withTrack(p, s.active, (t) => {
      for (const id of ids) {
        const i = t.cells.findIndex((c) => c.id === id);
        setHold(p, t, id, Math.max(1, endOf(p, t, i) - t.cells[i].at + by));
      }
    }),
  );
}

/** Gives every chosen drawing the same number of frames. */
export function holdAll(frames: number) {
  const s = get();
  const ids = chosenCells(s);
  edit(
    (p) =>
      withTrack(p, s.active, (t) => {
        for (const id of ids) setHold(p, t, id, frames);
      }),
    "hold",
  );
}

export const moveCells = (dir: -1 | 1) => {
  const s = get();
  const ids = chosenCells(s);
  edit((p) => withTrack(p, s.active, (t) => reorder(p, t, ids, dir)));
  const t = trackOf(get().project, s.active);
  const first = t?.cells.find((c) => ids.has(c.id));
  set({ cells: [...ids], ...(first ? { frame: first.at } : {}) });
};

export const reverseCells = () => {
  const s = get();
  const ids = chosenCells(s);
  if (ids.size < 2) return notify("Select two or more drawings in the timeline to reverse them.");
  edit((p) => withTrack(p, s.active, (t) => reverse(p, t, ids)));
};

export const cycleCells = () => {
  const s = get();
  const ids = chosenCells(s);
  edit((p) => withTrack(p, s.active, (t) => repeatToEnd(p, t, ids)));
};

/** Gives a drawing that is shown in several places its own copy here. */
export function unlink() {
  const s = get();
  const id = currentCell(s)?.id;
  edit((p) =>
    withTrack(p, s.active, (t) => {
      const c = t.cells.find((o) => o.id === id);
      if (c?.drawing) c.drawing = addDrawing(p, cloneShapes(p.drawings[c.drawing].shapes)).id;
    }),
  );
}
export const isLinked = (p: Project, drawing: string) => {
  let n = 0;
  for (const l of p.layers) for (const c of l.cells) if (c.drawing === drawing) n++;
  return n > 1;
};

/* ---- Movement ---- */

/** The middle of what a cell shows, which its pose turns and scales around. */
function middle(p: Project, c: Cell): [number, number] {
  const b = c.drawing ? boundsOf(p.drawings[c.drawing].shapes) : null;
  return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : [p.width / 2, p.height / 2];
}
const isRest = (q: Pose) =>
  !q.x && !q.y && !q.rot && q.sx === 1 && q.sy === 1 && !q.px && !q.py && q.alpha === 1;

/**
 * Changes the pose at the playhead. Partway through a movement this adds a key there first.
 */
export function changePose(change: (pose: Pose) => Pose, merge?: string) {
  const { active, frame } = get();
  edit(
    (p) =>
      withTrack(p, active, (t) => {
        let c: Cell | undefined = t.cells[indexAt(t, frame)];
        if (!c) return;
        if (c.tween && c.at !== frame) c = addKey(p, t, frame) ?? c;
        if (isRest(c.pose)) [c.pose.px, c.pose.py] = middle(p, c);
        c.pose = change(c.pose);
      }),
    merge,
  );
}

/** The pose at the playhead, with its pivot in the middle when nobody has placed it yet. */
export function poseNow(s: State = get()): Pose | null {
  const t = trackOf(s.project, s.active);
  if (!t) return null;
  const v = viewAt(s.project, t, s.frame, false);
  const c = t.cells[v.cell];
  if (!c) return null;
  if (!isRest(v.pose)) return v.pose;
  const [px, py] = middle(s.project, c);
  return { ...v.pose, px, py };
}

/** Adds a key at the playhead, so the drawing can move from there. */
export function keyHere() {
  const s = get();
  edit((p) =>
    withTrack(p, s.active, (t) => {
      const c = addKey(p, t, s.frame);
      if (c && isRest(c.pose)) [c.pose.px, c.pose.py] = middle(p, c);
    }),
  );
}

/** Makes the app draw the frames between the chosen cells and the cells after them. */
export function setTween(change: Partial<Tween> | null) {
  const s = get();
  const ids = chosenCells(s);
  edit((p) =>
    withTrack(p, s.active, (t) => {
      t.cells.forEach((c, i) => {
        if (!ids.has(c.id)) return;
        c.tween = change && {
          ...(c.tween ?? { kind: "move", ease: "inout", step: 1 }),
          ...change,
        };
        const next = t.cells[i + 1];
        // Both ends turn around the same point, or the drawing would swim between them.
        if (change && next && next.drawing === c.drawing) {
          if (isRest(c.pose)) [c.pose.px, c.pose.py] = middle(p, c);
          if (isRest(next.pose)) [next.pose.px, next.pose.py] = [c.pose.px, c.pose.py];
        }
      });
    }),
  );
  const t = trackOf(get().project, s.active);
  const last = t?.cells.at(-1);
  if (change && last && ids.has(last.id))
    notify("In-betweens need a drawing or key to go to. Add one later on this layer.");
}

/** Turns the in-between at the playhead into a drawing of its own. */
function keepInBetween() {
  const s = get();
  edit((p) => {
    const layer = layerOf(p, s.active);
    if (!layer) return;
    const shown = viewAt(s.project, layerOf(s.project, s.active) as Layer, s.frame);
    const c = addKey(p, layer, s.frame);
    if (c && shown.drawing) c.drawing = addDrawing(p, cloneShapes(shown.drawing.shapes)).id;
  });
}

/** Replaces movement with separate drawings, so each one can be touched up. */
export function bake() {
  const s = get();
  const layer = layerOf(s.project, s.active);
  if (!layer) return;
  const ids = chosenCells(s);
  edit((p) => {
    const t = layerOf(p, s.active);
    if (!t) return;
    const made: Cell[] = [];
    layer.cells.forEach((c, i) => {
      const end = endOf(s.project, layer, i);
      if (!ids.has(c.id) || !c.tween || !layer.cells[i + 1]) return;
      for (let f = c.at + c.tween.step; f < end; f += c.tween.step) {
        const v = viewAt(s.project, layer, f);
        made.push(
          makeCell(f, v.drawing ? addDrawing(p, cloneShapes(v.drawing.shapes)).id : null, v.pose),
        );
      }
      t.cells[i].tween = null;
    });
    t.cells.push(...made);
    t.cells.sort((a, b) => a.at - b.at);
  });
}

/* ---- Layers ---- */

export function addLayer(fill?: (p: Project, l: Layer) => void, name?: string, merge?: string) {
  const s = get();
  const at = Math.max(
    0,
    s.project.layers.findIndex((l) => l.id === s.active),
  );
  const layer = makeLayer(name ?? `Layer ${s.project.layers.length + 1}`);
  edit((p) => {
    if (fill) fill(p, layer);
    else layer.cells.push(makeCell(0, addDrawing(p).id));
    p.layers.splice(at, 0, layer);
  }, merge);
  set({ active: layer.id, cells: [], shapes: [] });
}

export function patchLayer(id: string, patch: Partial<Layer>, merge?: string) {
  edit((p) => {
    const l = layerOf(p, id);
    if (l) Object.assign(l, patch);
  }, merge);
}

export function moveLayer(id: string, to: number) {
  edit((p) => {
    const from = p.layers.findIndex((l) => l.id === id);
    if (from < 0 || from === to || to < 0 || to >= p.layers.length) return;
    const [l] = p.layers.splice(from, 1);
    p.layers.splice(to, 0, l);
  });
}

export function duplicateLayer(id: string) {
  const copyId = uid();
  edit((p) => {
    const i = p.layers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const l = structuredClone({ ...get().project.layers[i] });
    const made = new Map<string, string>();
    for (const c of l.cells) {
      c.id = uid();
      if (!c.drawing) continue;
      if (!made.has(c.drawing))
        made.set(
          c.drawing,
          addDrawing(p, cloneShapes(get().project.drawings[c.drawing].shapes)).id,
        );
      c.drawing = made.get(c.drawing) as string;
    }
    p.layers.splice(i, 0, { ...l, id: copyId, name: `${l.name} copy` });
  });
  set({ active: copyId, cells: [], shapes: [] });
}

/** Deletes a layer, the camera or a sound. */
export function removeRow(id: string) {
  const p = get().project;
  if (layerOf(p, id) && p.layers.length === 1)
    return notify("An animation needs at least one drawing layer.");
  const i = p.layers.findIndex((l) => l.id === id);
  edit((d) => {
    d.layers = d.layers.filter((l) => l.id !== id);
    d.sounds = d.sounds.filter((s) => s.id !== id);
    if (d.camera?.id === id) d.camera = null;
  });
  const left = get().project.layers;
  set({ active: left[Math.min(Math.max(0, i), left.length - 1)].id, cells: [], shapes: [] });
}

export function addCamera() {
  const s = get();
  if (!s.project.camera)
    edit((p) => {
      const c = makeCell(0, null, restPose(p.width / 2, p.height / 2));
      p.camera = { id: uid(), on: true, cells: [c] };
    });
  set({ active: get().project.camera?.id ?? s.active, tool: "pose", cells: [], shapes: [] });
}

/* ---- Palette and project ---- */

export function addSwatch(color: string) {
  const id = uid();
  edit((p) => {
    p.swatches.push({ id, color });
  });
  set({ paint: `swatch:${id}` });
}
/** Changes a palette color, and with it everything painted in that color. */
export const recolorSwatch = (id: string, color: string) =>
  edit((p) => {
    const s = p.swatches.find((o) => o.id === id);
    if (s) s.color = color;
  }, `swatch ${id}`);

/** Removes a palette color. What was painted in it keeps its looks. */
export function removeSwatch(id: string) {
  const color = get().project.swatches.find((s) => s.id === id)?.color;
  if (!color) return;
  edit((p) => {
    p.swatches = p.swatches.filter((s) => s.id !== id);
    for (const d of Object.values(p.drawings))
      for (const s of d.shapes)
        if (s.kind !== "picture" && s.paint === `swatch:${id}`) s.paint = color;
  });
  if (get().paint === `swatch:${id}`) set({ paint: color });
}

/**
 * Makes the animation longer or shorter. Drawings past the end go away, so a drag passes the
 * project it started from as `base` and gets them back when it turns around.
 */
export function setLength(length: number, base = get().project) {
  edit((p) => {
    for (const t of [...p.layers, ...(p.camera ? [p.camera] : [])])
      t.cells = [...(trackOf(base, t.id)?.cells ?? t.cells)];
    p.range = base.range;
    p.length = Math.max(1, Math.round(length));
    for (const t of [...p.layers, ...(p.camera ? [p.camera] : [])])
      t.cells = t.cells.filter((c) => c.at < p.length);
    if (p.range)
      p.range = p.range[0] < p.length ? [p.range[0], Math.min(p.length, p.range[1])] : null;
  }, "length");
  clampFrame();
}

export function setRange(range: [number, number] | null) {
  edit((p) => {
    if (!range || (range[0] <= 0 && range[1] >= p.length)) p.range = null;
    else {
      const from = Math.min(p.length - 1, Math.max(0, range[0]));
      p.range = [from, Math.min(p.length, Math.max(from + 1, range[1]))];
    }
  }, "range");
}

export interface Settings {
  name: string;
  width: number;
  height: number;
  fps: number;
  background: string;
  keepSpeed: boolean;
}
export function applySettings(n: Settings) {
  edit((p) => {
    // Cells count frames, so a new frame rate changes the speed unless everything is moved.
    const k = n.keepSpeed ? n.fps / p.fps : 1;
    if (k !== 1) {
      for (const t of [...p.layers, ...(p.camera ? [p.camera] : [])]) {
        let last = -1;
        for (const c of t.cells) {
          c.at = last = Math.max(last + 1, Math.round(c.at * k));
        }
      }
      p.length = Math.max(1, Math.round(p.length * k));
      for (const t of p.layers) p.length = Math.max(p.length, (t.cells.at(-1)?.at ?? 0) + 1);
      if (p.range) p.range = [Math.round(p.range[0] * k), Math.max(1, Math.round(p.range[1] * k))];
    }
    // Sounds keep their place in time either way.
    for (const s of p.sounds)
      s.start = Math.round((s.start * (n.keepSpeed ? n.fps : p.fps)) / p.fps);
    Object.assign(p, {
      name: n.name.trim() || p.name,
      width: n.width,
      height: n.height,
      fps: n.fps,
      background: n.background,
    });
  });
  clampFrame();
}

/* ---- Files ---- */

/**
 * Brings in pictures and sounds. One picture goes onto the current drawing. Several become a new
 * layer with one picture on each drawing.
 */
export async function importFiles(files: { name: string; blob: Blob }[]) {
  const images: { name: string; asset: string; w: number; h: number }[] = [];
  const failed: string[] = [];
  const p = get().project;
  for (const f of [...files].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true }),
  )) {
    try {
      const asset = await media.import(f.name, f.blob);
      if (asset.type === "image") {
        const image = media.get(asset.id)?.image;
        images.push({
          name: f.name,
          asset: asset.id,
          w: image?.naturalWidth || 512,
          h: image?.naturalHeight || 512,
        });
        edit((d) => void d.assets.push(asset), "import");
      } else {
        const sound = {
          id: uid(),
          name: f.name.replace(/\.[^.]+$/, ""),
          asset: asset.id,
          start: get().frame,
          gain: 1,
          muted: false,
        };
        const end = Math.ceil((media.get(asset.id)?.sound?.duration ?? 0) * p.fps) + sound.start;
        edit((d) => {
          d.assets.push(asset);
          d.sounds.push(sound);
        }, "import");
        set({ active: sound.id, cells: [], shapes: [] });
        if (end > get().project.length)
          notify(
            `${f.name} is longer than the animation. Drag the end of the timeline to hear all of it.`,
          );
      }
    } catch (e) {
      failed.push((e as Error).message);
    }
  }
  const picture = (i: (typeof images)[number]): Shape => {
    const k = Math.min(1, p.width / i.w, p.height / i.h);
    return {
      id: uid(),
      kind: "picture",
      asset: i.asset,
      width: i.w,
      height: i.h,
      m: [k, 0, 0, k, (p.width - i.w * k) / 2, (p.height - i.h * k) / 2],
    };
  };
  if (images.length > 1) {
    const { hold, frame } = get();
    addLayer(
      (d, l) => {
        images.forEach((i, n) => {
          l.cells.push(makeCell(frame + n * hold, addDrawing(d, [picture(i)]).id));
        });
        d.length = Math.max(d.length, frame + images.length * hold);
      },
      images[0].name.replace(/[\s_-]*\d*\.[^.]+$/, "") || "Pictures",
      "import",
    );
  } else if (images.length) {
    if (!layerOf(get().project, get().active)) set({ active: get().project.layers[0].id });
    if (readyToDraw()) {
      const made = transformShape(picture(images[0]), invert(onPaper().m));
      addShapes([made], false, "import");
      set({ shapes: [made.id], tool: "select" });
    }
  }
  endGesture();
  if (failed.length) notify(failed.join(" "), true);
}

export const patchSound = (
  id: string,
  patch: Partial<{ name: string; start: number; gain: number; muted: boolean }>,
  merge?: string,
) =>
  edit((p) => {
    const s = soundOf(p, id);
    if (s) Object.assign(s, patch);
  }, merge);

export const setOnion = (patch: Partial<State["onion"]>) =>
  setPrefs({ onion: { ...get().onion, ...patch } });
export const setBrush = (patch: Partial<State["brush"]>) =>
  setPrefs({ brush: { ...get().brush, ...patch } });

export type { Box };
