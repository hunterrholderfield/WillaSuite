import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isDesktop } from "./io/files";
import { clearRecovery, recoveryReady } from "./io/recovery";
import { confirmDiscard, openPaths } from "./state/session";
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
    const t = `${isDirty(s) ? "• " : ""}${s.file.name} - WillaSound`;
    if (t === shown) return;
    shown = t;
    void win.setTitle(t);
  };
  title(useStore.getState());
  const stopTitle = useStore.subscribe(title);
  // The desktop side keeps files until they are asked for, so none are lost while the app starts.
  const take = async () => {
    await recoveryReady();
    const paths = await invoke<string[]>("take_files");
    if (paths.length) await openPaths(paths);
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
    for (const off of offs) void off.then((f) => f());
  };
};
