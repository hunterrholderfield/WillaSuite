/** What the pointer does with each tool. */
import {
  columnEdges,
  containers,
  findItem,
  isLocked,
  marginBox,
  newImage,
  newLine,
  newShape,
  newTable,
  newText,
  surfaceOf,
  withBox,
} from "../model/doc";
import {
  boundsOf,
  centerOf,
  contains,
  itemBounds,
  overlaps,
  toLocal,
  turn,
  union,
} from "../model/geometry";
import type { Doc, Guide, Id, Item, Pt, Rect, Story, TableItem, TextItem } from "../model/types";
import {
  cloneItems,
  detachBaseItems,
  editable,
  insertItems,
  mapItems,
  moveToSurface,
  threadFrames,
  unthread,
} from "../state/actions";
import {
  edit,
  get,
  select,
  set,
  setCaret,
  showRect,
  type Tool,
  toast,
  zoomTo,
} from "../state/store";
import { hitTest, paraAt, wordAt } from "../text/caret";
import { layoutStory } from "../text/layout";
import { cancelDrag, type Drag, focusHost, type PointerInfo } from "./drag";
import {
  type Frame,
  frameAround,
  framePoint,
  type Handle,
  handleCursor,
  lineBetween,
  refit,
  resizeFrame,
  steps45,
} from "./frame";
import {
  boardItem,
  CORNERS,
  cropped,
  distance,
  gripped,
  type Port,
  ports,
  rotatePoint,
  visibleHandles,
} from "./grips";
import { baseItemAt, cellAt, type Hit, itemsAt, tableEdgeAt } from "./hit";
import {
  live,
  onBoard,
  type Place,
  pageAt,
  pageNear,
  placeOf,
  places,
  px,
  setLive,
  showLength,
  showSize,
  toScreen,
  UNIT,
} from "./live";
import { linesFor, NOTHING, nearest, placeTargets, snapBox, snapPoint, snapTargets } from "./snap";

export { isDragging } from "./drag";

/** Around a handle, in pixels. The handles look smaller than this. */
const GRAB = 9;
const ids = (items: Item[]) => items.map((i) => i.id);
const rectOf = (a: Pt, b: Pt): Rect => boundsOf([a, b]);

/* ---------- text ---------- */

export interface TextPlace {
  item: TextItem | TableItem;
  story: Id;
  /** The container key of the text layout. */
  key: string;
}
/** The text under a place: a frame's, or that of a table cell. */
export const textIn = (h: Hit, p: Pt): TextPlace | null => {
  const { item } = h;
  if (item.type === "text") return { item, story: item.story, key: item.id };
  if (item.type !== "table") return null;
  const { row, col } = cellAt(item, toLocal(boardItem(item), p));
  return { item, story: item.cells[row][col].story, key: `${item.id}/${row}/${col}` };
};
const caretFor = (t: TextPlace, p: Pt) => {
  const q = toLocal(boardItem(t.item), p);
  return hitTest(layoutStory(get().doc, t.story), t.key, q.x, q.y);
};
/** Starts editing, with the frame selected so that the panels show it. */
export const editAt = (t: TextPlace, anchor: number, focus = anchor) => {
  if (get().sel.length !== 1 || get().sel[0] !== t.item.id) set({ sel: [t.item.id] });
  setCaret(t.story, anchor, focus);
};
/** The container of the edited story at a place, or null when the place is outside its frames. */
const editedAt = (p: Pt): TextPlace | null => {
  const { doc, text } = get();
  if (!text) return null;
  for (const c of containers(doc, text.story)) {
    const q = toLocal(boardItem(c.item), p);
    if (contains(c.box, q)) return { item: c.item, story: text.story, key: c.key };
  }
  return null;
};
const dragText = (t: TextPlace, e: PointerInfo): Drag => {
  const story = () => get().doc.stories[t.story];
  const around = (at: number): [number, number] =>
    e.clicks === 2 ? wordAt(story(), at) : e.clicks >= 3 ? paraAt(story(), at) : [at, at];
  const first = caretFor(t, e.p),
    was = get().text;
  const from: [number, number] =
    e.shift && was?.story === t.story ? [was.anchor, was.anchor] : around(first);
  const to = (at: number) => {
    const [a, b] = around(at);
    if (a < from[0]) editAt(t, from[1], a);
    else editAt(t, from[0], Math.max(b, from[1]));
  };
  if (e.shift && was?.story === t.story) editAt(t, was.anchor, first);
  else editAt(t, ...from);
  return { move: (m) => to(caretFor(editedAt(m.p) ?? t, m.p)), cursor: "text" };
};

