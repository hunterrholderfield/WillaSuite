import { host, words } from "../host";
import type { Change } from "../host/host";
import { same, trim } from "../model/edits";
import { noFilter, type Place } from "../model/library";
import type { Album, Edits, Filter, Patch, Photo, Preset } from "../model/types";
import {
  currentPhoto,
  type Dialog,
  defaults,
  editsOf,
  get,
  keptEdits,
  type Screen,
  type Settings,
  type State,
  type Step,
  say,
  set,
  type Tool,
  targets,
  visible,
} from "./store";

/** Writes one after the other, so that an older change never lands on top of a newer one. */
let writing: Promise<unknown> = Promise.resolve();
const write = (work: () => Promise<unknown>) => {
  writing = writing.then(work).catch((e) => say(words(e), true));
  return writing;
};

/** Runs something that can fail and tells people when it does. */
export const attempt = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await work();
  } catch (e) {
    say(words(e), true);
  }
};

/* ---------- changing photos ---------- */

const withPhotos = (photos: Map<number, Photo>, changes: Change[]) => {
  const next = new Map(photos);
  for (const { id, patch } of changes) {
    const old = next.get(id);
    if (old) next.set(id, { ...old, ...patch });
  }
  return next;
};

const MERGE = 900;
const LIMIT = 300;

const remember = (undo: Step[], step: Step): Step[] => {
  const last = undo[undo.length - 1];
  if (
    last &&
    step.key &&
    last.key === step.key &&
    step.time - last.time < MERGE &&
    last.photos.length === step.photos.length &&
    last.photos.every((c, i) => c.id === step.photos[i].id)
  ) {
    const photos = last.photos.map((c, i) => ({
      id: c.id,
      before: { ...step.photos[i].before, ...c.before },
      after: { ...c.after, ...step.photos[i].after },
    }));
    return [...undo.slice(0, -1), { ...step, photos }];
  }
  return [...undo.slice(-LIMIT), step];
};

/** When a photo leaves the screen because of a change, its neighbor takes its place. */
const follow = (before: State, after: State): Partial<State> => {
  if (before.current === null) return {};
  const now = visible(after);
  if (now.some((p) => p.id === before.current)) return {};
  const old = visible(before),
    at = old.findIndex((p) => p.id === before.current);
  if (at < 0) return {};
  const left = new Set(now.map((p) => p.id)),
    next = [...old.slice(at + 1), ...old.slice(0, at).reverse()].find((p) => left.has(p.id));
  if (!next)
    return { current: null, selected: [], screen: before.screen === "edit" ? "edit" : "grid" };
  return { current: next.id, selected: [next.id] };
};

export const change = (changes: Change[], label: string, key = "") => {
  const s = get(),
    photos = changes.flatMap(({ id, patch }) => {
      const p = s.photos.get(id);
      if (!p) return [];
      const keys = Object.keys(patch) as (keyof Patch)[];
      if (keys.every((k) => same(p[k], patch[k]))) return [];
      const before = Object.fromEntries(keys.map((k) => [k, p[k]])) as Patch;
      return [{ id, before, after: patch }];
    });
  if (!photos.length) return;
  const real = photos.map(({ id, after }) => ({ id, patch: after }));
  set((s) => ({
    photos: withPhotos(s.photos, real),
    undo: remember(s.undo, { label, key, time: Date.now(), photos, albums: [] }),
    redo: [],
  }));
  // Someone who is editing a photo keeps it, even if the filter no longer matches.
  if (s.screen !== "edit") set(follow(s, get()));
  write(() => host.update(real));
};

