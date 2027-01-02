import type { Source } from "../engine/source";
import type { Album, Patch, Photo } from "../model/types";

export interface Everything {
  photos: Photo[];
  albums: Album[];
  /** Folders that the library follows. */
  roots: string[];
  settings: Record<string, unknown>;
}

/** Long work on the desktop side, for the bar at the bottom. */
export interface Work {
  id: number;
  label: string;
  done: number;
  total: number;
  finished: boolean;
  failed: string[];
  added: number;
}

export interface Events {
  photos: (photos: Photo[]) => void;
  missing: (ids: number[], missing: boolean) => void;
  roots: (roots: string[]) => void;
  work: (work: Work) => void;
  trouble: (text: string) => void;
  opened: () => void;
  dropping: (over: boolean) => void;
}

export interface Order {
  /** Size of the pixels that are sent. */
  width: number;
  height: number;
  /** Size of the file. */
  toWidth: number;
  toHeight: number;
  format: "jpeg" | "png" | "tiff";
  quality: number;
  deep: boolean;
  wide: boolean;
  sharpen: number;
  notes: "all" | "noplace" | "none";
  name: string;
}

export interface Change {
  id: number;
  patch: Patch;
}

/** Everything the app needs from the computer it runs on. */
export interface Host {
  /** False in a browser, where the library is only for trying things out. */
  desktop: boolean;
  load(): Promise<Everything>;
  listen(on: Events): Promise<void>;
  takeOpened(): Promise<string[]>;
  addFolder(): Promise<boolean>;
  refresh(): Promise<void>;
  stopWork(): Promise<void>;
  pickFolder(title: string): Promise<string | null>;
  countPhotos(folder: string): Promise<number>;
  copyIn(from: string, to: string, byDate: boolean): Promise<void>;
  forgetFolder(path: string): Promise<string[]>;
  /** How many photos were found again. Null when people changed their mind. */
  findFolder(path: string): Promise<number | null>;
  update(changes: Change[]): Promise<void>;
  duplicate(id: number): Promise<Photo>;
  remove(ids: number[], trash: boolean): Promise<number[]>;
  saveAlbum(album: Album): Promise<number>;
  deleteAlbum(id: number): Promise<void>;
  saveSetting(key: string, value: unknown): Promise<void>;
  /** An edge of 0 means full size. */
  pixels(id: number, edge: number): Promise<Source>;
  /** Address of the small picture. */
  thumb(photo: Photo): string;
  saveThumb(id: number, revision: number, jpeg: Blob): Promise<void>;
  showInFolder(id: number): Promise<void>;
  exportBegin(
    id: number,
    folder: string | null,
    subfolder: string | null,
    order: Order,
  ): Promise<number>;
  exportPiece(
    job: number,
    x: number,
    y: number,
    w: number,
    h: number,
    data: Uint8Array,
  ): Promise<void>;
  exportFinish(job: number): Promise<string>;
  exportCancel(job: number): Promise<void>;
  openIn(app: string, path: string): Promise<void>;
  noteRecent(id: number): Promise<void>;
  setTitle(title: string): void;
}
