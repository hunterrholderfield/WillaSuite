import type { Album, Filter, Photo } from "./types";

/** In the order that other photo apps use, so that labels keep their meaning. */
export const labels = [
  { name: "None", show: "transparent" },
  { name: "Red", show: "#e0554f" },
  { name: "Yellow", show: "#e2b93b" },
  { name: "Green", show: "#4fa863" },
  { name: "Blue", show: "#4d8ce0" },
  { name: "Purple", show: "#9a6ad6" },
] as const;

export const noFilter: Filter = {
  text: "",
  rating: 0,
  flag: "any",
  labels: [],
  kind: "any",
  edited: "any",
  camera: "",
  lens: "",
  keyword: "",
  from: "",
  to: "",
};

export const isOpen = (f: Filter) =>
  Object.entries(noFilter).every(([k, v]) => {
    const mine = f[k as keyof Filter];
    return Array.isArray(mine) ? !mine.length : mine === v;
  });

const slash = (path: string) => (path.includes("/") ? "/" : "\\");
export const nameOf = (path: string) => path.slice(path.lastIndexOf(slash(path)) + 1);
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf(slash(path)));
export const stemOf = (path: string) => nameOf(path).replace(/\.[^.]+$/, "");
export const within = (path: string, folder: string) =>
  path.startsWith(folder.endsWith("/") || folder.endsWith("\\") ? folder : folder + slash(path));

/** `2026-12-28`. Photos without a date count by when their file was written. */
export const dayOf = (p: Photo) => {
  if (p.taken) return p.taken.slice(0, 10);
  const d = new Date(p.modified),
    two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const wordsOf = new WeakMap<Photo, string>();
const textOf = (p: Photo) => {
  let text = wordsOf.get(p);
  if (text === undefined) {
    text = plain(
      [p.path, p.title, p.caption, p.camera, p.lens, p.creator, dayOf(p), ...p.keywords].join("\n"),
    );
    wordsOf.set(p, text);
  }
  return text;
};

/** Every word has to appear somewhere. */
export const matcher = (f: Filter): ((p: Photo) => boolean) => {
  const words = plain(f.text).split(/\s+/).filter(Boolean),
    keyword = plain(f.keyword);
  return (p) =>
    p.rating >= f.rating &&
    (f.flag === "any" ||
      (f.flag === "picked" && p.flag === 1) ||
      (f.flag === "unmarked" && p.flag === 0) ||
      (f.flag === "rejected" && p.flag === -1) ||
      (f.flag === "kept" && p.flag !== -1)) &&
    (!f.labels.length || f.labels.includes(p.label)) &&
    (f.kind === "any" || p.raw === (f.kind === "raw")) &&
    (f.edited === "any" || !!p.edited === (f.edited === "yes")) &&
    (!f.camera || p.camera === f.camera) &&
    (!f.lens || p.lens === f.lens) &&
    (!keyword || p.keywords.some((k) => plain(k) === keyword)) &&
    (!f.from || dayOf(p) >= f.from) &&
    (!f.to || dayOf(p) <= f.to) &&
    words.every((w) => textOf(p).includes(w));
};

export type Place =
  | { kind: "all" }
  | { kind: "added" }
  | { kind: "missing" }
  | { kind: "folder"; path: string }
  | { kind: "album"; id: number }
  | { kind: "keyword"; word: string };

export const samePlace = (a: Place, b: Place) => JSON.stringify(a) === JSON.stringify(b);

export type SortBy = "taken" | "added" | "name" | "rating";
export interface Sort {
  by: SortBy;
  /** Newest, last or best first. */
  down: boolean;
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const timeOf = (p: Photo) => {
  if (!p.taken) return p.modified;
  const t = Date.parse(p.taken);
  return Number.isNaN(t) ? p.modified : t;
};

export const sorted = (photos: Photo[], { by, down }: Sort): Photo[] => {
  const keyed = photos.map((p) => ({
      p,
      key: by === "taken" ? timeOf(p) : by === "added" ? p.added : by === "rating" ? p.rating : 0,
      name: nameOf(p.path),
    })),
    way = down ? -1 : 1;
  keyed.sort(
    (a, b) =>
      (by === "name" ? 0 : (a.key - b.key) * way) ||
      names.compare(a.name, b.name) * (by === "name" ? way : 1) ||
      a.p.version - b.p.version ||
      a.p.id - b.p.id,
  );
  return keyed.map((k) => k.p);
};

/** "Just added" means the newest batch: everything within an hour of the last photo. */
const HOUR = 3_600_000;

export const inPlace = (photos: Photo[], place: Place, albums: Album[]): Photo[] => {
  switch (place.kind) {
    case "all":
      return photos;
    case "missing":
      return photos.filter((p) => p.missing);
    case "added": {
      const last = photos.reduce((n, p) => Math.max(n, p.added), 0);
      return photos.filter((p) => p.added > last - HOUR);
    }
    case "folder":
      return photos.filter((p) => within(p.path, place.path));
    case "keyword":
      return photos.filter((p) => p.keywords.includes(place.word));
    case "album": {
      const album = albums.find((a) => a.id === place.id);
      if (!album) return [];
      if (album.rule) return photos.filter(matcher({ ...noFilter, ...album.rule }));
      const inside = new Set(album.photos);
      return photos.filter((p) => inside.has(p.id));
    }
  }
};

export interface Group {
  day: string;
  photos: Photo[];
}

/** Neighbors from the same day go together. */
export const byDay = (photos: Photo[], by: SortBy): Group[] => {
  if (by === "name" || by === "rating") return photos.length ? [{ day: "", photos }] : [];
  const out: Group[] = [],
    dayFor = (p: Photo) =>
      by === "taken" ? dayOf(p) : dayOf({ ...p, taken: null, modified: p.added });
  for (const p of photos) {
    const day = dayFor(p),
      last = out[out.length - 1];
    if (last?.day === day) last.photos.push(p);
    else out.push({ day, photos: [p] });
  }
  return out;
};

const long = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }),
  weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