const replay = (step: Step, way: "before" | "after") => {
  const changes = step.photos.map((c) => ({ id: c.id, patch: c[way] })),
    albums = new Map(step.albums.map((a) => [a.id, a[way]]));
  set((s) => ({
    live: null,
    photos: changes.length ? withPhotos(s.photos, changes) : s.photos,
    albums: albums.size
      ? s.albums.map((a) => ({ ...a, photos: albums.get(a.id) ?? a.photos }))
      : s.albums,
  }));
  if (changes.length) write(() => host.update(changes));
  for (const a of get().albums) if (albums.has(a.id)) write(() => host.saveAlbum(a));
  // Show what changed instead of changing something out of sight.
  const s = get();
  if (changes.length === 1 && s.screen !== "grid" && s.photos.has(changes[0].id))
    set({ current: changes[0].id, selected: [changes[0].id] });
  const edits = currentPhoto(get())?.edits;
  if (!edits?.masks?.some((m) => m.id === s.mask)) set({ mask: null });
  if (!edits?.heals?.some((h) => h.id === s.heal)) set({ heal: null });
};

export const undo = () => {
  settle();
  const step = get().undo.at(-1);
  if (!step) return;
  set((s) => ({ undo: s.undo.slice(0, -1), redo: [...s.redo, step] }));
  replay(step, "before");
};
export const redo = () => {
  const step = get().redo.at(-1);
  if (!step) return;
  set((s) => ({ redo: s.redo.slice(0, -1), undo: [...s.undo, step] }));
  replay(step, "after");
};

/** Rates, flags or labels, and moves on when people asked for that. */
export const mark = (patch: Pick<Patch, "rating" | "flag" | "label">, label: string) => {
  const s = get(),
    ids = targets(s);
  if (!ids.length) return;
  change(
    ids.map((id) => ({ id, patch })),
    label,
  );
  if (s.settings.advance && ids.length === 1 && get().current === s.current) step(1);
};

/* ---------- editing ---------- */

let stamp = 0;
/** Different for every change, so that small pictures know when they are old. */
const now = () => {
  stamp = Math.max(Date.now(), stamp + 1);
  return stamp;
};

/** What to keep of an edit. */
export const editPatch = (p: Photo, edits: Partial<Edits>): Patch => {
  const left = trim(edits, p.raw);
  return { edits: left, edited: left ? now() : 0 };
};

let liveLabel = "",
  liveKey = "";

/** Shows a change while it is being dragged. `settle` keeps it. */
export const sketch = (
  part: Partial<Edits> | ((e: Edits) => Partial<Edits>),
  label: string,
  key = label,
) => {
  const s = get(),
    p = currentPhoto(s);
  if (!p) return;
  const e = editsOf(s, p);
  liveLabel = label;
  liveKey = key;
  set({ live: { id: p.id, edits: { ...e, ...(typeof part === "function" ? part(e) : part) } } });
};

export const settle = () => {
  const { live, photos } = get();
  if (!live) return;
  const p = photos.get(live.id);
  set({ live: null });
  if (!p || same(live.edits, keptEdits(p))) return;
  change([{ id: p.id, patch: editPatch(p, live.edits) }], liveLabel, `${liveKey}:${p.id}`);
};

export const edit = (
  part: Partial<Edits> | ((e: Edits) => Partial<Edits>),
  label: string,
  key?: string,
) => {
  sketch(part, label, key);
  settle();
};

export const forget = () => set({ live: null });

/** Applies settings to several photos. Everything else about them stays. */
export const spread = (ids: number[], part: Partial<Edits>, label: string) => {
  settle();
  const { photos } = get();
  change(
    ids.flatMap((id) => {
      const p = photos.get(id);
      return p ? [{ id, patch: editPatch(p, { ...p.edits, ...part }) }] : [];
    }),
    label,
  );
};

export const reset = (ids: number[]) => {
  settle();
  change(
    ids.map((id) => ({ id, patch: { edits: null, edited: 0 } })),
    "Reset",
  );
  set({ mask: null, heal: null });
};

export const applyPreset = (preset: Preset, ids = targets(get())) => {
  // A look replaces the one before it, but leaves the crop, masks and repairs alone.
  spread(ids, preset.edits, preset.name);
};

/* ---------- albums ---------- */

