/** Opening and saving documents, and bringing pictures and text in from files. */
import { importProfile, loadProfile } from "../color/profiles";
import { deserialize, FILE_EXT, isSafePicture, serialize } from "../io/document";
import {
  askDiscard,
  asText,
  type Filter,
  openFile,
  readPath,
  saveFile,
  stem,
  toDataUrl,
} from "../io/files";
import { parseText } from "../io/textImport";
import { columnEdges, marginBox, newId, newImage, newText } from "../model/doc";
import type { Asset, CustomProfile, Doc, Id, Rect } from "../model/types";
import { addItem, editable, insertParas, placeAsset } from "./actions";
import { get, isDirty, loadDoc, set, setTool, toast } from "./store";

const DOC: Filter = { name: "WillaPages documents", extensions: [FILE_EXT] };
const PICTURES: Filter = {
  name: "Pictures",
  extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"],
};
const PROFILES: Filter = { name: "Color profiles", extensions: ["icc", "icm"] };
const TEXT: Filter = { name: "Text", extensions: ["txt", "md", "markdown"] };
const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
};
const extension = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

/** Runs something that can fail and says so in a message. */
const guard = async (fn: () => Promise<void>) => {
  try {
    await fn();
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
  }
};

export const confirmDiscard = async (): Promise<boolean> =>
  !isDirty() || askDiscard(get().file.name);

/** Shows a document that has no file yet. Ask with `confirmDiscard` first. */
export const newFile = async (doc: Doc, name = "Untitled") => {
  await colorsReady(doc);
  loadDoc(doc, name, null);
};
/** So that a document does not show in plain colors first. A damaged profile must not keep it shut. */
const colorsReady = (doc: Doc) =>
  loadProfile(doc).catch((e) => {
    toast(e instanceof Error ? e.message : String(e), true);
  });
/** Reads a document and shows it. */
const show = async (text: string, name: string, path: string | null) => {
  const doc = deserialize(text);
  await colorsReady(doc);
  loadDoc(doc, name, path);
};

export const openDocument = () =>
  guard(async () => {
    if (!(await confirmDiscard())) return;
    const f = await openFile(DOC, true);
    if (f) await show(asText(f.bytes), stem(f.name), f.path);
  });
/** Opens a file handed over by the hub or the system. */
export const openPath = (path: string) =>
  guard(async () => {
    if (!(await confirmDiscard())) return;
    const f = await readPath(path, true);
    await show(asText(f.bytes), stem(f.name), f.path);
  });
export const save = (as = false) =>
  guard(async () => {
    const { doc, file } = get();
    const r = await saveFile(
      `${file.name}.${FILE_EXT}`,
      serialize(doc),
      DOC,
      as ? null : file.path,
    );
    if (!r) return;
    set({ saved: doc, file: { name: stem(r.name), path: r.path } });
    toast(`Saved ${r.name}`);
  });
export const saveAs = () => save(true);

const makeAsset = async (name: string, blob: Blob): Promise<Asset> => {
  const mime = MIME[extension(name)] ?? blob.type;
  const data = await toDataUrl(new Blob([blob], { type: mime }));
  if (!isSafePicture(data))
    throw new Error(`"${name}" cannot be placed. Use PNG, JPEG, WebP, GIF or SVG.`);
  const img = new Image();
  img.src = data;
  await img.decode().catch(() => {
    throw new Error(`"${name}" is damaged or is not a picture.`);
  });
  // An SVG without a size of its own reports 0.
  const w = img.naturalWidth || 600,
    h = img.naturalHeight || 600;
  return { id: newId("a"), name, mime, data, w, h };
};
interface Spot {
  surface: Id;
  x: number;
  y: number;
}
/** A frame of the picture's shape, at 150 pixels an inch or as wide as a column if that is less. */
const pictureBox = (a: Asset, at?: Spot): Rect => {
  const { doc, page } = get(),
    m = marginBox(doc, page),
    [x1, x2] = columnEdges(doc, page)[0];
  const k = Math.min(72 / 150, (x2 - x1) / a.w, m.h / a.h);
  const w = a.w * k,
    h = a.h * k;
  return at ? { x: at.x - w / 2, y: at.y - h / 2, w, h } : { x: m.x, y: m.y, w, h };
};
const place = async (name: string, blob: Blob, at?: Spot) => {
  const asset = await makeAsset(name, blob);
  placeAsset(asset, (a) => newImage(get().layer, pictureBox(a, at), a));
};
const placeParas = (name: string, text: string, at?: Spot) => {
  const s = get(),
    paras = parseText(name, text);
  if (s.text && !at) return insertParas(paras);
  const m = marginBox(s.doc, s.page),
    [x1, x2] = columnEdges(s.doc, s.page)[0];
  const w = x2 - x1;
  const box = at
    ? { x: at.x, y: at.y, w, h: Math.max(120, s.doc.setup.h - s.doc.setup.margins.bottom - at.y) }
    : { x: x1, y: m.y, w, h: m.h };
  const { item, story } = newText(s.layer, box, paras);
  addItem(item, [story]);
  setTool("select");
};

/** Asks for the file of a print shop's color profile. Null when there is none to use. */
export const openProfile = async (): Promise<CustomProfile | null> => {
  try {
    const f = await openFile(PROFILES, false);
    return f && importProfile(f.name, f.bytes);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
    return null;
  }
};

/** Fills the selected picture frame, or adds a new one to the page. */
export const placePicture = () =>
  guard(async () => {
    const f = await openFile(PICTURES, false);
    if (f) await place(f.name, new Blob([f.bytes as BlobPart]));
  });
/** Adds text at the caret, or in a new frame. */
export const placeText = () =>
  guard(async () => {
    const f = await openFile(TEXT, false);
    if (f) placeParas(f.name, asText(f.bytes));
  });

/** Files that were dropped or pasted. */
export const importFiles = (files: File[], at?: Spot) =>
  guard(async () => {
    const doc = files.find((f) => extension(f.name) === FILE_EXT);
    if (doc) {
      if (await confirmDiscard()) await show(await doc.text(), stem(doc.name), null);
      return;
    }
    if (at) set({ page: at.surface });
    let step = 0;
    for (const f of files) {
      const spot = at && { ...at, x: at.x + step, y: at.y + step };
      // A second picture must not land in the frame just made for the first.
      if (step && editable().length) set({ sel: [] });
      if (TEXT.extensions.includes(extension(f.name))) placeParas(f.name, await f.text(), spot);
      else await place(f.name || "Pasted picture", f, spot);
      step += 16;
    }
  });
