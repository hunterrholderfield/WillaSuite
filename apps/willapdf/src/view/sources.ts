/** The files behind the document, and how their pages are drawn. None of it is part of undo. */
import { type PDFDict, type PDFDocument, PDFHexString, PDFName } from "@cantoo/pdf-lib";
import type * as Pdfjs from "pdfjs-dist";
import {
  AnnotationMode,
  GlobalWorkerOptions,
  getDocument,
  PasswordResponses,
  PDFWorker,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { normalTurn } from "../model/geometry";
import type { Doc, Mark, Page, Rect } from "../model/types";
import { openPdf, singlePage, toBytes } from "../pdf/build";
import { hasEdits } from "../pdf/edits";
import { annotRect, filterAnnots } from "../pdf/forms";
import { type Asset, commentRect, KEY } from "../pdf/marks";
import { checkSignatures, type SignatureReport } from "../pdf/verify";

export type ViewDoc = Pdfjs.PDFDocumentProxy;
export type ViewPage = Pdfjs.PDFPageProxy;

GlobalWorkerOptions.workerSrc = workerUrl;
let worker: PDFWorker | null = null;
const ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;
export const openView = (bytes: Uint8Array, password?: string) => {
  worker ??= new PDFWorker({});
  return getDocument({
    // The worker takes the bytes over, so it gets its own.
    data: bytes.slice(),
    password,
    worker,
    cMapUrl: `${ASSETS}cmaps/`,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
    enableXfa: false,
  });
};

export interface Source {
  id: string;
  name: string;
  bytes: Uint8Array;
  /** The file as it was opened, which its digital signatures are about. */
  original: Uint8Array;
  password?: string;
  view: ViewDoc;
  /** Null when the file can be shown but is too damaged to change. */
  lib: PDFDocument | null;
  signatures: SignatureReport[];
}
const sources = new Map<string, Source>();
const assets = new Map<string, Asset & { url: string }>();
export const source = (id: string) => {
  const s = sources.get(id);
  if (!s) throw new Error("A file of this document is missing.");
  return s;
};
export const allSources = () => [...sources.values()];
export const asset = (id: string) => assets.get(id);
export const addAsset = (a: Asset, id: string = crypto.randomUUID()) => {
  const url = URL.createObjectURL(
    new Blob([a.bytes as BlobPart], { type: a.type === "png" ? "image/png" : "image/jpeg" }),
  );
  assets.set(id, { ...a, url });
  return id;
};
export const allAssets = () => [...assets].map(([id, a]) => ({ id, bytes: a.bytes, type: a.type }));
export const forgetAll = () => {
  for (const s of sources.values()) void s.view.loadingTask.destroy();
  for (const a of assets.values()) URL.revokeObjectURL(a.url);
  sources.clear();
  assets.clear();
  for (const b of baked.values()) void b.then((v) => v.loadingTask.destroy()).catch(() => {});
  baked.clear();
};
/** Lets go of everything but one file, when that one takes the place of the rest. */
export const dropOthers = (s: Source) => {
  sources.delete(s.id);
  forgetAll();
  sources.set(s.id, s);
};

export type AskPassword = (wrong: boolean) => Promise<string | null>;
export interface Loaded {
  source: Source;
  pages: Page[];
  info: Doc["info"];
  /** The password that the file asked for. */
  lock: string;
}

/** Takes our own comments out of a file, to go on editing them. */
const adopt = (lib: PDFDocument): Map<number, Mark[]> => {
  const found = new Map<number, Mark[]>();
  lib.getPages().forEach((p, i) => {
    const marks: Mark[] = [];
    filterAnnots(p, (d: PDFDict) => {
      const own = d.lookup(KEY);
      if (!(own instanceof PDFHexString)) return true;
      try {
        const m = JSON.parse(own.decodeText()) as Mark & { note: string; author: string };
        const now = annotRect(d),
          then = commentRect(m as Parameters<typeof commentRect>[0]);
        const contents = d.lookup(PDFName.of("Contents"));
        // Another app may have moved or reworded it. Then what the file says counts.
        if (
          !now ||
          Math.abs(now.x - then.x) + Math.abs(now.y - then.y) + Math.abs(now.w - then.w) > 1
        )
          return true;
        if (contents instanceof PDFHexString && contents.decodeText() !== m.note) return true;
        marks.push({ ...m, id: crypto.randomUUID() } as Mark);
        return false;
      } catch {
        return true;
      }
    });
    if (marks.length) found.set(i, marks);
  });
  return found;
};

export const loadSource = async (
  name: string,
  original: Uint8Array,
  askPassword: AskPassword,
  givenPassword?: string,
): Promise<Loaded | null> => {
  let password = givenPassword,
    cancelled = false;
  const open = async (bytes: Uint8Array) => {
    const task = openView(bytes, password);
    task.onPassword = (update: (p: string | Error) => void, reason: number) => {
      void askPassword(reason === PasswordResponses.INCORRECT_PASSWORD).then((p) => {
        if (p === null) {
          cancelled = true;
          update(new Error("cancelled"));
        } else {
          password = p;
          update(p);
        }
      });
    };
    return task.promise;
  };
  let view: ViewDoc;
  try {
    view = await open(original);
  } catch (e) {
    if (cancelled) return null;
    throw new Error(`"${name}" could not be opened. It is damaged or not a PDF.`, { cause: e });
  }
  let lib: PDFDocument | null = null,
    bytes = original,
    marks = new Map<number, Mark[]>(),
    signatures: SignatureReport[] = [];
  try {
    lib = await openPdf({ bytes: original, password });
    if (lib.getPageCount() !== view.numPages) lib = null;
  } catch (e) {
    console.warn("This file can only be read.", e);
  }
  if (lib) {
    signatures = await checkSignatures(lib, original).catch(() => []);
    marks = adopt(lib);
    if (marks.size) {
      bytes = await toBytes(lib);
      void view.loadingTask.destroy();
      view = await openView(bytes).promise;
    }
  }
  const meta = (await view.getMetadata().catch(() => null))?.info as
    | Record<string, unknown>
    | undefined;
  const text = (k: string) => (typeof meta?.[k] === "string" ? (meta[k] as string) : "");
  const s: Source = {
    id: crypto.randomUUID(),
    name,
    bytes,
    original,
    password: marks.size ? undefined : password,
    view,
    lib,
    signatures,
  };
  sources.set(s.id, s);
  const pages: Page[] = [];
  for (let i = 0; i < view.numPages; i++) {
    const p = await view.getPage(i + 1);
    const [x0, y0, x1, y1] = p.view;
    pages.push({
      id: crypto.randomUUID(),
      src: s.id,
      index: i,
      view: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
      turn: normalTurn(p.rotate),
      marks: marks.get(i) ?? [],
      blocks: {},
      images: {},
      gone: [],
    });
  }
  return {
    source: s,
    pages,
    lock: password ?? "",
    info: {
      title: text("Title"),
      author: text("Author"),
      subject: text("Subject"),
      keywords: text("Keywords"),
    },
  };
};
export const restoreSource = (s: Source) => sources.set(s.id, s);

/* ---------- pages as the editor shows them ---------- */

/** Pages whose own text or pictures changed are made again as a small PDF, so the screen shows the real thing. */
const baked = new Map<string, Promise<ViewDoc>>();
const keys = new WeakMap<object, string>();
const keyOf = (o: object) => {
  let k = keys.get(o);
  if (!k) {
    k = crypto.randomUUID();
    keys.set(o, k);
  }
  return k;
};
export const isBaked = (p: Page) => hasEdits(p) || p.gone.length > 0;
/** Changes when the page has to be drawn again. Comments do not count: they are drawn separately. */
export const pageKey = (p: Page) =>
  isBaked(p)
    ? `${p.src}/${p.index}/${keyOf(p.blocks)}/${keyOf(p.images)}/${keyOf(p.gone)}`
    : `${p.src}/${p.index}`;
const MAX_BAKED = 24;
export const viewPage = async (p: Page): Promise<ViewPage | null> => {
  if (!p.src) return null;
  const s = source(p.src);
  if (!isBaked(p) || !s.lib) return s.view.getPage(p.index + 1);
  const key = pageKey(p);
  let doc = baked.get(key);
  if (!doc) {
    const { lib } = s;
    doc = (async () => openView(await toBytes(await singlePage(lib, p))).promise)();
    doc.catch(() => baked.delete(key));
    baked.set(key, doc);
    if (baked.size > MAX_BAKED) {
      const [oldest, old] = baked.entries().next().value as [string, Promise<ViewDoc>];
      baked.delete(oldest);
      setTimeout(() => void old.then((v) => v.loadingTask.destroy()).catch(() => {}), 5000);
    }
  } else {
    baked.delete(key);
    baked.set(key, doc);
  }
  return (await doc).getPage(1);
};
/** The page as it came, for its links and form fields. */
export const originalPage = (p: Page) =>
  p.src ? source(p.src).view.getPage(p.index + 1) : Promise.resolve(null);

export const SCREEN = AnnotationMode.ENABLE_FORMS;
export interface Drawing {
  canvas: HTMLCanvasElement;
  done: Promise<void>;
  cancel(): void;
}
/** Draws a page. `scale` is in canvas pixels per point. */
export const draw = (
  page: ViewPage,
  scale: number,
  rotation: number,
  annotationMode: number = SCREEN,
): Drawing => {
  const viewport = page.getViewport({ scale, rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const task = page.render({ canvas, viewport, annotationMode });
  return { canvas, done: task.promise, cancel: () => task.cancel() };
};
export const isCancelled = (e: unknown) =>
  e instanceof Error && e.name === "RenderingCancelledException";

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Uint8Array>((resolve, reject) =>
    c.toBlob(
      async (b) =>
        b
          ? resolve(new Uint8Array(await b.arrayBuffer()))
          : reject(new Error("The picture is too large.")),
      type,
      quality,
    ),
  );
/** Largest picture that every web view can make. */
const MAX_PIXELS = 50_000_000;
export const pagePicture = async (
  page: ViewPage,
  dpi: number,
  type: "image/png" | "image/jpeg",
  rotation = page.rotate,
) => {
  const size = page.getViewport({ scale: 1 });
  const scale = Math.min(dpi / 72, Math.sqrt(MAX_PIXELS / (size.width * size.height)));
  const d = draw(page, scale, rotation, AnnotationMode.ENABLE);
  await d.done;
  const bytes = await toBlob(d.canvas, type, 0.9);
  d.canvas.width = d.canvas.height = 0;
  return bytes;
};
/** What the file writer needs from the screen side. */
export const buildTools = {
  source: (id: string) => source(id),
  asset: (id: string) => assets.get(id),
  picture: async (pdf: Uint8Array) => {
    const doc = await openView(pdf).promise;
    try {
      return await pagePicture(await doc.getPage(1), 200, "image/jpeg", 0);
    } finally {
      void doc.loadingTask.destroy();
    }
  },
  words: async (pdf: Uint8Array): Promise<{ text: string; rect: Rect }[]> => {
    const doc = await openView(pdf).promise;
    try {
      const { items } = await (await doc.getPage(1)).getTextContent();
      return items.flatMap((i) =>
        "str" in i
          ? [
              {
                text: i.str,
                rect: { x: i.transform[4], y: i.transform[5], w: i.width, h: i.height },
              },
            ]
          : [],
      );
    } finally {
      void doc.loadingTask.destroy();
    }
  },
};
