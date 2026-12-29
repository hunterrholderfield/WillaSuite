import { type AsyncZippable, strFromU8, strToU8, unzip, zip } from "fflate";
import { BLENDS, layerDefs, MASK_PROPS } from "./defs";
import { EFFECT_BY_TYPE } from "./effects";
import { makeProp } from "./factory";
import type { MediaStore } from "./media";
import type { Asset, Key, Layer, LayerKind, Project, Prop, PropDef, Props, Scene } from "./types";

/**
 * A `.willaeffects` file is a zip with `project.json` and the media in `media/<asset id>`, so a
 * project can move between machines without losing its files.
 */
export const PROJECT_EXTENSION = "willaeffects";

export async function packProject(project: Project, media: MediaStore): Promise<Uint8Array> {
  const files: AsyncZippable = { "project.json": strToU8(JSON.stringify(project)) };
  for (const a of project.assets) {
    const item = media.get(a.id);
    if (item)
      files[`media/${a.id}`] = [new Uint8Array(await item.blob.arrayBuffer()), { level: 0 }];
  }
  return new Promise((resolve, reject) =>
    zip(files, { level: 6 }, (e, d) => (e ? reject(e) : resolve(d))),
  );
}

export async function unpackProject(
  data: Uint8Array,
): Promise<{ project: Project; blobs: Map<string, Blob> }> {
  const files = await new Promise<Record<string, Uint8Array>>((resolve, reject) =>
    unzip(data, (e, d) =>
      e ? reject(new Error("This is not a WillaEffects project.")) : resolve(d),
    ),
  );
  const json = files["project.json"];
  if (!json) throw new Error("This is not a WillaEffects project.");
  const project = readProject(JSON.parse(strFromU8(json)));
  const blobs = new Map<string, Blob>();
  for (const a of project.assets) {
    const bytes = files[`media/${a.id}`];
    if (bytes) blobs.set(a.id, new Blob([bytes as BlobPart], { type: a.mime }));
  }
  return { project, blobs };
}

/* ---- Reading untrusted JSON ----
   A project may be damaged, hand edited or from another version. Everything is rebuilt from known
   fields, with defaults for whatever is missing, so the editor never meets a half-formed layer. */

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, d: number, lo = -1e7, hi = 1e7) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T =>
  all.includes(v as T) ? (v as T) : d;
/** Ids become parts of property paths, so they may not contain dots or slashes. */
const id = (v: unknown) => {
  if (typeof v !== "string" || !/^[\w-]{1,64}$/.test(v))
    throw new Error("This project is damaged and cannot be opened.");
  return v;
};
const pair = (v: unknown): [number, number] | undefined =>
  Array.isArray(v) && v.length === 2 ? [num(v[0], 0), num(v[1], 0)] : undefined;

function isValue(type: Prop["type"], v: unknown): boolean {
  switch (type) {
    case "number":
      return typeof v === "number" && Number.isFinite(v);
    case "vec2":
      return Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
    case "path":
      return Array.isArray(v) && v.length % 6 === 1 && v.every(Number.isFinite);
    case "color":
      return typeof v === "string" && /^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(v);
    case "bool":
      return typeof v === "boolean";
    default:
      return typeof v === "string";
  }
}

function readProp(def: PropDef, raw: unknown): Prop {
  const prop = makeProp(def);
  const o = obj(raw);
  if (isValue(def.type, o.value)) prop.value = o.value as Prop["value"];
  const seen = new Set<number>();
  for (const k of list(o.keys).map(obj)) {
    const t = Math.round(num(k.t, NaN));
    if (Number.isNaN(t) || seen.has(t) || !isValue(def.type, k.v)) continue;
    seen.add(t);
    const out = pair(k.out) ?? [1 / 3, 1 / 3];
    const into = pair(k.in) ?? [2 / 3, 2 / 3];
    const key: Key = {
      id: id(k.id),
      t,
      v: k.v as Prop["value"],
      out: [Math.min(1, Math.max(0, out[0])), out[1]],
      in: [Math.min(1, Math.max(0, into[0])), into[1]],
    };
    if (k.hold === true) key.hold = true;
    const tin = pair(k.tin);
    const tout = pair(k.tout);
    if (tin) key.tin = tin;
    if (tout) key.tout = tout;
    prop.keys.push(key);
  }
  prop.keys.sort((a, b) => a.t - b.t);
  if (typeof o.expr === "string" && o.expr) prop.expr = o.expr.slice(0, 4000);
  return prop;
}

const readProps = (defs: PropDef[], raw: unknown): Props =>
  Object.fromEntries(defs.map((d) => [d.key, readProp(d, obj(raw)[d.key])]));

const KINDS: LayerKind[] = [
  "shape",
  "text",
  "solid",
  "image",
  "video",
  "audio",
  "scene",
  "rig",
  "filter",
];

