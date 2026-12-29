import { drawingSource } from "../color/drawing";
import type { Profile } from "../color/icc";
import { proofPhoto } from "../color/photo";
import { loadProfile, profileOf } from "../color/profiles";
import { itemBounds } from "../model/geometry";
import type { Asset, Doc, Swatch } from "../model/types";

interface Loaded {
  img: HTMLImageElement;
  state: "loading" | "ready" | "failed";
  done: Promise<void>;
}
interface Entry {
  data: string;
  /** The picture as it is, or for drawings the version asked for last. */
  now: Loaded | null;
  /** Half, quarter and smaller copies, made when needed. Drawing a large photo small is slow without them. */
  small: (HTMLCanvasElement | null)[];
  /** Versions of a drawing in the colors of the document, by their data: URL. */
  drawings: Map<string, Loaded>;
  /** The URL for a list of swatches, worked out once. Without and with proof. */
  urls: WeakMap<Swatch[], { profile: Profile | null; url: (string | undefined)[] }>;
  /** Shown while the next version of a drawing loads. Without and with proof. */
  shown: (Loaded | undefined)[];
}
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
let rev = 0;
/** Goes up when a picture finishes loading, or changes to its printed colors. */
export const imagesRev = () => rev;
export const onImages = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const changed = () => {
  rev++;
  for (const fn of listeners) fn();
};

const load = (src: string): Loaded => {
  const img = new Image();
  const made: Loaded = {
    img,
    state: "loading",
    done: new Promise((resolve) => {
      const end = (state: Loaded["state"]) => () => {
        made.state = state;
        changed();
        resolve();
      };
      img.onload = end("ready");
      img.onerror = end("failed");
    }),
  };
  img.src = src;
  return made;
};
const entry = (asset: Asset): Entry => {
  const old = cache.get(asset.id);
  if (old?.data === asset.data) return old;
  const made: Entry = {
    data: asset.data,
    now: null,
    small: [],
    drawings: new Map(),
    urls: new WeakMap(),
    shown: [],
  };
  cache.set(asset.id, made);
  return made;
};
const isDrawing = (asset: Asset) => asset.mime === "image/svg+xml";

const VERSIONS = 6;
const drawing = (doc: Doc, asset: Asset, proof: boolean): Loaded => {
  const e = entry(asset),
    profile = profileOf(doc),
    slot = proof ? 1 : 0;
  let urls = e.urls.get(doc.swatches);
  if (urls?.profile !== profile || !urls) {
    urls = { profile, url: [] };
    e.urls.set(doc.swatches, urls);
  }
  urls.url[slot] ??= drawingSource(doc, asset, proof);
  const url = urls.url[slot];
  const have = e.drawings.get(url) ?? load(url);
  // Most recently used last.
  e.drawings.delete(url);
  e.drawings.set(url, have);
  for (const old of e.drawings.keys()) {
    if (e.drawings.size <= VERSIONS) break;
    e.drawings.delete(old);
  }
  if (have.state === "ready") e.shown[slot] = have;
  e.now = have;
  return have;
};
const photo = (asset: Asset): Loaded => {
  const e = entry(asset);
  e.now ??= load(asset.data);
  return e.now;
};
export const imageState = (asset: Asset) => entry(asset).now?.state ?? "loading";

/* ---------- photos as printed ---------- */

interface Proofed {
  data: string;
  profile: Profile;
  /** Null until it is ready, unless there is one for the profile before. */
  canvas: HTMLCanvasElement | null;
  pixels: number;
  used: number;
}
const proofs = new Map<string, Proofed>();
const PROOF_PIXELS = 120e6,
  STRIP_PIXELS = 1.5e6;
const makeCanvas = (w: number, h: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
};

