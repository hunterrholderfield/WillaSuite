/** Keeps a copy of unsaved work, in case the app closes unexpectedly. Media stays on disk. */
function store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("willacut", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("recovery");
    req.onsuccess = () => {
      const tx = req.result.transaction("recovery", mode);
      tx.oncomplete = tx.onabort = () => req.result.close();
      resolve(tx.objectStore("recovery"));
    };
    req.onerror = () => reject(req.error);
  });
}

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

export interface Recovery {
  /** The project as in a .willacut file. */
  text: string;
  path: string | null;
}

export const keep = async (r: Recovery) => void (await done((await store("readwrite")).put(r, 1)));
export const forget = async () => void (await done((await store("readwrite")).delete(1)));
export const recall = async (): Promise<Recovery | null> =>
  (await done<Recovery | undefined>((await store("readonly")).get(1))) ?? null;
