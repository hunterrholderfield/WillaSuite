import { effectDef, TRANSITIONS } from "./effects";
import { makeClip, makeProject, makeSequence, makeTitle, makeTrack, still, uid } from "./factory";
import {
  type Animated,
  BLEND_MODES,
  type Clip,
  type Ease,
  type Effect,
  type Project,
  type Sequence,
  type Track,
  type TrackKind,
} from "./types";

export const PROJECT_EXTENSION = "willacut";

/** What a .willacut file holds: JSON, with media left where it is on disk. */
interface ProjectFile {
  app: "willacut";
  version: 1;
  /** Where the project was saved, to find media that moved together with it. */
  savedAt: string | null;
  project: Project;
}

export const writeProject = (project: Project, path: string | null) =>
  JSON.stringify({ app: "willacut", version: 1, savedAt: path, project } satisfies ProjectFile);

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {};
const list = (v: unknown) => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown, or: string) => (typeof v === "string" ? v : or);
const orNull = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown, or: number, min = -1e9, max = 1e9) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or;
const whole = (v: unknown, or: number, min = -1e9, max = 1e9) => Math.round(num(v, or, min, max));
const maybe = (v: unknown, min = 0) => (typeof v === "number" ? num(v, 0, min) : null);
const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T) =>
  all.includes(v as T) ? (v as T) : or;

/** Copies the fields of `base` from untrusted data, keeping only values of the same type. */
function like<T extends object>(base: T, raw: unknown): T {
  const o = obj(raw);
  return Object.fromEntries(
    Object.entries(base).map(([k, v]) => {
      const r = o[k];
      if (typeof v === "number") return [k, num(r, v)];
      return [k, typeof r === typeof v && typeof v !== "object" ? r : v];
    }),
  ) as T;
}

const EASES: Ease[] = ["linear", "smooth", "in", "out", "hold"];
function readAnimated(raw: unknown, or: Animated): Animated {
  const o = obj(raw);
  return {
    value: num(o.value, or.value),
    keys: list(o.keys)
      .map((k) => ({
        id: str(k.id, uid()),
        t: whole(k.t, 0),
        v: num(k.v, 0),
        ease: oneOf(k.ease, EASES, "linear"),
      }))
      .sort((a, b) => a.t - b.t)
      .filter((k, i, all) => !i || k.t > all[i - 1].t),
  };
}

function readEffect(raw: Raw): Effect[] {
  const def = effectDef(str(raw.type, ""));
  if (!def) return [];
  const params = obj(raw.params);
  return [
    {
      id: str(raw.id, uid()),
      type: def.id,
      enabled: raw.enabled !== false,
      params: Object.fromEntries(
        def.params.map((p) => [
          p.key,
          typeof p.default === "number"
            ? readAnimated(params[p.key], still(p.default))
            : str(params[p.key], p.default),
        ]),
      ),
    },
  ];
}

function readClip(raw: Raw): Clip {
  const base = makeClip({
    name: str(raw.name, "Clip"),
    kind: oneOf(raw.kind, ["media", "title", "solid", "adjust"], "solid"),
  });
  const props = obj(raw.props);
  return {
    ...base,
    id: str(raw.id, base.id),
    mediaId: orNull(raw.mediaId),
    start: whole(raw.start, 0, 0),
    length: whole(raw.length, 1, 1),
    srcIn: num(raw.srcIn, 0, 0),
    speed: num(raw.speed, 1, 0.01, 100),
    reverse: raw.reverse === true,
    linkId: orNull(raw.linkId),
    enabled: raw.enabled !== false,
    fadeIn: whole(raw.fadeIn, 0, 0),
    fadeOut: whole(raw.fadeOut, 0, 0),
    props: Object.fromEntries(
      Object.entries(base.props).map(([k, v]) => [k, readAnimated(props[k], v)]),
    ) as unknown as Clip["props"],
    blend: oneOf(raw.blend, BLEND_MODES, "normal"),
    effects: list(raw.effects).flatMap(readEffect),
    title: base.kind === "title" ? readTitle(raw.title) : null,
    color: str(raw.color, base.color),
  };
}

function readTitle(raw: unknown) {
  const t = like(makeTitle(), raw);
  return {
    ...t,
    size: Math.min(4000, Math.max(1, t.size)),
    align: oneOf(t.align, ["left", "center", "right"], "center"),
    motion: oneOf(t.motion, ["none", "fade", "rise", "slide", "type", "pop"], "none"),
  };
}

function readTrack(raw: Raw, kind: TrackKind, number: number): Track {
  const base = makeTrack(kind, number);
  const clips = list(raw.clips)
    .map(readClip)
    .sort((a, b) => a.start - b.start);
  // Overlapping clips would break every edit, so later ones give way.
  const kept: Clip[] = [];
  for (const c of clips) {
    const last = kept.at(-1);
    if (!last || c.start >= last.start + last.length) kept.push(c);
  }
  const ids = new Set(kept.map((c) => c.id));
  const known = kind === "video" ? TRANSITIONS.map((t) => t.id) : ["crossfade"];
  return {
    ...like(base, raw),
    kind,
    height: whole(raw.height, base.height, 24, 300),
    volume: num(raw.volume, 0, -60, 12),
    pan: num(raw.pan, 0, -100, 100),
    clips: kept,
    transitions: list(raw.transitions)
      .map((t) => ({
        id: str(t.id, uid()),
        type: str(t.type, ""),
        left: ids.has(t.left as string) ? (t.left as string) : null,
        right: ids.has(t.right as string) ? (t.right as string) : null,
        length: whole(t.length, 30, 2),
      }))
      .filter((t) => known.includes(t.type) && (t.left || t.right)),
  };
}

