/** Every change a person can make, apart from drags, which the canvas does with `patchItems`. */
import {
  baseItems,
  baseOfSurface,
  cellOf,
  fillFrame,
  findItem,
  isLocked,
  marginBox,
  newId,
  newPage,
  newStory,
  storiesOf,
  surfaceById,
  surfaceOf,
  withBox,
} from "../model/doc";
import { boundsOf, centerOf, corners, itemBounds, turn } from "../model/geometry";
import * as st from "../model/story";
import { charProps, paraProps } from "../model/style";
import type {
  Asset,
  CharProps,
  CharStyle,
  CustomProfile,
  Doc,
  Id,
  Item,
  Page,
  Para,
  ParaProps,
  ParaStyle,
  ProfileId,
  Pt,
  Rect,
  Run,
  Section,
  Setup,
  Story,
  Swatch,
  TableItem,
} from "../model/types";
import { BLACK, BODY } from "../model/types";
import { edit, get, select, set, toast } from "./store";

/* ---------- pure helpers on the document ---------- */

export const mapSurface = (doc: Doc, surface: Id, fn: (items: Item[]) => Item[]): Doc => {
  const base = baseOfSurface(surface);
  if (!base)
    return {
      ...doc,
      pages: doc.pages.map((p) => (p.id === surface ? { ...p, items: fn(p.items) } : p)),
    };
  const side = surface.endsWith("/left") ? "left" : "right";
  return {
    ...doc,
    bases: doc.bases.map((b) => (b.id === base ? { ...b, [side]: fn(b[side]) } : b)),
  };
};
export const mapItems = (doc: Doc, ids: Id[], fn: (item: Item) => Item): Doc => {
  const on = new Set(ids.map((id) => surfaceOf(doc, id)).filter((s): s is Id => !!s));
  let next = doc;
  for (const s of on)
    next = mapSurface(next, s, (items) => items.map((i) => (ids.includes(i.id) ? fn(i) : i)));
  return next;
};
const putStories = (doc: Doc, stories: Story[]): Doc =>
  stories.length
    ? { ...doc, stories: { ...doc.stories, ...Object.fromEntries(stories.map((s) => [s.id, s])) } }
    : doc;
export const insertItems = (doc: Doc, surface: Id, items: Item[], stories: Story[] = []): Doc =>
  putStories(
    mapSurface(doc, surface, (all) => [...all, ...items]),
    stories,
  );
/** Removes items. Text that still has other frames stays in them. */
export const dropItems = (doc: Doc, ids: Id[]): Doc => {
  const gone = ids.map((id) => findItem(doc, id)).filter((i): i is Item => !!i);
  const stories = { ...doc.stories };
  for (const item of gone)
    for (const id of storiesOf(item)) {
      const s = stories[id];
      if (!s) continue;
      const frames = s.frames.filter((f) => f !== item.id);
      if (frames.length) stories[id] = { ...s, frames };
      else delete stories[id];
    }
  let next: Doc = { ...doc, stories };
  for (const s of new Set(gone.map((i) => surfaceOf(doc, i.id) as Id)))
    next = mapSurface(next, s, (items) => items.filter((i) => !ids.includes(i.id)));
  return next;
};
/** Copies with new ids. Frames of one story that are copied together stay linked. */
export const cloneItems = (doc: Doc, items: Item[]): { items: Item[]; stories: Story[] } => {
  const ids = new Map(items.map((i) => [i.id, newId("i")]));
  const groups = new Map<Id, Id>(),
    storyIds = new Map<Id, Id>(),
    stories: Story[] = [];
  const copyStory = (id: Id) => {
    let to = storyIds.get(id);
    if (!to) {
      to = newId("s");
      storyIds.set(id, to);
      const s = doc.stories[id] ?? newStory();
      stories.push({ ...s, id: to, frames: s.frames.flatMap((f) => ids.get(f) ?? []) });
    }
    return to;
  };
  return {
    items: items.map((i) => {
      if (i.group && !groups.has(i.group)) groups.set(i.group, newId("g"));
      const next = { ...i, id: ids.get(i.id) as Id, group: i.group && (groups.get(i.group) as Id) };
      if (next.type === "text") next.story = copyStory(next.story);
      if (next.type === "table")
        next.cells = next.cells.map((r) => r.map((c) => ({ ...c, story: copyStory(c.story) })));
      return next;
    }),
    stories,
  };
};

/* ---------- items ---------- */

export const selected = (s = get()): Item[] =>
  s.sel.map((id) => findItem(s.doc, id)).filter((i): i is Item => !!i);
/** The selected items that may be changed. */
export const editable = (s = get()): Item[] => selected(s).filter((i) => !isLocked(s.doc, i));

