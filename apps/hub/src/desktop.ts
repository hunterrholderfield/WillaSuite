/** Calls to the desktop side of the hub, in src-tauri/src/commands.rs. */
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Theme } from "@willasuite/ui";

export interface AppStatus {
  id: string;
  path: string | null;
  running: boolean;
}

export interface RecentFile {
  appId: string;
  path: string;
  openedAt: number;
}

export interface Settings {
  theme: Theme;
  minimizeAfterLaunch: boolean;
  locations: Record<string, string>;
}

export interface Snapshot {
  apps: AppStatus[];
  recents: RecentFile[];
  settings: Settings;
}

export interface Opened {
  launched: string[];
  skipped: { name: string; reason: string }[];
}

/** False when the interface runs in an ordinary browser, where nothing can be launched. */
export const onDesktop = isTauri;

export const snapshot = () => invoke<Snapshot>("snapshot");
export const launchApp = (id: string, files: string[] = []) =>
  invoke<void>("launch_app", { id, files });
export const openFiles = (paths: string[]) => invoke<Opened>("open_files", { paths });
export const chooseFiles = () => invoke<Opened | null>("choose_files");
export const chooseAppLocation = (id: string) => invoke<boolean>("choose_app_location", { id });
export const forgetAppLocation = (id: string) => invoke<void>("forget_app_location", { id });
export const savePreferences = (theme: Theme, minimizeAfterLaunch: boolean) =>
  invoke<void>("save_preferences", { theme, minimizeAfterLaunch });
export const clearRecents = () => invoke<void>("clear_recents");
export const openWebsite = () => invoke<void>("open_website");
export const openDownloads = () => invoke<void>("open_downloads");

export const onAppExited = (handler: (exit: { id: string; failed: boolean }) => void) =>
  listen<{ id: string; failed: boolean }>("app-exited", (event) => handler(event.payload));

export const onFileDrop = (handlers: {
  hovering: (over: boolean) => void;
  dropped: (paths: string[]) => void;
}) =>
  getCurrentWebview().onDragDropEvent(({ payload }) => {
    // Dragging something that is not a file, such as text, gives no paths.
    if (payload.type === "enter") handlers.hovering(payload.paths.length > 0);
    else if (payload.type === "leave") handlers.hovering(false);
    else if (payload.type === "drop") {
      handlers.hovering(false);
      if (payload.paths.length > 0) handlers.dropped(payload.paths);
    }
  });
