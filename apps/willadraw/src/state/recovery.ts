import { deserialize, serialize } from "../io/document";
import { get, isDirty, loadDoc, toast, useStore } from "./store";

const KEY = "willadraw.recovery";
export const clearRecovery = () => {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* storage is off */
  }
};

let restored = false;
/** Keeps a copy of unsaved work, and brings it back after a crash. */
export const startRecovery = () => {
  if (!restored) {
    restored = true;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const { name, text } = JSON.parse(raw) as { name: string; text: string };
        loadDoc(deserialize(text), name, null, true);
        toast(`Brought back unsaved changes to "${name}".`);
      }
    } catch {
      clearRecovery();
    }
  }
  let timer = 0,
    warned = false;
  const stop = useStore.subscribe((s, old) => {
    if (s.doc === old.doc && s.saved === old.saved) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!isDirty()) return clearRecovery();
      try {
        localStorage.setItem(
          KEY,
          JSON.stringify({ name: get().file.name, text: serialize(get().doc) }),
        );
        warned = false;
      } catch {
        // Large images can go over the storage limit. An old copy would be misleading, so drop it.
        clearRecovery();
        if (!warned)
          toast("This drawing is too large to back up automatically. Save it often.", true);
        warned = true;
      }
    }, 1500);
  });
  return () => {
    stop();
    clearTimeout(timer);
  };
};
