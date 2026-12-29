import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ask, open, save } from "@tauri-apps/plugin-dialog";

/**
 * File access that works in the desktop app and in a plain browser tab (used for development).
 * Media is read in pieces, because a video can be larger than the computer's memory.
 */
export const desktop = isTauri();

export interface MediaFile {
  name: string;
  /** Null in a browser tab. */
  path: string | null;
  size: number;
  /** Bytes from `start` up to but not including `end`. */
  read(start: number, end: number): Promise<Uint8Array>;
}

export interface Filter {
  name: string;
  extensions: string[];
}

/** A file being written. Pieces can arrive in any order. */
export interface Sink {
  write(position: number, bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  /** Removes the unfinished file. */
  abort(): Promise<void>;
}

export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export async function fileAt(path: string): Promise<MediaFile> {
  const size = await invoke<number>("media_size", { path });
  return {
    name: baseName(path),
    path,
    size,
    read: async (start, end) =>
      new Uint8Array(
        await invoke<ArrayBuffer>("media_read", { path, start, length: Math.max(0, end - start) }),
      ),
  };
}

export const fromBlob = (file: File): MediaFile => ({
  name: file.name,
  path: null,
  size: file.size,
  read: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
});

export async function pickFiles(filters: Filter[], multiple: boolean): Promise<MediaFile[]> {
  if (desktop) {
    const picked = await open({ multiple, filters });
    const paths = picked === null ? [] : Array.isArray(picked) ? picked : [picked];
    return Promise.all(paths.map(fileAt));
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.accept = filters.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(",");
    input.onchange = () => resolve([...(input.files ?? [])].map(fromBlob));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Asks where to save. Null when cancelled. In a browser it returns the name to download as. */
export async function pickSavePath(defaultName: string, filter: Filter): Promise<string | null> {
  return desktop ? save({ defaultPath: defaultName, filters: [filter] }) : defaultName;
}

/** Writes to a path from `pickSavePath`. The finished file appears only on `close`. */
export async function openSink(path: string, mime: string): Promise<Sink> {
  if (desktop) {
    const id = await invoke<number>("sink_open", { path });
    return {
      write: (position, bytes) =>
        invoke("sink_write", bytes, {
          headers: { "x-sink": String(id), "x-position": String(position) },
        }),
      close: () => invoke("sink_close", { id }),
      abort: () => invoke("sink_abort", { id }),
    };
  }
  let data = new Uint8Array(1 << 20);
  let size = 0;
  return {
    async write(position, bytes) {
      const end = position + bytes.length;
      if (end > data.length) {
        const bigger = new Uint8Array(Math.max(end, data.length * 2));
        bigger.set(data.subarray(0, size));
        data = bigger;
      }
      data.set(bytes, position);
      size = Math.max(size, end);
    },
    async close() {
      const url = URL.createObjectURL(new Blob([data.subarray(0, size)], { type: mime }));
      const a = document.createElement("a");
      a.href = url;
      a.download = baseName(path);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    async abort() {},
  };
}

export async function writeWhole(path: string, bytes: Uint8Array, mime: string) {
  const sink = await openSink(path, mime);
  try {
    if (bytes.length) await sink.write(0, bytes);
    await sink.close();
  } catch (e) {
    await sink.abort().catch(() => {});
    throw e;
  }
}

export const confirmBox = async (text: string) =>
  desktop ? ask(text, { title: "WillaCut", kind: "warning" }) : window.confirm(text);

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

export type DropHandler = (files: MediaFile[], x: number, y: number) => unknown;

/** Files dragged in from the system. `over` gives the pointer in CSS px, or null when it leaves. */
export async function onFilesDropped(
  drop: DropHandler,
  over: (at: { x: number; y: number } | null) => void,
) {
  if (desktop) {
    await getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "leave") return over(null);
      const at = payload.position.toLogical(window.devicePixelRatio);
      if (payload.type !== "drop") return over(at);
      over(null);
      Promise.all(payload.paths.map(fileAt)).then((files) => drop(files, at.x, at.y));
    });
    return;
  }
  window.addEventListener("dragover", (e) => {
    e.preventDefault();
    over({ x: e.clientX, y: e.clientY });
  });
  window.addEventListener("dragleave", (e) => {
    if (!e.relatedTarget) over(null);
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    over(null);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) drop(files.map(fromBlob), e.clientX, e.clientY);
  });
}
