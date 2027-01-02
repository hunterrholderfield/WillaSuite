import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { type EventCallback, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { unpack } from "../engine/source";
import type { Host } from "./host";

/** Which small picture to show: 0 for the untouched photo. */
const revision = (p: { edited: number; thumb: number }) => (p.edited ? p.thumb : 0);

export const desktop: Host = {
  desktop: true,
  load: () => invoke("load"),
  listen: async (on) => {
    const hear = <T>(name: string, then: (payload: T) => void) => {
      const call: EventCallback<T> = (e) => then(e.payload);
      return listen(name, call);
    };
    await Promise.all([
      hear("photos", on.photos),
      hear<[number[], boolean]>("missing", ([ids, missing]) => on.missing(ids, missing)),
      hear("roots", on.roots),
      hear("work", on.work),
      hear("trouble", on.trouble),
      hear("opened", on.opened),
      hear("dropping", on.dropping),
    ]);
  },
  takeOpened: () => invoke("take_opened"),
  addFolder: () => invoke("add_folder"),
  refresh: () => invoke("refresh"),
  stopWork: () => invoke("stop_work"),
  pickFolder: (title) => invoke("pick_folder", { title }),
  countPhotos: (folder) => invoke("count_photos", { folder }),
  copyIn: (from, to, byDate) => invoke("copy_in", { from, to, byDate }),
  forgetFolder: (path) => invoke("forget_folder", { path }),
  findFolder: (path) => invoke("find_folder", { path }),
  update: (changes) => invoke("update", { changes }),
  duplicate: (id) => invoke("duplicate", { id }),
  remove: (ids, trash) => invoke("remove", { ids, trash }),
  saveAlbum: (album) => invoke("save_album", { album }),
  deleteAlbum: (id) => invoke("delete_album", { id }),
  saveSetting: (key, value) => invoke("save_setting", { key, value }),
  pixels: async (id, edge) => unpack(await invoke<ArrayBuffer>("pixels", { id, edge })),
  // Windows has no addresses of our own, so Tauri turns them into ordinary ones. The last
  // part makes the window ask again when the file itself changed.
  thumb: (p) => `${convertFileSrc("", "thumb")}${p.id}/${revision(p)}/${p.modified}`,
  saveThumb: async (id, to, jpeg) =>
    invoke("save_thumb", await jpeg.arrayBuffer(), {
      headers: { photo: String(id), revision: String(to) },
    }),
  showInFolder: (id) => invoke("show_in_folder", { id }),
  exportBegin: (id, folder, subfolder, order) =>
    invoke("export_begin", { id, folder, subfolder, order }),
  exportPiece: (job, x, y, w, h, data) =>
    invoke("export_piece", data, {
      headers: Object.fromEntries(Object.entries({ job, x, y, w, h }).map(([k, v]) => [k, `${v}`])),
    }),
  exportFinish: (job) => invoke("export_finish", { job }),
  exportCancel: (job) => invoke("export_cancel", { job }),
  openIn: (id, path) => invoke("open_in", { id, path }),
  noteRecent: (id) => invoke("note_recent", { id }),
  setTitle: (title) => void getCurrentWindow().setTitle(title),
};
