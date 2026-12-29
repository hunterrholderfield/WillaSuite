import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";

/**
 * File access that works in the desktop app and in a plain browser tab (used for development).
 * In the desktop app only files that the person picks in a system dialog, or opens with the app,
 * can be read or written.
 */
export interface Filter {
  name: string;
  extensions: string[];
}
export interface PickedFile {
  name: string;
  path: string | null;
  blob: Blob;
}

export const desktop = isTauri();

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export const readPath = async (path: string): Promise<PickedFile> => ({
  name: baseName(path),
  path,
  blob: new Blob([await readFile(path)]),
});

export const confirmBox = async (text: string) =>
  desktop ? ask(text, { title: "WillaEffects", kind: "warning" }) : window.confirm(text);

/** Adds a file to the hub's list of recent files. */
export async function recordRecent(path: string) {
  if (desktop) await invoke("record_recent", { path });
}

/** Calls back with files the app was started with, and with files opened later from the hub. */
export async function onFilesOpened(run: (paths: string[]) => unknown) {
  if (!desktop) return;
  const take = async () => {
    const paths = await invoke<string[]>("take_opened_files");
    if (paths.length) run(paths);
  };
  await listen("files-opened", take);
  await take();
}

export async function pickFiles(filters: Filter[], multiple: boolean): Promise<PickedFile[]> {
  if (desktop) {
    const picked = await open({ multiple, filters });
    const paths = picked === null ? [] : Array.isArray(picked) ? picked : [picked];
    return Promise.all(paths.map(readPath));
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.accept = filters.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(",");
    input.onchange = () =>
      resolve([...(input.files ?? [])].map((f) => ({ name: f.name, path: null, blob: f })));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Asks where to save. Returns null when cancelled. In a browser it returns the name to download as. */
export async function pickSavePath(defaultName: string, filter: Filter): Promise<string | null> {
  return desktop ? save({ defaultPath: defaultName, filters: [filter] }) : defaultName;
}

export async function writeOut(path: string, data: Uint8Array, mime: string): Promise<void> {
  if (desktop) return writeFile(path, data);
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = baseName(path);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
