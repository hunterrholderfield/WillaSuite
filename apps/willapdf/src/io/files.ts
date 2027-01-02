/** File access. The desktop app uses native dialogs; in a plain browser it falls back to pickers and downloads. */
import { invoke } from "@tauri-apps/api/core";

export const isDesktop = "__TAURI_INTERNALS__" in window;

export interface Filter {
  name: string;
  extensions: string[];
}
export interface Opened {
  name: string;
  path: string | null;
  bytes: Uint8Array;
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const stem = (name: string) => name.replace(/\.[^.]+$/, "");

/** Reads a file the person picked, or one the app was started with. `recent` puts it on the hub's list. */
export const readPath = async (path: string, recent: boolean): Promise<Opened> => ({
  name: baseName(path),
  path,
  bytes: new Uint8Array(await invoke<ArrayBuffer>("read_file", { path, recent })),
});

export const openFiles = async (
  filter: Filter,
  recent: boolean,
  many = false,
): Promise<Opened[]> => {
  if (isDesktop) {
    const paths = await invoke<string[]>("pick_open", { filter, many });
    return Promise.all(paths.map((path) => readPath(path, recent)));
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = filter.extensions.map((e) => `.${e}`).join(",");
    input.multiple = many;
    input.oncancel = () => resolve([]);
    input.onchange = async () => resolve(await Promise.all([...(input.files ?? [])].map(fromFile)));
    input.click();
  });
};

export const fromFile = async (f: File): Promise<Opened> => ({
  name: f.name,
  path: null,
  bytes: new Uint8Array(await f.arrayBuffer()),
});

/** Writes to `path`, or asks where to. Returns where it went, or null when cancelled. */
export const saveFile = async (
  name: string,
  data: string | Uint8Array,
  filter: Filter,
  path: string | null = null,
): Promise<{ path: string | null; name: string } | null> => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  if (isDesktop) {
    const to = path ?? (await invoke<string | null>("pick_save", { name, filter }));
    if (!to) return null;
    // The bytes are the whole request body, so the path travels in a header.
    await invoke("write_file", bytes, { headers: { path: encodeURIComponent(to) } });
    return { path: to, name: baseName(to) };
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return { path: null, name };
};

/** Asks before something that cannot be taken back. */
export const ask = (text: string, yes: string): Promise<boolean> =>
  isDesktop ? invoke<boolean>("confirm", { text, yes }) : Promise.resolve(window.confirm(text));
