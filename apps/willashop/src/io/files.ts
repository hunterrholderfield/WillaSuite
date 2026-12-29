import { flatten } from "../engine/compositor";
import { addLayer } from "../state/actions";
import { addSession, get, patchSession, rasterFrom, session, set, toast } from "../state/store";
import { decodeImage, type ExportFormat, encodeImage, IMAGE_EXTENSIONS, mimeOf } from "./image";
import {
  type FileKind,
  fromFile,
  type OpenedFile,
  pickFiles,
  recordRecent,
  saveFile,
} from "./platform";
import { decodeProject, encodeProject } from "./project";
import { exportPsd, importPsd } from "./psd";

const PROJECT: FileKind = { name: "WillaShop project", extensions: ["willashop"] };
const OPENABLE: FileKind[] = [
  { name: "Images and projects", extensions: ["willashop", "psd", ...IMAGE_EXTENSIONS] },
];
const extension = (n: string) => (/\.([^.]+)$/.exec(n)?.[1] ?? "").toLowerCase();
const stem = (n: string) => n.replace(/\.[^.]+$/, "") || "Untitled";

async function busy<T>(label: string, job: () => Promise<T>): Promise<T | undefined> {
  if (get().busy) return undefined;
  set({ busy: label });
  // Give the interface a moment to show the message before heavy work starts.
  await new Promise((r) => setTimeout(r, 30));
  try {
    return await job();
  } catch (e) {
    console.error(e);
    toast(
      e instanceof Error
        ? e.message
        : typeof e === "string"
          ? e
          : "Something went wrong with that file.",
    );
    return undefined;
  } finally {
    set({ busy: null });
  }
}

const picture = (f: OpenedFile) =>
  decodeImage(new Blob([f.bytes], { type: mimeOf(extension(f.name)) }));

export async function openFiles(files: OpenedFile[]) {
  for (const f of files)
    await busy(`Opening ${f.name}`, async () => {
      const ext = extension(f.name);
      if (ext === "willashop") {
        const open = f.path && get().sessions.find((s) => s.path === f.path);
        if (open) {
          set({ activeId: open.id });
          return;
        }
        addSession(stem(f.name), await decodeProject(f.bytes), { path: f.path });
      } else if (ext === "psd") {
        const { state, notes } = await importPsd(f.bytes);
        addSession(stem(f.name), state);
        if (notes.length) toast(`Opened ${f.name}: ${notes.join(", ")}.`);
      } else {
        const canvas = await picture(f),
          layer = rasterFrom(canvas, "Background");
        addSession(stem(f.name), {
          width: canvas.width,
          height: canvas.height,
          layers: [layer],
          activeId: layer.id,
          selection: null,
        });
      }
      if (f.path) recordRecent(f.path);
    });
}
export async function openDialog() {
  const f = await busy("Waiting for a file", () => pickFiles(OPENABLE));
  if (f?.length) await openFiles(f);
}

/** Adds images to the open document as new layers. */
export async function placeFiles(files: OpenedFile[]) {
  for (const f of files)
    await busy(`Placing ${f.name}`, async () => {
      const s = session();
      if (!s) return;
      const c = await picture(f),
        k = Math.min(1, s.state.width / c.width, s.state.height / c.height);
      addLayer("Place image", {
        ...rasterFrom(c, stem(f.name)),
        matrix: [
          k,
          0,
          0,
          k,
          (s.state.width - c.width * k) / 2,
          (s.state.height - c.height * k) / 2,
        ],
      });
    });
}
export async function placeDialog() {
  const f = await busy("Waiting for a file", () =>
    pickFiles([{ name: "Images", extensions: IMAGE_EXTENSIONS }]),
  );
  if (f?.length) await placeFiles(f);
}

/** Dropped images join the open document. Projects and PSD files open on their own. */
export async function dropFiles(list: File[]) {
  const files = await Promise.all(list.map(fromFile));
  const image = (f: OpenedFile) => IMAGE_EXTENSIONS.includes(extension(f.name));
  if (session()) {
    await openFiles(files.filter((f) => !image(f)));
    await placeFiles(files.filter(image));
  } else await openFiles(files);
}

/** Returns true once the document is on disk. */
export async function saveProject(as = false): Promise<boolean> {
  const s = session();
  if (!s) return false;
  const done = await busy("Saving", async () => {
    const path = await saveFile(
      await encodeProject(s.state),
      `${s.name}.willashop`,
      PROJECT,
      as ? null : s.path,
    );
    if (!path) return false;
    patchSession(
      { path, name: stem(path.split(/[\\/]/).pop()!), saved: s.history.past.at(-1) ?? null },
      s.id,
    );
    recordRecent(path);
    toast("Project saved.");
    return true;
  });
  return done ?? false;
}

export interface ExportOptions {
  format: ExportFormat;
  quality: number;
  factor: number;
  background: string;
}

export async function renderExport(o: ExportOptions): Promise<Blob | null> {
  const s = session();
  if (!s) return null;
  if (o.format === "psd") return new Blob([await exportPsd(s.state)]);
  // JPEG has no transparency, so it needs a background color.
  return encodeImage(
    flatten(s.state, o.factor, o.format === "jpeg" ? o.background : undefined),
    o.format,
    o.quality,
  );
}
export async function exportImage(o: ExportOptions, ready?: Blob | null): Promise<boolean> {
  const s = session(),
    ext = o.format === "jpeg" ? "jpg" : o.format;
  if (!s) return false;
  return (
    (await busy("Exporting", async () => {
      const blob = ready ?? (await renderExport(o));
      if (!blob) return false;
      const path = await saveFile(
        new Uint8Array(await blob.arrayBuffer()),
        `${s.name}.${ext}`,
        { name: `${ext.toUpperCase()} image`, extensions: [ext] },
        null,
      );
      if (path) toast(`Exported ${path.split(/[\\/]/).pop()}.`);
      return !!path;
    })) ?? false
  );
}
