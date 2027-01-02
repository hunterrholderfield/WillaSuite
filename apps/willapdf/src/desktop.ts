import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, isDesktop } from "./io/files";
import { confirmDiscard, openPath } from "./state/files";
import { clearRecovery } from "./state/recovery";
import { isDirty, type State, toast, useStore } from "./state/store";

/** Opens a link from a document, after showing where it really goes. */
export const openLink = async (url: string) => {
  if (!/^(https?:\/\/|mailto:)/i.test(url))
    return toast("WillaPDF opens only websites and mail links.", true);
  if (!(await ask(`This link goes to:\n\n${url}`, "Open it"))) return;
  if (isDesktop) await invoke("open_link", { url }).catch((e) => toast(String(e), true));
  else window.open(url, "_blank", "noopener,noreferrer");
};
export const systemPrint = async () => {
  if (isDesktop) await invoke("print");
  else window.print();
};

/** Connects the window: its title, files opened from outside, and the question before closing. */
export const startDesktop = () => {
  if (!isDesktop) {
    const stay = (e: BeforeUnloadEvent) => {
      if (isDirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }
  const win = getCurrentWindow();
  let shown = "";
  const title = (s: State) => {
    const t = s.doc.pages.length
      ? `${isDirty(s) ? "• " : ""}${s.file.name} - WillaPDF`
      : "WillaPDF";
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
