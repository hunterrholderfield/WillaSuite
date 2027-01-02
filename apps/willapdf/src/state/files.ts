/** Opening, combining, saving and exporting. */
import {
  ask,
  type Filter,
  fromFile,
  type Opened,
  openFiles,
  readPath,
  saveFile,
  stem,
} from "../io/files";
import { zip } from "../io/zip";
import type { Doc, Page } from "../model/types";
import { type Built, build } from "../pdf/build";
import type { DigitalId } from "../pdf/digitalId";
import { signPdf } from "../pdf/sign";
import {
  addAsset,
  buildTools,
  dropOthers,
  forgetAll,
  loadSource,
  openView,
  pagePicture,
  source,
} from "../view/sources";
import { A4, blankPage, insertPages } from "./pages";
import { askPassword } from "./password";
import { emptyDoc, fresh, get, isDirty, type State, set, toast } from "./store";

const PDF: Filter = { name: "PDF documents", extensions: ["pdf"] };
const ADDABLE: Filter = {
  name: "PDFs and pictures",
  extensions: ["pdf", "png", "jpg", "jpeg", "webp"],
};
const PICTURES: Filter = { name: "Pictures", extensions: ["png", "jpg", "jpeg", "webp"] };
const isPdf = (f: Opened) =>
  /\.pdf$/i.test(f.name) || new TextDecoder("latin1").decode(f.bytes.subarray(0, 5)) === "%PDF-";

/** Shows what is going on while something takes long, and says so when it fails. */
export const guard = async <T>(busy: string, fn: () => Promise<T>): Promise<T | undefined> => {
  set({ busy });
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    toast(e instanceof Error ? e.message : String(e), true);
    return undefined;
  } finally {
    set({ busy: null });
  }
};
export const confirmDiscard = async (): Promise<boolean> =>
  !isDirty() ||
  ask(
    `"${get().file.name}" has changes that are not saved. Continue without saving?`,
    "Don't save",
  );

/** Anything but PNG and JPEG is turned into PNG, because PDFs hold only those. */
export const readPicture = async (f: Opened) => {
  const blob = new Blob([f.bytes as BlobPart]);
  // Cameras store pictures on their side with a note to turn them. This turns them.
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }).catch(() => {
    throw new Error(`"${f.name}" is not a picture that can be used here.`);
  });
  const { width: w, height: h } = bitmap;
  const jpeg = f.bytes[0] === 0xff && f.bytes[1] === 0xd8,
    png = f.bytes[0] === 0x89 && f.bytes[1] === 0x50;
  const plain = await createImageBitmap(blob, { imageOrientation: "none" }).catch(() => bitmap);
  const turned = plain.width !== w || (jpeg && hasOrientation(f.bytes));
  if ((jpeg || png) && !turned)
    return { id: addAsset({ bytes: f.bytes, type: jpeg ? "jpg" : "png" }), w, h };
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  const out = await canvas.convertToBlob(
    jpeg ? { type: "image/jpeg", quality: 0.92 } : { type: "image/png" },
  );
  return {
    id: addAsset({ bytes: new Uint8Array(await out.arrayBuffer()), type: jpeg ? "jpg" : "png" }),
    w,
    h,
  };
};
/** Whether the camera's note asks for anything but upright. */
const hasOrientation = (b: Uint8Array) => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 2; i + 4 < Math.min(b.length, 65536); ) {
    if (b[i] !== 0xff) return false;
    const size = v.getUint16(i + 2);
    if (b[i + 1] === 0xe1 && v.getUint32(i + 4) === 0x45786966) {
      const base = i + 10,
        little = v.getUint16(base) === 0x4949,
        dir = base + v.getUint32(base + 4, little),
        n = v.getUint16(dir, little);
      for (let k = 0; k < n; k++) {
        const at = dir + 2 + k * 12;
        if (at + 10 > b.length) return false;
        if (v.getUint16(at, little) === 0x0112) return v.getUint16(at + 8, little) > 1;
      }
      return false;
    }
    i += 2 + size;
  }
  return false;
};

const picturePage = async (f: Opened): Promise<Page> => {
  const { id, w, h } = await readPicture(f);
  // As large as fits on A4 with the picture's own direction, at 150 dots an inch or more.
  const [maxW, maxH] = w > h ? [A4.h, A4.w] : [A4.w, A4.h];
  const k = Math.min(72 / 150, maxW / w, maxH / h);
  const p = blankPage(w * k, h * k);
  return {
    ...p,
    marks: [
      {
        ...fresh(),
        kind: "picture",
        asset: id,
        label: f.name,
        box: { cx: (w * k) / 2, cy: (h * k) / 2, w: w * k, h: h * k, turn: 0 },
      },
    ],
  };
};
const load = (f: Opened) => loadSource(f.name, f.bytes, (wrong) => askPassword(f.name, wrong));