/* ---------- moving ---------- */

const dragMove = (e0: PointerInfo, onClick: () => void): Drag => {
  let from = get().doc,
    mine = editable();
  let start: Rect | null = null,
    targets = NOTHING;
  const begin = () => {
    if (e0.alt) {
      const made: Id[] = [];
      for (const surface of new Set(mine.map((i) => surfaceOf(from, i.id) as Id))) {
        const c = cloneItems(
          from,
          mine.filter((i) => surfaceOf(from, i.id) === surface),
        );
        made.push(...ids(c.items));
        from = insertItems(from, surface, c.items, c.stories);
      }
      edit(() => from, { sel: made, text: null });
      mine = made.map((id) => findItem(from, id) as Item);
    }
    start = union(mine.map((i) => itemBounds(boardItem(i))));
    targets = snapTargets(ids(mine));
  };
  return {
    edits: true,
    cursor: e0.alt ? "copy" : "move",
    move(e) {
      if (!start) begin();
      if (!start || !mine.length) return;
      let dx = e.p.x - e0.p.x,
        dy = e.p.y - e0.p.y;
      const flat = e.shift && Math.abs(dx) > Math.abs(dy),
        upright = e.shift && !flat;
      if (flat) dy = 0;
      if (upright) dx = 0;
      if (!e.mod) {
        const by = snapBox({ ...start, x: start.x + dx, y: start.y + dy }, targets);
        if (!upright) dx += by.x;
        if (!flat) dy += by.y;
      }
      const now = { ...start, x: start.x + dx, y: start.y + dy };
      edit(() => mapItems(from, ids(mine), (i) => ({ ...i, x: i.x + dx, y: i.y + dy })));
      // An item belongs to the page its middle is on.
      const moves = new Map<Id, { to: Place; from: Place; ids: Id[] }>();
      for (const i of mine) {
        const home = placeOf(surfaceOf(from, i.id) as Id),
          c = centerOf(onBoard(i, home));
        const was = pageAt(c),
          to = pageAt({ x: c.x + dx, y: c.y + dy });
        if (!to || to.id === home.id || to.id === was?.id) continue;
        const key = `${home.id} ${to.id}`,
          m = moves.get(key) ?? { to, from: home, ids: [] };
        m.ids.push(i.id);
        moves.set(key, m);
      }
      for (const m of moves.values())
        moveToSurface(m.ids, m.to.id, { x: m.from.x - m.to.x, y: m.from.y - m.to.y });
      const page = placeOf(surfaceOf(get().doc, mine[0].id) as Id);
      if (page.id !== get().page) set({ page: page.id });
      setLive({
        snapLines: e.mod ? [] : linesFor(now, targets),
        readout: `${showLength(now.x - page.x)}, ${showLength(now.y - page.y)} ${get().doc.setup.unit}`,
      });
    },
    up(_, moved) {
      if (!moved) onClick();
    },
  };
};

/* ---------- resizing and turning ---------- */

/** Writes items that were changed on the pasteboard back to their pages. */
const putBack = (from: Doc, changed: Item[]) => {
  const by = new Map(changed.map((i) => [i.id, i]));
  edit(() =>
    mapItems(from, [...by.keys()], (i) => {
      const home = placeOf(surfaceOf(from, i.id) as Id);
      return onBoard(by.get(i.id) as Item, { x: -home.x, y: -home.y });
    }),
  );
};
const straight = (f: Frame) => Math.abs(f.rot % 90) < 1e-6;

