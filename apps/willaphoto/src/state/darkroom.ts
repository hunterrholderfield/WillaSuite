import { Engine } from "../engine/engine";
import type { Source } from "../engine/source";
import { host, words } from "../host";
import type { Order } from "../host/host";
import { finalSize, type Size } from "../model/geometry";
import { dayOf, stemOf } from "../model/library";
import type { Photo, Preset } from "../model/types";
import { settle } from "./actions";
import { type ExportAs, get, keptEdits, say, set, useApp } from "./store";

/* ---------- pixels ---------- */

/** Large enough for a big screen, small enough to be quick. */
export const PREVIEW = 2560;

const kept = new Map<string, Promise<Source>>();
/** Pixels of a photo. The last few stay in memory, so that going back and forth is quick. */
export const sourceOf = (p: Photo, edge: number): Promise<Source> => {
  const key = `${p.path}|${p.modified}|${edge}`;
  let found = kept.get(key);
  if (!found) {
    found = host.pixels(p.id, edge);
    found.catch(() => kept.delete(key));
  }
  kept.delete(key);
  kept.set(key, found);
  const full = (k: string) => !k.endsWith(`|${PREVIEW}`);
  for (const k of kept.keys()) {
    const alike = [...kept.keys()].filter((o) => full(o) === full(k));
    if (alike.length > (full(k) ? 1 : 5) && k === alike[0]) kept.delete(k);
  }
  return found;
};

/** Gets pixels ready for a photo that will probably be next. */
export const warm = (p: Photo | undefined) => {
  if (p && !p.missing) sourceOf(p, PREVIEW).catch(() => {});
};

/* ---------- the engine behind the scenes ---------- */

let back: Engine | null = null,
  turn: Promise<unknown> = Promise.resolve();