function readSequence(raw: Raw): Sequence {
  const base = makeSequence();
  const tracks = (v: unknown, kind: TrackKind) => {
    const all = list(v).map((t, i) => readTrack(t, kind, i + 1));
    return all.length ? all : [makeTrack(kind, 1)];
  };
  const rate = Array.isArray(raw.rate) ? raw.rate : base.rate;
  const range = obj(raw.range);
  return {
    id: str(raw.id, base.id),
    name: str(raw.name, base.name),
    width: whole(raw.width, base.width, 16, 8192),
    height: whole(raw.height, base.height, 16, 8192),
    rate: [whole(rate[0], 30, 1, 240000), whole(rate[1], 1, 1, 1001)],
    match: oneOf(raw.match, ["all", "rate", "nothing"], "nothing"),
    video: tracks(raw.video, "video"),
    audio: tracks(raw.audio, "audio"),
    markers: list(raw.markers).map((m) => ({
      id: str(m.id, uid()),
      frame: whole(m.frame, 0, 0),
      name: str(m.name, ""),
      color: str(m.color, "#EDB04F"),
    })),
    captions: list(raw.captions)
      .map((c) => {
        const start = whole(c.start, 0, 0);
        return {
          id: str(c.id, uid()),
          start,
          end: whole(c.end, start + 1, start + 1),
          text: str(c.text, ""),
        };
      })
      .sort((a, b) => a.start - b.start),
    captionStyle: like(base.captionStyle, raw.captionStyle),
    range: { in: maybe(range.in), out: maybe(range.out) },
    masterVolume: num(raw.masterVolume, 0, -60, 12),
  };
}

/** Reads a project file. It can come from anywhere, so everything in it is checked. */
export function readProject(text: string): { project: Project; savedAt: string | null } {
  let file: Raw;
  try {
    file = obj(JSON.parse(text));
  } catch {
    throw new Error("This file is damaged or is not a WillaCut project.");
  }
  if (file.app !== "willacut") throw new Error("This is not a WillaCut project.");
  if (num(file.version, 1) > 1)
    throw new Error("This project was made with a newer version of WillaCut.");
  const raw = obj(file.project);
  const base = makeProject();
  const sequences = list(raw.sequences).map(readSequence);
  if (!sequences.length) sequences.push(...base.sequences);
  const project: Project = {
    format: 1,
    name: str(raw.name, base.name),
    bins: list(raw.bins).map((b) => ({ id: str(b.id, uid()), name: str(b.name, "Bin") })),
    luts: list(raw.luts).flatMap((l) => {
      const size = whole(l.size, 0, 0, 129);
      const data = str(l.data, "");
      // Base64 turns 3 bytes, one point of the cube, into 4 characters.
      return size > 1 && data.length === size ** 3 * 4 && typeof l.id === "string"
        ? [{ id: l.id, name: str(l.name, "Look"), size, data }]
        : [];
    }),
    media: list(raw.media).map((m) => {
      const mark = obj(m.mark);
      return {
        id: str(m.id, uid()),
        name: str(m.name, "File"),
        kind: oneOf(m.kind, ["video", "audio", "image"], "video"),
        path: orNull(m.path),
        size: num(m.size, 0, 0, Number.MAX_SAFE_INTEGER),
        binId: orNull(m.binId),
        duration: num(m.duration, 0, 0),
        width: num(m.width, 0, 0),
        height: num(m.height, 0, 0),
        fps: num(m.fps, 0, 0, 1000),
        hasAudio: m.hasAudio === true,
        mark: { in: maybe(mark.in), out: maybe(mark.out) },
      };
    }),
    sequences,
    activeSequenceId: str(raw.activeSequenceId, sequences[0].id),
  };
  if (!sequences.some((s) => s.id === project.activeSequenceId))
    project.activeSequenceId = sequences[0].id;
  return { project, savedAt: orNull(file.savedAt) };
}

/* ---- Finding media ---- */

const parts = (path: string) => path.split(/[\\/]+/);

/**
 * Where a file may be now, best guess first: where it was, in the same place relative to the
 * project, or right beside the project.
 */
export function mediaPlaces(path: string, savedAt: string | null, openedAt: string | null) {
  const places = [path];
  if (openedAt) {
    const slash = openedAt.includes("\\") ? "\\" : "/";
    const here = parts(openedAt).slice(0, -1);
    const file = parts(path);
    if (savedAt) {
      const from = parts(savedAt).slice(0, -1);
      let same = 0;
      while (same < from.length && same < file.length - 1 && from[same] === file[same]) same++;
      const up = from.length - same;
      if (same > 0 && up < here.length)
        places.push([...here.slice(0, here.length - up), ...file.slice(same)].join(slash));
    }
    places.push([...here, file.at(-1)!].join(slash));
  }
  return [...new Set(places)];
}
