import { PROFILES } from "../color/profiles";
import { DEFAULT_STYLES, DEFAULT_SWATCHES, defaultSetup, newDoc, newId } from "../model/doc";
import { DEFAULT_CHAR, DEFAULT_PARA } from "../model/style";
import type {
  Asset,
  BasePage,
  Cell,
  CharProps,
  CharStyle,
  Color,
  CustomProfile,
  Doc,
  Id,
  Item,
  Layer,
  Page,
  Paint,
  Para,
  ParaProps,
  ParaStyle,
  Rule,
  Run,
  Section,
  Setup,
  Shadow,
  Sides,
  Story,
  Stroke,
  Swatch,
  Tab,
  Unit,
  Wrap,
} from "../model/types";
import { BLACK, BODY, CH, PAPER } from "../model/types";

export const FILE_EXT = "willapages";

/** Pictures and profiles that nothing uses any more are left out, so that files do not grow for ever. */
export const serialize = (doc: Doc): string => {
  const used = new Set<Id>();
  for (const list of [
    ...doc.pages.map((p) => p.items),
    ...doc.bases.flatMap((b) => [b.left, b.right]),
  ])
    for (const i of list) if (i.type === "image" && i.asset) used.add(i.asset);
  const assets = Object.fromEntries(Object.entries(doc.assets).filter(([id]) => used.has(id)));
  const customProfile = doc.setup.profile === "custom" ? doc.customProfile : null;
  return JSON.stringify({ app: "WillaPages", ...doc, assets, customProfile });
};

const PICTURE = /^data:(image\/(?:png|jpeg|webp|gif|svg\+xml))[;,]/i;
/** Only pictures stored inside the file are shown, so opening a file never contacts a server. */
export const isSafePicture = (data: unknown): data is string =>
  typeof data === "string" && PICTURE.test(data);

/** Addresses a reader may be sent to by a click. */
export const isSafeLink = (url: unknown): url is string =>
  typeof url === "string" && /^(https?:\/\/|mailto:|tel:)\S/i.test(url);

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, or: number, min = -1e6, max = 1e6) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or;
const int = (v: unknown, or: number, min: number, max: number) => Math.round(num(v, or, min, max));
const str = (v: unknown, or: string) => (typeof v === "string" ? v : or);
const one = <T extends string>(v: unknown, of: readonly T[], or: T): T =>
  of.includes(v as T) ? (v as T) : or;
const sides = (v: unknown): Sides => {
  const s = obj(v);
  return { t: num(s.t, 0), r: num(s.r, 0), b: num(s.b, 0), l: num(s.l, 0) };
};
/** Line breaks inside a run would be taken for paragraph ends. */
const clean = (text: string) =>
  text
    .replace(/\r\n?|\n/g, CH.line)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: those are what this removes
    .replace(/[\0-\x08\x0b-\x1f\x7f]/g, "");

const color = (v: unknown): Color => {
  const c = obj(v);
  const pct = (x: unknown) => num(x, 0, 0, 100),
    byte = (x: unknown) => num(x, 0, 0, 255);
  return c.space === "rgb"
    ? { space: "rgb", r: byte(c.r), g: byte(c.g), b: byte(c.b) }
    : { space: "cmyk", c: pct(c.c), m: pct(c.m), y: pct(c.y), k: "k" in c ? pct(c.k) : 100 };
};

