import { uid } from "./anim";
import type { Asset } from "./types";

export interface MediaItem {
  blob: Blob;
  url: string;
  image?: HTMLImageElement;
  /** Decoded sound. Null when the file has none. Undefined until it has been decoded. */
  audio?: AudioBuffer | null;
}

const EXT: Record<string, [Asset["type"], string]> = {
  png: ["image", "image/png"],
  jpg: ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  webp: ["image", "image/webp"],
  gif: ["image", "image/gif"],
  svg: ["image", "image/svg+xml"],
  avif: ["image", "image/avif"],
  bmp: ["image", "image/bmp"],
  mp4: ["video", "video/mp4"],
  m4v: ["video", "video/mp4"],
  mov: ["video", "video/quicktime"],
  webm: ["video", "video/webm"],
  mkv: ["video", "video/x-matroska"],
  mp3: ["audio", "audio/mpeg"],
  wav: ["audio", "audio/wav"],
  ogg: ["audio", "audio/ogg"],
  m4a: ["audio", "audio/mp4"],
  flac: ["audio", "audio/flac"],
  aac: ["audio", "audio/aac"],
};
export const MEDIA_EXTENSIONS = Object.keys(EXT);

function describe(name: string, mime: string): [Asset["type"], string] | null {
  const byExt = EXT[name.split(".").pop()?.toLowerCase() ?? ""];
  if (byExt) return byExt;
  const type = mime.split("/")[0];
  return type === "image" || type === "video" || type === "audio" ? [type, mime] : null;
}

const once = (el: HTMLElement, ok: string, message: string) =>
  new Promise<void>((resolve, reject) => {
    el.addEventListener(ok, () => resolve(), { once: true });
    el.addEventListener("error", () => reject(new Error(message)), { once: true });
  });

/** Holds the bytes behind a project's assets. */
export class MediaStore {
  private items = new Map<string, MediaItem>();
  private decoding = new Map<string, Promise<AudioBuffer | null>>();
  private audioCtx: AudioContext | null = null;

  get context(): AudioContext {
    this.audioCtx ??= new AudioContext();
    return this.audioCtx;
  }
  get(id: string | undefined): MediaItem | undefined {
    return id ? this.items.get(id) : undefined;
  }

  async import(file: Blob & { name?: string }, name = file.name ?? "File"): Promise<Asset> {
    const kind = describe(name, file.type);
    if (!kind) throw new Error(`${name} is not a supported image, video or sound file.`);
    const [type, mime] = kind;
    const asset: Asset = { id: uid(), name, type, mime, width: 0, height: 0, duration: 0 };
    await this.put(asset, new Blob([file], { type: mime }));
    const item = this.items.get(asset.id)!;
    if (type === "image") {
      asset.width = item.image!.naturalWidth || 512;
      asset.height = item.image!.naturalHeight || 512;
    } else {
      const el = document.createElement(type);
      el.preload = "metadata";
      el.src = item.url;
      try {
        await once(
          el,
          "loadedmetadata",
          `${name} could not be opened. This system may not support its format.`,
        );
      } catch (e) {
        this.remove(asset.id);
        throw e;
      }
      asset.duration = Number.isFinite(el.duration) ? el.duration : 0;
      if (el instanceof HTMLVideoElement) {
        asset.width = el.videoWidth;
        asset.height = el.videoHeight;
      }
      el.removeAttribute("src");
    }
    return asset;
  }

  async put(asset: Asset, blob: Blob) {
    this.remove(asset.id);
    const typed = blob.type === asset.mime ? blob : new Blob([blob], { type: asset.mime });
    const item: MediaItem = { blob: typed, url: URL.createObjectURL(typed) };
    if (asset.type === "image") {
      item.image = new Image();
      const loaded = once(item.image, "load", `${asset.name} could not be opened.`);
      item.image.src = item.url;
      try {
        await loaded;
      } catch (e) {
        URL.revokeObjectURL(item.url);
        throw e;
      }
    }
    this.items.set(asset.id, item);
  }

  /** Decodes the sound in a file once and keeps it. */
  audio(id: string): Promise<AudioBuffer | null> {
    const item = this.items.get(id);
    if (!item) return Promise.resolve(null);
    if (item.audio !== undefined) return Promise.resolve(item.audio);
    let job = this.decoding.get(id);
    if (!job) {
      job = item.blob
        .arrayBuffer()
        .then((b) => this.context.decodeAudioData(b))
        .catch(() => null) // A video without a sound track lands here.
        .then((a) => {
          item.audio = a;
          this.decoding.delete(id);
          return a;
        });
      this.decoding.set(id, job);
    }
    return job;
  }

  remove(id: string) {
    const item = this.items.get(id);
    if (item) URL.revokeObjectURL(item.url);
    this.items.delete(id);
    this.decoding.delete(id);
  }

  clear() {
    for (const id of [...this.items.keys()]) this.remove(id);
  }
}

export const media = new MediaStore();