const START: Partial<State> = {
  past: [],
  future: [],
  sel: null,
  pick: null,
  typing: null,
  picked: [],
  placing: null,
  mode: "read",
  tool: "select",
  zoom: "width",
};
const show = (doc: Doc, name: string, path: string | null, opened: boolean, readOnly = false) =>
  set({
    ...START,
    readOnly,
    doc,
    saved: opened ? doc : emptyDoc(),
    opened: opened ? doc : null,
    file: { name, path },
    page: doc.pages[0]?.id ?? "",
  });

const openOne = async (files: Opened[]) => {
  const [f] = files;
  if (files.length === 1 && isPdf(f)) {
    const loaded = await load(f);
    if (!loaded) return;
    // Only now that the new file is fine does the old one go.
    const mine = loaded.source;
    dropOthers(mine);
    show(
      { pages: loaded.pages, main: mine.id, fields: {}, info: loaded.info, lock: loaded.lock },
      stem(f.name),
      f.path,
      true,
      !mine.lib,
    );
    if (!mine.lib)
      toast("This file is damaged. You can read and print it, but not change it.", true);
    else if (mine.signatures.length) set({ panel: "signatures" });
    return;
  }
  forgetAll();
  const { pages, fields } = await readAll(files);
  if (pages.length)
    show(
      { ...emptyDoc(), pages, fields },
      files.length > 1 ? "Combined" : stem(f.name),
      null,
      false,
    );
};
const readAll = async (files: Opened[]) => {
  const pages: Page[] = [];
  for (const f of files) {
    if (isPdf(f)) {
      const l = await load(f);
      if (l && !l.source.lib)
        throw new Error(`"${f.name}" is damaged, so its pages cannot be added.`);
      if (l) pages.push(...l.pages);
    } else pages.push(await picturePage(f));
  }
  return { pages, fields: {} };
};

export const openDocument = async () => {
  if (!(await confirmDiscard())) return;
  const files = await openFiles(ADDABLE, true);
  if (files.length) await guard("Opening…", () => openOne(files));
};
export const openPath = async (path: string) => {
  if (!(await confirmDiscard())) return;
  await guard("Opening…", async () => openOne([await readPath(path, true)]));
};
/** Makes one document out of several files. */
export const combine = async () => {
  if (!(await confirmDiscard())) return;
  const files = await openFiles(ADDABLE, false, true);
  if (files.length) await guard("Combining…", () => openOne(files));
};
const addAll = (files: Opened[], at?: number) =>
  guard("Adding pages…", async () => insertPages((await readAll(files)).pages, at));
export const insertFiles = async (at?: number) => {
  const files = await openFiles(ADDABLE, false, true);
  if (files.length) await addAll(files, at);
};
/** Files that were dropped on the window. */
export const dropFiles = async (list: File[], at?: number) => {
  const files = await Promise.all(list.map(fromFile));
  const good = files.filter((f) => isPdf(f) || /\.(png|jpe?g|webp)$/i.test(f.name));
  if (!good.length) return toast("Drop PDFs or pictures here.", true);
  if (get().doc.pages.length && at !== undefined) await addAll(good, at);
  else if (await confirmDiscard()) await guard("Opening…", () => openOne(good));
};
export const choosePicture = async () => {
  const [f] = await openFiles(PICTURES, false);
  if (!f) return;
  const p = await guard("Opening…", () => readPicture(f));
  if (p)
    set({
      tool: "place",
      placing: { kind: "picture", asset: p.id, w: p.w, h: p.h, label: f.name },
    });
};
export const pasteBlank = () => {
  forgetAll();
  const doc = { ...emptyDoc(), pages: [blankPage(A4.w, A4.h)] };
  show(doc, "Untitled", null, false);
  set({ saved: doc, mode: "edit", tool: "text" });
};

/* ---------- saving ---------- */

/** The finished file. Without changes it is the original, byte for byte. */
export const makeFile = async (
  doc: Doc,
  more: { only?: Set<string>; flat?: boolean } = {},
): Promise<Built> => {
  const { opened } = get();
  if (doc === opened && doc.main && !more.only && !more.flat)
    return { bytes: new Uint8Array(source(doc.main).original), pictures: [] };
  return build(doc, { ...buildTools, ...more });
};
const hasBlackOut = (d: Doc) => d.pages.some((p) => p.marks.some((m) => m.kind === "redact"));
const signed = (d: Doc) => (d.main ? source(d.main).signatures.length : 0);
const pictureNote = ({ pictures }: Built) =>
  pictures.length
    ? ` Page ${pictures.join(", ")} became a picture, because part of a picture or drawing is blacked out there.`
    : "";