/** Works in strips, so that the window can do something else in between. */
const makeProof = async (
  key: string,
  p: Proofed,
  from: CanvasImageSource,
  w: number,
  h: number,
) => {
  const rows = Math.min(h, Math.max(1, Math.floor(STRIP_PIXELS / w)));
  const out = makeCanvas(w, h),
    to = out.getContext("2d"),
    strip = makeCanvas(w, rows).getContext("2d", { willReadFrequently: true });
  if (!to || !strip) return;
  for (let y = 0; y < h; y += rows) {
    const n = Math.min(rows, h - y);
    strip.clearRect(0, 0, w, rows);
    strip.drawImage(from, 0, y, w, n, 0, 0, w, n);
    const { data } = strip.getImageData(0, 0, w, n);
    const done = await proofPhoto(p.profile, data);
    if (proofs.get(key) !== p) return;
    to.putImageData(new ImageData(done, w, n), 0, y);
  }
  p.canvas = out;
  changed();
};
const proofed = (
  profile: Profile,
  asset: Asset,
  level: number,
  from: CanvasImageSource,
): CanvasImageSource => {
  const key = `${asset.id}/${level}`,
    old = proofs.get(key),
    now = performance.now();
  if (old?.data === asset.data && old.profile === profile) {
    old.used = now;
    return old.canvas ?? from;
  }
  const size = (v: number) => Math.max(1, Math.round(v / 2 ** level)),
    w = size(asset.w),
    h = size(asset.h);
  const made: Proofed = {
    data: asset.data,
    profile,
    canvas: old?.data === asset.data ? old.canvas : null,
    pixels: w * h,
    used: now,
  };
  proofs.set(key, made);
  let sum = 0;
  for (const p of proofs.values()) sum += p.pixels;
  // Never those of the pages on screen, which would be made again right away.
  for (const [k, p] of proofs)
    if (sum > PROOF_PIXELS && now - p.used > 10_000) {
      proofs.delete(k);
      sum -= p.pixels;
    }
  makeProof(key, made, from, w, h).catch(() => {
    // The plain picture stays.
  });
  return made.canvas ?? from;
};

/**
 * A drawable copy of a picture that is at least `width` pixels wide, or null while it loads. With
 * `proof` it looks as printed. Until that is worked out, the plain picture is there.
 */
export const picture = (
  doc: Doc,
  asset: Asset,
  width: number,
  proof = false,
): CanvasImageSource | null => {
  if (isDrawing(asset)) {
    const d = drawing(doc, asset, proof);
    return d.state === "ready" ? d.img : (entry(asset).shown[proof ? 1 : 0]?.img ?? null);
  }
  const { state, img } = photo(asset),
    { small } = entry(asset);
  if (state !== "ready") return null;
  let level = Math.min(6, Math.floor(Math.log2(asset.w / Math.max(1, width))));
  if (level < 1) level = 0;
  for (let i = 0; i < level; i++)
    if (!small[i]) {
      const from = i ? (small[i - 1] as HTMLCanvasElement) : img;
      const c = makeCanvas(
        Math.max(1, Math.round(asset.w / 2 ** (i + 1))),
        Math.max(1, Math.round(asset.h / 2 ** (i + 1))),
      );
      const x = c.getContext("2d");
      if (!x) return img;
      x.imageSmoothingQuality = "high";
      x.drawImage(from, 0, 0, c.width, c.height);
      small[i] = c;
    }
  const plain = level ? (small[level - 1] as HTMLCanvasElement) : img,
    profile = proof ? profileOf(doc) : null;
  return profile ? proofed(profile, asset, level, plain) : plain;
};

/** Waits until every picture on a page can be drawn. Damaged ones do not hold it up. */
export const whenImagesReady = async (doc: Doc, proof = false): Promise<void> => {
  // Drawings have the colors of the profile. Without it they are still worth showing.
  await loadProfile(doc).catch(() => null);
  const used = new Set(
    [...doc.pages.map((p) => p.items), ...doc.bases.flatMap((b) => [b.left, b.right])]
      .flat()
      .flatMap((i) => (i.type === "image" && i.asset && itemBounds(i).w > 0 ? [i.asset] : [])),
  );
  await Promise.all(
    [...used].map((id) => {
      const asset = doc.assets[id];
      return asset && (isDrawing(asset) ? drawing(doc, asset, proof) : photo(asset)).done;
    }),
  );
};