export const saveAlbum = async (album: Album) => {
  const id = await attempt(() => host.saveAlbum(album));
  if (id === undefined) return;
  const made = { ...album, id };
  set((s) => ({
    albums: [...s.albums.filter((a) => a.id !== id), made].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
  }));
  return made;
};

const setAlbumPhotos = (id: number, photos: number[], label: string) => {
  const album = get().albums.find((a) => a.id === id);
  if (!album || same(album.photos, photos)) return;
  const before = get(),
    next = { ...album, photos };
  set((s) => ({
    albums: s.albums.map((a) => (a.id === id ? next : a)),
    undo: [
      ...s.undo.slice(-LIMIT),
      {
        label,
        key: "",
        time: Date.now(),
        photos: [],
        albums: [{ id, before: album.photos, after: photos }],
      },
    ],
    redo: [],
  }));
  set(follow(before, get()));
  write(() => host.saveAlbum(next));
};

export const addToAlbum = (id: number, ids: number[]) => {
  const album = get().albums.find((a) => a.id === id);
  if (!album || album.rule) return;
  const fresh = ids.filter((p) => !album.photos.includes(p));
  if (!fresh.length) return say(`Already in ${album.name}.`);
  setAlbumPhotos(id, [...album.photos, ...fresh], "Add to album");
  say(`Added ${fresh.length === 1 ? "1 photo" : `${fresh.length} photos`} to ${album.name}.`);
};

export const takeFromAlbum = (id: number, ids: number[]) => {
  const album = get().albums.find((a) => a.id === id),
    out = new Set(ids);
  if (album)
    setAlbumPhotos(
      id,
      album.photos.filter((p) => !out.has(p)),
      "Take out of album",
    );
};

export const deleteAlbum = async (id: number) => {
  await attempt(async () => {
    await host.deleteAlbum(id);
    set((s) => ({
      albums: s.albums.filter((a) => a.id !== id),
      place: s.place.kind === "album" && s.place.id === id ? { kind: "all" } : s.place,
      undo: s.undo.filter((u) => !u.albums.some((a) => a.id === id)),
      redo: s.redo.filter((u) => !u.albums.some((a) => a.id === id)),
    }));
  });
};

/* ---------- taking photos out ---------- */

/** Forgets photos on this side, after the desktop side did. */
export const drop = (ids: number[]) => {
  const gone = new Set(ids),
    s = get(),
    photos = new Map(s.photos);
  for (const id of ids) photos.delete(id);
  const without = (steps: Step[]) =>
    steps.flatMap((u) => {
      const photos = u.photos.filter((c) => !gone.has(c.id)),
        keep = (list: number[]) => list.filter((id) => !gone.has(id)),
        albums = u.albums.map((a) => ({ ...a, before: keep(a.before), after: keep(a.after) }));
      return photos.length || albums.length ? [{ ...u, photos, albums }] : [];
    });
  const next: Partial<State> = {
    photos,
    albums: s.albums.map((a) => ({ ...a, photos: a.photos.filter((id) => !gone.has(id)) })),
    undo: without(s.undo),
    redo: without(s.redo),
    selected: s.selected.filter((id) => !gone.has(id)),
    live: s.live && gone.has(s.live.id) ? null : s.live,
  };
  set({ ...next, ...follow(s, { ...s, ...next }) });
  if (get().current !== null && gone.has(get().current as number)) set({ current: null });
};

export const remove = async (ids: number[], trash: boolean) => {
  settle();
  const gone = await attempt(async () => {
    await writing;
    return host.remove(ids, trash);
  });
  if (gone) drop(gone);
};

export const forgetFolder = async (path: string) => {
  const s = get(),
    other = s.roots.filter((r) => r !== path),
    { within } = await import("../model/library"),
    ids = [...s.photos.values()]
      .filter((p) => within(p.path, path) && !other.some((r) => within(p.path, r)))
      .map((p) => p.id);
  await attempt(async () => {
    const roots = await host.forgetFolder(path);
    set({ roots, place: { kind: "all" } });
    drop(await host.remove(ids, false));
  });
};

