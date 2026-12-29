import { invoke, isTauri } from "@tauri-apps/api/core";

/** `path` is null in a browser, where files have no lasting address. */
export interface OpenedFile {
  name: string;
  path: string | null;
  bytes: Uint8Array<ArrayBuffer>;
}
export interface FileKind {
  name: string;
  extensions: string[];
}

export const desktop = isTauri();
const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

export async function readPath(path: string): Promise<OpenedFile> {
  const { readFile } = await import("@tauri-apps/plugin-fs");
  return { name: baseName(path), path, bytes: new Uint8Array(await readFile(path)) };
}

export async function pickFiles(kinds: FileKind[]): Promise<OpenedFile[]> {
  if (desktop) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const paths = await open({ multiple: true, filters: kinds });
    return Promise.all((paths ?? []).map(readPath));
  }
  return new Promise((done) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = kinds.flatMap((k) => k.extensions.map((e) => `.${e}`)).join(",");
    input.onchange = async () => done(await Promise.all([...(input.files ?? [])].map(fromFile)));
    input.oncancel = () => done([]);
    input.click();
  });
}

export async function fromFile(f: File): Promise<OpenedFile> {
  return { name: f.name, path: null, bytes: new Uint8Array(await f.arrayBuffer()) };
}

/**
 * Saves bytes and returns where they went, or null if the person cancelled. Asks for a place
 * unless `path` is given. In a browser this is a download.
 */
export async function saveFile(
  bytes: Uint8Array<ArrayBuffer>,
  name: string,
  kind: FileKind,
  path: string | null,
): Promise<string | null> {
  if (desktop) {
    const [{ save }, { writeFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const to = path ?? (await save({ defaultPath: name, filters: [kind] }));
    if (!to) return null;
    await writeFile(to, bytes);
    return to;
  }
  const a = document.createElement("a"),
    url = URL.createObjectURL(new Blob([bytes]));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

/** Asks before the window closes. `mayClose` returns false to keep it open. */
export async function guardClose(mayClose: () => boolean): Promise<() => void> {
  if (desktop) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().onCloseRequested((e) => {
      if (!mayClose()) e.preventDefault();
    });
  }
  const warn = (e: BeforeUnloadEvent) => {
    if (!mayClose()) e.preventDefault();
  };
  addEventListener("beforeunload", warn);
  return () => removeEventListener("beforeunload", warn);
}

export async function quitNow() {
  if (!desktop) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().destroy();
}

export async function openWebsite() {
  if (!desktop) {
    window.open("https://anomaliz.ing", "_blank", "noopener");
    return;
  }
  await invoke("open_website");
}

/** Adds a file to the recent list that the WillaSuite hub shows. */
export function recordRecent(path: string) {
  if (desktop) invoke("record_recent", { path }).catch(console.error);
}

/** Hands over files the app was started with, and later ones the hub sends while it is open. */
export async function onFilesFromHub(open: (files: OpenedFile[]) => void) {
  if (!desktop) return;
  const { listen } = await import("@tauri-apps/api/event");
  const take = async () => {
    const paths = await invoke<string[]>("take_files");
    const read = await Promise.allSettled(paths.map(readPath));
    const files = read.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (files.length) open(files);
  };
  await listen("files-waiting", () => void take());
  await take();
}
