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
export const asText = (b: Uint8Array) => new TextDecoder().decode(b);

/** Reads a file the person picked, or one the app was started with. `recent` puts it on the hub's list. */
export const readPath = async (path: string, recent: boolean): Promise<Opened> => ({
  name: baseName(path),
  path,
  bytes: new Uint8Array(await invoke<ArrayBuffer>("read_file", { path, recent })),
});

export const openFile = async (filter: Filter, recent: boolean): Promise<Opened | null> => {
  if (isDesktop) {
    const path = await invoke<string | null>("pick_open", { filter });
    return path ? readPath(path, recent) : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = filter.extensions.map((e) => `.${e}`).join(",");
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(
        f ? { name: f.name, path: null, bytes: new Uint8Array(await f.arrayBuffer()) } : null,
      );
    };
    input.click();
  });
};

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

export const askDiscard = (name: string): Promise<boolean> => {
  const text = `"${name}" has changes that are not saved. Continue without saving?`;
  return isDesktop
    ? invoke<boolean>("confirm_discard", { text })
    : Promise.resolve(window.confirm(text));
};

export const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

const COMMON_FONTS = [
  "Arial",
  "Avenir Next",
  "Courier New",
  "DejaVu Sans",
  "Georgia",
  "Helvetica Neue",
  "Impact",
  "Segoe UI",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana",
  "monospace",
  "sans-serif",
  "serif",
];
export const listFonts = async (): Promise<string[]> => {
  const fonts = isDesktop ? await invoke<string[]>("list_fonts").catch(() => []) : [];
  return fonts.length ? [...new Set([...fonts, "sans-serif", "serif", "monospace"])] : COMMON_FONTS;
};