/** Changes items. Use inside a gesture for drags. */
export const patchItems = (ids: Id[], fn: (item: Item) => Item, merge?: string) =>
  edit((d) => mapItems(d, ids, fn), {}, merge);
/** Sets properties on every selected item that is not locked. `merge` joins repeated calls, for sliders. */
export const patchSel = (props: Partial<Item> | ((i: Item) => Partial<Item>), merge?: string) =>
  patchItems(
    editable().map((i) => i.id),
    (i) => ({ ...i, ...(typeof props === "function" ? props(i) : props) }) as Item,
    merge,
  );
/** Sets the box of the only selected item. */
export const setBox = (box: Partial<Rect>) =>
  patchItems(
    editable().map((i) => i.id),
    (i) => withBox(i, box),
  );

export const addItem = (item: Item, stories: Story[] = [], surface = get().page) => {
  edit((d) => insertItems(d, surface, [item], stories));
  select([item.id]);
};
export const removeSel = () => {
  const ids = editable().map((i) => i.id);
  if (ids.length) edit((d) => dropItems(d, ids), { sel: [], text: null });
};
export const selectAll = () => {
  const { doc, page } = get();
  const free = (surfaceById(doc, page)?.items ?? []).filter(
    (i) => !isLocked(doc, i) && !i.hidden && !doc.layers.find((l) => l.id === i.layer)?.hidden,
  );
  select(free.map((i) => i.id));
};

interface Clip {
  items: Item[];
  stories: Story[];
  doc: Doc;
  times: number;
}
let clip: Clip | null = null;
export const hasClip = () => !!clip;
export const copy = () => {
  const s = get(),
    items = selected(s);
  if (items.length) clip = { ...cloneItems(s.doc, items), doc: s.doc, times: 0 };
};
export const cut = () => {
  copy();
  removeSel();
};
/** Brings along what the copied items need when they come from another document. */
const withNeeds = (doc: Doc, from: Doc): Doc => {
  if (doc.assets === from.assets && doc.swatches === from.swatches) return doc;
  const add = <T extends { id: Id }>(a: T[], b: T[]) => [
    ...a,
    ...b.filter((x) => !a.some((y) => y.id === x.id)),
  ];
  return {
    ...doc,
    assets: { ...from.assets, ...doc.assets },
    swatches: add(doc.swatches, from.swatches),
    paraStyles: add(doc.paraStyles, from.paraStyles),
    charStyles: add(doc.charStyles, from.charStyles),
  };
};
export const paste = (inPlace = false) => {
  if (!clip) return;
  const by = inPlace ? 0 : ++clip.times * 12;
  const { items, stories } = cloneItems(
    { ...clip.doc, stories: Object.fromEntries(clip.stories.map((s) => [s.id, s])) },
    clip.items,
  );
  const { layer, page } = get(),
    from = clip.doc;
  const placed = items.map((i) => ({ ...i, layer, x: i.x + by, y: i.y + by }));
  edit((d) => insertItems(withNeeds(d, from), page, placed, stories));
  select(placed.map((i) => i.id));
};
export const duplicate = (dx = 12, dy = 12) => {
  const s = get();
  const made: Id[] = [];
  edit((d) => {
    let next = d;
    for (const surface of new Set(s.sel.map((id) => surfaceOf(d, id) as Id))) {
      const { items, stories } = cloneItems(
        d,
        selected(s).filter((i) => surfaceOf(d, i.id) === surface),
      );
      made.push(...items.map((i) => i.id));
      next = insertItems(
        next,
        surface,
        items.map((i) => ({ ...i, x: i.x + dx, y: i.y + dy })),
        stories,
      );
    }
    return next;
  });
  select(made);
};
export const nudge = (dx: number, dy: number) =>
  patchSel((i) => ({ x: i.x + dx, y: i.y + dy }), "nudge");

/** Moves items to another page, keeping where they are on the pasteboard given the offset between pages. */
export const moveToSurface = (ids: Id[], to: Id, offset: Pt) =>
  edit((d) => {
    const items = ids.map((id) => findItem(d, id)).filter((i): i is Item => !!i);
    let next = d;
    for (const s of new Set(items.map((i) => surfaceOf(d, i.id) as Id)))
      next = mapSurface(next, s, (all) => all.filter((i) => !ids.includes(i.id)));
    return mapSurface(next, to, (all) => [
      ...all,
      ...items.map((i) => ({ ...i, x: i.x + offset.x, y: i.y + offset.y })),
    ]);
  });

export const group = () => {
  const id = newId("g");
  if (get().sel.length > 1) patchSel({ group: id });
};
export const ungroup = () => patchSel({ group: null });
export const lockSel = () =>
  edit((d) => mapItems(d, get().sel, (i) => ({ ...i, locked: true })), { text: null });
