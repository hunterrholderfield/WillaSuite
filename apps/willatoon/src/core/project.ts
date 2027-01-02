import { type AsyncZippable, strFromU8, strToU8, unzip, zip } from "fflate";
import { type MediaStore, MIMES } from "../engine/media";
import { restPose } from "./make";
import { tidy } from "./timeline";
import type {
  Asset,
  Camera,
  Cell,
  Drawing,
  Ease,
  Layer,
  Matrix,
  Pose,
  Project,
  Shape,
  Sound,
  Swatch,
  Tween,
} from "./types";

/**
 * A `.willatoon` file is a zip with `project.json` and the pictures and sounds in
 * `media/<asset id>`, so a project can move between machines without losing its files.
 */
export const PROJECT_EXTENSION = "willatoon";

export async function packProject(full: Project, media: MediaStore): Promise<Uint8Array> {
  const project = tidy(full);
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
    unzip(data, (e, d) => (e ? reject(new Error("This is not a WillaToon project.")) : resolve(d))),
  );
  const json = files["project.json"];
  if (!json) throw new Error("This is not a WillaToon project.");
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
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const num = (v: unknown, d: number, lo = -1e7, hi = 1e7) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const whole = (v: unknown, d: number, lo: number, hi = 1e6) => Math.round(num(v, d, lo, hi));
const str = (v: unknown, d: string) => (typeof v === "string" ? v.slice(0, 500) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const id = (v: unknown) => {
  if (typeof v !== "string" || !/^[\w-]{1,64}$/.test(v) || v === "__proto__")
    throw new Error("This project is damaged and cannot be opened.");
  return v;
};
const HEX = /^#([\da-f]{6}|[\da-f]{8})$/i;
const color = (v: unknown, d: string) => (typeof v === "string" && HEX.test(v) ? v : d);
const paint = (v: unknown) =>
  typeof v === "string" && /^swatch:[\w-]{1,64}$/.test(v) ? v : color(v, "#000000");
const numbers = (v: unknown, dims: number, least: number): number[] | null =>
  Array.isArray(v) &&
  v.length >= dims * least &&
  v.length % dims === 0 &&
  v.every((n) => Number.isFinite(n) && Math.abs(n) < 1e7)
    ? v
    : null;

function readShape(o: Json): Shape | null {
  if (o.kind === "stroke") {
    const pts = numbers(o.pts, 3, 1);
    return (
      pts && {
        id: id(o.id),
        kind: "stroke",
        pts,
        paint: paint(o.paint),
        ...(o.sharp === true ? { sharp: true } : {}),
      }
    );
  }
  if (o.kind === "area") {
    const rings = (Array.isArray(o.rings) ? o.rings : [])
      .map((r) => numbers(r, 2, 3))
      .filter((r) => r !== null);
    return rings.length ? { id: id(o.id), kind: "area", rings, paint: paint(o.paint) } : null;
  }
  const m = numbers(o.m, 6, 1);
  return o.kind === "picture" && m?.length === 6
    ? {
        id: id(o.id),
        kind: "picture",
        asset: id(o.asset),
        width: num(o.width, 100, 1),
        height: num(o.height, 100, 1),
        m: m as Matrix,
      }
    : null;
}

function readPose(v: unknown): Pose {
  const o = obj(v);
  const rest = restPose();
  const pose = { ...rest };
  for (const k of Object.keys(rest) as (keyof Pose)[]) pose[k] = num(o[k], rest[k]);
  pose.alpha = Math.min(1, Math.max(0, pose.alpha));
  return pose;
}

const EASES: Ease[] = ["linear", "in", "out", "inout", "bounce"];
const readTween = (v: unknown): Tween | null => {
  if (!v) return null;
  const o = obj(v);
  return {
    kind: o.kind === "morph" ? "morph" : "move",
    ease: EASES.includes(o.ease as Ease) ? (o.ease as Ease) : "linear",
    step: whole(o.step, 1, 1, 24),
  };
};

function readCells(v: unknown, has: (drawing: string) => boolean): Cell[] {
  const seen = new Set<number>();
  return list(v)
    .map((o) => ({
      id: id(o.id),
      at: whole(o.at, 0, 0),
      drawing: typeof o.drawing === "string" && has(o.drawing) ? o.drawing : null,
      pose: readPose(o.pose),
      tween: readTween(o.tween),
    }))
    .sort((a, b) => a.at - b.at)
    .filter((c) => !seen.has(c.at) && seen.add(c.at));
}

export function readProject(raw: unknown): Project {
  const o = obj(raw);
  if (o.app !== "willatoon") throw new Error("This is not a WillaToon project.");
  if (num(o.version, 0) > 1)
    throw new Error("This project was made with a newer version of WillaToon.");
  const drawings: Record<string, Drawing> = {};
  Object.values(obj(o.drawings)).forEach((v) => {
    const d = obj(v);
    const key = id(d.id);
    drawings[key] = {
      id: key,
      shapes: list(d.shapes)
        .map(readShape)
        .filter((s) => s !== null),
    };
  });
  const has = (d: string) => Object.hasOwn(drawings, d);
  const layers: Layer[] = list(o.layers).map((l) => ({
    id: id(l.id),
    name: str(l.name, "Layer"),
    visible: bool(l.visible, true),
    locked: bool(l.locked, false),
    alpha: num(l.alpha, 1, 0, 1),
    clip: bool(l.clip, false),
    cells: readCells(l.cells, has),
  }));
  if (!layers.length) throw new Error("This project has no layers.");
  const cam = o.camera ? obj(o.camera) : null;
  const camera: Camera | null = cam && {
    id: id(cam.id),
    on: bool(cam.on, true),
    cells: readCells(cam.cells, () => false),
  };
  const last = Math.max(
    ...[...layers, ...(camera ? [camera] : [])].map((t) => (t.cells.at(-1)?.at ?? 0) + 1),
  );
  const length = Math.max(whole(o.length, 24, 1), last);
  const range = numbers(o.range, 2, 1);
  const from = range ? Math.min(length - 1, Math.max(0, Math.round(range[0]))) : 0;
  const to = range ? Math.min(length, Math.max(from + 1, Math.round(range[1]))) : length;
  return {
    app: "willatoon",
    version: 1,
    name: str(o.name, "Untitled"),
    width: whole(o.width, 1920, 16, 8192),
    height: whole(o.height, 1080, 16, 8192),
    fps: num(o.fps, 12, 1, 120),
    background: color(o.background, "#ffffff"),
    length,
    range: range ? [from, to] : null,
    layers,
    camera,
    sounds: list(o.sounds).map(
      (s): Sound => ({
        id: id(s.id),
        name: str(s.name, "Sound"),
        asset: id(s.asset),
        start: whole(s.start, 0, -1e6),
        gain: num(s.gain, 1, 0, 4),
        muted: bool(s.muted, false),
      }),
    ),
    drawings,
    swatches: list(o.swatches).map(
      (s): Swatch => ({ id: id(s.id), color: color(s.color, "#000000") }),
    ),
    assets: list(o.assets).map(
      (a): Asset => ({
        id: id(a.id),
        name: str(a.name, "File"),
        type: a.type === "sound" ? "sound" : "image",
        // Files are shown by their type, so only types this app knows are let through.
        mime: Object.values(MIMES).some(([, m]) => m === a.mime) ? (a.mime as string) : "",
      }),
    ),
  };
}

/* ---- Crash recovery ---- */

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("willatoon", 1);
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
