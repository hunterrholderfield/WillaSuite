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

/**
 * Reads a file the person picked, or one the app was started with. `recent` puts it on the hub's list,
 * which is only for sessions, so it does nothing for other files.
 */
export const readPath = async (path: string, recent: boolean): Promise<Opened> => ({
  name: baseName(path),
  path,
  bytes: new Uint8Array(
    await invoke<ArrayBuffer>("read_file", {
      path,
      recent: recent && /\.willasound$/i.test(path),
    }),
  ),
});

/** Asks for one file, or for several with `many`. Empty when cancelled. */
export const openFiles = async (
  filter: Filter,
  recent: boolean,
  many: boolean,
): Promise<Opened[]> => {
  if (isDesktop) {
    const paths = many
      ? await invoke<string[]>("pick_open_many", { filter })
      : [await invoke<string | null>("pick_open", { filter })];
    const out: Opened[] = [];
    for (const path of paths) if (path) out.push(await readPath(path, recent));
    return out;
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = many;
    input.accept = filter.extensions.map((e) => `.${e}`).join(",");
    input.oncancel = () => resolve([]);
    input.onchange = () =>
      Promise.all(
        [...(input.files ?? [])].map(async (f) => ({
          name: f.name,
          path: null,
          bytes: new Uint8Array(await f.arrayBuffer()),
        })),
      ).then(resolve, reject);
    input.click();
  });
};

/** Asks where to save, on the desktop only. Null when cancelled. */
export const pickSave = (name: string, filter: Filter) =>
  invoke<string | null>("pick_save", { name, filter });

/** Writes to `path`, or asks where to. Returns where it went, or null when cancelled. */
export const saveFile = async (
  name: string,
  data: string | Uint8Array,
  filter: Filter,
  path: string | null = null,
): Promise<{ path: string | null; name: string } | null> => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  if (isDesktop) {
    const to = path ?? (await pickSave(name, filter));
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

export const askDiscard = (name: string): Promise<boolean> => {
  const text = `"${name}" has changes that are not saved. Continue without saving?`;
  return isDesktop
    ? invoke<boolean>("confirm_discard", { text })
    : Promise.resolve(window.confirm(text));
};