export const duplicate = async () => {
  const p = currentPhoto(get());
  if (!p) return;
  settle();
  const made = await attempt(async () => {
    await writing;
    return host.duplicate(p.id);
  });
  if (!made) return;
  set((s) => ({
    photos: new Map(s.photos).set(made.id, made),
    albums: s.albums,
    current: made.id,
    selected: [made.id],
  }));
  if (get().place.kind === "album") {
    const { place } = get();
    if (place.kind === "album") addToAlbum(place.id, [made.id]);
  }
  say("Made another version. Both use the same file.");
};

/* ---------- moving around ---------- */

const calm = { mask: null, heal: null, picking: null, trying: null } as const;

export const go = (place: Place) => {
  settle();
  set((s) => ({
    place,
    selected: [],
    current: null,
    screen: "grid",
    ...calm,
    filter: s.filter,
  }));
};

export const show = (screen: Screen) => {
  settle();
  const s = get(),
    list = visible(s);
  let { current, selected } = s;
  if (screen !== "grid" && (current === null || !s.photos.has(current))) {
    current = selected.at(-1) ?? list[0]?.id ?? null;
    if (current === null) return;
  }
  if (screen === "compare") {
    if (selected.length < 2) {
      const at = list.findIndex((p) => p.id === current);
      const other = list[at + 1] ?? list[at - 1];
      if (!other) return say("Comparing needs two photos.");
      selected = [current as number, other.id];
    } else selected = selected.slice(0, 4);
    if (!selected.includes(current as number)) current = selected[0];
  } else if (screen !== "grid" && current !== null && !selected.includes(current))
    selected = [current];
  set({ screen, current, selected, ...calm, look: { zoom: 0, x: 0.5, y: 0.5 } });
  if (screen === "edit" && current !== null) host.noteRecent(current).catch(() => {});
};

export const open = (id: number, screen: Screen = get().screen) => {
  settle();
  set((s) => ({
    current: id,
    selected: s.screen === "edit" && s.selected.includes(id) ? s.selected : [id],
    screen,
    ...calm,
    look: screen === s.screen && s.screen !== "grid" ? s.look : { zoom: 0, x: 0.5, y: 0.5 },
  }));
  if (screen === "edit") host.noteRecent(id).catch(() => {});
};

/** Goes to the photo that is some places further. */
export const step = (by: number, extend = false) => {
  const s = get(),
    comparing = s.screen === "compare",
    list = comparing ? s.selected.flatMap((id) => s.photos.get(id) ?? []) : visible(s);
  if (!list.length) return;
  const at = list.findIndex((p) => p.id === s.current),
    to = at < 0 ? 0 : Math.min(list.length - 1, Math.max(0, at + by)),
    { id } = list[to];
  if (id === s.current) return;
  if (comparing) return set({ current: id });
  settle();
  set({
    current: id,
    selected: extend ? [...s.selected.filter((x) => x !== id), id] : [id],
    ...calm,
  });
  if (s.screen === "edit") host.noteRecent(id).catch(() => {});
};

/** What a click in the grid picks. */
export const choose = (id: number, how: "one" | "toggle" | "range") => {
  const s = get();
  if (how === "one") return set({ current: id, selected: [id] });
  if (how === "toggle") {
    const selected = s.selected.includes(id)
      ? s.selected.filter((x) => x !== id)
      : [...s.selected, id];
    return set({ selected, current: selected.includes(id) ? id : (selected.at(-1) ?? null) });
  }
  const list = visible(s).map((p) => p.id),
    a = Math.max(0, list.indexOf(s.current ?? id)),
    b = list.indexOf(id),
    range = list.slice(Math.min(a, b), Math.max(a, b) + 1);
  set({ selected: [...new Set([...s.selected, ...range])] });
};

