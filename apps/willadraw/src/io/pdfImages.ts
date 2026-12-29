/** Pictures in the PDF. JPEG files go in as they are, everything else as pixels. */
import type { PDFContext, PDFRef } from "pdf-lib";
import { deflate } from "./pdfStreams";

interface Jpeg {
  w: number;
  h: number;
  /** 1 gray, 3 color, 4 CMYK */
  channels: number;
  /** 1 is upright. */
  orientation: number;
  icc: Uint8Array | null;
}

const ascii = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));

const orientationOf = (b: Uint8Array, at: number, end: number): number => {
  if (end - at < 14) return 1;
  const v = new DataView(b.buffer, b.byteOffset + at, end - at);
  const little = v.getUint16(0) === 0x4949;
  const dir = v.getUint32(4, little);
  if (dir + 2 > v.byteLength) return 1;
  const n = v.getUint16(dir, little);
  for (let i = 0; i < n; i++) {
    const e = dir + 2 + i * 12;
    if (e + 12 > v.byteLength) break;
    if (v.getUint16(e, little) === 0x112) return v.getUint16(e + 8, little);
  }
  return 1;
};

/** Reads the headers of a JPEG. Null if it is not a whole file of a kind that a PDF can hold. */
export const readJpeg = (b: Uint8Array): Jpeg | null => {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2,
    orientation = 1;
  const icc: Uint8Array[] = [];
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const mark = b[at + 1];
    if (mark === 0xff) {
      at++;
      continue;
    }
    const size = (b[at + 2] << 8) | b[at + 3],
      from = at + 4,
      end = at + 2 + size;
    if (size < 2 || end > b.length) return null;
    if (mark === 0xe1 && ascii(b, from, 4) === "Exif")
      orientation = orientationOf(b, from + 6, end);
    if (mark === 0xe2 && ascii(b, from, 11) === "ICC_PROFILE")
      icc[b[from + 12]] = b.slice(from + 14, end);
    // Frame headers, without the tables that share their range.
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      // Only baseline, extended and progressive with 8 bits are allowed in a PDF.
      if (mark > 0xc2 || b[from] !== 8) return null;
      const parts = icc.filter(Boolean);
      const profile = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let put = 0;
      for (const p of parts) {
        profile.set(p, put);
        put += p.length;
      }
      let whole = false;
      for (let i = b.length - 1; i > end && !whole; i--) whole = b[i] === 0xd9 && b[i - 1] === 0xff;
      const channels = b[from + 5];
      const space = { 1: "GRAY", 3: "RGB ", 4: "CMYK" }[channels];
      const good =
        profile.length > 128 && ascii(profile, 36, 4) === "acsp" && ascii(profile, 16, 4) === space;
      return space && whole
        ? {
            h: (b[from + 1] << 8) | b[from + 2],
            w: (b[from + 3] << 8) | b[from + 4],
            channels,
            orientation,
            icc: good ? profile : null,
          }
        : null;
    }
    if (mark === 0xda) return null;
    at = end;
  }
  return null;
};