export const save = async (as = false) => {
  const { doc, file, opened } = get();
  if (!doc.pages.length) return;
  if (doc !== opened && signed(doc)) {
    const ok = await ask(
      "This file has a digital signature. Saving your changes removes it, because it vouches for the file as it was. What it looks like stays on the page.",
      "Save without it",
    );
    if (!ok) return;
  }
  // The words under a black box are gone for good, so the original is not replaced without asking.
  const careful = hasBlackOut(doc) && file.path && get().saved === opened;
  await guard("Saving…", async () => {
    const built = await makeFile(doc);
    const r = await saveFile(
      `${file.name}${careful ? " (blacked out)" : ""}.pdf`,
      built.bytes,
      PDF,
      as || careful ? null : file.path,
    );
    if (!r) return;
    set({ saved: doc, file: { name: stem(r.name), path: r.path } });
    toast(`Saved ${r.name}.${pictureNote(built)}`);
  });
};

export type Output = "pdf" | "flat" | "png" | "jpg" | "text";
export const exportPages = async (ids: string[], kind: Output, dpi: number) => {
  const { doc, file } = get();
  const only = new Set(ids),
    all = ids.length === doc.pages.length,
    name = all ? file.name : `${file.name} pages`;
  return guard("Exporting…", async () => {
    const built = await makeFile(doc, { only: all ? undefined : only, flat: kind === "flat" });
    if (kind === "pdf" || kind === "flat") {
      const r = await saveFile(
        `${name}${kind === "flat" ? " (locked)" : ""}.pdf`,
        built.bytes,
        PDF,
      );
      if (r) toast(`Exported ${r.name}.${pictureNote(built)}`);
      return !!r;
    }
    const view = await openView(built.bytes, doc.lock || undefined).promise;
    try {
      if (kind === "text") {
        const parts: string[] = [];
        for (let i = 1; i <= view.numPages; i++) {
          const { items } = await (await view.getPage(i)).getTextContent();
          parts.push(items.map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : "") : "")).join(""));
        }
        if (!parts.some((t) => t.trim()))
          throw new Error("There is no text in these pages. They may be scanned pictures.");
        const r = await saveFile(`${name}.txt`, parts.join("\n\n"), {
          name: "Text",
          extensions: ["txt"],
        });
        if (r) toast(`Exported ${r.name}.`);
        return !!r;
      }
      const type = kind === "png" ? "image/png" : "image/jpeg";
      const shots: { name: string; bytes: Uint8Array }[] = [];
      const digits = String(doc.pages.length).length;
      for (let i = 1; i <= view.numPages; i++) {
        set({ busy: `Exporting page ${i} of ${view.numPages}…` });
        const at = doc.pages.findIndex((p) => p.id === ids[i - 1]) + 1;
        shots.push({
          name: `${file.name} ${String(at).padStart(digits, "0")}.${kind}`,
          bytes: await pagePicture(await view.getPage(i), dpi, type),
        });
      }
      const r =
        shots.length === 1
          ? await saveFile(shots[0].name, shots[0].bytes, { name: "Picture", extensions: [kind] })
          : await saveFile(`${file.name} pictures.zip`, zip(shots), {
              name: "ZIP archive",
              extensions: ["zip"],
            });
      if (r) toast(`Exported ${r.name}.`);
      return !!r;
    } finally {
      void view.loadingTask.destroy();
    }
  });
};

/** Writes the document with a digital signature, and opens the result. */
export const sealAndSave = (id: DigitalId, o: { reason: string; location: string }) =>
  guard("Signing…", async () => {
    const { doc, file } = get();
    const built = await makeFile(doc);
    // The last signature drawn on the pages is the one the digital one belongs to.
    const spots = doc.pages.flatMap((p, page) =>
      p.marks.flatMap((m) =>
        (m.kind === "drawing" || m.kind === "picture") && m.label === "Signature"
          ? [{ page, box: m.box, made: m.made }]
          : [],
      ),
    );
    const place = spots.sort((a, b) => b.made - a.made)[0] ?? null;
    const bytes = await signPdf(built.bytes, id, { ...o, place });
    const r = await saveFile(`${file.name} (signed).pdf`, bytes, PDF);
    if (!r) return false;
    set({ saved: doc });
    await openOne([{ name: r.name, path: r.path, bytes }]);
    toast(`Signed and saved ${r.name}.${pictureNote(built)}`);
    return true;
  });