export const dayText = (day: string) => {
  const d = new Date(`${day}T12:00:00`);
  return Number.isNaN(d.getTime())
    ? { date: day, weekday: "" }
    : { date: long.format(d), weekday: weekday.format(d) };
};

export interface Folder {
  path: string;
  name: string;
  /** With everything below it. */
  count: number;
  children: Folder[];
}

/** The folders that hold photos, under the folders people added. */
export const folderTree = (photos: Photo[], roots: string[]): Folder[] => {
  const counts = new Map<string, number>();
  for (const p of photos) {
    const f = folderOf(p.path);
    counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  const top = roots.filter((r) => !roots.some((o) => o !== r && within(r, o))),
    all = new Map<string, Folder>(),
    get = (path: string): Folder => {
      let f = all.get(path);
      if (!f) {
        f = { path, name: nameOf(path) || path, count: 0, children: [] };
        all.set(path, f);
      }
      return f;
    };
  for (const r of top) get(r);
  for (const [path, n] of counts) {
    const root = top.find((r) => r === path || within(path, r));
    if (!root) {
      // Photos that came in one by one, without their folder.
      get(path).count += n;
      if (!top.includes(path)) top.push(path);
      continue;
    }
    for (let at = path; at !== root; at = folderOf(at)) {
      const f = get(at),
        parent = get(folderOf(at));
      f.count += n;
      if (!parent.children.includes(f)) parent.children.push(f);
    }
    get(root).count += n;
  }
  const order = (list: Folder[]) => {
    list.sort((a, b) => names.compare(a.name, b.name));
    for (const f of list) order(f.children);
  };
  const out = top.map(get);
  order(out);
  return out;
};

export const countWords = (photos: Photo[]) => {
  const counts = new Map<string, number>();
  for (const p of photos) for (const k of p.keywords) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].sort((a, b) => names.compare(a[0], b[0]));
};

export const kindsOf = (photos: Photo[], key: "camera" | "lens") =>
  [...new Set(photos.map((p) => p[key]))].filter(Boolean).sort(names.compare);

/* ---------- words for the information panel ---------- */

export const shutterText = (s: number) => {
  if (s >= 0.3) return `${Number(s.toFixed(1))}\u00a0s`;
  return `1/${Math.round(1 / s)}\u00a0s`;
};

export const sizeText = (bytes: number) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : bytes >= 1e6
      ? `${(bytes / 1e6).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1e3))} KB`;

export const takenText = (taken: string) => {
  const d = new Date(taken);
  return Number.isNaN(d.getTime())
    ? taken
    : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

export const shotText = (p: Photo) =>
  [
    p.focal && `${Math.round(p.focal)}\u00a0mm`,
    p.aperture && `f/${Number(p.aperture.toFixed(1))}`,
    p.shutter && shutterText(p.shutter),
    p.iso && `ISO\u00a0${p.iso}`,
  ]
    .filter(Boolean)
    .join("   ");

/* ---------- the rows of the grid ---------- */

export interface Cell {
  photo: Photo;
  x: number;
  w: number;
}
export type Row =
  | { kind: "day"; y: number; h: number; day: string; count: number }
  | { kind: "photos"; y: number; h: number; cells: Cell[] };

/** Width by height as shown, from what is known without opening the photo. */
export const shapeOf = (p: Photo) => {
  let { width: w, height: h } = p;
  const e = p.edits;
  if (e?.turns && e.turns % 2) [w, h] = [h, w];
  if (e?.crop) {
    w *= e.crop.w;
    h *= e.crop.h;
  } else if (e?.ratio) return e.ratio;
  return Math.min(3, Math.max(0.4, w && h ? w / h : 1.5));
};

/** Fills rows from edge to edge, with photos as close as possible to a height. */
export const layout = (groups: Group[], width: number, height: number, gap: number): Row[] => {
  const rows: Row[] = [];
  let y = 0;
  for (const g of groups) {
    if (g.day) {
      rows.push({ kind: "day", y, h: 52, day: g.day, count: g.photos.length });
      y += 52;
    }
    let line: { photo: Photo; shape: number }[] = [],
      sum = 0;
    const put = (h: number) => {
      let x = 0;
      const cells = line.map(({ photo, shape }) => {
        const cell = { photo, x, w: shape * h };
        x += cell.w + gap;
        return cell;
      });
      rows.push({ kind: "photos", y, h, cells });
      y += h + gap;
      line = [];
      sum = 0;
    };
    for (const photo of g.photos) {
      const shape = shapeOf(photo);
      line.push({ photo, shape });
      sum += shape;
      const h = (width - gap * (line.length - 1)) / sum;
      if (h <= height) put(Math.max(40, h));
    }
    if (line.length) put(Math.min(height, (width - gap * (line.length - 1)) / sum));
    y += g.day ? 14 : 0;
  }
  return rows;
};
