import { deserialize, serialize } from "../io/document";
import { get, isDirty, loadDoc, toast, useStore } from "./store";

/** Pictures make documents too large for localStorage, so the copy goes in IndexedDB. */
const run = <T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("willapages", 1);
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
const KEY = "unsaved";
interface Copy {
  name: string;
  text: string;
}

let timer = 0;
export const clearRecovery = async () => {
  clearTimeout(timer);
  await run("readwrite", (s) => s.delete(KEY)).catch(() => {});
};

let looked = false;
/** Keeps a copy of unsaved work, and brings it back after a crash. */
export const startRecovery = () => {
  if (!looked) {
    looked = true;
    const before = get().doc;
    run<Copy | undefined>("readonly", (s) => s.get(KEY))
      .then((copy) => {
        // A file that was opened in the meantime comes first. Its copy stays until something is edited.
        if (!copy || get().doc !== before) return;
        loadDoc(deserialize(copy.text), copy.name, null, true);
        toast(`Brought back unsaved changes to "${copy.name}".`);
      })
      .catch(() => {});
  }
  let warned = false;
  const stop = useStore.subscribe((s, old) => {
    if (s.doc === old.doc && s.saved === old.saved) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!isDirty()) return void clearRecovery();
      const copy: Copy = { name: get().file.name, text: serialize(get().doc) };
      run("readwrite", (store) => store.put(copy, KEY)).catch(() => {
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