/** Reads a saved file. Damaged values fall back to safe ones, and references to things that are gone are repaired. */
export const deserialize = (text: string): Doc => {
  let raw: Raw;
  try {
    raw = obj(JSON.parse(text));
  } catch {
    throw new Error("This file is damaged or is not a WillaPages document.");
  }
  if (raw.app !== "WillaPages" || !Array.isArray(raw.pages))
    throw new Error("This is not a WillaPages document.");
  if (typeof raw.version === "number" && raw.version > 1)
    throw new Error("This document was made with a newer version of WillaPages.");

  const blank = newDoc();
  const seen = new Set<string>();
  /** Keeps an id if it is usable and new, so that nothing in the document shares one. */
  const fresh = (v: unknown, prefix?: string): Id => {
    const id = typeof v === "string" && /^[\w-]{1,64}$/.test(v) && !seen.has(v) ? v : newId(prefix);
    seen.add(id);
    return id;
  };

  /* colors */
  const swatches = list(raw.swatches)
    .map(obj)
    .map(
      (s): Swatch => ({
        id: fresh(s.id, "c"),
        name: str(s.name, "Color"),
        color: color(s.color),
        spot: s.spot === true,
      }),
    );
  for (const id of [BLACK, PAPER])
    if (!swatches.some((s) => s.id === id))
      swatches.unshift(DEFAULT_SWATCHES.find((s) => s.id === id) as Swatch);
  const swatchIds = new Set(swatches.map((s) => s.id));
  const paint = (v: unknown): Paint => {
    const p = obj(v);
    return {
      swatch: swatchIds.has(p.swatch as Id) ? (p.swatch as Id) : BLACK,
      tint: num(p.tint, 100, 0, 100),
    };
  };
  const paintOrNone = (v: unknown) => (v && typeof v === "object" ? paint(v) : null);

  /* text properties: only known names with values of the right kind get through */
  const rule = (v: unknown): Rule | null => {
    if (!v || typeof v !== "object") return null;
    const r = obj(v);
    return { width: num(r.width, 1, 0, 1000), color: paint(r.color), offset: num(r.offset, 0) };
  };
  const tab = (v: unknown): Tab => {
    const t = obj(v);
    return {
      pos: num(t.pos, 0, 0),
      align: one(t.align, ["left", "center", "right", "decimal"], "left"),
      leader: clean(str(t.leader, "")).slice(0, 8),
    };
  };
  const yes = (v: unknown) => v === true;
  const CHAR: { [K in keyof CharProps]: (v: unknown) => CharProps[K] } = {
    family: (v) => str(v, DEFAULT_CHAR.family).slice(0, 200),
    weight: (v) => int(v, 400, 1, 1000),
    italic: yes,
    size: (v) => num(v, 10, 0.1, 5000),
    leading: (v) => (v === "auto" ? v : num(v, 14, 0, 10000)),
    tracking: (v) => num(v, 0, -1000, 10000),
    shift: (v) => num(v, 0, -5000, 5000),
    color: paint,
    underline: yes,
    strike: yes,
    caps: (v) => one(v, ["none", "all", "small"], "none"),
    position: (v) => one(v, ["normal", "super", "sub"], "normal"),
    ligatures: (v) => v !== false,
    link: (v) => (isSafeLink(v) ? v : null),
  };
  const size = (v: unknown) => num(v, 0, -10000, 10000);
  const PARA: { [K in keyof ParaProps]: (v: unknown) => ParaProps[K] } = {
    align: (v) => one(v, ["left", "center", "right", "justify", "force"], "left"),
    before: size,
    after: size,
    left: size,
    right: size,
    first: size,
    hyphenate: (v) => v !== false,
    dropLines: (v) => int(v, 0, 0, 50),
    dropChars: (v) => int(v, 1, 1, 100),
    list: (v) => one(v, ["none", "bullet", "number"], "none"),
    bullet: (v) => clean(str(v, DEFAULT_PARA.bullet)).slice(0, 8) || DEFAULT_PARA.bullet,
    tabs: (v) => list(v).map(tab),
    grid: yes,
    together: yes,
    withNext: yes,
    ruleAbove: rule,
    ruleBelow: rule,
  };
  const pick = <T>(v: unknown, how: { [K in keyof T]: (x: unknown) => T[K] }): Partial<T> => {
    const from = obj(v),
      out: Partial<T> = {};
    for (const k in how) if (Object.hasOwn(from, k)) out[k] = how[k](from[k]);
    return out;
  };

  /* styles */
  const readStyles = <T extends ParaStyle | CharStyle>(
    v: unknown,
    make: (r: Raw, id: Id) => T,
    needed: T[],
  ): T[] => {
    const out = list(v)
      .map(obj)
      .map((r) => make(r, fresh(r.id, "y")));
    for (const s of needed) if (!out.some((o) => o.id === s.id)) out.unshift(s);
    const byId = new Map(out.map((s) => [s.id, s]));
    return out.map((s) => {
      const from = new Set<Id>([s.id]);
      let at = s.basedOn;
      while (at && byId.has(at) && !from.has(at)) {
        from.add(at);
        at = byId.get(at)?.basedOn ?? null;
      }
      const ok = s.basedOn && byId.has(s.basedOn) && !(at && from.has(at));
      return ok || !s.basedOn ? s : { ...s, basedOn: null };
    });
  };
  const paraStyles = readStyles<ParaStyle>(
    raw.paraStyles,
    (r, id) => ({
      id,
      name: str(r.name, "Style"),
      basedOn: id === BODY ? null : typeof r.basedOn === "string" ? r.basedOn : null,
      char: pick(r.char, CHAR),
      para: pick(r.para, PARA),
      level: int(r.level, 0, 0, 6),
    }),
    [DEFAULT_STYLES[0]],
  );
  const charStyles = readStyles<CharStyle>(
    raw.charStyles,
    (r, id) => ({
      id,
      name: str(r.name, "Character style"),
      basedOn: typeof r.basedOn === "string" ? r.basedOn : null,
      char: pick(r.char, CHAR),
    }),
    [],
  );
  const paraIds = new Set(paraStyles.map((s) => s.id)),
    charIds = new Set(charStyles.map((s) => s.id));

  /* layers */
  const layers = list(raw.layers)
    .map(obj)
    .map(
      (l): Layer => ({
        id: fresh(l.id, "l"),
        name: str(l.name, "Layer"),
        color: typeof l.color === "string" && /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : "#3b78d8",
        hidden: l.hidden === true,
        locked: l.locked === true,
      }),
    );
  if (!layers.length) layers.push(blank.layers[0]);
  const layerIds = new Set(layers.map((l) => l.id));

  /* pictures */
  const assets: Record<Id, Asset> = {};
  for (const [key, v] of Object.entries(obj(raw.assets))) {
    const a = obj(v);
    if (!isSafePicture(a.data) || !/^[\w-]{1,64}$/.test(key)) continue;
    assets[key] = {
      id: key,
      name: str(a.name, "Picture"),
      mime: (PICTURE.exec(a.data) as RegExpExecArray)[1].toLowerCase(),
      data: a.data,
      w: num(a.w, 1, 1, 1e5),
      h: num(a.h, 1, 1, 1e5),
    };
  }

  /* stories, still without frames */
  const run = (v: unknown): Run => {
    const r = obj(v);
    return {
      text: clean(str(r.text, "")),
      style: charIds.has(r.style as Id) ? (r.style as Id) : null,
      over: pick(r.over, CHAR),
    };
  };
  const para = (v: unknown): Para => {
    const p = obj(v),
      all = list(p.runs).map(run),
      full = all.filter((r) => r.text);
    return {
      style: paraIds.has(p.style as Id) ? (p.style as Id) : BODY,
      over: pick(p.over, PARA),
      runs: full.length ? full : [all[0] ?? { text: "", style: null, over: {} }],
    };
  };
  const rawStories = obj(raw.stories);
  const readStory = (id: Id, frames: Id[]): Story => {
    const paras = list(obj(Object.hasOwn(rawStories, id) ? rawStories[id] : null).paras).map(para);
    return { id, paras: paras.length ? paras : [para(null)], frames };
  };
  const stories: Record<Id, Story> = {};
  /** Text frames that show a story, in page order. */
  const shownBy = new Map<Id, Id[]>();
  const storyId = (v: unknown): Id =>
    typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : newId("s");
  const cells: Cell[] = [];

  /* items */
  const stroke = (v: unknown): Stroke | null => {
    if (!v || typeof v !== "object") return null;
    const s = obj(v);
    return {
      paint: paint(s.paint),
      width: num(s.width, 1, 0, 1000),
      dash: one(s.dash, ["solid", "dashed", "dotted"], "solid"),
    };
  };
  const shadow = (v: unknown): Shadow | null => {
    if (!v || typeof v !== "object") return null;
    const s = obj(v);
    return {
      paint: paint(s.paint),
      x: num(s.x, 0, -1000, 1000),
      y: num(s.y, 0, -1000, 1000),
      blur: num(s.blur, 0, 0, 500),
      opacity: num(s.opacity, 100, 0, 100),
    };
  };
  const wrap = (v: unknown): Wrap => ({
    mode: one(obj(v).mode, ["none", "box", "shape", "jump"], "none"),
    offset: sides(obj(v).offset),
  });
  const END = ["none", "arrow", "dot"] as const;
  const item = (v: unknown): Item[] => {
    const r = obj(v);
    if (!["text", "image", "shape", "line", "table"].includes(r.type as string)) return [];
    const base = {
      id: fresh(r.id, "i"),
      name: str(r.name, ""),
      layer: layerIds.has(r.layer as Id) ? (r.layer as Id) : layers[layers.length - 1].id,
      x: num(r.x, 0),
      y: num(r.y, 0),
      w: num(r.w, 72, 0),
      h: num(r.h, 72, 0),
      rot: num(r.rot, 0, -360, 360),
      group: typeof r.group === "string" ? r.group : null,
      locked: r.locked === true,
      hidden: r.hidden === true,
      opacity: num(r.opacity, 100, 0, 100),
      fill: paintOrNone(r.fill),
      stroke: stroke(r.stroke),
      radius: num(r.radius, 0, 0),
      wrap: wrap(r.wrap),
      shadow: shadow(r.shadow),
    };
    switch (r.type) {
      case "text": {
        const story = storyId(r.story);
        shownBy.set(story, [...(shownBy.get(story) ?? []), base.id]);
        return [
          {
            ...base,
            type: "text",
            story,
            columns: int(r.columns, 1, 1, 40),
            gutter: num(r.gutter, 14, 0),
            inset: sides(r.inset),
            valign: one(r.valign, ["top", "middle", "bottom", "spread"], "top"),
          },
        ];
      }
      case "image": {
        const c = obj(r.content);
        return [
          {
            ...base,
            type: "image",
            shape: one(r.shape, ["rect", "ellipse"], "rect"),
            asset: typeof r.asset === "string" && Object.hasOwn(assets, r.asset) ? r.asset : null,
            content: { x: num(c.x, 0), y: num(c.y, 0), scale: num(c.scale, 1, 1e-4, 1e4) },
          },
        ];
      }
      case "shape":
        return [
          {
            ...base,
            type: "shape",
            shape: one(r.shape, ["rect", "ellipse", "polygon"], "rect"),
            sides: int(r.sides, 6, 3, 100),
          },
        ];
      case "line":
        return [
          {
            ...base,
            h: 0,
            type: "line",
            start: one(r.start, END, "none"),
            end: one(r.end, END, "none"),
          },
        ];
      default: {
        const lengths = (v: unknown) =>
          list(v)
            .slice(0, 2000)
            .map((n) => num(n, 20, 1));
        const cols = lengths(r.cols),
          rows = lengths(r.rows);
        if (!cols.length || !rows.length) return [];
        const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
        const made = rows.map((_, y) =>
          cols.map((_, x): Cell => {
            const c = obj(list(list(r.cells)[y])[x]);
            return { story: storyId(c.story), fill: paintOrNone(c.fill) };
          }),
        );
        cells.push(...made.flat());
        return [
          {
            ...base,
            w: sum(cols),
            h: sum(rows),
            type: "table",
            cols,
            rows,
            cells: made,
            inset: num(r.inset, 4, 0, 1000),
            border: stroke(r.border),
            headerRows: int(r.headerRows, 0, 0, rows.length),
            headerFill: paintOrNone(r.headerFill),
            stripe: paintOrNone(r.stripe),
          },
        ];
      }
    }
  };
  const items = (v: unknown) => list(v).flatMap(item);

  /* pages */
  const bases = list(raw.bases)
    .map(obj)
    .map(
      (b): BasePage => ({
        id: fresh(b.id, "b"),
        name: str(b.name, "Base"),
        left: items(b.left),
        right: items(b.right),
      }),
    );
  const baseIds = new Set(bases.map((b) => b.id)),
    baseItemIds = new Set(bases.flatMap((b) => [...b.left, ...b.right].map((i) => i.id)));
  const section = (v: unknown): Section | null =>
    v && typeof v === "object"
      ? {
          start: int(obj(v).start, 1, 0, 1e6),
          format: one(obj(v).format, ["1", "i", "I", "a", "A"], "1"),
        }
      : null;
  const pages = list(raw.pages)
    .map(obj)
    .map(
      (p): Page => ({
        id: fresh(p.id, "p"),
        items: items(p.items),
        base: baseIds.has(p.base as Id) ? (p.base as Id) : null,
        detached: list(p.detached).filter((d): d is Id => baseItemIds.has(d as Id)),
        guides: list(p.guides)
          .map(obj)
          .map((g) => ({ axis: one(g.axis, ["x", "y"], "x"), pos: num(g.pos, 0) })),
        section: section(p.section),
      }),
    );
  if (!pages.length) pages.push({ ...blank.pages[0], base: bases[0]?.id ?? null });

  /* Link stories and frames both ways. What the frames say wins, the story only knows the order. */
  for (const [id, frames] of shownBy) {
    const wanted = list(obj(Object.hasOwn(rawStories, id) ? rawStories[id] : null).frames);
    const known = [...new Set(wanted)].filter((f): f is Id => frames.includes(f as Id));
    stories[id] = readStory(id, [...known, ...frames.filter((f) => !known.includes(f))]);
  }
  for (const c of cells) {
    // The text of a cell is its own. A second place that shows it gets a copy.
    const from = readStory(c.story, []);
    if (Object.hasOwn(stories, c.story)) c.story = newId("s");
    stories[c.story] = { ...from, id: c.story };
  }

  const s = obj(raw.setup),
    d = defaultSetup(),
    m = obj(s.margins),
    b = obj(s.baseline);
  const own = obj(raw.customProfile);
  const customProfile: CustomProfile | null =
    typeof own.data === "string" && /^[\w+/]+=*$/.test(own.data)
      ? { name: str(own.name, "Print shop profile").slice(0, 200), data: own.data }
      : null;
  const known = [null, ...PROFILES.map((p) => p.id), ...(customProfile ? ["custom" as const] : [])];
  const setup: Setup = {
    w: num(s.w, d.w, 18, 14400),
    h: num(s.h, d.h, 18, 14400),
    facing: s.facing === true,
    margins: {
      top: num(m.top, d.margins.top, 0),
      bottom: num(m.bottom, d.margins.bottom, 0),
      inside: num(m.inside, d.margins.inside, 0),
      outside: num(m.outside, d.margins.outside, 0),
    },
    columns: int(s.columns, 1, 1, 40),
    gutter: num(s.gutter, d.gutter, 0),
    bleed: num(s.bleed, d.bleed, 0, 720),
    baseline: {
      start: num(b.start, d.baseline.start, 0),
      step: num(b.step, d.baseline.step, 1, 1000),
    },
    unit: one<Unit>(s.unit, ["mm", "in", "pt"], d.unit),
    language: str(s.language, d.language).slice(0, 35),
    // Files from before there were profiles have none.
    profile: known.find((p) => p === s.profile) ?? (s.profile === null ? null : "coated-eu"),
  };
  return {
    version: 1,
    setup,
    pages,
    bases,
    layers,
    stories,
    assets,
    swatches,
    paraStyles,
    charStyles,
    customProfile,
  };
};