export const chooseAll = () => set((s) => ({ selected: visible(s).map((p) => p.id) }));
export const chooseNone = () =>
  set((s) => ({ selected: [], current: s.screen === "grid" ? null : s.current }));

export const setFilter = (part: Partial<Filter>) => {
  set((s) => ({ filter: { ...s.filter, ...part } }));
  const s = get(),
    left = new Set(visible(s).map((p) => p.id));
  set({
    selected: s.selected.filter((id) => left.has(id)),
    current: s.current !== null && left.has(s.current) ? s.current : null,
  });
};
export const clearFilter = () => setFilter(noFilter);

export const setTool = (tool: Tool) => {
  settle();
  set({ tool, ...calm, before: "off", look: { zoom: 0, x: 0.5, y: 0.5 } });
};
export const ask = (dialog: Dialog | null) => {
  settle();
  set({ dialog });
};

/* ---------- settings ---------- */

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export const keep = <K extends keyof Settings>(key: K, value: Settings[K]) => {
  set((s) => ({ settings: { ...s.settings, [key]: value } }));
  // Sliders change a setting many times in a row.
  clearTimeout(timers.get(key));
  timers.set(
    key,
    setTimeout(() => write(() => host.saveSetting(key, value)), 250),
  );
};

/* ---------- start ---------- */

const upsert = (list: Photo[]) =>
  set((s) => {
    const photos = new Map(s.photos);
    for (const p of list) photos.set(p.id, p);
    return { photos };
  });

/** Shows photos that were opened from outside once they are in the library. */
let wanted: string[] = [];
const showWanted = () => {
  if (!wanted.length) return;
  const s = get(),
    found = [...s.photos.values()].filter((p) => wanted.includes(p.path) && !p.version);
  if (!found.length) return;
  wanted = wanted.filter((w) => !found.some((p) => p.path === w));
  settle();
  const more = s.place.kind === "added" && s.screen === "grid" ? s.selected : [];
  set({
    place: { kind: "all" },
    filter: noFilter,
    selected: [...new Set([...more, ...found.map((p) => p.id)])],
    current: found[0].id,
    screen: found.length === 1 && !wanted.length ? "edit" : "grid",
    ...calm,
  });
};

const takeOpened = async () => {
  wanted.push(...(await host.takeOpened()));
  showWanted();
};

export const start = async () => {
  await attempt(async () => {
    await host.listen({
      photos: (list) => {
        upsert(list);
        showWanted();
      },
      missing: (ids, missing) =>
        set((s) => ({
          photos: (() => {
            const next = new Map(s.photos);
            for (const id of ids) {
              const p = next.get(id);
              if (p) next.set(id, { ...p, missing });
            }
            return next;
          })(),
        })),
      roots: (roots) => set({ roots }),
      work: (work) => {
        set((s) => ({
          works: work.finished
            ? s.works.filter((w) => w.id !== work.id)
            : [...s.works.filter((w) => w.id !== work.id), work],
        }));
        if (!work.finished) return;
        const n = work.failed.length;
        if (n)
          say(
            `${n === 1 ? "1 file" : `${n} files`} could not be used: ${work.failed.slice(0, 4).join(", ")}${n > 4 ? " and more" : ""}.`,
            true,
          );
      },
      trouble: (text) => say(text, true),
      opened: () => void takeOpened(),
      dropping: (dropping) => set({ dropping }),
    });
    const all = await host.load();
    set((s) => ({
      // Photos can arrive while the rest is still loading.
      photos: new Map([...all.photos.map((p) => [p.id, p] as const), ...s.photos]),
      albums: all.albums,
      roots: all.roots,
      settings: {
        ...defaults,
        ...(all.settings as Partial<Settings>),
        exportAs: { ...defaults.exportAs, ...(all.settings.exportAs as object) },
      },
      ready: true,
    }));
    await takeOpened();
    await host.refresh();
  });
};
