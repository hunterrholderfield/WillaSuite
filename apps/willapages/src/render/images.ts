import { itemBounds } from "../model/geometry";
import type { Asset, Doc } from "../model/types";

interface Entry {
  data: string;
  img: HTMLImageElement;
  state: "loading" | "ready" | "failed";
  done: Promise<void>;
  /** Half, quarter and smaller copies, made when needed. Drawing a large photo small is slow without them. */
  small: (HTMLCanvasElement | null)[];
}
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
let rev = 0;
/** Goes up when a picture finishes loading. */
export const imagesRev = () => rev;
export const onImages = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

const entry = (asset: Asset): Entry => {
  const old = cache.get(asset.id);
  if (old?.data === asset.data) return old;
  const img = new Image();
  const made: Entry = {
    data: asset.data,
    img,
    state: "loading",
    small: [],
    done: new Promise((resolve) => {
      const end = (state: Entry["state"]) => () => {
        made.state = state;
        rev++;
        for (const fn of listeners) fn();
        resolve();
      };
      img.onload = end("ready");
      img.onerror = end("failed");
    }),
  };
  img.src = asset.data;
  cache.set(asset.id, made);
  return made;
};
export const imageState = (asset: Asset) => entry(asset).state;

/** A drawable copy of a picture that is at least `width` pixels wide, or null while it loads. */
export const picture = (asset: Asset, width: number): CanvasImageSource | null => {
  const e = entry(asset);
  if (e.state !== "ready") return null;
  if (asset.mime === "image/svg+xml") return e.img;
  const level = Math.min(6, Math.floor(Math.log2(asset.w / Math.max(1, width))));
  if (level < 1) return e.img;
  for (let i = 0; i < level; i++)
    if (!e.small[i]) {
      const from = i ? (e.small[i - 1] as HTMLCanvasElement) : e.img;
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(asset.w / 2 ** (i + 1)));
      c.height = Math.max(1, Math.round(asset.h / 2 ** (i + 1)));
      const x = c.getContext("2d");
      if (!x) return e.img;
      x.imageSmoothingQuality = "high";
      x.drawImage(from, 0, 0, c.width, c.height);
      e.small[i] = c;
    }
  return e.small[level - 1];
};

/** Waits until every picture on a page can be drawn. Damaged ones do not hold it up. */
export const whenImagesReady = async (doc: Doc): Promise<void> => {
  const used = new Set(
    [...doc.pages.map((p) => p.items), ...doc.bases.flatMap((b) => [b.left, b.right])]
      .flat()
      .flatMap((i) => (i.type === "image" && i.asset && itemBounds(i).w > 0 ? [i.asset] : [])),
  );
  await Promise.all([...used].map((id) => doc.assets[id] && entry(doc.assets[id]).done));
};
