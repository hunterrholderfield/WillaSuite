import type { Source } from "../engine/source";
import type { Photo } from "../model/types";
import type { Events, Host, Order } from "./host";

/**
 * Lets the interface run in an ordinary browser, for development and tests. Photos stay in
 * memory, and exports are downloads.
 */
const files = new Map<number, Blob>(),
  thumbs = new Map<string, string>(),
  photos = new Map<number, Photo>(),
  jobs = new Map<number, { order: Order; data: Uint8ClampedArray<ArrayBuffer> }>();
let on: Events | null = null,
  next = 1,
  nextAlbum = 1,
  nextJob = 1;

const shrink = async (bitmap: ImageBitmap, edge: number) => {
  const k = edge ? Math.min(1, edge / Math.max(bitmap.width, bitmap.height)) : 1,
    canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * k)),
      Math.max(1, Math.round(bitmap.height * k)),
    ),
    context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser cannot draw.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
};

/** Extra facts that tests can give a photo. */
export const addFiles = async (list: { name: string; file: Blob; about?: Partial<Photo> }[]) => {
  const made: Photo[] = [];
  for (const { name, file, about } of list) {
    const bitmap = await createImageBitmap(file),
      id = next++,
      { canvas } = await shrink(bitmap, 640),
      small = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    files.set(id, file);
    thumbs.set(`${id}/0`, URL.createObjectURL(small));
    const photo: Photo = {
      id,
      path: `/Photos/${name}`,
      version: 0,
      size: file.size,
      modified: Date.now(),
      added: Date.now(),
      raw: false,
      width: bitmap.width,
      height: bitmap.height,
      taken: null,
      camera: "",
      lens: "",
      iso: null,
      aperture: null,
      shutter: null,
      focal: null,
      lat: null,
      lon: null,
      creator: "",
      copyright: "",
      title: "",
      caption: "",
      rating: 0,
      keywords: [],
      flag: 0,
      label: 0,
      edits: null,
      edited: 0,
      thumb: 0,
      missing: false,
      ...about,
    };
    photos.set(id, photo);
    made.push(photo);
  }
  on?.roots(["/Photos"]);
  on?.photos(made);
  return made;
};

const choose = () =>
  new Promise<File[]>((done) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "image/*";
    input.onchange = () => done([...(input.files ?? [])]);
    input.oncancel = () => done([]);
    input.click();
  });

const sorry = () => Promise.reject(new Error("This needs the WillaPhoto desktop app."));

export const browser: Host = {
  desktop: false,
  load: async () => ({ photos: [], albums: [], roots: [], settings: {} }),
  listen: async (events) => {
    on = events;
  },
  takeOpened: async () => [],
  addFolder: async () => {
    const list = await choose();
    await addFiles(list.map((file) => ({ name: file.name, file })));
    return list.length > 0;
  },
  refresh: async () => {},
  stopWork: async () => {},
  pickFolder: async () => "/Exports",
  countPhotos: async () => 0,
  copyIn: sorry,
  forgetFolder: async () => [],
  findFolder: async () => null,
  update: async (changes) => {
    for (const { id, patch } of changes) {
      const old = photos.get(id);
      if (old) photos.set(id, { ...old, ...patch });
    }
  },
  duplicate: async (id) => {
    const old = photos.get(id),
      file = files.get(id);
    if (!old || !file) throw new Error("That photo is gone.");
    const version =
        Math.max(...[...photos.values()].filter((p) => p.path === old.path).map((p) => p.version)) +
        1,
      made = { ...old, id: next++, version, thumb: 0, added: Date.now() };
    files.set(made.id, file);
    thumbs.set(`${made.id}/0`, thumbs.get(`${id}/0`) ?? "");
    photos.set(made.id, made);
    return made;
  },
  remove: async (ids) => {
    for (const id of ids) photos.delete(id);
    return ids;
  },
  saveAlbum: async (album) => album.id || nextAlbum++,
  deleteAlbum: async () => {},
  saveSetting: async () => {},
  pixels: async (id, edge): Promise<Source> => {
    const file = files.get(id);
    if (!file) throw new Error("The file of this photo is missing.");
    const bitmap = await createImageBitmap(file),
      { canvas, context } = await shrink(bitmap, edge),
      { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return {
      kind: "srgb",
      raw: false,
      width: canvas.width,
      height: canvas.height,
      fullWidth: bitmap.width,
      fullHeight: bitmap.height,
      data: new Uint8Array(data.buffer),
      kelvin: 0,
      baseline: 0,
      headroom: 1,
    };
  },
  thumb: (p) => (p.edited && thumbs.get(`${p.id}/${p.thumb}`)) || (thumbs.get(`${p.id}/0`) ?? ""),
  saveThumb: async (id, revision, jpeg) => {
    thumbs.set(`${id}/${revision}`, URL.createObjectURL(jpeg));
  },
  showInFolder: sorry,
  exportBegin: async (_id, _folder, _subfolder, order) => {
    if (order.format === "tiff" || order.deep)
      throw new Error("Browsers can only export 8-bit JPEG and PNG files.");
    const data = new Uint8ClampedArray(order.width * order.height * 4);
    jobs.set(nextJob, { order, data });
    return nextJob++;
  },
  exportPiece: async (id, x, y, w, h, piece) => {
    const job = jobs.get(id);
    if (!job) return;
    for (let row = 0; row < h; row++)
      job.data.set(
        piece.subarray(row * w * 4, (row + 1) * w * 4),
        ((y + row) * job.order.width + x) * 4,
      );
  },
  exportFinish: async (id) => {
    const job = jobs.get(id);
    if (!job) throw new Error("That export is gone.");
    jobs.delete(id);
    const { order, data } = job,
      full = new OffscreenCanvas(order.width, order.height);
    full.getContext("2d")?.putImageData(new ImageData(data, order.width, order.height), 0, 0);
    const to = new OffscreenCanvas(order.toWidth, order.toHeight);
    to.getContext("2d")?.drawImage(full, 0, 0, order.toWidth, order.toHeight);
    const blob = await to.convertToBlob({
        type: `image/${order.format}`,
        quality: order.quality / 100,
      }),
      link = document.createElement("a"),
      name = `${order.name}.${order.format === "jpeg" ? "jpg" : order.format}`;
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    return name;
  },
  exportCancel: async (id) => {
    jobs.delete(id);
  },
  openIn: sorry,
  noteRecent: async () => {},
  setTitle: (title) => {
    document.title = title;
  },
};