const dragHandle = (frame: Frame, handle: Handle, e0: PointerInfo): Drag => {
  const from = get().doc,
    items = gripped(),
    targets = snapTargets(ids(items));
  const at = framePoint(frame, handle),
    off = { x: at.x - e0.p.x, y: at.y - e0.p.y };
  return {
    edits: true,
    cursor: handleCursor(frame, handle),
    move(e) {
      let to = { x: e.p.x + off.x, y: e.p.y + off.y };
      const snaps = straight(frame) && !e.mod;
      if (snaps) {
        const q = snapPoint(to, targets);
        // A side handle only moves in one direction.
        const sideways = frame.rot % 180 === 0 ? handle[1] === 0.5 : handle[0] === 0.5;
        const both = handle[0] !== 0.5 && handle[1] !== 0.5;
        to = { x: both || sideways ? q.x : to.x, y: both || !sideways ? q.y : to.y };
      }
      const next = resizeFrame(frame, handle, to, { keep: e.shift, center: e.alt });
      if (next.w < 0.5 || (next.h < 0.5 && frame.h)) return;
      putBack(
        from,
        items.map((i) => refit(i, frame, next, items.length === 1)),
      );
      const r = itemBounds({ ...items[0], ...next } as Item),
        moved = framePoint(next, handle);
      setLive({
        snapLines: snaps ? linesFor(r, targets, [moved.x], [moved.y]) : [],
        readout: showSize(next.w, next.h),
      });
    },
  };
};
const dragLineEnd = (item: Item, end: 0 | 1, e0: PointerInfo): Drag => {
  const from = get().doc,
    targets = snapTargets([item.id]);
  const f: Frame = item,
    moving = framePoint(f, [end, 0]),
    fixed = framePoint(f, [1 - end, 0]);
  const off = { x: moving.x - e0.p.x, y: moving.y - e0.p.y };
  return {
    edits: true,
    cursor: "crosshair",
    move(e) {
      let to = { x: e.p.x + off.x, y: e.p.y + off.y };
      if (e.shift) to = steps45(fixed, to);
      else if (!e.mod) to = snapPoint(to, targets);
      const next = end ? lineBetween(fixed, to) : lineBetween(to, fixed);
      putBack(from, [{ ...item, ...next } as Item]);
      setLive({
        snapLines: e.shift || e.mod ? [] : linesFor({ ...to, w: 0, h: 0 }, targets),
        readout: `${showLength(next.w)} ${get().doc.setup.unit}, ${Math.round(next.rot * 10) / 10}°`,
      });
    },
  };
};
const dragRotate = (frame: Frame, e0: PointerInfo): Drag => {
  const from = get().doc,
    items = gripped(),
    c = centerOf(frame);
  const angle = (p: Pt) => (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;
  const a0 = angle(e0.p),
    single = items.length === 1;
  return {
    edits: true,
    cursor: ROTATE,
    move(e) {
      let by = angle(e.p) - a0;
      const was = single ? items[0].rot : 0;
      if (e.shift) by = Math.round((was + by) / 15) * 15 - was;
      else {
        // Upright is easy to find again.
        const near = Math.round((was + by) / 90) * 90;
        if (Math.abs(was + by - near) < 1) by = near - was;
      }
      putBack(
        from,
        items.map((i) => {
          const to = turn(centerOf(i), c, by);
          const rot = (((i.rot + by) % 360) + 360) % 360;
          return { ...i, x: to.x - i.w / 2, y: to.y - i.h / 2, rot };
        }),
      );
      const shown = ((((was + by + 180) % 360) + 360) % 360) - 180;
      setLive({ readout: `${Math.round(shown * 10) / 10}°` });
    },
  };
};
const dragTableEdge = (t: TableItem, axis: "x" | "y", index: number, e0: PointerInfo): Drag => {
  const from = get().doc,
    start = toLocal(boardItem(t), e0.p)[axis];
  const key = axis === "x" ? "cols" : "rows",
    a = t[key][index - 1],
    b = t[key][index];
  return {
    edits: true,
    cursor: axis === "x" ? "col-resize" : "row-resize",
    // The two sides of the border trade space, so that the table keeps its size.
    move(e) {
      const by = toLocal(boardItem(t), e.p)[axis] - start,
        d = Math.max(6 - a, Math.min(b - 6, by));
      edit(() =>
        mapItems(from, [t.id], (i) =>
          i.type === "table"
            ? { ...i, [key]: i[key].with(index - 1, a + d).with(index, b - d) }
            : i,
        ),
      );
      setLive({
        readout: `${showLength(a + d)} | ${showLength(b - d)} ${get().doc.setup.unit}`,
      });
    },
  };
};

/* ---------- drawing new items ---------- */

const canDraw = () => {
  const { doc, layer } = get(),
    l = doc.layers.find((x) => x.id === layer);
  if (l && !l.locked && !l.hidden) return true;
  toast(
    `The layer "${l?.name}" is ${l?.locked ? "locked" : "hidden"}. Choose another layer, or ${l?.locked ? "unlock" : "show"} it first.`,
    true,
  );
  return false;
};
type Drawable = "text" | "image" | "rect" | "ellipse" | "polygon" | "line" | "table";
interface Made {
  item: Item;
  stories: Story[];
}
/** The table's rows and columns follow from its size. */
const grid = (r: Rect) => ({
  rows: Math.max(1, Math.min(60, Math.round(r.h / 24))),
  cols: Math.max(1, Math.min(20, Math.round(r.w / 80))),
});
const makeItem = (tool: Drawable, r: Rect): Made => {
  const { layer } = get();
  switch (tool) {
    case "text": {
      const { item, story } = newText(layer, r);
      return { item, stories: [story] };
    }
    case "table": {
      const { rows, cols } = grid(r);
      return newTable(layer, r, rows, cols);
    }
    case "image":
      return { item: newImage(layer, r), stories: [] };
    case "line":
      return { item: newLine(layer, r), stories: [] };
    default:
      return { item: newShape(layer, r, tool), stories: [] };
  }
};
/** The size for a click without a drag. Text and tables take the width of the column. */
const clickBox = (tool: Drawable, at: Place, p: Pt): Rect => {
  const { doc } = get(),
    x = p.x - at.x,
    y = p.y - at.y,
    m = marginBox(doc, at.id);
  const col = columnEdges(doc, at.id).find(([a, b]) => x >= a && x <= b);
  if (tool === "text" || tool === "table") {
    const w = col ? col[1] - col[0] : Math.min(240, doc.setup.w / 2);
    const room = m.y + m.h - y;
    return {
      x: col ? col[0] : x,
      y,
      w,
      h: tool === "table" ? 96 : col && y >= m.y && room > 28 ? room : 100,
    };
  }
  if (tool === "line") return { x, y, w: 120, h: 0 };
  return { x, y, w: tool === "image" ? 160 : 100, h: tool === "image" ? 120 : 100 };
};
const dragDraw = (tool: Drawable, e0: PointerInfo, done: (id: Id) => void): Drag | null => {
  if (!canDraw()) return null;
  const from = get().doc,
    at = pageNear(e0.p),
    targets = snapTargets();
  const a = e0.mod ? e0.p : snapPoint(e0.p, targets);
  let made: Made | null = null;
  const put = (m: Made) => {
    made = m;
    edit(() => insertItems(from, at.id, [m.item], m.stories));
  };
  return {
    edits: true,
    cursor: "crosshair",
    move(e) {
      let b = e.mod ? e.p : snapPoint(e.p, targets);
      if (tool === "line") {
        if (e.shift) b = steps45(a, e.p);
        const f = lineBetween(a, b);
        const item = made?.item ?? makeItem("line", f).item;
        put({ item: { ...item, ...f, x: f.x - at.x, y: f.y - at.y } as Item, stories: [] });
        setLive({
          snapLines: e.shift || e.mod ? [] : linesFor({ ...b, w: 0, h: 0 }, targets),
          readout: `${showLength(f.w)} ${from.setup.unit}, ${Math.round(f.rot * 10) / 10}°`,
        });
        return;
      }
      let w = b.x - a.x,
        h = b.y - a.y;
      if (e.shift) {
        const s = Math.max(Math.abs(w), Math.abs(h));
        w = (Math.sign(w) || 1) * s;
        h = (Math.sign(h) || 1) * s;
      }
      const end = { x: a.x + w, y: a.y + h };
      const r = rectOf(e.alt ? { x: a.x - w, y: a.y - h } : a, end);
      const local = { ...r, x: r.x - at.x, y: r.y - at.y };
      if (tool === "table" || !made) put(makeItem(tool, local));
      else put({ ...made, item: withBox(made.item, local) });
      const g = grid(r);
      setLive({
        snapLines: e.shift || e.mod ? [] : linesFor(r, targets, [end.x], [end.y]),
        readout:
          tool === "table"
            ? `${g.rows} ${g.rows === 1 ? "row" : "rows"}, ${g.cols} ${g.cols === 1 ? "column" : "columns"}`
            : showSize(r.w, r.h),
      });
    },
    up() {
      if (!made) put(makeItem(tool, clickBox(tool, at, tool === "text" ? e0.p : a)));
      if (at.id !== get().page) set({ page: at.id });
      const { item } = made as unknown as Made;
      set({ tool: "select" });
      select([item.id]);
      done(item.id);
    },
  };
};
const editNew = (id: Id) => {
  const item = findItem(get().doc, id);
  if (item?.type === "text") editAt({ item, story: item.story, key: id }, 0);
};

/* ---------- text threads ---------- */

const portAt = (s: Pt): Port | null => ports().find((p) => distance(p.at, s) <= GRAB) ?? null;
const threadDown = (from: Id, e: PointerInfo): Drag | null => {
  const port = portAt(e.s);
  if (port?.side === "out" && port.item.id === from) {
    if (e.clicks >= 2) unthread(from);
    set({ threading: null });
    return null;
  }
  const source = findItem(get().doc, from);
  const h = itemsAt(e.p).find((x) => x.item.type === "text");
  if (h?.item.type === "text" && source?.type === "text") {
    if (h.item.story === source.story) toast("That frame already shows this text.");
    else if (threadFrames(from, h.item.id)) select([h.item.id]);
    return null;
  }
  if (!pageAt(e.p)) {
    set({ threading: null });
    return null;
  }
  return dragDraw("text", e, (id) => threadFrames(from, id) && select([id]));
};

/* ---------- cropping ---------- */

const dragPicture = (e0: PointerInfo, handle: Handle | null): Drag | null => {
  const c = cropped();
  if (!c) return null;
  const from = get().doc,
    { item, on, frame } = c;
  const at = handle ? framePoint(frame, handle) : e0.p,
    off = { x: at.x - e0.p.x, y: at.y - e0.p.y };
  const p0 = toLocal(on, e0.p);
  return {
    edits: true,
    cursor: handle ? handleCursor(frame, handle) : "grabbing",
    move(e) {
      let content = item.content;
      if (handle) {
        const to = { x: e.p.x + off.x, y: e.p.y + off.y };
        const next = resizeFrame(frame, handle, to, { keep: true, center: e.alt });
        if (next.w < 4 || next.h < 4) return;
        // Back to the frame's coordinates, by way of the middle, which turning leaves alone.
        const mid = toLocal(on, centerOf(next));
        const scale = item.content.scale * (next.w / frame.w);
        content = { x: mid.x - next.w / 2, y: mid.y - next.h / 2, scale };
        setLive({ readout: `${Math.round((scale / item.content.scale) * 100)}%` });
      } else {
        const p = toLocal(on, e.p);
        let dx = p.x - p0.x,
          dy = p.y - p0.y;
        if (e.shift) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const x = item.content.x + dx,
          y = item.content.y + dy;
        // The picture's edges stop at the edges of its frame.
        const near = (v: number, size: number, max: number) =>
          e.mod || !get().snap
            ? 0
            : (nearest(
                [v, v + size / 2, v + size],
                [0, max / 2, max].map((pos) => ({ pos, from: 0, to: 0 })),
                px(5),
              ) ?? 0);
        content = {
          ...item.content,
          x: x + near(x, frame.w, item.w),
          y: y + near(y, frame.h, item.h),
        };
      }
      edit(() => mapItems(from, [item.id], (i) => ({ ...i, content }) as Item));
    },
  };
};
/** Scales the picture under the pointer while cropping. Returns false when there is none. */
export const wheelPicture = (delta: number, p: Pt): boolean => {
  const c = cropped();
  if (!c) return false;
  const q = toLocal(c.on, p),
    { content } = c.item;
  if (!contains({ x: content.x, y: content.y, w: c.frame.w, h: c.frame.h }, q)) return false;
  const k = Math.exp(-Math.max(-60, Math.min(60, delta)) * 0.004);
  if (c.frame.w * k < 4 || c.frame.w * k > 1e5) return true;
  edit(
    (d) =>
      mapItems(
        d,
        [c.item.id],
        (i) =>
          ({
            ...i,
            content: {
              x: q.x + (content.x - q.x) * k,
              y: q.y + (content.y - q.y) * k,
              scale: content.scale * k,
            },
          }) as Item,
      ),
    {},
    "scale-picture",
  );
  return true;
};
const cropDown = (e: PointerInfo): Drag | null => {
  const c = cropped();
  if (!c) return null;
  const corner = CORNERS.find((h) => distance(toScreen(framePoint(c.frame, h)), e.s) <= GRAB);
  if (corner) return dragPicture(e, corner);
  const q = toLocal(c.on, e.p),
    { content } = c.item;
  const onPicture = contains({ x: content.x, y: content.y, w: c.frame.w, h: c.frame.h }, q);
  const onFrame = contains({ x: 0, y: 0, w: c.item.w, h: c.item.h }, q);
  if (e.clicks === 2 && onFrame) return null;
  return onPicture || onFrame ? dragPicture(e, null) : null;
};

/* ---------- guides ---------- */

const guideAt = (s: Pt, p: Pt): { page: Id; index: number; guide: Guide } | null => {
  const at = pageAt(p),
    { doc, guides } = get();
  const page = at && guides ? doc.pages.find((q) => q.id === at.id) : null;
  if (!at || !page) return null;
  const index = page.guides.findIndex(
    (g) => Math.abs(toScreen({ x: at.x + g.pos, y: at.y + g.pos })[g.axis] - s[g.axis]) <= 4,
  );
  return index < 0 ? null : { page: page.id, index, guide: page.guides[index] };
};
/** Rounds to a value that reads well at this zoom. */
const tidy = (points: number) => {
  const unit = UNIT[get().doc.setup.unit],
    one = px(1) / unit;
  const step = [0.01, 0.05, 0.1, 0.5, 1, 5, 10].find((s) => s >= one) ?? 10;
  return Math.round(points / unit / step) * step * unit;
};
/** Moves a guide, or makes a new one from a ruler. Off the page, or back on the ruler, it is gone. */
export const dragGuide = (axis: "x" | "y", old?: { page: Id; index: number }): Drag => {
  const doc = get().doc;
  const from: Doc = old
    ? {
        ...doc,
        pages: doc.pages.map((p) =>
          p.id === old.page ? { ...p, guides: p.guides.toSpliced(old.index, 1) } : p,
        ),
      }
    : doc;
  return {
    edits: true,
    still: true,
    cursor: axis === "x" ? "col-resize" : "row-resize",
    move(e) {
      const at = pageAt(e.p);
      const page = at && from.pages.find((p) => p.id === at.id);
      if (!at || !page || (get().rulers && e.s[axis] < 20)) {
        edit(() => from);
        setLive({ readout: null });
        return;
      }
      let pos = tidy(e.p[axis] - at[axis]);
      if (!e.mod && get().snap)
        pos += nearest([pos + at[axis]], placeTargetsWithout(from, at.id)[axis], px(5)) ?? 0;
      const next = { ...page, guides: [...page.guides, { axis, pos }] };
      edit(() => ({ ...from, pages: from.pages.map((p) => (p === page ? next : p)) }));
      setLive({ readout: `${showLength(pos)} ${from.setup.unit}` });
    },
  };
};
/** Page lines and items of a page, but not its guides: a guide would only snap to itself. */
const placeTargetsWithout = (doc: Doc, surface: Id) => {
  const own = placeTargets(surface),
    at = placeOf(surface);
  const live = get().doc.pages.find((p) => p.id === surface)?.guides ?? [];
  const kept = doc.pages.find((p) => p.id === surface)?.guides ?? [];
  const gone = live.filter((g) => !kept.includes(g));
  return {
    x: own.x.filter((t) => !gone.some((g) => g.axis === "x" && at.x + g.pos === t.pos)),
    y: own.y.filter((t) => !gone.some((g) => g.axis === "y" && at.y + g.pos === t.pos)),
  };
};

/* ---------- select ---------- */

type Grip = { kind: "scale"; handle: Handle; frame: Frame } | { kind: "rotate"; frame: Frame };
const gripAt = (s: Pt): Grip | null => {
  const items = gripped(),
    frame = frameAround(items);
  if (!frame) return null;
  const line = items.length === 1 && items[0].type === "line";
  if (!line && distance(rotatePoint(frame).at, s) <= GRAB) return { kind: "rotate", frame };
  let best: Grip | null = null,
    near = GRAB + 0.01;
  for (const handle of visibleHandles(frame, line)) {
    const d = distance(toScreen(framePoint(frame, handle)), s);
    if (d < near) {
      near = d;
      best = { kind: "scale", handle, frame };
    }
  }
  return best;
};
const selectedTableEdge = (p: Pt) => {
  const { doc, sel } = get(),
    t = sel.length === 1 ? findItem(doc, sel[0]) : null;
  if (t?.type !== "table" || isLocked(doc, t)) return null;
  const edge = tableEdgeAt(t, toLocal(boardItem(t), p), px(3));
  return edge ? { t, ...edge } : null;
};
const marquee = (e0: PointerInfo): Drag => {
  const before = e0.shift ? get().sel : [];
  const all = places().flatMap((at) => {
    const { doc } = get();
    return itemsOn(doc, at.id).map((i) => ({ id: i.id, r: itemBounds(onBoard(i, at)) }));
  });
  return {
    move(e) {
      const r = rectOf(e0.p, e.p);
      const hit = all.filter((x) => overlaps(x.r, r));
      const next = [...new Set([...before, ...hit.map((x) => x.id)])];
      setLive({ marquee: r });
      if (next.length !== get().sel.length || next.some((id) => !get().sel.includes(id)))
        select(next);
    },
    up(_, moved) {
      if (!moved && !e0.shift) select([]);
    },
  };
};
const itemsOn = (doc: Doc, surface: Id) =>
  (doc.pages.find((p) => p.id === surface)?.items ?? baseSide(doc, surface)).filter(
    (i) => !i.hidden && !isLocked(doc, i) && !doc.layers.find((l) => l.id === i.layer)?.hidden,
  );
const baseSide = (doc: Doc, surface: Id) => {
  const [base, side] = surface.split("/");
  return doc.bases.find((b) => b.id === base)?.[side as "left" | "right"] ?? [];
};

const selectDown = (e: PointerInfo): Drag | null => {
  const s = get();
  if (s.threading) return threadDown(s.threading, e);
  if (s.cropping) {
    const d = cropDown(e);
    if (d) return d;
    set({ cropping: null });
    if (e.clicks >= 2) return null;
  }
  const port = portAt(e.s);
  if (port) {
    if (e.clicks >= 2) {
      if (port.side === "out") unthread(port.item.id);
      else if (port.linked) unthread(port.linked);
      set({ threading: null });
    } else if (port.side === "out") set({ threading: port.item.id, text: null });
    return null;
  }
  const grip = e.clicks < 2 ? gripAt(e.s) : null;
  if (grip?.kind === "rotate") return dragRotate(grip.frame, e);
  if (grip?.kind === "scale") {
    const items = gripped();
    return items.length === 1 && items[0].type === "line"
      ? dragLineEnd(items[0], grip.handle[0] as 0 | 1, e)
      : dragHandle(grip.frame, grip.handle, e);
  }
  const edge = selectedTableEdge(e.p);
  if (edge) return dragTableEdge(edge.t, edge.axis, edge.index, e);
  const editing = editedAt(e.p);
  if (editing) return dragText(editing, e);

  const hits = itemsAt(e.p),
    held = hits.find((h) => s.sel.includes(h.item.id));
  const guide = held ? null : guideAt(e.s, e.p);
  if (guide) return dragGuide(guide.guide.axis, guide);
  if (e.mod && e.shift && !hits.length) {
    const b = baseItemAt(e.p);
    if (b) {
      detachBaseItems(b.surface, [b.item.id]);
      return dragMove(e, () => {});
    }
  }
  if (!hits.length) return marquee(e);
  const top = hits[0].item;
  if (e.clicks >= 2) {
    const t = textIn(hits[0], e.p);
    if (t) return dragText(t, { ...e, clicks: 1, shift: false });
    if (top.type === "image" && top.asset && s.doc.assets[top.asset]) {
      set({ sel: [top.id], cropping: top.id, text: null });
      return null;
    }
  }
  if (e.shift) {
    if (!held) {
      select([...s.sel, top.id]);
      return dragMove(e, () => {});
    }
    const { group } = held.item;
    return dragMove(e, () =>
      select(
        get().sel.filter(
          (id) => id !== held.item.id && !(group && findItem(get().doc, id)?.group === group),
        ),
      ),
    );
  }
  // Ctrl or Command picks a single item out of a group.
  if (e.mod) {
    set({ sel: [top.id], text: null, mergeKey: null });
    return dragMove({ ...e, mod: false }, () => {});
  }
  if (!s.sel.includes(top.id)) select([top.id]);
  else if (s.text) set({ text: null });
  return dragMove(e, () => select([top.id]));
};

const TURN = "M5 14a7.5 7.5 0 1 1 3 4.5M4.5 9.5 5 14l4.3-1.3";
const ROTATE = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke-linecap="round"><path d="${TURN}" stroke="#fff" stroke-width="4.5"/><path d="${TURN}" stroke="#242327" stroke-width="2"/></svg>`,
)}") 12 12, alias`;

const hover = (item: Id | null, on: Id | null = null) => {
  if (live.hover !== item || live.hoverOn !== on) setLive({ hover: item, hoverOn: on });
};
const selectHover = (e: PointerInfo): string => {
  const s = get();
  if (s.threading) {
    const h = itemsAt(e.p).find((x) => x.item.type === "text"),
      from = findItem(s.doc, s.threading);
    const ok = h?.item.type === "text" && from?.type === "text" && h.item.story !== from.story;
    hover(ok ? h.item.id : null);
    return ok ? "alias" : h ? "not-allowed" : pageAt(e.p) ? "copy" : "default";
  }
  const c = cropped();
  if (c) {
    hover(null);
    const h = CORNERS.find((x) => distance(toScreen(framePoint(c.frame, x)), e.s) <= GRAB);
    if (h) return handleCursor(c.frame, h);
    const q = toLocal(c.on, e.p),
      { content } = c.item;
    return contains({ x: content.x, y: content.y, w: c.frame.w, h: c.frame.h }, q)
      ? "grab"
      : "default";
  }
  const port = portAt(e.s);
  if (port) {
    hover(null);
    return port.side === "out" || port.linked ? "pointer" : "default";
  }
  const grip = gripAt(e.s);
  if (grip) {
    hover(null);
    if (grip.kind === "rotate") return ROTATE;
    const one = gripped();
    return one.length === 1 && one[0].type === "line"
      ? "crosshair"
      : handleCursor(grip.frame, grip.handle);
  }
  const edge = selectedTableEdge(e.p);
  if (edge) {
    hover(null);
    return edge.axis === "x" ? "col-resize" : "row-resize";
  }
  if (editedAt(e.p)) {
    hover(null);
    return "text";
  }
  const hits = itemsAt(e.p),
    held = hits.find((h) => s.sel.includes(h.item.id));
  const guide = held ? null : guideAt(e.s, e.p);
  if (guide) {
    hover(null);
    return guide.guide.axis === "x" ? "col-resize" : "row-resize";
  }
  if (!hits.length) {
    const b = e.mod && e.shift ? baseItemAt(e.p) : null;
    hover(b?.item.id ?? null, b?.surface);
    return b ? "pointer" : "default";
  }
  hover(hits[0].item.id);
  return e.alt ? "copy" : "move";
};

/* ---------- all tools ---------- */

export const dragPan = (e0: PointerInfo): Drag => {
  const { view } = get();
  return {
    still: true,
    cursor: "grabbing",
    move: (e) => set({ view: { ...view, x: view.x + e.s.x - e0.s.x, y: view.y + e.s.y - e0.s.y } }),
  };
};
const zoomDown = (e0: PointerInfo): Drag => ({
  still: true,
  move: (e) => setLive({ marquee: rectOf(e0.p, e.p) }),
  up(e, moved) {
    const r = rectOf(e0.p, e.p);
    if (moved && r.w > px(8) && r.h > px(8)) showRect(r, 10);
    else zoomTo(get().view.z * (e.alt ? 1 / 1.6 : 1.6), e0.s);
  },
});
/** The first text under a place, for the text tool. */
const textAt = (p: Pt): TextPlace | null => {
  for (const h of itemsAt(p)) {
    const t = textIn(h, p);
    if (t) return t;
  }
  return null;
};
export const toolDown = (tool: Tool, e: PointerInfo): Drag | null => {
  const at = pageAt(e.p);
  if (at && at.id !== get().page) set({ page: at.id });
  switch (tool) {
    case "select":
      return selectDown(e);
    case "hand":
      return dragPan(e);
    case "zoom":
      return zoomDown(e);
    case "text": {
      const t = editedAt(e.p) ?? textAt(e.p);
      return t ? dragText(t, e) : dragDraw("text", e, editNew);
    }
    default:
      return dragDraw(tool, e, () => {});
  }
};
/** The cursor to show, after marking what is under the pointer. */
export const toolHover = (tool: Tool, e: PointerInfo): string => {
  if (tool === "select") return selectHover(e);
  if (tool === "text") {
    const t = editedAt(e.p) ?? textAt(e.p);
    hover(t && !get().sel.includes(t.item.id) ? t.item.id : null);
    return t ? "text" : "crosshair";
  }
  hover(null);
  if (tool === "hand") return "grab";
  return tool === "zoom" ? (e.alt ? "zoom-out" : "zoom-in") : "crosshair";
};

/** Escape: leaves the innermost thing that is going on. False when there is nothing to leave. */
export const stepBack = (): boolean => {
  if (cancelDrag()) return true;
  const s = get();
  if (s.text) {
    set({ text: null, mergeKey: null, tool: "select" });
    focusHost();
  } else if (s.cropping) set({ cropping: null });
  else if (s.threading) set({ threading: null });
  else if (s.tool !== "select") set({ tool: "select" });
  else if (s.sel.length) select([]);
  else return false;
  return true;
};