/** One photo at a time, because they share the graphics card. */
const inTurn = <T>(work: (engine: Engine) => Promise<T>): Promise<T> => {
  const mine = turn.then(() => {
    if (back?.gl.isContextLost()) back = null;
    back ??= new Engine(document.createElement("canvas"));
    return work(back);
  });
  turn = mine.catch(() => {});
  return mine;
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const toJpeg = (w: number, h: number, data: Float32Array): Promise<Blob> => {
  const canvas = document.createElement("canvas"),
    bytes = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data[i] * 255;
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")?.putImageData(new ImageData(bytes, w, h), 0, 0);
  return new Promise((done, fail) =>
    canvas.toBlob((b) => (b ? done(b) : fail(new Error("No picture"))), "image/jpeg", 0.86),
  );
};

/* ---------- small pictures of edited photos ---------- */

const hopeless = new Set<string>();
const old = (p: Photo) =>
  p.edited !== 0 && p.thumb !== p.edited && !p.missing && !hopeless.has(`${p.id}:${p.edited}`);

const refreshThumb = async (id: number) => {
  const p = get().photos.get(id);
  if (!p || !old(p)) return;
  const revision = p.edited;
  try {
    // The stage has often loaded these pixels already.
    const source = await sourceOf(p, PREVIEW),
      jpeg = await inTurn(async (engine) => {
        engine.load(source);
        const { w, h, data } = engine.small(keptEdits(p), 640);
        engine.unload();
        return toJpeg(w, h, data);
      });
    await host.saveThumb(id, revision, jpeg);
    set((s) => {
      const now = s.photos.get(id);
      return now ? { photos: new Map(s.photos).set(id, { ...now, thumb: revision }) } : {};
    });
  } catch {
    // The grid keeps the picture it has.
    hopeless.add(`${id}:${revision}`);
  }
};

let busy = false;
const work = async () => {
  if (busy) return;
  busy = true;
  for (;;) {
    const s = get();
    if (s.live || s.exporting) {
      await pause(400);
      continue;
    }
    const waiting = [...s.photos.values()].filter(old);
    if (!waiting.length) break;
    const first = waiting.reduce((a, b) => (b.edited > a.edited ? b : a));
    await refreshThumb(first.id);
    await pause(0);
  }
  busy = false;
};

export const watchThumbs = () => {
  let timer: ReturnType<typeof setTimeout>;
  return useApp.subscribe((s, before) => {
    if (s.photos === before.photos) return;
    clearTimeout(timer);
    timer = setTimeout(work, 600);
  });
};

/* ---------- export ---------- */

export const fileName = (pattern: string, p: Photo, n: number, total: number) => {
  const digits = Math.max(2, String(total).length),
    name = pattern
      .replaceAll("{name}", stemOf(p.path))
      .replaceAll("{title}", p.title || stemOf(p.path))
      .replaceAll("{date}", dayOf(p))
      .replaceAll("{number}", String(n).padStart(digits, "0"))
      .trim();
  return name || stemOf(p.path);
};

/** How large the file gets. Photos are never made larger. */
export const exportSize = (full: Size, edge: number): Size => {
  const long = Math.max(full.w, full.h),
    k = edge ? Math.min(1, edge / long) : 1;
  return { w: Math.max(1, Math.round(full.w * k)), h: Math.max(1, Math.round(full.h * k)) };
};

const exportOne = (p: Photo, as: ExportAs, name: string): Promise<string> =>
  inTurn(async (engine) => {
    const edits = keptEdits(p);
    let source = await host.pixels(p.id, 0);
    if (Math.max(source.width, source.height) > engine.maxEdge)
      source = await host.pixels(p.id, engine.maxEdge);
    engine.load(source);
    try {
      const full = finalSize({ w: source.fullWidth, h: source.fullHeight }, edits),
        to = exportSize(full, as.edge),
        // Twice the size of the file is enough to make a smaller one from.
        from = exportSize(full, as.edge && as.edge * 2),
        order: Order = {
          width: from.w,
          height: from.h,
          toWidth: to.w,
          toHeight: to.h,
          format: as.format,
          quality: as.quality,
          deep: as.deep && as.format !== "jpeg",
          wide: as.wide,
          sharpen: { none: 0, some: 0.35, more: 0.8 }[as.sharpen],
          notes: as.notes,
          name,
        },
        job = await host.exportBegin(p.id, as.folder, as.subfolder || null, order);
      try {
        await engine.pieces(edits, from, order.deep, order.wide, (x, y, w, h, data) =>
          host.exportPiece(job, x, y, w, h, data),
        );
        return await host.exportFinish(job);
      } catch (e) {
        await host.exportCancel(job);
        throw e;
      }
    } finally {
      engine.unload();
    }
  });

export const exportPhotos = async (ids: number[], as: ExportAs) => {
  if (get().exporting) return say("Another export is still running.", true);
  settle();
  const list = ids.flatMap((id) => get().photos.get(id) ?? []),
    failed: string[] = [];
  let done = 0;
  set({ exporting: { done, total: list.length, stop: false } });
  for (const [i, p] of list.entries()) {
    if (get().exporting?.stop) break;
    try {
      await exportOne(p, as, fileName(as.name, p, i + 1, list.length));
      done++;
    } catch (e) {
      failed.push(`${stemOf(p.path)}: ${words(e)}`);
    }
    set((s) => ({ exporting: s.exporting && { ...s.exporting, done: i + 1 } }));
  }
  set({ exporting: null });
  if (failed.length)
    say(
      `${failed.length === 1 ? "1 photo" : `${failed.length} photos`} could not be exported. ${failed[0]}`,
      true,
    );
  if (done) say(`Exported ${done === 1 ? "1 photo" : `${done} photos`}.`);
};

/** Makes a copy with all edits and opens it in the editor for layers and retouching. */
export const openInShop = async (id: number) => {
  settle();
  const p = get().photos.get(id);
  if (!p || get().exporting) return;
  set({ exporting: { done: 0, total: 1, stop: false } });
  try {
    const path = await exportOne(
      p,
      {
        format: "png",
        quality: 100,
        deep: false,
        wide: false,
        edge: 0,
        sharpen: "none",
        notes: "all",
        folder: null,
        subfolder: "",
        name: "",
      },
      `${stemOf(p.path)}-WillaShop`,
    );
    await host.openIn("willashop", path);
  } catch (e) {
    say(words(e), true);
  } finally {
    set({ exporting: null });
  }
};

/** Small pictures of a photo with each look. Stops when `show` returns false. */
export const looksOf = async (
  id: number,
  looks: Preset[],
  show: (id: string, url: string) => boolean,
) => {
  const p = get().photos.get(id);
  if (!p) return;
  const source = await sourceOf(p, PREVIEW),
    edits = keptEdits(p);
  await inTurn(async (engine) => {
    engine.load(source);
    for (const look of looks) {
      const { w, h, data } = engine.small({ ...edits, ...look.edits }, 240),
        reader = new FileReader(),
        jpeg = await toJpeg(w, h, data);
      const url = await new Promise<string>((done) => {
        reader.onload = () => done(String(reader.result));
        reader.readAsDataURL(jpeg);
      });
      if (!show(look.id, url)) break;
      await pause(0);
    }
    engine.unload();
  });
};
