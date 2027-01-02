import { uid } from "../core/make";
import type { Asset } from "../core/types";

export interface MediaItem {
  blob: Blob;
  url: string;
  image?: HTMLImageElement;
  sound?: AudioBuffer;
}

export const MIMES: Record<string, [Asset["type"], string]> = {
  png: ["image", "image/png"],
  jpg: ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  webp: ["image", "image/webp"],
  gif: ["image", "image/gif"],
  svg: ["image", "image/svg+xml"],
  bmp: ["image", "image/bmp"],
  mp3: ["sound", "audio/mpeg"],
  wav: ["sound", "audio/wav"],
  ogg: ["sound", "audio/ogg"],
  m4a: ["sound", "audio/mp4"],
  flac: ["sound", "audio/flac"],
};
const extensions = (type: Asset["type"]) =>
  Object.keys(MIMES).filter((ext) => MIMES[ext][0] === type);
export const IMAGE_EXTENSIONS = extensions("image");
export const SOUND_EXTENSIONS = extensions("sound");

/** Holds the bytes behind a project's pictures and sounds. */
export class MediaStore {
  private items = new Map<string, MediaItem>();
  private ctx: AudioContext | null = null;

  get context(): AudioContext {
    this.ctx ??= new AudioContext();
    return this.ctx;
  }
  get(id: string): MediaItem | undefined {
    return this.items.get(id);
  }

  async import(name: string, file: Blob): Promise<Asset> {
    const kind = MIMES[name.split(".").pop()?.toLowerCase() ?? ""];
    if (!kind) throw new Error(`${name} is not a picture or sound that WillaToon can read.`);
    const asset: Asset = { id: uid(), name, type: kind[0], mime: kind[1] };
    await this.put(asset, file);
    return asset;
  }

  async put(asset: Asset, file: Blob) {
    const blob = file.type === asset.mime ? file : new Blob([file], { type: asset.mime });
    const item: MediaItem = { blob, url: URL.createObjectURL(blob) };
    try {
      if (asset.type === "image") {
        const image = new Image();
        image.src = item.url;
        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = reject;
        });
        item.image = image;
      } else item.sound = await this.context.decodeAudioData(await blob.arrayBuffer());
    } catch {
      URL.revokeObjectURL(item.url);
      throw new Error(`${asset.name} could not be opened. Its format may not work on this system.`);
    }
    this.items.set(asset.id, item);
  }

  clear() {
    for (const item of this.items.values()) URL.revokeObjectURL(item.url);
    this.items.clear();
  }
}

export const media = new MediaStore();