export const unlockAll = () => {
  const { doc, page } = get();
  const ids = (surfaceById(doc, page)?.items ?? []).filter((i) => i.locked).map((i) => i.id);
  if (ids.length) edit((d) => mapItems(d, ids, (i) => ({ ...i, locked: false })));
  select(ids);
};

export const arrange = (to: "front" | "forward" | "backward" | "back") => {
  const ids = editable().map((i) => i.id);
  edit((d) => {
    let next = d;
    for (const s of new Set(ids.map((id) => surfaceOf(d, id) as Id)))
      next = mapSurface(next, s, (items) => {
        const mine = (i: Item) => ids.includes(i.id);
        if (to === "front") return [...items.filter((i) => !mine(i)), ...items.filter(mine)];
        if (to === "back") return [...items.filter(mine), ...items.filter((i) => !mine(i))];
        const out = [...items];
        const step = to === "forward" ? 1 : -1;
        const order = out.map((_, i) => i);
        if (step > 0) order.reverse();
        for (const i of order) {
          const j = i + step;
          if (mine(out[i]) && out[j] && !mine(out[j])) [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
      });
    return next;
  });
};

export type Align = "left" | "center" | "right" | "top" | "middle" | "bottom";
/** Lines items up with each other, or a single one with the page margins. */
export const align = (how: Align, to: "selection" | "margins" | "page" = "selection") => {
  const s = get(),
    items = editable(s);
  if (!items.length) return;
  const boxes = items.map(itemBounds);
  const target =
    to === "page"
      ? { x: 0, y: 0, w: s.doc.setup.w, h: s.doc.setup.h }
      : to === "margins" || items.length === 1
        ? marginBox(s.doc, surfaceOf(s.doc, items[0].id) as Id)
        : boundsOf(boxes.flatMap((b) => [b, { x: b.x + b.w, y: b.y + b.h }]));
  patchSel((i) => {
    const b = itemBounds(i);
    switch (how) {
      case "left":
        return { x: i.x + target.x - b.x };
      case "right":
        return { x: i.x + target.x + target.w - b.x - b.w };
      case "center":
        return { x: i.x + target.x + target.w / 2 - b.x - b.w / 2 };
      case "top":
        return { y: i.y + target.y - b.y };
      case "bottom":
        return { y: i.y + target.y + target.h - b.y - b.h };
      default:
        return { y: i.y + target.y + target.h / 2 - b.y - b.h / 2 };
    }
  });
};
/** Makes the gaps between three or more items equal. */
export const distribute = (axis: "x" | "y") => {
  const size = axis === "x" ? "w" : "h";
  const all = editable()
    .map((i) => ({ id: i.id, box: itemBounds(i) }))
    .sort((a, b) => a.box[axis] - b.box[axis]);
  if (all.length < 3) return;
  const first = all[0].box,
    last = all[all.length - 1].box;
  const free = last[axis] + last[size] - first[axis] - all.reduce((n, a) => n + a.box[size], 0);
  const gap = free / (all.length - 1);
  const move = new Map<Id, number>();
  let at = first[axis];
  for (const a of all) {
    move.set(a.id, at - a.box[axis]);
    at += a.box[size] + gap;
  }
  patchSel((i) => ({ [axis]: i[axis] + (move.get(i.id) ?? 0) }));
};
/** Turns the selection as one, around its middle. */
export const rotateSel = (degrees: number) => {
  const items = editable();
  if (!items.length) return;
  const c = centerOf(boundsOf(items.flatMap(corners)));
  patchSel((i) => {
    const to = turn(centerOf(i), c, degrees);
    return { x: to.x - i.w / 2, y: to.y - i.h / 2, rot: (((i.rot + degrees) % 360) + 360) % 360 };
  });
};

/* ---------- pictures ---------- */

/** Puts a picture into the selected picture frame, or makes a frame for it at `at`. */
export const placeAsset = (asset: Asset, make: (asset: Asset) => Item) => {
  const target = editable().find((i) => i.type === "image");
  if (target?.type === "image")
    edit((d) =>
      mapItems({ ...d, assets: { ...d.assets, [asset.id]: asset } }, [target.id], (i) =>
        i.type === "image" ? { ...i, asset: asset.id, content: fillFrame(i, asset) } : i,
      ),
    );
  else {
    const item = make(asset);
    edit((d) =>
      insertItems({ ...d, assets: { ...d.assets, [asset.id]: asset } }, get().page, [item]),
    );
    select([item.id]);
  }
};
export const fitPicture = (how: "fill" | "fit" | "center" | "frame") =>
  edit((d) =>
    mapItems(
      d,
      editable().map((i) => i.id),
      (i) => {
        const a = i.type === "image" && i.asset ? d.assets[i.asset] : null;
        if (i.type !== "image" || !a) return i;
        const { scale, x, y } = i.content;
        if (how === "frame")
          return {
            ...i,
            x: i.x + x,
            y: i.y + y,
            w: a.w * scale,
            h: a.h * scale,
            content: { x: 0, y: 0, scale },
          };
        if (how === "center")
          return {
            ...i,
            content: { scale, x: (i.w - a.w * scale) / 2, y: (i.h - a.h * scale) / 2 },
          };
        return { ...i, content: fillFrame(i, a, how === "fit") };
      },
    ),
  );

/* ---------- text ---------- */

export const patchStory = (id: Id, fn: (s: Story) => Story, also = {}, merge?: string) =>
  edit(
    (d) => (d.stories[id] ? { ...d, stories: { ...d.stories, [id]: fn(d.stories[id]) } } : d),
    also,
    merge,
  );
const range = (t: { anchor: number; focus: number }) =>
  [Math.min(t.anchor, t.focus), Math.max(t.anchor, t.focus)] as const;

/** Types over the selection. \n starts a new paragraph. */
export const typeAtCaret = (text: string) => {
  const t = get().text;
  if (!t) return;
  const [a, b] = range(t);
  const to = a + text.replace(/\r\n?/g, "\n").length;
  // Each word, and each paragraph, is its own undo step.
  patchStory(
    t.story,
    (s) => {
      const typed = st.typeText(s, a, b, text, t.look ?? undefined);
      const at = st.locate(s, a);
      const level = get().doc.paraStyles.find((y) => y.id === s.paras[at.p].style)?.level;
      // Enter at the end of a heading goes on in body text.
      return text === "\n" && level && at.o === st.paraLength(s.paras[at.p])
        ? st.setParaStyle(typed, to, to, BODY)
        : typed;
    },
    { text: { ...t, anchor: to, focus: to, look: null } },
    text === " " || text === "\n" ? `space${to}` : "typing",
  );
};
/** Deletes the selection, or from the caret to `to`. */
export const deleteText = (to?: number) => {
  const { text: t, doc } = get();
  if (!t) return;
  let [a, b] = range(t);
  if (a === b && to !== undefined) [a, b] = range({ anchor: a, focus: to });
  b = Math.min(b, st.storyLength(doc.stories[t.story]));
  a = Math.max(0, a);
  if (a >= b) return;
  patchStory(
    t.story,
    (s) => st.replace(s, a, b, []),
    { text: { ...t, anchor: a, focus: a, look: null } },
    "deleting",
  );
};
/** Puts formatted paragraphs over the selection, for paste. */
export const insertParas = (paras: Para[]) => {
  const t = get().text;
  if (!t || !paras.length) return;
  const [a, b] = range(t);
  const to = a + st.storyLength({ id: "", frames: [], paras });
  patchStory(t.story, (s) => st.replace(s, a, b, paras), {
    text: { ...t, anchor: to, focus: to, look: null },
  });
};
export const selectedParas = (): Para[] => {
  const { text: t, doc } = get();
  return t && t.anchor !== t.focus ? st.slice(doc.stories[t.story], ...range(t)) : [];
};

/** What formatting applies to: the selected text, or all text of the selected frames and tables. */
export const textTargets = (s = get()): { story: Id; from: number; to: number }[] => {
  if (s.text) {
    const [from, to] = range(s.text);
    return s.doc.stories[s.text.story] ? [{ story: s.text.story, from, to }] : [];
  }
  return [...new Set(selected(s).flatMap(storiesOf))]
    .filter((id) => s.doc.stories[id])
    .map((id) => ({ story: id, from: 0, to: st.storyLength(s.doc.stories[id]) }));
};
const onTargets = (fn: (s: Story, from: number, to: number) => Story, merge?: string) => {
  const targets = textTargets();
  if (!targets.length) return;
  edit(
    (d) => {
      const stories = { ...d.stories };
      for (const t of targets) stories[t.story] = fn(stories[t.story], t.from, t.to);
      return { ...d, stories };
    },
    {},
    merge,
  );
};
export const formatChar = (props: Partial<CharProps>, merge?: string) => {
  const { text: t, doc } = get();
  if (t && t.anchor === t.focus) {
    const s = doc.stories[t.story];
    if (s && st.paraLength(s.paras[st.locate(s, t.focus).p])) {
      const run = st.runAt(s, t.focus);
      const look = { ...run, ...t.look };
      set({ text: { ...t, look: { style: look.style, over: { ...look.over, ...props } } } });
      return;
    }
  }
  onTargets((s, a, b) => st.setChar(s, a, b, props), merge);
};
export const formatPara = (props: Partial<ParaProps>, merge?: string) =>
  onTargets((s, a, b) => st.setPara(s, a, b, props), merge);
export const applyParaStyle = (id: Id) => onTargets((s, a, b) => st.setParaStyle(s, a, b, id));
export const applyCharStyle = (id: Id | null) => {
  const t = get().text;
  if (t && t.anchor === t.focus) set({ text: { ...t, look: { style: id, over: {} } } });
  else onTargets((s, a, b) => st.setCharStyle(s, a, b, id));
};
export const clearFormatting = () => onTargets(st.clearOverrides);

export interface Look {
  char: CharProps;
  para: ParaProps;
  paraStyle: Id;
  charStyle: Id | null;
  /** Something was changed on top of the styles. */
  changed: boolean;
  /** Names of properties that differ within the targets. */
  mixed: Set<string>;
}
/** The formatting the panels show. Null when there is no text to format. */
export const currentLook = (s = get()): Look | null => {
  let look: Look | null = null;
  for (const t of textTargets(s)) {
    const story = s.doc.stories[t.story];
    const a = st.locate(story, t.from),
      b = st.locate(story, t.to);
    for (let p = a.p; p <= b.p; p++) {
      const q = story.paras[p];
      let at = st.paraStart(story, p);
      const caret = t.from === t.to;
      const runs: Run[] = caret ? [{ ...st.runAt(story, t.from), ...s.text?.look }] : q.runs;
      for (const r of runs) {
        const end = at + r.text.length;
        const inside = caret || q.runs.length === 1 || (end > t.from && at < t.to);
        at = end;
        if (!inside) continue;
        const char = charProps(s.doc, q, r),
          para = paraProps(s.doc, q);
        const changed = Object.keys(r.over).length + Object.keys(q.over).length > 0;
        if (!look) {
          look = { char, para, paraStyle: q.style, charStyle: r.style, changed, mixed: new Set() };
          continue;
        }
        look.changed ||= changed;
        if (look.paraStyle !== q.style) look.mixed.add("paraStyle");
        if (look.charStyle !== r.style) look.mixed.add("charStyle");
        for (const [was, now] of [
          [look.char, char],
          [look.para, para],
        ] as [object, object][])
          for (const [k, v] of Object.entries(now))
            if (JSON.stringify((was as Record<string, unknown>)[k]) !== JSON.stringify(v))
              look.mixed.add(k);
      }
    }
  }
  return look;
};

/** Continues the text of one frame in another. An empty target joins as it is; its own text goes to the end. */
export const threadFrames = (from: Id, to: Id): boolean => {
  const { doc } = get();
  const a = findItem(doc, from),
    b = findItem(doc, to);
  if (a?.type !== "text" || b?.type !== "text" || a.story === b.story) return false;
  if (!!baseOfSurface(surfaceOf(doc, from) as Id) !== !!baseOfSurface(surfaceOf(doc, to) as Id)) {
    toast("Text cannot flow between a page and a base page.", true);
    return false;
  }
  edit(
    (d) => {
      const sa = d.stories[a.story],
        sb = d.stories[b.story];
      const at = sa.frames.indexOf(from) + 1;
      const stories = { ...d.stories };
      delete stories[sb.id];
      stories[sa.id] = {
        ...sa,
        frames: [...sa.frames.slice(0, at), ...sb.frames, ...sa.frames.slice(at)],
        paras: st.storyLength(sb) ? [...sa.paras, ...sb.paras] : sa.paras,
      };
      return mapItems({ ...d, stories }, sb.frames, (i) => ({ ...i, story: sa.id }) as Item);
    },
    { threading: null, text: null },
  );
  return true;
};
/** Cuts the flow after a frame. The frames that followed get an empty story of their own. */
export const unthread = (after: Id) =>
  edit((d) => {
    const item = findItem(d, after);
    if (item?.type !== "text") return d;
    const s = d.stories[item.story],
      at = s.frames.indexOf(after) + 1,
      rest = s.frames.slice(at);
    if (!rest.length) return d;
    const made = newStory(rest);
    return mapItems(
      {
        ...d,
        stories: { ...d.stories, [s.id]: { ...s, frames: s.frames.slice(0, at) }, [made.id]: made },
      },
      rest,
      (i) => ({ ...i, story: made.id }) as Item,
    );
  });

/* ---------- tables ---------- */

/** The cell being edited, or the first cell of the selected table. */
export const currentCell = (): { table: TableItem; row: number; col: number } | null => {
  const s = get();
  if (s.text) return cellOf(s.doc, s.text.story);
  const t = editable(s).find((i): i is TableItem => i.type === "table");
  return t ? { table: t, row: t.rows.length - 1, col: t.cols.length - 1 } : null;
};
const setTable = (d: Doc, t: TableItem): Doc =>
  mapItems(d, [t.id], () => ({
    ...t,
    w: t.cols.reduce((a, b) => a + b, 0),
    h: t.rows.reduce((a, b) => a + b, 0),
  }));
/** Adds a row or column after the current cell. */
export const addTableLine = (kind: "row" | "col") => {
  const at = currentCell();
  if (!at) return;
  const { table: t, row, col } = at;
  const made = Array.from({ length: kind === "row" ? t.cols.length : t.rows.length }, () =>
    newStory(),
  );
  // New cells look like the ones they were added next to.
  const { doc } = get();
  const alike = (s: Story, like: Id): Story => {
    const p = doc.stories[like]?.paras[0];
    return p ? { ...s, paras: [{ ...p, runs: [{ ...p.runs[0], text: "" }] }] } : s;
  };
  const stories = made.map((s, i) =>
    alike(s, kind === "row" ? t.cells[row][i].story : t.cells[i][col].story),
  );
  const next: TableItem =
    kind === "row"
      ? {
          ...t,
          rows: t.rows.toSpliced(row + 1, 0, t.rows[row]),
          cells: t.cells.toSpliced(
            row + 1,
            0,
            stories.map((s) => ({ story: s.id, fill: null })),
          ),
        }
      : {
          ...t,
          cols: t.cols.toSpliced(col + 1, 0, t.cols[col]),
          cells: t.cells.map((r, i) =>
            r.toSpliced(col + 1, 0, { story: stories[i].id, fill: null }),
          ),
        };
  edit((d) => setTable(putStories(d, stories), next));
};
export const removeTableLine = (kind: "row" | "col") => {
  const at = currentCell();
  if (!at) return;
  const { table: t, row, col } = at;
  if ((kind === "row" ? t.rows : t.cols).length < 2) return;
  const gone = kind === "row" ? t.cells[row] : t.cells.map((r) => r[col]);
  const next: TableItem =
    kind === "row"
      ? { ...t, rows: t.rows.toSpliced(row, 1), cells: t.cells.toSpliced(row, 1) }
      : { ...t, cols: t.cols.toSpliced(col, 1), cells: t.cells.map((r) => r.toSpliced(col, 1)) };
  edit(
    (d) => {
      const stories = { ...d.stories };
      for (const c of gone) delete stories[c.story];
      return setTable({ ...d, stories }, next);
    },
    { text: null },
  );
};

/* ---------- pages ---------- */

export const addPages = (n = 1, after: Id = get().page, base?: Id | null) => {
  const { doc } = get();
  const at = doc.pages.findIndex((p) => p.id === after);
  const like = doc.pages[at] ?? doc.pages[doc.pages.length - 1];
  const made = Array.from({ length: n }, () => newPage(base === undefined ? like.base : base));
  edit((d) => ({ ...d, pages: d.pages.toSpliced(at < 0 ? d.pages.length : at + 1, 0, ...made) }));
  return made.map((p) => p.id);
};
export const removePages = (ids: Id[]) => {
  const { doc } = get();
  if (ids.length >= doc.pages.length) {
    toast("A document needs at least one page.", true);
    return;
  }
  const first = doc.pages.findIndex((p) => ids.includes(p.id));
  edit(
    (d) => {
      const next = dropItems(
        d,
        d.pages.filter((p) => ids.includes(p.id)).flatMap((p) => p.items.map((i) => i.id)),
      );
      return { ...next, pages: next.pages.filter((p) => !ids.includes(p.id)) };
    },
    {
      sel: [],
      text: null,
      page: doc.pages.filter((p) => !ids.includes(p.id))[Math.max(0, first - 1)].id,
    },
  );
};
export const duplicatePage = (id: Id) => {
  const made = newId("p");
  edit((d) => {
    const at = d.pages.findIndex((p) => p.id === id);
    if (at < 0) return d;
    const { items, stories } = cloneItems(d, d.pages[at].items);
    const page: Page = { ...d.pages[at], id: made, items, section: null };
    return putStories({ ...d, pages: d.pages.toSpliced(at + 1, 0, page) }, stories);
  });
  return made;
};
/** Moves a page so that it comes before the page now at `to`. */
export const movePage = (id: Id, to: number) =>
  edit((d) => {
    const from = d.pages.findIndex((p) => p.id === id);
    if (from < 0 || to === from || to === from + 1) return d;
    const pages = d.pages.toSpliced(from, 1);
    pages.splice(to > from ? to - 1 : to, 0, d.pages[from]);
    return { ...d, pages };
  });
export const patchPage = (id: Id, props: Partial<Page>) =>
  edit((d) => ({ ...d, pages: d.pages.map((p) => (p.id === id ? { ...p, ...props } : p)) }));
export const setBase = (pages: Id[], base: Id | null) =>
  edit((d) => ({
    ...d,
    pages: d.pages.map((p) => (pages.includes(p.id) ? { ...p, base, detached: [] } : p)),
  }));
export const setSection = (page: Id, section: Section | null) => patchPage(page, { section });

export const addBase = () => {
  const id = newId("b");
  edit((d) => {
    let n = d.bases.length;
    const name = () => `Base ${String.fromCharCode(65 + (n % 26))}`;
    while (d.bases.some((b) => b.name === name()) && n < 60) n++;
    return { ...d, bases: [...d.bases, { id, name: name(), left: [], right: [] }] };
  });
  return id;
};
export const renameBase = (id: Id, name: string) =>
  edit((d) => ({ ...d, bases: d.bases.map((b) => (b.id === id ? { ...b, name } : b)) }));
export const removeBase = (id: Id) =>
  edit(
    (d) => {
      const base = d.bases.find((b) => b.id === id);
      if (!base) return d;
      const next = dropItems(
        d,
        [...base.left, ...base.right].map((i) => i.id),
      );
      return {
        ...next,
        bases: next.bases.filter((b) => b.id !== id),
        pages: next.pages.map((p) => (p.base === id ? { ...p, base: null, detached: [] } : p)),
      };
    },
    { base: null },
  );
/** Copies base items onto a page so that they can be changed there. All of them without `only`. */
export const detachBaseItems = (page: Id, only?: Id[]) => {
  const made: Id[] = [];
  edit((d) => {
    const p = d.pages.find((q) => q.id === page);
    if (!p) return d;
    const from = baseItems(d, p).filter((i) => !only || only.includes(i.id));
    if (!from.length) return d;
    const { items, stories } = cloneItems(d, from);
    made.push(...items.map((i) => i.id));
    return putStories(
      {
        ...d,
        pages: d.pages.map((q) =>
          q === p
            ? {
                ...q,
                // Under the page's own items, as they were.
                items: [...items.map((i) => ({ ...i, locked: false })), ...q.items],
                detached: [...q.detached, ...from.map((i) => i.id)],
              }
            : q,
        ),
      },
      stories,
    );
  });
  select(made);
};
export const addGuide = (page: Id, axis: "x" | "y", pos: number) =>
  edit((d) => ({
    ...d,
    pages: d.pages.map((p) => (p.id === page ? { ...p, guides: [...p.guides, { axis, pos }] } : p)),
  }));

/* ---------- document ---------- */

/** Changes what the document is printed on. The inks of its colors stay as they are. */
export const setProfile = (profile: ProfileId | null, custom?: CustomProfile) =>
  edit((d) => ({
    ...d,
    setup: { ...d.setup, profile },
    customProfile: custom ?? d.customProfile,
  }));

export const setSetup = (setup: Partial<Setup>, customProfile?: CustomProfile | null) =>
  edit((d) => ({
    ...d,
    setup: { ...d.setup, ...setup },
    customProfile: customProfile === undefined ? d.customProfile : customProfile,
  }));

export const patchLayer = (id: Id, props: Partial<Doc["layers"][number]>) =>
  edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? { ...l, ...props } : l)) }));
