/**
 * Keeps a copy of unsaved work, and brings it back after a crash. Samples never change once they are in
 * memory, so each buffer is stored once and only the small description of the session is written again.
 */
import { addBuffer, bufferIds, getBuffer } from "../model/audio";
import type { Id } from "../model/types";
import { get, isDirty, loadProject, toast, useStore } from "../state/store";
import { checkProject } from "./session";

const DELAY = 1500;
const KEY = "unsaved";

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
let database: Promise<IDBDatabase> | null = null;
const open = () => {
  database ??= (async () => {
    const r = indexedDB.open("willasound.recovery", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("session");
      r.result.createObjectStore("buffers");
    };
    const db = await done(r);
    // The system may close it, for example when storage is cleared. The next use opens it again.
    db.onclose = () => {
      database = null;
    };
    return db;
  })();
  database.catch(() => {
    database = null;
  });
  return database;
};
/** Runs `fn` in one transaction: either all of it is stored, or none of it. */
const write = async (fn: (session: IDBObjectStore, buffers: IDBObjectStore) => void) => {
  const t = (await open()).transaction(["session", "buffers"], "readwrite");
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onabort = () => reject(t.error);
    fn(t.objectStore("session"), t.objectStore("buffers"));
  });
};

/** Samples per stored part. Copying a long recording in one go would freeze the window. */
const PART = 2 ** 20;
/** What is stored under a buffer's id once all of its parts are. */
interface Head {
  length: number;
  channels: number;
}
const partKeys = (id: Id, length: number) =>
  Array.from({ length: Math.ceil(length / PART) }, (_, i) => `${id}/${i}`);

/** Buffers that are complete in the database, and their lengths. */
const stored = new Map<Id, number>();
/** Storage tasks run one after another. */
let queue: Promise<void> = Promise.resolve();
let timer = 0;
let warned = false;

const storeBuffer = async (id: Id) => {
  const buffer = getBuffer(id);
  if (!buffer || stored.has(id)) return;
  const { channels, length } = buffer;
  for (const [i, key] of partKeys(id, length).entries())
    await write((_, buffers) =>
      buffers.put(
        channels.map((c) => c.slice(i * PART, (i + 1) * PART)),
        key,
      ),
    );
  await write((_, buffers) => buffers.put({ length, channels: channels.length }, id));
  stored.set(id, length);
};
/** Changes the stored session and drops the buffers it does not use, both or neither. */
const update = async (ids: Set<Id>, fn: (session: IDBObjectStore) => void) => {
  const unused = [...stored].filter(([id]) => !ids.has(id));
  await write((session, buffers) => {
    fn(session);
    for (const [id, length] of unused)
      for (const key of [id, ...partKeys(id, length)]) buffers.delete(key);
  });
  for (const [id] of unused) stored.delete(id);
};

const backUp = async () => {
  if (!isDirty()) return;
  const { project, file } = get(),
    ids = bufferIds(project);
  // They count for nothing until the session that uses them is stored, so a crash in between leaves the
  // last copy whole.
  for (const id of ids) await storeBuffer(id);
  await update(ids, (session) => session.put({ name: file.name, project }, KEY));
};
/** After saving. Buffers still in use stay, because the next edit needs them again. */
const forget = async () => {
  if (!isDirty()) await update(bufferIds(get().project), (session) => session.delete(KEY));
};

const enqueue = (task: () => Promise<void>) => {
  queue = queue.then(task).then(
    () => {
      warned = false;
    },
    () => {
      if (!warned && isDirty())
        toast("This session could not be backed up automatically. Save it often.", true);
      warned = true;
    },
  );
  return queue;
};

const restore = async () => {
  const before = get().project;
  let kept: { name?: unknown; project?: unknown } | undefined;
  try {
    const db = await open(),
      read = <T>(from: "session" | "buffers", key: string) =>
        done<T>(db.transaction(from).objectStore(from).get(key));
    kept = await read("session", KEY);
    if (!kept) return clearAll();
    const keys = (await done(db.transaction("buffers").objectStore("buffers").getAllKeys())).map(
        String,
      ),
      buffers = new Map<string, { id: Id; length: number }>();
    for (const id of keys.filter((k) => !k.includes("/"))) {
      const { length, channels } = await read<Head>("buffers", id),
        whole = Array.from({ length: channels }, () => new Float32Array(length));
      for (const [i, key] of partKeys(id, length).entries()) {
        const part = await read<Float32Array[]>("buffers", key);
        whole.forEach((c, n) => {
          c.set(part[n], i * PART);
        });
      }
      if (!getBuffer(id)) addBuffer(whole, id);
      stored.set(id, length);
      buffers.set(id, { id, length });
    }
    // Parts of a buffer that was being stored when the app stopped.
    const loose = keys.filter((k) => k.includes("/") && !stored.has(k.split("/")[0]));
    if (loose.length)
      await write((_, store) => {
        for (const key of loose) store.delete(key);
      });
    const project = checkProject(kept.project, buffers),
      name = typeof kept.name === "string" ? kept.name : "Untitled";
    // Work begun in the meantime matters more. A file that was only opened can be opened again.
    if (get().project !== before && isDirty()) return;
    loadProject(project, name, null, true);
    toast(`Brought back unsaved changes to "${name}".`);
  } catch {
    // Without storage there is no copy, and the first edit says so.
    if (!kept) return;
    toast("Unsaved changes from last time could not be brought back.", true);
    await clearAll();
  }
};

const clearAll = async () => {
  await write((session, buffers) => {
    session.clear();
    buffers.clear();
  });
  stored.clear();
};
/** Removes the copy, for when the app closes and nothing needs to come back. */
export const clearRecovery = (): Promise<void> => {
  clearTimeout(timer);
  return enqueue(clearAll);
};

let restoring: Promise<void> | null = null;
/** Resolves when earlier work is back, so that files given at the start can wait for it. */
export const recoveryReady = () => restoring ?? Promise.resolve();

export const startRecovery = (): (() => void) => {
  restoring ??= enqueue(restore);
  const stop = useStore.subscribe((s, old) => {
    if (s.project === old.project && s.saved === old.saved && s.gesture === old.gesture) return;
    clearTimeout(timer);
    // The end of a drag changes the store again.
    if (s.gesture) return;
    if (isDirty(s)) timer = window.setTimeout(() => void enqueue(backUp), DELAY);
    else if (isDirty(old)) void enqueue(forget);
  });
  return () => {
    stop();
    clearTimeout(timer);
  };
};