function readLayer(raw: unknown, scene: Scene): Layer | null {
  const o = obj(raw);
  const kind = o.kind as LayerKind;
  if (!KINDS.includes(kind)) return null;
  const start = Math.round(num(o.start, 0));
  const first = Math.round(num(o.in, 0));
  const matte = obj(o.matte);
  const layer: Layer = {
    id: id(o.id),
    name: str(o.name, "Layer"),
    kind,
    start,
    in: first,
    out: Math.max(first + 1, Math.round(num(o.out, scene.duration))),
    visible: bool(o.visible, true),
    muted: bool(o.muted, false),
    locked: bool(o.locked, false),
    solo: bool(o.solo, false),
    motionBlur: bool(o.motionBlur, false),
    parentId: typeof o.parentId === "string" ? o.parentId : null,
    blend: oneOf(
      o.blend,
      BLENDS.map((b) => b[0]),
      "source-over",
    ),
    matte: {
      mode: oneOf(
        matte.mode,
        ["none", "alpha", "alpha-inverted", "luma", "luma-inverted"] as const,
        "none",
      ),
      layerId: typeof matte.layerId === "string" ? matte.layerId : null,
    },
    speed: num(o.speed, 1, 0.05, 16),
    opts: Object.fromEntries(
      Object.entries(obj(o.opts)).filter(([, v]) =>
        ["string", "number", "boolean"].includes(typeof v),
      ),
    ) as Layer["opts"],
    props: readProps(layerDefs(kind), o.props),
    effects: list(o.effects)
      .map(obj)
      .flatMap((e) => {
        const def = EFFECT_BY_TYPE.get(str(e.type, ""));
        return def
          ? [
              {
                id: id(e.id),
                type: def.type,
                enabled: bool(e.enabled, true),
                props: readProps(def.params, e.props),
              },
            ]
          : [];
      }),
    masks: list(o.masks)
      .map(obj)
      .map((m) => ({
        id: id(m.id),
        name: str(m.name, "Mask"),
        mode: oneOf(m.mode, ["add", "subtract", "intersect"] as const, "add"),
        inverted: bool(m.inverted, false),
        props: readProps(MASK_PROPS, m.props),
      })),
  };
  if (typeof o.assetId === "string") layer.assetId = o.assetId;
  if (typeof o.sceneId === "string") layer.sceneId = o.sceneId;
  return layer;
}

export function readProject(raw: unknown): Project {
  const o = obj(raw);
  if (o.app !== "willaeffects") throw new Error("This is not a WillaEffects project.");
  if (num(o.version, 0) > 1)
    throw new Error("This project was made with a newer version of WillaEffects.");
  const scenes = list(o.scenes)
    .map(obj)
    .map((s) => {
      const duration = Math.round(num(s.duration, 150, 1, 1e6));
      const range = pair(s.range) ?? [0, duration];
      const from = Math.min(duration - 1, Math.max(0, Math.round(range[0])));
      const scene: Scene = {
        id: id(s.id),
        name: str(s.name, "Scene"),
        width: Math.round(num(s.width, 1920, 16, 8192)),
        height: Math.round(num(s.height, 1080, 16, 8192)),
        fps: num(s.fps, 30, 1, 240),
        duration,
        background: isValue("color", s.background) ? (s.background as string) : "#000000",
        range: [from, Math.min(duration, Math.max(from + 1, Math.round(range[1])))],
        shutter: num(s.shutter, 180, 0, 720),
        layers: [],
      };
      scene.layers = list(s.layers)
        .map((l) => readLayer(l, scene))
        .filter((l) => l !== null);
      return scene;
    });
  if (!scenes.length) throw new Error("This project has no scenes.");
  const assets: Asset[] = list(o.assets)
    .map(obj)
    .map((a) => ({
      id: id(a.id),
      name: str(a.name, "File"),
      type: oneOf(a.type, ["image", "video", "audio"] as const, "image"),
      mime: str(a.mime, ""),
      width: num(a.width, 0, 0),
      height: num(a.height, 0, 0),
      duration: num(a.duration, 0, 0),
    }));
  return {
    app: "willaeffects",
    version: 1,
    name: str(o.name, "Untitled"),
    scenes,
    assets,
    activeSceneId: scenes.some((s) => s.id === o.activeSceneId)
      ? (o.activeSceneId as string)
      : scenes[0].id,
  };
}

/* ---- Crash recovery ---- */

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("willaeffects", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("doc");
      req.result.createObjectStore("media");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const result = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

export async function saveRecovery(project: Project, media: MediaStore) {
  const d = await db();
  try {
    const known = new Set(
      (await result(d.transaction("media").objectStore("media").getAllKeys())) as string[],
    );
    const tx = d.transaction(["doc", "media"], "readwrite");
    tx.objectStore("doc").put(JSON.stringify(project), "project");
    const store = tx.objectStore("media");
    for (const a of project.assets) {
      const item = media.get(a.id);
      if (item && !known.has(a.id)) store.put(item.blob, a.id);
      known.delete(a.id);
    }
    for (const old of known) store.delete(old);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}

export async function loadRecovery(): Promise<{
  project: Project;
  blobs: Map<string, Blob>;
} | null> {
  const d = await db();
  try {
    const text = (await result(d.transaction("doc").objectStore("doc").get("project"))) as
      | string
      | undefined;
    if (!text) return null;
    const project = readProject(JSON.parse(text));
    const blobs = new Map<string, Blob>();
    for (const a of project.assets) {
      const b = (await result(d.transaction("media").objectStore("media").get(a.id))) as
        | Blob
        | undefined;
      if (b) blobs.set(a.id, b);
    }
    return { project, blobs };
  } finally {
    d.close();
  }
}

export async function clearRecovery() {
  const d = await db();
  try {
    const tx = d.transaction(["doc", "media"], "readwrite");
    tx.objectStore("doc").clear();
    tx.objectStore("media").clear();
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    d.close();
  }
}