export const addLayer = (color: string) => {
  const id = newId("l");
  edit(
    (d) => ({
      ...d,
      layers: [
        ...d.layers,
        { id, name: `Layer ${d.layers.length + 1}`, color, hidden: false, locked: false },
      ],
    }),
    { layer: id },
  );
};
export const removeLayer = (id: Id) =>
  edit((d) => {
    if (d.layers.length < 2) return d;
    const ids = [...d.pages.map((p) => p.items), ...d.bases.flatMap((b) => [b.left, b.right])]
      .flat()
      .filter((i) => i.layer === id)
      .map((i) => i.id);
    const next = dropItems(d, ids);
    return { ...next, layers: next.layers.filter((l) => l.id !== id) };
  });
export const moveLayer = (id: Id, to: number) =>
  edit((d) => {
    const from = d.layers.findIndex((l) => l.id === id);
    if (from < 0 || from === to) return d;
    const layers = d.layers.toSpliced(from, 1);
    layers.splice(to, 0, d.layers[from]);
    return { ...d, layers };
  });

export const addSwatch = (s: Omit<Swatch, "id">): Id => {
  const id = newId("c");
  edit((d) => ({ ...d, swatches: [...d.swatches, { ...s, id }] }));
  return id;
};
export const patchSwatch = (id: Id, props: Partial<Swatch>, merge?: string) =>
  edit(
    (d) => ({ ...d, swatches: d.swatches.map((s) => (s.id === id ? { ...s, ...props } : s)) }),
    {},
    merge,
  );