const dataBytes = (url: string): Uint8Array | null => {
  const comma = url.indexOf(",");
  // The rare ones that are not base64 can go through the canvas.
  if (!/;base64$/i.test(url.slice(0, comma))) return null;
  try {
    return Uint8Array.from(atob(url.slice(comma + 1).replace(/\s/g, "")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
};

/**
 * Gives clear pixels the color of what is next to them. A canvas leaves them black, and that would
 * show as a dark edge, because readers scale the colors and the mask apart from each other.
 */
export const spreadColor = (color: Uint8Array, alpha: Uint8Array, w: number, h: number) => {
  let seen = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let last = -1;
    for (let x = 0; x <= w; x++) {
      if (x < w && !alpha[row + x]) continue;
      // Each half of a gap goes to its nearer side, and a gap at the edge to its only one.
      const middle = last < 0 ? 0 : x === w ? w : (last + x + 1) >> 1;
      if (last < 0 && x === w) break;
      for (let i = last + 1; i < x; i++) {
        const from = (row + (i < middle ? last : x)) * 3;
        color.copyWithin((row + i) * 3, from, from + 3);
      }
      last = x;
    }
    if (last < 0) {
      if (seen >= 0) color.copyWithin(row * 3, seen * w * 3, (seen + 1) * w * 3);
    } else {
      if (seen < 0) for (let i = 0; i < y; i++) color.copyWithin(i * w * 3, row * 3, (row + w) * 3);
      seen = y;
    }
  }
};

const embedJpeg = async (ctx: PDFContext, bytes: Uint8Array, jpeg: Jpeg): Promise<PDFRef> => {
  const device = jpeg.channels === 1 ? "DeviceGray" : "DeviceRGB";
  const space = jpeg.icc
    ? [
        "ICCBased",
        ctx.register(await deflate(ctx, jpeg.icc, { N: jpeg.channels, Alternate: device })),
      ]
    : device;
  return ctx.register(
    ctx.stream(bytes, {
      Type: "XObject",
      Subtype: "Image",
      Width: jpeg.w,
      Height: jpeg.h,
      ColorSpace: space,
      BitsPerComponent: 8,
      Filter: "DCTDecode",
      Interpolate: true,
    }),
  );
};

/** Sharper than any print needs, and small enough for the canvas of every webview. */
const MAX_SIDE = 8192,
  MAX_AREA = 40e6;

/** Puts a picture from a data URL in the PDF. Null when the picture is damaged. */
export const embedImage = async (ctx: PDFContext, href: string): Promise<PDFRef | null> => {
  const img = new Image();
  img.src = href;
  try {
    await img.decode();
  } catch {
    return null;
  }
  if (/^data:image\/jpe?g/i.test(href)) {
    const bytes = dataBytes(href),
      jpeg = bytes && readJpeg(bytes);
    // Turned and CMYK files go the long way, so that they look as they do on the canvas.
    if (bytes && jpeg && jpeg.orientation === 1 && jpeg.channels !== 4)
      return embedJpeg(ctx, bytes, jpeg);
  }
  const k = Math.min(
    1,
    MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight),
    Math.sqrt(MAX_AREA / (img.naturalWidth * img.naturalHeight)),
  );
  const canvas = document.createElement("canvas");
  const w = Math.max(1, Math.round(img.naturalWidth * k)),
    h = Math.max(1, Math.round(img.naturalHeight * k));
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c) throw new Error("There is not enough memory for the pictures in this drawing.");
  c.imageSmoothingQuality = "high";
  c.drawImage(img, 0, 0, w, h);
  const { data } = c.getImageData(0, 0, w, h);
  const color = new Uint8Array(w * h * 3),
    alpha = new Uint8Array(w * h);
  let clear = false;
  for (let i = 0, j = 0, p = 0; i < data.length; i += 4, p++) {
    color[j++] = data[i];
    color[j++] = data[i + 1];
    color[j++] = data[i + 2];
    alpha[p] = data[i + 3];
    if (data[i + 3] !== 255) clear = true;
  }
  if (!clear && !/^data:image\/(png|gif|bmp)/i.test(href)) {
    // Photos would get many times larger as plain pixels.
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.95));
    const made = blob && new Uint8Array(await blob.arrayBuffer());
    const head = made && readJpeg(made);
    if (made && head) return embedJpeg(ctx, made, head);
  }
  if (clear) spreadColor(color, alpha, w, h);
  // Smooth when they are drawn larger, as on the canvas.
  const about = {
    Interpolate: true,
    Type: "XObject",
    Subtype: "Image",
    Width: w,
    Height: h,
    BitsPerComponent: 8,
  };
  const mask =
    clear && ctx.register(await deflate(ctx, alpha, { ...about, ColorSpace: "DeviceGray" }));
  return ctx.register(
    await deflate(ctx, color, {
      ...about,
      ColorSpace: "DeviceRGB",
      ...(mask ? { SMask: mask } : {}),
    }),
  );
};
