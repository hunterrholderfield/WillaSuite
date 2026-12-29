import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isDesktop } from "./io/files";
import { confirmDiscard, openPath } from "./state/files";
import { clearRecovery } from "./state/recovery";
import { isDirty, type State, useStore } from "./state/store";

/** Connects the window: its title, files opened from outside, and the question before closing. */
export const startDesktop = () => {
  if (!isDesktop) {
    const ask = (e: BeforeUnloadEvent) => {
      if (isDirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }
  const win = getCurrentWindow();
  let shown = "";
  const title = (s: State) => {
    const t = `${isDirty(s) ? "• " : ""}${s.file.name} - WillaPages`;
    if (t !== shown) {
      shown = t;
      void win.setTitle(t);
    }
  };
  title(useStore.getState());
  const stopTitle = useStore.subscribe(title);
  // The backend queues files, so none are lost while the interface is still loading.
  const take = async () => {
    const [first] = await invoke<string[]>("take_files");
    if (first) await openPath(first);
  };
  const offs = [
    listen("files-waiting", take),
    win.onCloseRequested(async (e) => {
      if (await confirmDiscard()) await clearRecovery();
      else e.preventDefault();
    }),
  ];
  void take();
  return () => {
    stopTitle();
    for (const o of offs) void o.then((f) => f());
  };
};