/** Removes a swatch. Whatever used it turns to `into`. */
export const removeSwatch = (id: Id, into: Id = BLACK) =>
  edit((d) => {
    if (id === into) return d;
    // A paint is the only object with both keys, so one pass over the plain data finds them all.
    const fix = <T>(v: T): T => {
      if (Array.isArray(v)) {
        let same = true;
        const out = v.map((x) => {
          const y = fix(x);
          if (y !== x) same = false;
          return y;
        });
        return (same ? v : out) as T;
      }
      if (!v || typeof v !== "object") return v;
      const o = v as Record<string, unknown>;
      if (o.swatch === id && "tint" in o) return { ...o, swatch: into } as T;
      let out: Record<string, unknown> | null = null;
      for (const k in o) {
        const y = fix(o[k]);
        if (y !== o[k]) {
          out ??= { ...o };
          out[k] = y;
        }
      }
      return (out ?? o) as T;
    };
    const { assets, swatches, ...rest } = d;
    return { ...fix(rest), assets, swatches: swatches.filter((s) => s.id !== id) };
  });

export const addParaStyle = (from?: Look | null): Id => {
  const id = newId("y");
  edit((d) => {
    const made: ParaStyle = {
      id,
      name: `Style ${d.paraStyles.length + 1}`,
      basedOn: from?.paraStyle ?? BODY,
      char: {},
      para: {},
      level: 0,
    };
    return { ...d, paraStyles: [...d.paraStyles, made] };
  });
  return id;
};
export const patchParaStyle = (id: Id, fn: (s: ParaStyle) => ParaStyle, merge?: string) =>
  edit(
    (d) => ({ ...d, paraStyles: d.paraStyles.map((s) => (s.id === id ? fn(s) : s)) }),
    {},
    merge,
  );
