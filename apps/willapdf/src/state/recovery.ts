/** Keeps a copy of unsaved work, and brings it back after a crash. */
import type { Doc } from "../model/types";
import { addAsset, allAssets, allSources, forgetAll, loadSource } from "../view/sources";
import { emptyDoc, get, isDirty, set, toast, useStore } from "./store";

const run = <T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("willapdf", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("recovery");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result,
        t = db.transaction("recovery", mode),
        r = fn(t.objectStore("recovery"));
      t.oncomplete = () => {
        db.close();
        resolve(r.result);
      };
      t.onabort = t.onerror = () => {
        db.close();
        reject(t.error);
      };
    };
  });
type Assets = ReturnType<typeof allAssets>;
interface Files {
  /** Says which document the files belong to. */
  key: string;
  sources: { id: string; name: string; bytes: Uint8Array }[];
  assets: Assets;
}
interface Copy {
  name: string;
  files: string;
  doc: Doc;
}
let timer = 0,
  stored = "";
export const clearRecovery = async () => {
  clearTimeout(timer);
  stored = "";
  await run("readwrite", (s) => s.clear()).catch(() => {});
};
const keep = async () => {
  const { doc, file } = get();
  const sources = allSources(),
    assets = allAssets();
  // What a password protects must not lie around unprotected.
  if (doc.lock || sources.some((s) => s.password)) return clearRecovery();
  const key = [...sources, ...assets].map((x) => x.id).join();
  if (key !== stored) {
    const files: Files = {
      key,
      sources: sources.map(({ id, name, original }) => ({ id, name, bytes: original })),
      assets,
    };
    await run("readwrite", (s) => s.put(files, "files"));
    stored = key;
  }
  const copy: Copy = { name: file.name, files: key, doc };
  await run("readwrite", (s) => s.put(copy, "doc"));
};
const restore = async () => {
  const before = get().doc;
  const copy = await run<Copy | undefined>("readonly", (s) => s.get("doc"));
  if (!copy) return;
  const files = await run<Files | undefined>("readonly", (s) => s.get("files"));
  if (!files || files.key !== copy.files || get().doc !== before) return;
  const ids = new Map<string, string>();
  for (const f of files.sources) {
    const l = await loadSource(f.name, f.bytes, async () => null);
    if (!l) return forgetAll();
    ids.set(f.id, l.source.id);
  }
  // A file that was opened in the meantime comes first.
  if (get().doc !== before) return;
  for (const a of files.assets) addAsset({ bytes: a.bytes, type: a.type }, a.id);
  const renamed = (id: string | null) => (id ? (ids.get(id) ?? null) : null);
  const doc: Doc = {
    ...copy.doc,
    main: renamed(copy.doc.main),
    fields: Object.fromEntries(
      Object.entries(copy.doc.fields).map(([id, v]) => [renamed(id) ?? id, v]),
    ),
    pages: copy.doc.pages.map((p) => ({ ...p, src: renamed(p.src) })),
  };
  set({
    doc,
    saved: emptyDoc(),
    opened: null,
    file: { name: copy.name, path: null },
    page: doc.pages[0]?.id ?? "",
  });
  toast(`Brought back unsaved changes to "${copy.name}".`);
};

let looked = false;
export const startRecovery = () => {
  if (!looked) {
    looked = true;
    restore().catch((e) => console.warn("The last unsaved document could not be brought back.", e));
  }
  let warned = false;
  const stop = useStore.subscribe((s, old) => {
    if (s.doc === old.doc && s.saved === old.saved) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!isDirty() || !get().doc.pages.length) return void clearRecovery();
      keep().catch(() => {
        if (!warned)
          toast("There is no room to back up this document automatically. Save it often.", true);
        warned = true;
      });
    }, 2000);
  });
  return () => {
    stop();
    clearTimeout(timer);
  };
};