export const addCharStyle = (): Id => {
  const id = newId("y");
  edit((d) => ({
    ...d,
    charStyles: [
      ...d.charStyles,
      { id, name: `Character style ${d.charStyles.length + 1}`, basedOn: null, char: {} },
    ],
  }));
  return id;
};
export const patchCharStyle = (id: Id, fn: (s: CharStyle) => CharStyle, merge?: string) =>
  edit(
    (d) => ({ ...d, charStyles: d.charStyles.map((s) => (s.id === id ? fn(s) : s)) }),
    {},
    merge,
  );
/** Removes a style. Text that used it goes to the style it was based on. Body cannot be removed. */
export const removeStyle = (kind: "para" | "char", id: Id) =>
  edit((d) => {
    if (id === BODY) return d;
    const parent =
      (kind === "para" ? d.paraStyles : d.charStyles).find((s) => s.id === id)?.basedOn ?? null;
    const drop = <T extends { id: Id; basedOn: Id | null }>(all: T[]) =>
      all.filter((s) => s.id !== id).map((s) => (s.basedOn === id ? { ...s, basedOn: parent } : s));
    const stories = Object.fromEntries(
      Object.values(d.stories).map((s) => [
        s.id,
        {
          ...s,
          paras: s.paras.map((p) =>
            kind === "para"
              ? p.style === id
                ? { ...p, style: parent ?? BODY }
                : p
              : { ...p, runs: p.runs.map((r) => (r.style === id ? { ...r, style: parent } : r)) },
          ),
        },
      ]),
    );
    return kind === "para"
      ? { ...d, stories, paraStyles: drop(d.paraStyles) }
      : { ...d, stories, charStyles: drop(d.charStyles) };
  });
/** Changes the style of the current text to look like that text, and clears what was changed on top. */
export const redefineStyle = () => {
  const s = get(),
    t = textTargets(s)[0],
    look = currentLook(s);
  if (!t || !look) return;
  const story = s.doc.stories[t.story],
    at = st.locate(story, t.from).p,
    p = story.paras[at],
    run = st.runAt(story, t.from);
  const from = st.paraStart(story, at);
  edit((d) => ({
    ...d,
    paraStyles: d.paraStyles.map((y) =>
      y.id === p.style
        ? { ...y, char: { ...y.char, ...run.over }, para: { ...y.para, ...p.over } }
        : y,
    ),
    stories: { ...d.stories, [story.id]: st.clearOverrides(story, from, from + st.paraLength(p)) },
  }));
};
